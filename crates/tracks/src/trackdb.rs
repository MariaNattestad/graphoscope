//! Graphoscope's track databases: a sample's read coverage (`.cov.db`) and its
//! variant calls (`.calls.db`), each keyed by graph node so a locus query reads
//! only the blocks its nodes fall in.
//!
//! Both are SQLite files with the same two tables:
//!
//!   Meta(key TEXT PRIMARY KEY, value TEXT)
//!   Blocks(id INTEGER PRIMARY KEY, data BLOB)      -- zstd-compressed
//!
//! A block holds everything for `2^shift` consecutive node IDs (`id = node >>
//! shift`). Minigraph-Cactus numbers nodes along each chromosome, so the nodes of
//! a window are a few runs of consecutive IDs and its blocks sit next to each
//! other in the file: a handful of HTTP range requests fetch them.
//!
//! This file is compiled into both the native index builder (`crates/tracks`)
//! and the wasm locus query (`crates/reduce`), so the two cannot drift apart.

use rusqlite::{params, Connection, OpenFlags};
use std::collections::BTreeMap;

pub const VERSION: &str = "1";
/// Nodes per coverage block: 4096.
pub const COV_SHIFT: u32 = 12;
/// Nodes per calls block: 16384 (calls are far sparser than nodes).
pub const CALL_SHIFT: u32 = 14;
/// Reads below this mapping quality are counted apart: their placement is a
/// guess between equally good places, as in a segmental duplication.
pub const LOW_MAPQ: u32 = 5;

/// Coverage of one node, for reads at or above `LOW_MAPQ` (index 0) and below
/// it (index 1).
///
/// `reads` counts the reads with an aligned base on the node, and `missed` adds
/// up the node's bases each of them left uncovered (a read starting or ending
/// part-way along). Aligned bases are then `reads * length - missed`, so the
/// builder never needs the node's length, and the viewer, which has it, gets the
/// exact mean depth.
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct NodeCov {
    pub reads: [u32; 2],
    pub missed: [u64; 2],
}

/// An edge is stored once, as the smaller of its two readings (`a→b` is also
/// `b'→a'`). Handles are `node * 2 + is_reverse`.
pub fn canonical_edge(from: u64, to: u64) -> (u64, u64) {
    let other = (to ^ 1, from ^ 1);
    if other < (from, to) {
        other
    } else {
        (from, to)
    }
}

#[derive(Debug, Default, Clone, PartialEq)]
pub struct CovBlock {
    pub nodes: BTreeMap<u64, NodeCov>,
    /// Canonical (from, to) handles → reads stepping straight across, by MAPQ class.
    pub edges: BTreeMap<(u64, u64), [u32; 2]>,
}

fn put_varint(out: &mut Vec<u8>, mut v: u64) {
    while v >= 0x80 {
        out.push((v as u8) | 0x80);
        v >>= 7;
    }
    out.push(v as u8);
}

fn get_varint(buf: &[u8], pos: &mut usize) -> Result<u64, String> {
    let (mut v, mut shift) = (0u64, 0);
    loop {
        let b = *buf.get(*pos).ok_or("truncated block")?;
        *pos += 1;
        v |= ((b & 0x7f) as u64) << shift;
        if b < 0x80 {
            return Ok(v);
        }
        shift += 7;
        if shift > 63 {
            return Err("bad varint".into());
        }
    }
}

fn zigzag(v: i64) -> u64 {
    ((v << 1) ^ (v >> 63)) as u64
}
fn unzigzag(v: u64) -> i64 {
    ((v >> 1) as i64) ^ -((v & 1) as i64)
}

fn compress(raw: &[u8]) -> Result<Vec<u8>, String> {
    zstd::bulk::compress(raw, 9).map_err(|e| e.to_string())
}
fn decompress(data: &[u8]) -> Result<Vec<u8>, String> {
    zstd::stream::decode_all(data).map_err(|e| e.to_string())
}

impl CovBlock {
    pub fn is_empty(&self) -> bool {
        self.nodes.is_empty() && self.edges.is_empty()
    }

    pub fn merge(&mut self, other: &CovBlock) {
        for (node, c) in &other.nodes {
            let e = self.nodes.entry(*node).or_default();
            for k in 0..2 {
                e.reads[k] += c.reads[k];
                e.missed[k] += c.missed[k];
            }
        }
        for (edge, n) in &other.edges {
            let e = self.edges.entry(*edge).or_default();
            e[0] += n[0];
            e[1] += n[1];
        }
    }

    pub fn encode(&self) -> Result<Vec<u8>, String> {
        let mut raw = Vec::new();
        put_varint(&mut raw, self.nodes.len() as u64);
        let mut prev = 0u64;
        for (node, c) in &self.nodes {
            put_varint(&mut raw, node - prev);
            prev = *node;
            for k in 0..2 {
                put_varint(&mut raw, c.reads[k] as u64);
                put_varint(&mut raw, c.missed[k]);
            }
        }
        put_varint(&mut raw, self.edges.len() as u64);
        let mut prev = 0u64;
        for ((from, to), n) in &self.edges {
            put_varint(&mut raw, from - prev);
            prev = *from;
            put_varint(&mut raw, zigzag(*to as i64 - *from as i64));
            put_varint(&mut raw, n[0] as u64);
            put_varint(&mut raw, n[1] as u64);
        }
        compress(&raw)
    }

