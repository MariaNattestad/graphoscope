//! calls2vcf: rewrite graph-coordinate variant calls (the prototype caller's
//! table, one site per line, by node and offset) as a VCF in the graph
//! reference's coordinates, the format vg writes (`vg call`, `vg deconstruct`).
//!
//!   calls2vcf --db graph.gbz.db [--reference GRCh38] [--sample NAME]
//!             [--contig chr20 ...] -o out.vcf calls.tsv[.gz] | calls.db ...
//!
//! Input lines: `start_node start_strand start_offset end_node end_strand
//! end_offset allele1 allele2 GQ QUAL DP`, each allele spelled over the site
//! from its first base to its last, both included. A `.calls.db` (built by
//! `graphoscope-index calls`) is read back whole.
//!
//! Every reference path of the graph is walked once, which gives each node on it
//! a reference position and gives the reference sequence. A site whose two ends
//! are on the same reference path becomes one record:
//!  - from the last base of one node to the first base of another (a site
//!    between two graph nodes, as vg reports them): `ID` is `>start>end` and
//!    `AT` the reference walk between them, written as vg does: the two flanking
//!    bases left out, padded with the first when an allele would be empty;
//!  - anything else (a change inside a node): an ordinary VCF record, trimmed to
//!    the bases that differ and left-anchored, with no `ID`.
//!
//! The sample's genotype is unphased (`0/1`, `1/1`, `1/2`); calls of the
//! reference on both copies are left out. A site with an end off the reference
//! (inside an insertion) is counted and left out: it needs gRef `_alt` contigs,
//! which come from vg's gRef paths for the graph, and this tool does not make
//! those.

#[path = "../trackdb.rs"]
#[allow(dead_code)]
mod trackdb;

use flate2::read::MultiGzDecoder;
use gbz::ENDMARKER;
use gbz_base::{GBZBase, GraphInterface};
use std::collections::{HashMap, HashSet};
use std::fs::File;
use std::io::{BufWriter, Read, Write};

struct Call {
    start: (u64, bool, u64),
    end: (u64, bool, u64),
    alleles: [String; 2],
    gq: String,
    qual: String,
    dp: String,
}

/// Where a reference path visits a node: path position of the node's first
/// base (as visited), its length, and whether it is visited in reverse.
#[derive(Clone, Copy)]
struct Visit {
    pos: usize,
    len: usize,
    rev: bool,
}

fn read_calls(path: &str, out: &mut Vec<Call>, bad: &mut u64) -> Result<(), String> {
    let mut text = String::new();
    if path.ends_with(".db") {
        let conn = trackdb::open(path, "calls")?;
        let mut stmt = conn.prepare("SELECT data FROM Blocks ORDER BY id").map_err(|e| e.to_string())?;
        let mut rows = stmt.query([]).map_err(|e| e.to_string())?;
        while let Some(row) = rows.next().map_err(|e| e.to_string())? {
            let data: Vec<u8> = row.get(0).map_err(|e| e.to_string())?;
            text.push_str(&trackdb::decode_calls(&data)?);
        }
    } else {
        let file = File::open(path).map_err(|e| format!("{}: {}", path, e))?;
        let mut reader: Box<dyn Read> =
            if path.ends_with(".gz") { Box::new(MultiGzDecoder::new(file)) } else { Box::new(file) };
        reader.read_to_string(&mut text).map_err(|e| format!("{}: {}", path, e))?;
    }
    for line in text.lines() {
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let f: Vec<&str> = line.split('\t').collect();
        let num = |i: usize| f.get(i).and_then(|v| v.parse::<u64>().ok());
        let rev = |i: usize| f.get(i).map(|v| *v == "-");
        match (num(0), rev(1), num(2), num(3), rev(4), num(5), f.get(6), f.get(7)) {
            (Some(a), Some(ar), Some(ao), Some(b), Some(br), Some(bo), Some(x), Some(y)) => out.push(Call {
                start: (a, ar, ao),
                end: (b, br, bo),
                alleles: [x.to_ascii_uppercase(), y.to_ascii_uppercase()],
                gq: f.get(8).unwrap_or(&".").to_string(),
                qual: f.get(9).unwrap_or(&".").to_string(),
                dp: f.get(10).unwrap_or(&".").to_string(),
            }),
            _ => *bad += 1,
        }
    }
    Ok(())
}

