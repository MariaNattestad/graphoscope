//! gam2gaf: convert vg's GAM alignments to GAF, following vg's GAF conventions,
//! so reads mapped by Giraffe can be sorted and indexed with GBZ-base's
//! `gafsort` and `gaf2db` on a machine without vg. Equivalent to
//! `vg convert --gam-to-gaf`.
//!
//!   gam2gaf --gbz graph.gbz [--nodes MIN-MAX] reads.gam > reads.gaf
//!
//! `--nodes` keeps only alignments whose first node falls in the ID range
//! (Minigraph-Cactus numbers each chromosome's nodes contiguously, so a range
//! selects a chromosome or part of one). The graph supplies node lengths and the
//! deleted and substituted reference bases, which a GAM does not carry.
//!
//! Each line holds the read name, its length, the walk it follows, and a `cs`
//! difference string (`:n` matches, `*<ref><read>` substitution, `+seq`
//! insertion or soft clip, `-seq` deletion), plus `AS`, `bq`, and `fn`/`fp` for
//! the mate.

use flate2::read::MultiGzDecoder;
use gbz::GBZ;
use simple_sds::serialize;
use std::fs::File;
use std::io::{self, BufRead, BufReader, BufWriter, Read, Write};

// ---- minimal protobuf decoding (vg.Alignment) -------------------------------

fn varint(buf: &[u8], pos: &mut usize) -> Option<u64> {
    let (mut v, mut shift) = (0u64, 0);
    loop {
        let b = *buf.get(*pos)?;
        *pos += 1;
        v |= ((b & 0x7f) as u64) << shift;
        if b < 0x80 {
            return Some(v);
        }
        shift += 7;
        if shift > 63 {
            return None;
        }
    }
}

enum Value<'a> {
    Int(u64),
    Bytes(&'a [u8]),
    Skipped,
}

fn field<'a>(buf: &'a [u8], pos: &mut usize) -> Option<(u32, Value<'a>)> {
    let key = varint(buf, pos)?;
    let v = match key & 7 {
        0 => Value::Int(varint(buf, pos)?),
        1 => {
            *pos += 8;
            Value::Skipped
        }
        2 => {
            let n = varint(buf, pos)? as usize;
            let s = buf.get(*pos..*pos + n)?;
            *pos += n;
            Value::Bytes(s)
        }
        5 => {
            *pos += 4;
            Value::Skipped
        }
        _ => return None,
    };
    Some(((key >> 3) as u32, v))
}

#[derive(Default)]
struct Edit<'a> {
    from_len: usize,
    to_len: usize,
    sequence: &'a [u8],
}

#[derive(Default)]
struct Mapping<'a> {
    node: usize,
    offset: usize,
    is_reverse: bool,
    edits: Vec<Edit<'a>>,
}

#[derive(Default)]
struct Alignment<'a> {
    name: &'a [u8],
    sequence: &'a [u8],
    quality: &'a [u8],
    mapq: u64,
    score: i64,
    secondary: bool,
    prev: Option<&'a [u8]>,
    next: Option<&'a [u8]>,
    mappings: Vec<Mapping<'a>>,
}

fn parse_mapping(buf: &[u8]) -> Option<Mapping<'_>> {
    let (mut m, mut pos) = (Mapping::default(), 0);
    while pos < buf.len() {
        match field(buf, &mut pos)? {
            (1, Value::Bytes(p)) => {
                let mut q = 0;
                while q < p.len() {
                    match field(p, &mut q)? {
                        (1, Value::Int(v)) => m.node = v as usize,
                        (2, Value::Int(v)) => m.offset = v as usize,
                        (4, Value::Int(v)) => m.is_reverse = v != 0,
                        _ => {}
                    }
                }
            }
            (2, Value::Bytes(e)) => {
                let (mut edit, mut q) = (Edit::default(), 0);
                while q < e.len() {
                    match field(e, &mut q)? {
                        (1, Value::Int(v)) => edit.from_len = v as usize,
                        (2, Value::Int(v)) => edit.to_len = v as usize,
                        (3, Value::Bytes(s)) => edit.sequence = s,
                        _ => {}
                    }
                }
                m.edits.push(edit);
            }
            _ => {}
        }
    }
    Some(m)
}

/// The name of a nested Alignment message (the mate in `fragment_prev`/`fragment_next`).
fn nested_name(buf: &[u8]) -> Option<&[u8]> {
    let mut pos = 0;
    while pos < buf.len() {
        if let (3, Value::Bytes(s)) = field(buf, &mut pos)? {
            return Some(s);
        }
    }
    None
}