    pub fn decode(data: &[u8]) -> Result<CovBlock, String> {
        let raw = decompress(data)?;
        let mut pos = 0;
        let mut block = CovBlock::default();
        let n = get_varint(&raw, &mut pos)?;
        let mut node = 0u64;
        for _ in 0..n {
            node += get_varint(&raw, &mut pos)?;
            let mut c = NodeCov::default();
            for k in 0..2 {
                c.reads[k] = get_varint(&raw, &mut pos)? as u32;
                c.missed[k] = get_varint(&raw, &mut pos)?;
            }
            block.nodes.insert(node, c);
        }
        let n = get_varint(&raw, &mut pos)?;
        let mut from = 0u64;
        for _ in 0..n {
            from += get_varint(&raw, &mut pos)?;
            let to = (from as i64 + unzigzag(get_varint(&raw, &mut pos)?)) as u64;
            let hi = get_varint(&raw, &mut pos)? as u32;
            let lo = get_varint(&raw, &mut pos)? as u32;
            block.edges.insert((from, to), [hi, lo]);
        }
        Ok(block)
    }
}

/// A calls block is the caller's own table lines for the calls that start on
/// the block's nodes, newline-terminated, compressed.
pub fn encode_calls(lines: &str) -> Result<Vec<u8>, String> {
    compress(lines.as_bytes())
}
pub fn decode_calls(data: &[u8]) -> Result<String, String> {
    String::from_utf8(decompress(data)?).map_err(|e| e.to_string())
}

/// Create (or reopen, to add to) a track database of the given kind.
#[allow(dead_code)]
pub fn create(path: &str, kind: &str) -> Result<Connection, String> {
    let fresh = !std::path::Path::new(path).exists();
    let conn = Connection::open(path).map_err(|e| e.to_string())?;
    if fresh {
        // One SQLite page per 64 KiB range-request block: a block of ours fits a
        // page, so a lookup is the B-tree's root, one interior page, one leaf.
        conn.execute_batch(
            "PRAGMA page_size = 65536; PRAGMA journal_mode = OFF; PRAGMA synchronous = OFF;
             CREATE TABLE Meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID;
             CREATE TABLE Blocks (id INTEGER PRIMARY KEY, data BLOB NOT NULL);",
        )
        .map_err(|e| e.to_string())?;
        set_meta(&conn, "kind", kind)?;
        set_meta(&conn, "version", VERSION)?;
    } else {
        conn.execute_batch("PRAGMA journal_mode = OFF; PRAGMA synchronous = OFF;").map_err(|e| e.to_string())?;
        let found = get_meta(&conn, "kind")?;
        if found.as_deref() != Some(kind) {
            return Err(format!("{} is not a {} database", path, kind));
        }
    }
    Ok(conn)
}

pub fn open(path: &str, kind: &str) -> Result<Connection, String> {
    let flags = OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX;
    let conn = Connection::open_with_flags(path, flags).map_err(|e| e.to_string())?;
    let found = get_meta(&conn, "kind")?;
    if found.as_deref() != Some(kind) {
        return Err(format!("{} is not a Graphoscope {} database", path, kind));
    }
    let version = get_meta(&conn, "version")?;
    if version.as_deref() != Some(VERSION) {
        return Err(format!("{}: unsupported version {:?}", path, version));
    }
    Ok(conn)
}

#[allow(dead_code)]
pub fn set_meta(conn: &Connection, key: &str, value: &str) -> Result<(), String> {
    conn.execute("INSERT OR REPLACE INTO Meta (key, value) VALUES (?1, ?2)", params![key, value])
        .map(|_| ())
        .map_err(|e| e.to_string())
}

pub fn get_meta(conn: &Connection, key: &str) -> Result<Option<String>, String> {
    let mut stmt = conn.prepare("SELECT value FROM Meta WHERE key = ?1").map_err(|e| e.to_string())?;
    let mut rows = stmt.query(params![key]).map_err(|e| e.to_string())?;
    match rows.next().map_err(|e| e.to_string())? {
        Some(row) => Ok(Some(row.get(0).map_err(|e| e.to_string())?)),
        None => Ok(None),
    }
}

#[allow(dead_code)]
pub fn get_block(conn: &Connection, id: u64) -> Result<Option<Vec<u8>>, String> {
    let mut stmt = conn.prepare_cached("SELECT data FROM Blocks WHERE id = ?1").map_err(|e| e.to_string())?;
    let mut rows = stmt.query(params![id as i64]).map_err(|e| e.to_string())?;
    match rows.next().map_err(|e| e.to_string())? {
        Some(row) => Ok(Some(row.get(0).map_err(|e| e.to_string())?)),
        None => Ok(None),
    }
}

