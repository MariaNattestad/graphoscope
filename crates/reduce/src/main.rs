//! Graphoscope's locus query: extract a pangenome subgraph, simplify it, and
//! aggregate its haplotype walks into per-node/edge counts — emitting a
//! "reduced" GFA small enough for a browser to hold.
//!
//! Compiled to `wasm32-wasip1` and run in a Web Worker over an HTTP
//! range-request VFS (see `src/lib/query.worker.ts` and `src/lib/vfs.ts`), so a
//! multi-GB `.gbz.db` is queried without downloading it.
//!
//! GBZ-base is used as published (but for two SQL statements of its reads
//! database, see scripts/vendor-gbz-base.sh) for what it is for:
//! indexed retrieval of the locus. Everything after that — the simplification
//! and the walk aggregation, i.e. the part that makes a large locus renderable
//! at all — is implemented here.
//!
//! ## Why the subgraph is serialized twice
//!
//! GBZ-base does not expose a subgraph's walks through its public API
//! (`Subgraph::paths()` returns only a count), and the walks are exactly what
//! both phases need. So we ask it to serialize to GFA and read the walks back
//! out of that stream.
//!
//! Crucially the stream is never *stored*: `LineSink` hands us one line at a
//! time, and each walk is folded into aggregates (pass 1) or counted (pass 2)
//! and immediately dropped. Serializing more than once costs CPU proportional
//! to the output, but the walks are never all held at once. Stage 1 and the walk
//! aggregation hold O(nodes + edges) plus one walk. Stage 2 (`alleles.rs`) is
//! the exception: each site keeps every *distinct* allele's step list until it
//! is clustered, so memory grows with the distinct alleles' total length — at a
//! large snarl where most haplotypes differ, that approaches the total steps
//! through the site — and clustering costs O(alleles x representatives x allele
//! length) time. Identical haplotypes share one entry, which is what keeps this
//! small at typical loci.

mod alleles;
mod coverage;
mod gfa;
mod reduce;
mod simplify;
// Shared with the native index builder, so the reader and writer cannot drift.
#[path = "../../tracks/src/trackdb.rs"]
mod trackdb;

#[cfg(test)]
mod tests;

use std::env;
use std::io::{self, Write};
use std::ops::Range;
use std::process;

use gbz::FullPathName;
use gbz_base::{
    AlignmentOutput, GAFBase, GBZBase, GraphInterface, GraphReference, ReadSet, SnarlOutput, Subgraph,
    SubgraphQuery,
};
use getopts::Options;

// The Simplify threshold: alleles that differ by no variant this large or larger
// fold together (see alleles.rs). Matches SITES_DEFAULT in src/lib/gbzClient.ts.
const DEFAULT_MAX_VARIANT: usize = 50;
const DEFAULT_CONTEXT: usize = 100;
// A window is widened to whole top-level snarls unless that comes to more nodes
// than this, when it falls back to the window as asked: SMN1's segmental
// duplication, say, is one snarl 1.8 Mb wide.
const DEFAULT_SNARL_BUDGET: usize = 30_000;

fn main() {
    if let Err(e) = run() {
        eprintln!("Error: {}", e);
        process::exit(1);
    }
}

