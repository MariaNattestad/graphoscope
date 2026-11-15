//! graphoscope-index: build the node-keyed track databases Graphoscope reads by
//! HTTP range request, so a browser can lay a whole-genome sample over the
//! pangenome from static file hosting, with no server code.
//!
//!   graphoscope-index coverage -o SAMPLE.cov.db   [--sample NAME] reads.gaf[.gz] ...
//!   graphoscope-index calls    -o SAMPLE.calls.db [--sample NAME] calls.tsv ...
//!
//! `coverage` adds up, for every graph node, how many reads cover it and, for
//! every edge, how many reads step across it, each split by mapping quality
//! (below 5, and 5 or more). It needs only the GAF: no graph. `calls` files a
//! caller's graph-coordinate table (pgcall's `*.calls.tsv`) by the node each
//! call starts on, keeping every line exactly as written.
//!
//! Both commands add to an existing output, so a genome can be indexed one
//! chromosome's file at a time. Inputs must not repeat: a file given twice is
//! counted twice.

#[path = "../trackdb.rs"]
mod trackdb;

use flate2::read::MultiGzDecoder;
use std::collections::{BTreeMap, HashMap};
use std::fs::File;
use std::io::{BufRead, BufReader, Read};
use trackdb::{CovBlock, NodeCov, CALL_SHIFT, COV_SHIFT, LOW_MAPQ};

fn open_text(path: &str) -> Result<Box<dyn BufRead>, String> {
    let file = File::open(path).map_err(|e| format!("{}: {}", path, e))?;
    let reader: Box<dyn Read> = if path.ends_with(".gz") { Box::new(MultiGzDecoder::new(file)) } else { Box::new(file) };
    Ok(Box::new(BufReader::with_capacity(1 << 20, reader)))
}

/// `>12<34` → handles (`node * 2 + is_reverse`).
fn parse_walk(text: &str, out: &mut Vec<u64>) -> bool {
    out.clear();
    let bytes = text.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        let rev = match bytes[i] {
            b'>' => 0,
            b'<' => 1,
            _ => return false,
        };
        i += 1;
        let start = i;
        let mut node = 0u64;
        while i < bytes.len() && bytes[i].is_ascii_digit() {
            node = node * 10 + (bytes[i] - b'0') as u64;
            i += 1;
        }
        if i == start {
            return false;
        }
        out.push(node * 2 + rev);
    }
    !out.is_empty()
}

fn bump_meta(conn: &rusqlite::Connection, key: &str, add: u64) -> Result<(), String> {
    let old: u64 = trackdb::get_meta(conn, key)?.and_then(|v| v.parse().ok()).unwrap_or(0);
    trackdb::set_meta(conn, key, &(old + add).to_string())
}

fn coverage(out: &str, sample: Option<&str>, inputs: &[String]) -> Result<(), String> {
    let conn = trackdb::create(out, "coverage")?;
    trackdb::set_meta(&conn, "low_mapq", &LOW_MAPQ.to_string())?;
    if let Some(s) = sample {
        trackdb::set_meta(&conn, "sample", s)?;
    }
    for input in inputs {
        let mut nodes: HashMap<u64, NodeCov> = HashMap::new();
        let mut edges: HashMap<(u64, u64), [u32; 2]> = HashMap::new();
        let (mut reads, mut low, mut bases, mut skipped) = (0u64, 0u64, 0u64, 0u64);
        let mut walk: Vec<u64> = Vec::new();
        let mut line = String::new();
        let mut reader = open_text(input)?;
        loop {
            line.clear();
            if reader.read_line(&mut line).map_err(|e| format!("{}: {}", input, e))? == 0 {
                break;
            }
            if line.starts_with('@') || line.starts_with('#') {
                continue;
            }
            let mut f = line.trim_end().split('\t');
            let (path, plen, start, end, mapq) = match (f.nth(5), f.next(), f.next(), f.next(), f.nth(2)) {
                (Some(p), Some(l), Some(s), Some(e), Some(q)) => (p, l, s, e, q),
                _ => {
                    skipped += 1;
                    continue;
                }
            };
            let (plen, start, end, mapq) =
                match (plen.parse::<u64>(), start.parse::<u64>(), end.parse::<u64>(), mapq.parse::<u32>()) {
                    (Ok(l), Ok(s), Ok(e), Ok(q)) if s <= e && e <= l => (l, s, e, if q == 255 { 0 } else { q }),
                    _ => {
                        skipped += 1;
                        continue;
                    }
                };
            if !parse_walk(path, &mut walk) {
                skipped += 1; // unaligned (`*`), or a path given by name
                continue;
            }
            let k = (mapq < LOW_MAPQ) as usize;
            reads += 1;
            low += k as u64;
            bases += end - start;
            let last = walk.len() - 1;
            for (i, &h) in walk.iter().enumerate() {
                let c = nodes.entry(h >> 1).or_default();
                c.reads[k] += 1;
                if i == 0 {
                    c.missed[k] += start;
                }
                if i == last {
                    c.missed[k] += plen - end;
                }
            }
            for w in walk.windows(2) {
                edges.entry(trackdb::canonical_edge(w[0], w[1])).or_default()[k] += 1;
            }
        }

        let mut blocks: BTreeMap<u64, CovBlock> = BTreeMap::new();
        for (node, c) in nodes {
            blocks.entry(node >> COV_SHIFT).or_default().nodes.insert(node, c);
        }
        for ((from, to), n) in edges {
            blocks.entry((from >> 1) >> COV_SHIFT).or_default().edges.insert((from, to), n);
        }
        conn.execute_batch("BEGIN").map_err(|e| e.to_string())?;
        let n_blocks = blocks.len();
        for (id, mut block) in blocks {
            if let Some(old) = trackdb::get_block(&conn, id)? {
                block.merge(&CovBlock::decode(&old)?);
            }
            trackdb::put_block(&conn, id, &block.encode()?)?;
        }
        bump_meta(&conn, "reads", reads)?;
        bump_meta(&conn, "reads_low_mapq", low)?;
        bump_meta(&conn, "aligned_bases", bases)?;
        conn.execute_batch("COMMIT").map_err(|e| e.to_string())?;
        eprintln!("{}: {} reads ({} below MAPQ {}), {} lines skipped, {} blocks", input, reads, low, LOW_MAPQ, skipped, n_blocks);
    }
    Ok(())
}

