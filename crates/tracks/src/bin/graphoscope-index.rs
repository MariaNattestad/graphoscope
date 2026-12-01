//! graphoscope-index: build the node-keyed track databases Graphoscope reads by
//! HTTP range request, so a browser can lay a whole-genome sample over the
//! pangenome from static file hosting, with no server code.
//!
//!   graphoscope-index coverage -o SAMPLE.cov.db   [--sample NAME] reads.gaf[.gz] ...
//!   graphoscope-index calls    -o SAMPLE.calls.db [--sample NAME] calls.tsv ...
//!
//! `coverage` adds up, for every graph node, how many reads cover it and, for
//! every edge, how many reads step across it, each split by mapping quality
//! (below 5, and 5 or more; MAPQ 255, "not available", counts as 5 or more,
//! since it says nothing about the placement being a guess). It needs only the
//! GAF: no graph.
//!
//! Depth, as stored: a node's `reads` counts each read once however many times
//! its walk visits the node (`>5>6>5` is one read on node 5), as reads mode does
//! (`src/lib/reads/model.ts`). Its `missed` adds the bases a read leaves
//! uncovered at the clipped start of its first node and end of its last; a node
//! a read visits more than once counts as fully covered by it. So the mean
//! depth the viewer draws, `(reads * length - missed) / length`, is the number
//! of reads covering a base of the node, averaged along it, with a read counted
//! once per base. Bases a read deletes inside a node it passes through count as
//! covered. Edges count every crossing, so a read going round a loop twice adds
//! two. `calls` files a
//! caller's graph-coordinate table (`*.calls.tsv`, node and offset per site) by the node each
//! call starts on, keeping every line exactly as written.
//!
//!   graphoscope-index compact  FILE.gaf.db ...
//!   graphoscope-index split    -o wide.gaf sorted.gaf[.gz] > main.gaf
//!
//! `split` prepares a sorted GAF for `gaf2db`: it sets apart the few reads whose
//! walk spans a wide range of node IDs (a read split between two far-apart
//! places), writing them to `-o` and everything else to standard output.
//! `gaf2db` stores reads in blocks of consecutive lines and finds a window's
//! reads by each block's node range, and the lookup decodes every read of every
//! candidate block. One wide read makes its whole block a candidate for every
//! window between its two ends: a thousand reads fetched and decoded for
//! nothing, with their node records. In a database of their own the wide reads
//! are a megabyte or two that a browser fetches once and keeps.
//!
//! `compact` finishes a `gaf2db` database for reading by range request. The
//! block index is sorted by each block's first node, and the lookup asks for
//! blocks that start before a window's end and end after its start: only the
//! first half can use the order, so it walks the index from the beginning, which
//! on a whole-genome file is megabytes. Nearly every block covers a short range
//! of nodes, though, so `compact` lists the few that do not (more than
//! LONG_BLOCK_SPAN handles) in a `LongBlocks` table and tags the threshold; the
//! lookup then enters the index one threshold before the window and adds the
//! listed blocks that reach it. Last, `VACUUM` puts each table's pages side by
//! side.
//!
//! `coverage` and `calls` add to an existing output, so a genome can be indexed one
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