fn run() -> Result<(), String> {
    let config = Config::parse()?;

    // `--gfa` reduces a GFA file directly, skipping GBZ-base entirely. This is
    // how /playground runs the real pipeline over its fixture graphs, and how
    // the tests in src/tests.rs drive it — so what the playground shows and what
    // CI asserts are the same code path the app uses on a live locus.
    if let Some(path) = &config.gfa_input {
        let text = std::fs::read_to_string(path).map_err(|e| format!("{}: {}", path, e))?;
        let stdout = io::stdout();
        let mut out = io::BufWriter::new(stdout.lock());
        reduce::reduce(
            |w: &mut dyn Write| w.write_all(text.as_bytes()),
            config.max_variant,
            None,
            &mut out,
        )
        .map_err(|e| e.to_string())?;
        return out.flush().map_err(|e| e.to_string());
    }

    // Indexed retrieval (GBZ-base).
    let database = GBZBase::open(&config.filename)?;
    let mut graph_if = GraphInterface::new(&database)?;
    let (subgraph, window) = extract(&mut graph_if, &config)?;

    // `--reads` answers a different question about the same window: which reads
    // of a GAF-base (GBZ-base's alignment database) lie on this subgraph. They
    // are written as GAF, clipped to the window so that every node a read names
    // is one of the subgraph's. An `@NL` header line first gives each of those
    // nodes' lengths (`id:length`): the viewer needs them to place a read on a
    // node that Simplify removed from the graph it drew.
    if let Some(reads) = &config.reads {
        // `--reads-wide` is a second, small GAF-base holding the reads whose walk
        // spans far-apart node IDs (`graphoscope-index split`). Kept out of the
        // main database they no longer make whole blocks of unrelated reads
        // candidates for this window.
        let mut read_sets = Vec::new();
        for path in std::iter::once(reads).chain(config.reads_wide.iter()) {
            let gaf_base = GAFBase::open(path)?;
            let read_set =
                ReadSet::new(GraphReference::Db(&mut graph_if), &subgraph, &gaf_base, AlignmentOutput::Clipped)?;
            eprintln!("reads\t{}\tblocks\t{}", read_set.len(), read_set.blocks());
            read_sets.push(read_set);
        }
        let stdout = io::stdout();
        let mut out = io::BufWriter::new(stdout.lock());
        out.write_all(b"@NL").map_err(|e| e.to_string())?;
        for node in subgraph.node_iter() {
            write!(out, "\t{}:{}", node, subgraph.sequence_len(node).unwrap_or(0)).map_err(|e| e.to_string())?;
        }
        out.write_all(b"\n").map_err(|e| e.to_string())?;
        for read_set in &read_sets {
            if config.reads_quality {
                read_set.to_gaf(&mut out)?;
                continue;
            }
            // Base qualities are about half of a short read's line; a wide window
            // asks for the reads without them.
            let mut text: Vec<u8> = Vec::new();
            read_set.to_gaf(&mut text)?;
            for line in text.split(|&b| b == b'\n').filter(|l| !l.is_empty()) {
                let mut first = true;
                for field in line.split(|&b| b == b'\t').filter(|f| !f.starts_with(b"bq:Z:")) {
                    if !first {
                        out.write_all(b"\t").map_err(|e| e.to_string())?;
                    }
                    out.write_all(field).map_err(|e| e.to_string())?;
                    first = false;
                }
                out.write_all(b"\n").map_err(|e| e.to_string())?;
            }
        }
        return out.flush().map_err(|e| e.to_string());
    }

    // `--calls` / `--coverage` answer from Graphoscope's own track databases
    // (crates/tracks): the sample's variant calls that start on this window's
    // nodes, and how many reads cover each node and cross each edge. Only the
    // blocks those nodes fall in are read. One line per record:
    //   C <the caller's table line>
    //   D node reads missed reads_low missed_low     (see trackdb::NodeCov)
    //   E from orient to orient reads reads_low
    if config.calls.is_some() || config.coverage.is_some() {
        let mut nodes: Vec<u64> = subgraph.node_iter().map(|n| n as u64).collect();
        nodes.sort_unstable();
        let in_window = |node: u64| nodes.binary_search(&node).is_ok();
        let stdout = io::stdout();
        let mut out = io::BufWriter::new(stdout.lock());
        let io_err = |e: io::Error| e.to_string();
        out.write_all(b"@NL").map_err(io_err)?;
        for &node in &nodes {
            write!(out, "\t{}:{}", node, subgraph.sequence_len(node as usize).unwrap_or(0)).map_err(io_err)?;
        }
        out.write_all(b"\n").map_err(io_err)?;
        if let Some(path) = &config.calls {
            let conn = trackdb::open(path, "calls")?;
            trackdb::blocks_for_nodes(&conn, &nodes, trackdb::CALL_SHIFT, |_, data| {
                for line in trackdb::decode_calls(data)?.lines() {
                    let start = line.split('\t').next().and_then(|v| v.parse::<u64>().ok());
                    if start.is_some_and(in_window) {
                        writeln!(out, "C\t{}", line).map_err(io_err)?;
                    }
                }
                Ok(())
            })?;
        }
        if let Some(path) = &config.coverage {
            let conn = trackdb::open(path, "coverage")?;
            trackdb::blocks_for_nodes(&conn, &nodes, trackdb::COV_SHIFT, |_, data| {
                let block = trackdb::CovBlock::decode(data)?;
                for (node, c) in &block.nodes {
                    if in_window(*node) {
                        writeln!(out, "D\t{}\t{}\t{}\t{}\t{}", node, c.reads[0], c.missed[0], c.reads[1], c.missed[1])
                            .map_err(io_err)?;
                    }
                }
                let sign = |h: u64| if h & 1 == 1 { '-' } else { '+' };
                for ((from, to), n) in &block.edges {
                    if in_window(from >> 1) && in_window(to >> 1) {
                        writeln!(out, "E\t{}\t{}\t{}\t{}\t{}\t{}", from >> 1, sign(*from), to >> 1, sign(*to), n[0], n[1])
                            .map_err(io_err)?;
                    }
                }
                Ok(())
            })?;
        }
        return out.flush().map_err(|e| e.to_string());
    }

    // `--raw` short-circuits everything below: emit the subgraph exactly as
    // GBZ-base extracted it, every haplotype walk included. This is what the
    // viewer offers as a download for anyone who wants the unsimplified graph;
    // it is deliberately never parsed in the browser.
    if config.raw {
        let stdout = io::stdout();
        let mut out = io::BufWriter::new(stdout.lock());
        subgraph.write_gfa(&mut out, false).map_err(|e| e.to_string())?;
        return out.flush().map_err(|e| e.to_string());
    }

    let stdout = io::stdout();
    let mut out = io::BufWriter::new(stdout.lock());
    reduce::reduce(
        |mut w: &mut dyn Write| subgraph.write_gfa(&mut w, false),
        config.max_variant,
        Some(window),
        &mut out,
    )
    .map_err(|e| e.to_string())?;
    out.flush().map_err(|e| e.to_string())
}