fn revcomp(s: &str) -> String {
    s.bytes()
        .rev()
        .map(|b| match b {
            b'A' => 'T',
            b'C' => 'G',
            b'G' => 'C',
            b'T' => 'A',
            _ => 'N',
        })
        .collect()
}

#[derive(Default)]
struct Stats {
    written: u64,
    with_id: u64,
    hom_ref: u64,
    off_reference: u64,
    other_contig: u64,
    inconsistent: u64,
}

fn main() {
    if let Err(e) = run() {
        eprintln!("{}", e);
        std::process::exit(1);
    }
}

fn run() -> Result<(), String> {
    let args: Vec<String> = std::env::args().collect();
    let usage = "usage: calls2vcf --db graph.gbz.db [--reference GRCh38] [--sample NAME] [--contig NAME ...] -o out.vcf calls.tsv[.gz]|calls.db ...";
    let (mut db, mut reference, mut sample, mut out) = (None, "GRCh38".to_string(), "SAMPLE".to_string(), None);
    let (mut contigs, mut inputs) = (Vec::<String>::new(), Vec::<String>::new());
    let mut i = 1;
    while i < args.len() {
        let next = || args.get(i + 1).cloned().ok_or_else(|| usage.to_string());
        match args[i].as_str() {
            "--db" => db = Some(next()?),
            "--reference" => reference = next()?,
            "--sample" => sample = next()?,
            "--contig" => contigs.push(next()?),
            "-o" | "--out" => out = Some(next()?),
            other => {
                inputs.push(other.to_string());
                i += 1;
                continue;
            }
        }
        i += 2;
    }
    let (db, out) = match (db, out) {
        (Some(d), Some(o)) if !inputs.is_empty() => (d, o),
        _ => return Err(usage.to_string()),
    };

    let mut calls = Vec::new();
    let mut bad = 0;
    for input in &inputs {
        read_calls(input, &mut calls, &mut bad)?;
    }
    eprintln!("{} calls read ({} lines skipped)", calls.len(), bad);
    let needed: HashSet<u64> = calls.iter().flat_map(|c| [c.start.0, c.end.0]).collect();

    let base = GBZBase::open(&db)?;
    let mut graph = GraphInterface::new(&base)?;
    let mut paths = graph.paths_for_sample(&reference)?;
    paths.retain(|p| contigs.is_empty() || contigs.contains(&p.name.contig));
    if paths.is_empty() {
        return Err(format!("{}: no {} paths{}", db, reference, if contigs.is_empty() { "" } else { " for those contigs" }));
    }

    let mut stats = Stats::default();
    let mut placed: HashSet<usize> = HashSet::new();
    let mut lines: Vec<(usize, usize, String)> = Vec::new();
    let mut header_contigs = Vec::new();
    for (ci, path) in paths.iter().enumerate() {
        let contig = path.name.contig.clone();
        // A path that is a slice of its contig starts at its fragment offset.
        let offset = path.name.fragment;
        // Walk the path: its sequence, and where it visits the nodes the calls name.
        let mut seq: Vec<u8> = Vec::new();
        let mut walk: Vec<usize> = Vec::new();
        // Path position of each visited node's first base, in walk order.
        let mut starts: Vec<usize> = Vec::new();
        let mut visits: HashMap<u64, Visit> = HashMap::new();
        let mut pos = path.fw_start;
        while pos.node != ENDMARKER {
            let record = graph.get_record(pos.node)?.ok_or_else(|| format!("missing node handle {}", pos.node))?;
            let id = record.id() as u64;
            if needed.contains(&id) {
                visits.insert(
                    id,
                    Visit { pos: seq.len(), len: record.sequence_len(), rev: pos.node % 2 == 1 },
                );
            }
            walk.push(pos.node);
            starts.push(seq.len());
            seq.extend_from_slice(record.sequence());
            match record.to_gbwt_record().lf(pos.offset) {
                Some(next) => pos = next,
                None => break,
            }
        }
        eprintln!("{}: {} bp, {} nodes", contig, seq.len(), walk.len());
        header_contigs.push(if offset == 0 {
            format!("##contig=<ID={},length={}>", contig, seq.len())
        } else {
            format!("##contig=<ID={}>", contig)
        });

        // A base of a call on this path: (path position, reversed relative to the path).
        let at = |(node, rev, off): (u64, bool, u64)| -> Option<(usize, bool)> {
            let v = visits.get(&node)?;
            let off = off as usize;
            if off >= v.len {
                return None;
            }
            let fwd = if rev { v.len - 1 - off } else { off };
            Some(if v.rev { (v.pos + v.len - 1 - fwd, !rev) } else { (v.pos + fwd, rev) })
        };
        for (k, c) in calls.iter().enumerate() {
            if placed.contains(&k) || !visits.contains_key(&c.start.0) {
                continue;
            }
            let (Some((a, arev)), Some((b, brev))) = (at(c.start), at(c.end)) else {
                continue; // the other end is elsewhere: counted below if never placed
            };
            placed.insert(k);
            let flipped = arev;
            let (lo, hi) = if flipped { (b, a) } else { (a, b) };
            if arev != brev || lo > hi || hi - lo > 1_000_000 {
                stats.inconsistent += 1;
                continue;
            }
            let reference_seq = String::from_utf8_lossy(&seq[lo..=hi]).to_ascii_uppercase();
            let alleles: Vec<String> =
                c.alleles.iter().map(|x| if flipped { revcomp(x) } else { x.clone() }).collect();
            if alleles.iter().all(|x| *x == reference_seq) {
                stats.hom_ref += 1;
                continue;
            }
            // Between two nodes, as vg reports a site: the last base of one, the first of the next.
            let node_at = |p: usize| starts.partition_point(|&s| s <= p) - 1;
            let end_of = |i: usize| starts.get(i + 1).copied().unwrap_or(seq.len());
            let (li, hi_i) = (node_at(lo), node_at(hi));
            let between = li < hi_i && lo == end_of(li) - 1 && hi == starts[hi_i];
            let all: Vec<&String> = std::iter::once(&reference_seq).chain(alleles.iter()).collect();
            let (pos1, id, info, trimmed): (usize, String, String, Vec<String>) = if between
                && all.iter().all(|x| x.len() >= 2 && x.as_bytes()[0] == reference_seq.as_bytes()[0])
            {
                let step = |h: usize| format!("{}{}", if h % 2 == 1 { '<' } else { '>' }, h / 2);
                let ref_walk: String = walk[li..=hi_i].iter().map(|h| step(*h)).collect();
                let inner: Vec<String> = all.iter().map(|x| x[1..x.len() - 1].to_string()).collect();
                let padded = inner.iter().any(|x| x.is_empty());
                (
                    if padded { lo + 1 } else { lo + 2 },
                    format!("{}{}", step(walk[li]), step(walk[hi_i])),
                    ref_walk,
                    if padded { all.iter().map(|x| x[..x.len() - 1].to_string()).collect() } else { inner },
                )
            } else {
                // An ordinary record: trim the bases every allele shares, keeping one.
                let mut v: Vec<String> = all.iter().map(|x| x.to_string()).collect();
                while v.iter().all(|x| x.len() > 1) && v.iter().map(|x| x.as_bytes()[x.len() - 1]).collect::<HashSet<_>>().len() == 1 {
                    v.iter_mut().for_each(|x| {
                        x.pop();
                    });
                }
                let mut start = lo;
                while v.iter().all(|x| x.len() > 1) && v.iter().map(|x| x.as_bytes()[0]).collect::<HashSet<_>>().len() == 1 {
                    v.iter_mut().for_each(|x| {
                        x.remove(0);
                    });
                    start += 1;
                }
                (start + 1, ".".to_string(), ".".to_string(), v)
            };
            // Alleles as in the file: REF, then each called allele that differs from it.
            let mut alts: Vec<String> = Vec::new();
            let mut gt = Vec::new();
            for x in &trimmed[1..] {
                if *x == trimmed[0] {
                    gt.push(0);
                } else {
                    let i = alts.iter().position(|a| a == x).unwrap_or_else(|| {
                        alts.push(x.clone());
                        alts.len() - 1
                    });
                    gt.push(i + 1);
                }
            }
            if alts.is_empty() {
                stats.hom_ref += 1;
                continue;
            }
            // Two alleles for the same site may trim the same way: keep the record valid.
            if trimmed[0].is_empty() || alts.iter().any(|a| a.is_empty()) {
                stats.inconsistent += 1;
                continue;
            }
            gt.sort();
            if id != "." {
                stats.with_id += 1;
            }
            stats.written += 1;
            // AT: the reference walk; an allele's own walk is not looked up (".").
            let info = if id == "." { ".".to_string() } else { format!("AT={}{}", info, ",.".repeat(alts.len())) };
            let pos1 = pos1 + offset;
            lines.push((
                ci,
                pos1,
                format!(
                    "{}\t{}\t{}\t{}\t{}\t{}\tPASS\t{}\tGT:GQ:DP\t{}/{}:{}:{}",
                    contig,
                    pos1,
                    id,
                    trimmed[0],
                    alts.join(","),
                    c.qual,
                    info,
                    gt[0],
                    gt[1],
                    c.gq,
                    c.dp
                ),
            ));
        }
    }
    for (k, c) in calls.iter().enumerate() {
        if !placed.contains(&k) {
            // Not both ends on one reference path (of those walked).
            if contigs.is_empty() {
                stats.off_reference += 1;
            } else {
                let _ = c;
                stats.other_contig += 1;
            }
        }
    }

    lines.sort_by(|a, b| (a.0, a.1).cmp(&(b.0, b.1)));
    let file = File::create(&out).map_err(|e| format!("{}: {}", out, e))?;
    let mut w = BufWriter::new(file);
    let mut header = vec![
        "##fileformat=VCFv4.2".to_string(),
        format!("##source=calls2vcf (Graphoscope): graph-coordinate calls rewritten on {} reference paths", reference),
    ];
    header.extend(header_contigs);
    header.push("##FILTER=<ID=PASS,Description=\"All filters passed\">".to_string());
    header.push("##INFO=<ID=AT,Number=R,Type=String,Description=\"Allele Traversal as path in graph\">".to_string());
    header.push("##FORMAT=<ID=GT,Number=1,Type=String,Description=\"Genotype\">".to_string());
    header.push("##FORMAT=<ID=GQ,Number=1,Type=Integer,Description=\"Genotype quality\">".to_string());
    header.push("##FORMAT=<ID=DP,Number=1,Type=Integer,Description=\"Read depth\">".to_string());
    header.push(format!("#CHROM\tPOS\tID\tREF\tALT\tQUAL\tFILTER\tINFO\tFORMAT\t{}", sample));
    for h in header {
        writeln!(w, "{}", h).map_err(|e| e.to_string())?;
    }
    for (_, _, line) in &lines {
        writeln!(w, "{}", line).map_err(|e| e.to_string())?;
    }
    w.flush().map_err(|e| e.to_string())?;
    eprintln!(
        "{} records written ({} between two nodes, with ID and AT); left out: {} reference on both copies, {} with an end off the reference, {} on other contigs, {} inconsistent with the graph",
        stats.written, stats.with_id, stats.hom_ref, stats.off_reference, stats.other_contig, stats.inconsistent
    );
    Ok(())
}