#[allow(dead_code)]
pub fn put_block(conn: &Connection, id: u64, data: &[u8]) -> Result<(), String> {
    conn.prepare_cached("INSERT OR REPLACE INTO Blocks (id, data) VALUES (?1, ?2)")
        .and_then(|mut s| s.execute(params![id as i64, data]))
        .map(|_| ())
        .map_err(|e| e.to_string())
}

/// The blocks that hold the given nodes (sorted, ascending), read as runs of
/// consecutive block IDs so each run is one index descent and one scan.
pub fn blocks_for_nodes(
    conn: &Connection,
    nodes: &[u64],
    shift: u32,
    mut each: impl FnMut(u64, &[u8]) -> Result<(), String>,
) -> Result<(), String> {
    let mut ids: Vec<u64> = nodes.iter().map(|n| n >> shift).collect();
    ids.dedup();
    let mut stmt = conn
        .prepare("SELECT id, data FROM Blocks WHERE id BETWEEN ?1 AND ?2 ORDER BY id")
        .map_err(|e| e.to_string())?;
    let mut i = 0;
    while i < ids.len() {
        let mut j = i;
        while j + 1 < ids.len() && ids[j + 1] == ids[j] + 1 {
            j += 1;
        }
        let mut rows = stmt.query(params![ids[i] as i64, ids[j] as i64]).map_err(|e| e.to_string())?;
        while let Some(row) = rows.next().map_err(|e| e.to_string())? {
            let id: i64 = row.get(0).map_err(|e| e.to_string())?;
            let data: Vec<u8> = row.get(1).map_err(|e| e.to_string())?;
            each(id as u64, &data)?;
        }
        i = j + 1;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn coverage_block_round_trips() {
        let mut block = CovBlock::default();
        block.nodes.insert(109168334, NodeCov { reads: [17, 4], missed: [1200, 0] });
        block.nodes.insert(109168335, NodeCov { reads: [0, 9], missed: [0, 77] });
        block.edges.insert(canonical_edge(109168103 * 2, 109168338 * 2), [4, 10]);
        // A reversed edge whose far end has the smaller ID.
        block.edges.insert(canonical_edge(109168337 * 2 + 1, 12 * 2 + 1), [1, 0]);
        let decoded = CovBlock::decode(&block.encode().unwrap()).unwrap();
        assert_eq!(decoded, block);
    }

    #[test]
    fn an_edge_reads_the_same_from_either_end() {
        // a+ → b+ is also b- → a-.
        assert_eq!(canonical_edge(10 * 2, 20 * 2), canonical_edge(20 * 2 + 1, 10 * 2 + 1));
        assert_eq!(canonical_edge(10 * 2, 20 * 2 + 1), canonical_edge(20 * 2, 10 * 2 + 1));
    }

    #[test]
    fn merging_adds_counts() {
        let mut a = CovBlock::default();
        a.nodes.insert(5, NodeCov { reads: [1, 2], missed: [3, 4] });
        a.edges.insert((10, 12), [1, 1]);
        let mut b = a.clone();
        b.nodes.insert(6, NodeCov { reads: [9, 0], missed: [0, 0] });
        a.merge(&b);
        assert_eq!(a.nodes[&5], NodeCov { reads: [2, 4], missed: [6, 8] });
        assert_eq!(a.nodes[&6].reads, [9, 0]);
        assert_eq!(a.edges[&(10, 12)], [2, 2]);
    }

    #[test]
    fn blocks_are_read_by_runs_of_consecutive_ids() {
        let dir = std::env::temp_dir().join(format!("graphoscope-trackdb-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("t.calls.db");
        let _ = std::fs::remove_file(&path);
        let path = path.to_str().unwrap();
        let conn = create(path, "calls").unwrap();
        for id in [0u64, 1, 2, 7] {
            put_block(&conn, id, &encode_calls(&format!("call in block {}\n", id)).unwrap()).unwrap();
        }
        drop(conn);
        let conn = open(path, "calls").unwrap();
        assert!(open(path, "coverage").is_err());
        // Nodes in blocks 1, 2 and 7 (and 5, which holds nothing).
        let nodes: Vec<u64> = vec![1 << CALL_SHIFT, (2 << CALL_SHIFT) + 3, 5 << CALL_SHIFT, 7 << CALL_SHIFT];
        let mut seen = Vec::new();
        blocks_for_nodes(&conn, &nodes, CALL_SHIFT, |id, data| {
            seen.push((id, decode_calls(data)?));
            Ok(())
        })
        .unwrap();
        assert_eq!(seen.iter().map(|s| s.0).collect::<Vec<_>>(), vec![1, 2, 7]);
        assert_eq!(seen[2].1, "call in block 7\n");
        std::fs::remove_dir_all(&dir).ok();
    }
}