fn parse_alignment(buf: &[u8]) -> Option<Alignment<'_>> {
    let (mut a, mut pos) = (Alignment::default(), 0);
    while pos < buf.len() {
        match field(buf, &mut pos)? {
            (1, Value::Bytes(s)) => a.sequence = s,
            (2, Value::Bytes(path)) => {
                let mut q = 0;
                while q < path.len() {
                    if let (2, Value::Bytes(m)) = field(path, &mut q)? {
                        a.mappings.push(parse_mapping(m)?);
                    }
                }
            }
            (3, Value::Bytes(s)) => a.name = s,
            (4, Value::Bytes(s)) => a.quality = s,
            (5, Value::Int(v)) => a.mapq = v,
            (6, Value::Int(v)) => a.score = v as i64,
            (11, Value::Bytes(s)) => a.prev = nested_name(s),
            (12, Value::Bytes(s)) => a.next = nested_name(s),
            (15, Value::Int(v)) => a.secondary = v != 0,
            _ => {}
        }
    }
    Some(a)
}

// ---- GAM framing -------------------------------------------------------------

struct GamReader<R: Read> {
    inner: BufReader<MultiGzDecoder<BufReader<R>>>,
    left: u64,
}

impl<R: Read> GamReader<R> {
    fn new(source: R) -> Self {
        let gz = MultiGzDecoder::new(BufReader::with_capacity(1 << 20, source));
        GamReader { inner: BufReader::with_capacity(1 << 20, gz), left: 0 }
    }

    fn read_varint(&mut self) -> io::Result<Option<u64>> {
        let (mut v, mut shift) = (0u64, 0);
        loop {
            let buf = self.inner.fill_buf()?;
            if buf.is_empty() {
                return if shift == 0 { Ok(None) } else { Err(io::ErrorKind::UnexpectedEof.into()) };
            }
            let b = buf[0];
            self.inner.consume(1);
            v |= ((b & 0x7f) as u64) << shift;
            if b < 0x80 {
                return Ok(Some(v));
            }
            shift += 7;
        }
    }

    fn next_message(&mut self, buf: &mut Vec<u8>) -> io::Result<bool> {
        loop {
            while self.left == 0 {
                match self.read_varint()? {
                    Some(n) => self.left = n,
                    None => return Ok(false),
                }
            }
            let len = self.read_varint()?.ok_or(io::ErrorKind::UnexpectedEof)? as usize;
            buf.resize(len, 0);
            self.inner.read_exact(buf)?;
            self.left -= 1;
            if buf.as_slice() != b"GAM" {
                return Ok(true);
            }
        }
    }
}

// ---- conversion --------------------------------------------------------------

fn complement(b: u8) -> u8 {
    match b.to_ascii_uppercase() {
        b'A' => b'T',
        b'C' => b'G',
        b'G' => b'C',
        b'T' => b'A',
        x => x,
    }
}

/// Base `i` of a node read on the given strand.
fn node_base(seq: &[u8], reverse: bool, i: usize) -> u8 {
    if reverse {
        complement(seq[seq.len() - 1 - i])
    } else {
        seq[i].to_ascii_uppercase()
    }
}