fn calls(out: &str, sample: Option<&str>, inputs: &[String]) -> Result<(), String> {
    let conn = trackdb::create(out, "calls")?;
    if let Some(s) = sample {
        trackdb::set_meta(&conn, "sample", s)?;
    }
    for input in inputs {
        // (node, offset, line) per block, so a block's lines come out in graph order.
        let mut blocks: BTreeMap<u64, Vec<(u64, u64, String)>> = BTreeMap::new();
        let (mut n, mut skipped) = (0u64, 0u64);
        for line in open_text(input)?.lines() {
            let line = line.map_err(|e| format!("{}: {}", input, e))?;
            if line.is_empty() {
                continue;
            }
            if line.starts_with('#') {
                trackdb::set_meta(&conn, "header", &line)?;
                continue;
            }
            let mut f = line.split('\t');
            let node = f.next().and_then(|v| v.parse::<u64>().ok());
            let offset = f.nth(1).and_then(|v| v.parse::<u64>().ok());
            match (node, offset) {
                (Some(node), Some(offset)) => {
                    blocks.entry(node >> CALL_SHIFT).or_default().push((node, offset, line));
                    n += 1;
                }
                _ => skipped += 1,
            }
        }
        conn.execute_batch("BEGIN").map_err(|e| e.to_string())?;
        let n_blocks = blocks.len();
        for (id, mut rows) in blocks {
            if let Some(old) = trackdb::get_block(&conn, id)? {
                for line in trackdb::decode_calls(&old)?.lines() {
                    let mut f = line.split('\t');
                    let node = f.next().and_then(|v| v.parse::<u64>().ok()).unwrap_or(0);
                    let offset = f.nth(1).and_then(|v| v.parse::<u64>().ok()).unwrap_or(0);
                    rows.push((node, offset, line.to_string()));
                }
            }
            rows.sort();
            rows.dedup();
            let mut text = String::new();
            for (_, _, line) in &rows {
                text.push_str(line);
                text.push('\n');
            }
            trackdb::put_block(&conn, id, &trackdb::encode_calls(&text)?)?;
        }
        bump_meta(&conn, "calls", n)?;
        conn.execute_batch("COMMIT").map_err(|e| e.to_string())?;
        eprintln!("{}: {} calls, {} lines skipped, {} blocks", input, n, skipped, n_blocks);
    }
    Ok(())
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let usage = "usage: graphoscope-index coverage -o OUT.cov.db [--sample NAME] reads.gaf[.gz] ...\n       graphoscope-index calls -o OUT.calls.db [--sample NAME] calls.tsv ...";
    let (mut out, mut sample, mut inputs) = (None, None, Vec::new());
    let mut i = 2;
    while i < args.len() {
        match args[i].as_str() {
            "-o" | "--out" => {
                out = args.get(i + 1).cloned();
                i += 1;
            }
            "--sample" => {
                sample = args.get(i + 1).cloned();
                i += 1;
            }
            other => inputs.push(other.to_string()),
        }
        i += 1;
    }
    let result = match (args.get(1).map(String::as_str), out) {
        (Some("coverage"), Some(out)) if !inputs.is_empty() => coverage(&out, sample.as_deref(), &inputs),
        (Some("calls"), Some(out)) if !inputs.is_empty() => calls(&out, sample.as_deref(), &inputs),
        _ => Err(usage.to_string()),
    };
    if let Err(e) = result {
        eprintln!("{}", e);
        std::process::exit(1);
    }
}