/// Adds one read's node coverage: once per node however often the walk visits
/// it, with `missed` the bases left uncovered at the walk's clipped ends
/// (`head` bases before the alignment starts on the first node, `tail` after it
/// ends on the last). A node the read visits more than once counts as fully
/// covered by it. `visits` is scratch, reused across reads.
fn add_read_to_nodes(
    nodes: &mut HashMap<u64, NodeCov>,
    walk: &[u64],
    k: usize,
    head: u64,
    tail: u64,
    visits: &mut HashMap<u64, u32>,
) {
    visits.clear();
    for &h in walk {
        *visits.entry(h >> 1).or_insert(0) += 1;
    }
    for &node in visits.keys() {
        nodes.entry(node).or_default().reads[k] += 1;
    }
    let (first, last) = (walk[0] >> 1, walk[walk.len() - 1] >> 1);
    if visits[&first] == 1 {
        nodes.get_mut(&first).unwrap().missed[k] += head;
    }
    if visits[&last] == 1 {
        nodes.get_mut(&last).unwrap().missed[k] += tail;
    }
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
        let mut visits: HashMap<u64, u32> = HashMap::new();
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
                    // 255 is "not available", not "low": it is not counted
                    // with the guesses below LOW_MAPQ.
                    (Ok(l), Ok(s), Ok(e), Ok(q)) if s <= e && e <= l => (l, s, e, q),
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
            add_read_to_nodes(&mut nodes, &walk, k, start, plen - end, &mut visits);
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

/// A walk spanning more node IDs than this is set apart by `split`. Short reads
/// cross a few dozen nodes, numbered close together; 5,000 leaves room for long
/// reads and for the odd run of far-numbered alleles.
const WIDE_SPAN: u64 = 5_000;

fn split(input: &str, wide_path: &str) -> Result<(), String> {
    use std::io::Write;
    let stdout = std::io::stdout();
    let mut out = std::io::BufWriter::with_capacity(1 << 20, stdout.lock());
    let wide_file = File::create(wide_path).map_err(|e| format!("{}: {}", wide_path, e))?;
    let mut wide = std::io::BufWriter::new(wide_file);
    let mut walk: Vec<u64> = Vec::new();
    let (mut n, mut n_wide, mut line) = (0u64, 0u64, String::new());
    let mut reader = open_text(input)?;
    loop {
        line.clear();
        if reader.read_line(&mut line).map_err(|e| format!("{}: {}", input, e))? == 0 {
            break;
        }
        // Header lines go to both files.
        if line.starts_with('@') {
            out.write_all(line.as_bytes()).map_err(|e| e.to_string())?;
            wide.write_all(line.as_bytes()).map_err(|e| e.to_string())?;
            continue;
        }
        n += 1;
        let is_wide = match line.split('\t').nth(5) {
            Some(p) if parse_walk(p, &mut walk) => {
                let lo = walk.iter().map(|h| h >> 1).min().unwrap_or(0);
                let hi = walk.iter().map(|h| h >> 1).max().unwrap_or(0);
                hi - lo > WIDE_SPAN
            }
            _ => false,
        };
        if is_wide {
            n_wide += 1;
            wide.write_all(line.as_bytes()).map_err(|e| e.to_string())?;
        } else {
            out.write_all(line.as_bytes()).map_err(|e| e.to_string())?;
        }
    }
    out.flush().map_err(|e| e.to_string())?;
    wide.flush().map_err(|e| e.to_string())?;
    eprintln!("{}: {} reads, {} wide reads set apart in {}", input, n, n_wide, wide_path);
    Ok(())
}

/// A block of reads whose handles span more than this is listed in `LongBlocks`.
/// In a sorted, split 40x short-read file a block spans about 500 handles and
/// one block in a thousand passes this.
const LONG_BLOCK_SPAN: u64 = 20_000;

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let usage = "usage: graphoscope-index coverage -o OUT.cov.db [--sample NAME] reads.gaf[.gz] ...\n       graphoscope-index calls -o OUT.calls.db [--sample NAME] calls.tsv ...\n       graphoscope-index compact FILE.gaf.db ...\n       graphoscope-index split -o wide.gaf sorted.gaf[.gz] > main.gaf";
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
    if args.get(1).map(String::as_str) == Some("split") && inputs.len() == 1 && out.is_some() {
        if let Err(e) = split(&inputs[0], out.as_deref().unwrap()) {
            eprintln!("{}", e);
            std::process::exit(1);
        }
        return;
    }
    if args.get(1).map(String::as_str) == Some("compact") && !inputs.is_empty() {
        for path in &inputs {
            let done = rusqlite::Connection::open(path).and_then(|c| {
                c.execute_batch(&format!(
                    "BEGIN;
                    DROP TABLE IF EXISTS LongBlocks;
                    CREATE TABLE LongBlocks (id INTEGER PRIMARY KEY, min_handle INTEGER NOT NULL, max_handle INTEGER NOT NULL);
                    INSERT INTO LongBlocks SELECT id, min_handle, max_handle FROM Alignments
                        WHERE max_handle - min_handle > {span};
                    INSERT OR REPLACE INTO Tags(key, value) VALUES ('graphoscope_long_block_span', '{span}');
                    COMMIT;
                    VACUUM;",
                    span = LONG_BLOCK_SPAN
                ))
            });
            if let Err(e) = done {
                eprintln!("{}: {}", path, e);
                std::process::exit(1);
            }
            eprintln!("{}: compacted", path);
        }
        return;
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

#[cfg(test)]
mod tests {
    use super::*;

    fn cover(walk: &str, head: u64, tail: u64) -> HashMap<u64, NodeCov> {
        let mut w = Vec::new();
        assert!(parse_walk(walk, &mut w));
        let mut nodes = HashMap::new();
        add_read_to_nodes(&mut nodes, &w, 0, head, tail, &mut HashMap::new());
        nodes
    }

    #[test]
    fn a_read_counts_once_per_node() {
        let n = cover(">5>6>5", 3, 4);
        assert_eq!(n[&5].reads, [1, 0]);
        assert_eq!(n[&6].reads, [1, 0]);
        // Node 5 is both the first and the last node: covered by the read's
        // other visit, so nothing is missed on it.
        assert_eq!(n[&5].missed, [0, 0]);
    }

    #[test]
    fn clipped_ends_are_missed_on_single_visits() {
        let n = cover(">1<2>3", 3, 4);
        assert_eq!(n[&1].missed[0], 3);
        assert_eq!(n[&2].missed[0], 0);
        assert_eq!(n[&3].missed[0], 4);
        let one = cover(">7", 2, 5);
        assert_eq!((one[&7].reads[0], one[&7].missed[0]), (1, 7));
    }
}