/// Appends one GAF line for the alignment; false when it is unmapped or refers
/// to a node the graph does not have.
fn write_gaf(a: &Alignment, graph: &GBZ, out: &mut Vec<u8>) -> bool {
    if a.mappings.is_empty() {
        return false;
    }
    let (mut path, mut cs) = (Vec::<u8>::new(), Vec::<u8>::new());
    let (mut path_len, mut target, mut matches, mut block, mut run) = (0usize, 0usize, 0usize, 0usize, 0usize);
    let flush = |cs: &mut Vec<u8>, run: &mut usize| {
        if *run > 0 {
            cs.extend_from_slice(format!(":{run}").as_bytes());
            *run = 0;
        }
    };
    let mut read_pos = 0usize;
    for m in &a.mappings {
        let Some(seq) = graph.sequence(m.node) else { return false };
        path.push(if m.is_reverse { b'<' } else { b'>' });
        path.extend_from_slice(m.node.to_string().as_bytes());
        path_len += seq.len();
        let mut off = m.offset;
        for e in &m.edits {
            if off + e.from_len > seq.len() || read_pos + e.to_len > a.sequence.len() {
                return false;
            }
            if e.from_len == e.to_len && e.sequence.is_empty() {
                run += e.from_len;
                matches += e.from_len;
            } else if e.from_len == e.to_len {
                for k in 0..e.from_len {
                    let (r, q) = (node_base(seq, m.is_reverse, off + k), a.sequence[read_pos + k].to_ascii_uppercase());
                    if r == q {
                        run += 1;
                        matches += 1;
                    } else {
                        flush(&mut cs, &mut run);
                        cs.extend_from_slice(&[b'*', r, q]);
                    }
                }
            } else {
                // An indel, or a substitution of unequal lengths: delete the node
                // bases, then insert the read's.
                flush(&mut cs, &mut run);
                if e.from_len > 0 {
                    cs.push(b'-');
                    cs.extend((0..e.from_len).map(|k| node_base(seq, m.is_reverse, off + k)));
                }
                if e.to_len > 0 {
                    cs.push(b'+');
                    cs.extend(a.sequence[read_pos..read_pos + e.to_len].iter().map(|b| b.to_ascii_uppercase()));
                }
            }
            off += e.from_len;
            target += e.from_len;
            read_pos += e.to_len;
            block += e.from_len.max(e.to_len);
        }
    }
    flush(&mut cs, &mut run);
    if read_pos != a.sequence.len() {
        return false;
    }
    let start = a.mappings[0].offset;
    out.extend_from_slice(a.name);
    out.extend_from_slice(format!("\t{}\t0\t{}\t+\t", a.sequence.len(), a.sequence.len()).as_bytes());
    out.extend_from_slice(&path);
    out.extend_from_slice(
        format!("\t{path_len}\t{start}\t{}\t{matches}\t{block}\t{}\tAS:i:{}", start + target, a.mapq.min(254), a.score).as_bytes(),
    );
    if a.quality.len() == a.sequence.len() && !a.quality.is_empty() {
        out.extend_from_slice(b"\tbq:Z:");
        out.extend(a.quality.iter().map(|q| q.min(&93) + 33));
    }
    out.extend_from_slice(b"\tcs:Z:");
    out.extend_from_slice(&cs);
    if let Some(n) = a.next {
        out.extend_from_slice(b"\tfn:Z:");
        out.extend_from_slice(n);
    } else if let Some(p) = a.prev {
        out.extend_from_slice(b"\tfp:Z:");
        out.extend_from_slice(p);
    }
    out.push(b'\n');
    true
}

fn main() {
    if let Err(e) = run() {
        eprintln!("error: {e}");
        std::process::exit(1);
    }
}

fn run() -> Result<(), String> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let (mut gbz_path, mut nodes, mut gam_path) = (None, None, None);
    let mut it = args.iter();
    while let Some(a) = it.next() {
        match a.as_str() {
            "--gbz" => gbz_path = it.next().cloned(),
            "--nodes" => {
                let v = it.next().ok_or("--nodes MIN-MAX")?;
                let (lo, hi) = v.split_once('-').ok_or("--nodes MIN-MAX")?;
                nodes = Some((lo.parse::<usize>().map_err(|_| "bad --nodes")?, hi.parse::<usize>().map_err(|_| "bad --nodes")?));
            }
            other => gam_path = Some(other.to_string()),
        }
    }
    let (Some(gbz_path), Some(gam_path)) = (gbz_path, gam_path) else {
        return Err("usage: gam2gaf --gbz graph.gbz [--nodes MIN-MAX] reads.gam > reads.gaf".into());
    };
    let graph: GBZ = serialize::load_from(&gbz_path).map_err(|e| format!("cannot load {gbz_path}: {e}"))?;
    eprintln!("graph loaded");
    let mut reader = GamReader::new(File::open(&gam_path).map_err(|e| format!("{gam_path}: {e}"))?);
    let stdout = io::stdout();
    let mut out = BufWriter::with_capacity(1 << 22, stdout.lock());
    out.write_all(b"@HD\tVN:Z:1.0\n").map_err(|e| e.to_string())?;
    let (mut buf, mut line) = (Vec::new(), Vec::new());
    let (mut total, mut written, mut skipped) = (0u64, 0u64, 0u64);
    while reader.next_message(&mut buf).map_err(|e| e.to_string())? {
        total += 1;
        let Some(a) = parse_alignment(&buf) else {
            skipped += 1;
            continue;
        };
        if a.secondary {
            continue;
        }
        if let (Some((lo, hi)), Some(m)) = (nodes, a.mappings.first()) {
            if m.node < lo || m.node > hi {
                continue;
            }
        }
        line.clear();
        if write_gaf(&a, &graph, &mut line) {
            out.write_all(&line).map_err(|e| e.to_string())?;
            written += 1;
        } else if !a.mappings.is_empty() {
            skipped += 1;
        }
    }
    out.flush().map_err(|e| e.to_string())?;
    eprintln!("{total} alignments read, {written} written, {skipped} skipped as malformed");
    Ok(())
}