/// The window as asked, widened to whole top-level snarls when `--snarls` asks
/// and the result stays within the budget. A haplotype that leaves a plain
/// window inside a snarl is cut there, and Simplify keeps that cut as a loose end;
/// a whole snarl closes it. Returns which window it used, and on a fallback the
/// node count that ruled the widened one out.
fn extract(
    graph: &mut GraphInterface,
    config: &Config,
) -> Result<(Subgraph, (&'static str, Option<usize>)), String> {
    let plain = |graph: &mut GraphInterface| -> Result<Subgraph, String> {
        let mut subgraph = Subgraph::new();
        subgraph.from_db(graph, &config.query)?;
        Ok(subgraph)
    };
    if config.snarls == SnarlOutput::None {
        return Ok((plain(graph)?, ("plain", None)));
    }
    let mut widened = Subgraph::new();
    match widened.from_db(graph, &config.query.clone().with_snarls(config.snarls)) {
        Ok(()) if widened.nodes() <= config.snarl_budget => Ok((widened, ("snarls", None))),
        Ok(()) => {
            let nodes = widened.nodes();
            drop(widened);
            Ok((plain(graph)?, ("plain", Some(nodes))))
        }
        Err(e) => {
            eprintln!("Warning: whole-snarl query failed ({}); using the plain window", e);
            Ok((plain(graph)?, ("plain", None)))
        }
    }
}

struct Config {
    filename: String,
    query: SubgraphQuery,
    snarls: SnarlOutput,
    snarl_budget: usize,
    max_variant: usize,
    /// Emit the unsimplified subgraph (all walks) instead of the reduced GFA.
    raw: bool,
    /// Reduce this GFA file directly, instead of querying a database.
    gfa_input: Option<String>,
    /// Emit the reads of this GAF-base that lie on the subgraph, as GAF.
    reads: Option<String>,
    /// A second GAF-base, of the reads set apart for spanning far-apart nodes.
    reads_wide: Option<String>,
    /// Keep the reads' base qualities.
    reads_quality: bool,
    /// Emit the calls of this track database that start on the subgraph.
    calls: Option<String>,
    /// Emit this track database's read coverage of the subgraph.
    coverage: Option<String>,
}

impl Config {
    fn parse() -> Result<Config, String> {
        let args: Vec<String> = env::args().collect();
        let program = args.first().cloned().unwrap_or_else(|| "graphoscope-reduce".to_string());

        let mut opts = Options::new();
        opts.optflag("h", "help", "print this help");
        opts.optopt("", "sample", "reference sample name (e.g. GRCh38)", "STR");
        opts.optopt("", "contig", "contig name (e.g. chr5)", "STR");
        opts.optopt("i", "interval", "half-open sequence interval", "INT..INT");
        opts.optopt("", "context", "context length in bp", "INT");
        opts.optopt(
            "",
            "max-variant",
            "bp threshold below which a variant folds into the allele it differs from",
            "INT",
        );
        opts.optflag("", "raw", "emit the unsimplified subgraph, with every haplotype walk");
        opts.optopt(
            "",
            "snarls",
            "widen the window to whole top-level snarls: contained (default) or none",
            "STR",
        );
        opts.optopt(
            "",
            "snarl-budget",
            &format!("fall back to the plain window past this many nodes (default {})", DEFAULT_SNARL_BUDGET),
            "INT",
        );
        opts.optopt("", "reads", "emit the reads of this GAF-base on the subgraph, as GAF", "FILE");
        opts.optopt("", "reads-wide", "with --reads, a second GAF-base of the wide-spanning reads", "FILE");
        opts.optflag("", "no-quality", "with --reads, leave out base qualities");
        opts.optopt("", "calls", "emit the variant calls of this .calls.db on the subgraph", "FILE");
        opts.optopt("", "coverage", "emit the read coverage of this .cov.db on the subgraph", "FILE");
        opts.optopt("", "gfa", "reduce this GFA file instead of querying a database", "FILE");
        let matches = opts.parse(&args[1..]).map_err(|x| x.to_string())?;

        let header = format!(
            "Usage: {} --sample STR --contig STR -i INT..INT [options] graph.gbz.db\n   or: {} --gfa FILE [--max-variant INT]",
            program, program
        );
        if matches.opt_present("help") {
            eprint!("{}", opts.usage(&header));
            process::exit(0);
        }

        let max_variant_of = |m: &getopts::Matches| -> Result<usize, String> {
            match m.opt_str("max-variant") {
                Some(s) => s.parse().map_err(|e| format!("Failed to parse --max-variant: {}", e)),
                None => Ok(DEFAULT_MAX_VARIANT),
            }
        };

        // GFA input needs none of the query arguments.
        if let Some(gfa) = matches.opt_str("gfa") {
            return Ok(Config {
                filename: String::new(),
                query: SubgraphQuery::path_interval(&FullPathName::reference("", ""), 0..0),
                snarls: SnarlOutput::None,
                snarl_budget: DEFAULT_SNARL_BUDGET,
                max_variant: max_variant_of(&matches)?,
                raw: false,
                gfa_input: Some(gfa),
                reads: None,
                reads_wide: None,
                reads_quality: true,
                calls: None,
                coverage: None,
            });
        }

        let filename = matches
            .free
            .first()
            .cloned()
            .ok_or_else(|| format!("{}\n\nMissing database path", opts.usage(&header)))?;
        let sample =
            matches.opt_str("sample").ok_or_else(|| String::from("--sample is required"))?;
        let contig =
            matches.opt_str("contig").ok_or_else(|| String::from("--contig is required"))?;
        let interval =
            matches.opt_str("interval").ok_or_else(|| String::from("--interval is required"))?;
        let interval = parse_interval(&interval)?;

        let context = match matches.opt_str("context") {
            Some(s) => s.parse().map_err(|e| format!("Failed to parse --context: {}", e))?,
            None => DEFAULT_CONTEXT,
        };
        let max_variant = max_variant_of(&matches)?;

        let snarls = match matches.opt_str("snarls").as_deref() {
            None | Some("contained") => SnarlOutput::Contained,
            Some("none") => SnarlOutput::None,
            Some(other) => return Err(format!("Unknown --snarls {} (contained or none)", other)),
        };
        let snarl_budget = match matches.opt_str("snarl-budget") {
            Some(s) => s.parse().map_err(|e| format!("Failed to parse --snarl-budget: {}", e))?,
            None => DEFAULT_SNARL_BUDGET,
        };

        let path_name = FullPathName::reference(&sample, &contig);
        let query = SubgraphQuery::path_interval(&path_name, interval).with_context(context);

        Ok(Config {
            filename,
            query,
            snarls,
            snarl_budget,
            max_variant,
            raw: matches.opt_present("raw"),
            gfa_input: None,
            reads: matches.opt_str("reads"),
            reads_wide: matches.opt_str("reads-wide"),
            reads_quality: !matches.opt_present("no-quality"),
            calls: matches.opt_str("calls"),
            coverage: matches.opt_str("coverage"),
        })
    }
}

fn parse_interval(s: &str) -> Result<Range<usize>, String> {
    let mut parts = s.split("..");
    let start = parts.next().ok_or_else(|| format!("Invalid interval: {}", s))?;
    let start = start.parse::<usize>().map_err(|e| format!("Invalid interval start: {}", e))?;
    let end = parts.next().ok_or_else(|| format!("Invalid interval: {}", s))?;
    let end = end.parse::<usize>().map_err(|e| format!("Invalid interval end: {}", e))?;
    if parts.next().is_some() {
        return Err(format!("Invalid interval: {}", s));
    }
    Ok(start..end)
}
