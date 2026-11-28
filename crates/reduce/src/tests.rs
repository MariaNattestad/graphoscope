//! Safety invariants for the reduce pipeline, checked against the same real
//! HPRC fixtures the TypeScript implementation is tested on
//! (`src/lib/graph/fixtures/`).
//!
//! These assert properties rather than hardcoded per-fixture numbers, so they
//! stay meaningful as the algorithm is tuned. The properties are the ones that
//! would make a simplified graph *wrong* rather than merely different:
//!
//!   * no edge appears in the output that wasn't an adjacency in the input —
//!     simplification must never invent a connection that no haplotype supports;
//!   * the reference path's sequence is unchanged, base for base;
//!   * the graph never grows;
//!   * coverage counts never exceed the number of walks that could produce them.

use std::collections::HashSet;
use std::fs;
use std::path::PathBuf;

use crate::gfa::Step;
use crate::reduce::reduce;

const FIXTURE_DIR: &str = "../../src/lib/graph/fixtures";

/// The constructed graphs /playground demonstrates, each isolating one thing the
/// algorithm has to get right. Expectations are the same ones the TypeScript
/// suite asserts, so the two implementations are pinned to identical behaviour.
const SYNTHETIC: [Expected; 10] = [
    // One site of each kind (src/lib/graph/fixtures.ts describes it): stage 1
    // pops A, B and the SNPs on the reference; stage 2 folds the SNPs inside C
    // and F's exit branch, alt2 into alt1, and keeps both exits.
    Expected::new("sites_demo", 3, 2, 1, 21)
        .after(12)
        .removed(&["20", "32", "51", "53", "60", "63"]),
    // A 1 bp substitution: collapses, and the whole graph unchops to one node.
    Expected::new("snp", 1, 1, 1, 1).after(1).removed(&["20"]),
    // A large insertion must survive — this is the case a naive "shortest
    // allele" rule gets wrong.
    Expected::new("large_ins", 0, 0, 0, 0),
    // A large deletion must survive too. Its alt allele is a near-zero skip
    // edge, so sizing a site by any single allele would wrongly collapse it;
    // the longest-path bound is what keeps it.
    Expected::new("large_del", 0, 0, 0, 0),
    // A small deletion is a pure skip edge with no alt node, so nothing is
    // removed even though a site is collapsed.
    Expected::new("small_del", 1, 0, 0, 0).after(1),
    // Adjacent substitutions (an MNP) collapse as a single site.
    Expected::new("mnp", 1, 2, 2, 2).after(1).removed(&["20", "21"]),
    // Two insertion alleles that differ from each other by 60 bp: both stay.
    Expected::new("nested", 0, 0, 0, 0),
    // Stage 1 never pops a cycle (the DAG check), but the haplotypes that loop
    // carry only 4 bp more than the reference, so stage 2 folds their allele.
    Expected::new("cyclic", 0, 0, 0, 0).removed(&["20"]),
    // Two haplotypes whose paths end on a SNP inside an insertion keep that
    // SNP's node: a walk always ends where it did.
    Expected::new("walk_end", 0, 0, 0, 0).after(5),
    // No variation at all: nothing to pop, but unchop merges the run.
    Expected::new("long_run", 0, 0, 0, 0).after(1),
];

const REAL: [&str; 3] = ["c4a", "smn1", "chr20_200kb"];

/// Every fixture, for the invariant checks.
fn all_fixtures() -> Vec<&'static str> {
    SYNTHETIC.iter().map(|e| e.id).chain(REAL).collect()
}

/// What the pop pass should do to one constructed graph.
struct Expected {
    id: &'static str,
    sites: u64,
    nodes_removed: u64,
    snp_count: u64,
    bases_removed: u64,
    /// Segment count after the full reduce (pop + unchop), where pinned.
    segments_after: Option<u64>,
    /// Segment ids that must be gone.
    removed_nodes: &'static [&'static str],
}

impl Expected {
    const fn new(
        id: &'static str,
        sites: u64,
        nodes_removed: u64,
        snp_count: u64,
        bases_removed: u64,
    ) -> Self {
        Expected {
            id,
            sites,
            nodes_removed,
            snp_count,
            bases_removed,
            segments_after: None,
            removed_nodes: &[],
        }
    }
    const fn after(mut self, n: u64) -> Self {
        self.segments_after = Some(n);
        self
    }
    const fn removed(mut self, ids: &'static [&'static str]) -> Self {
        self.removed_nodes = ids;
        self
    }
}

fn fixture(name: &str) -> String {
    let mut p = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    p.push(FIXTURE_DIR);
    p.push(format!("{}.gfa", name));
    fs::read_to_string(&p).unwrap_or_else(|e| panic!("reading {}: {}", p.display(), e))
}

fn run_reduce(text: &str, max_variant: usize) -> String {
    let mut out: Vec<u8> = Vec::new();
    reduce(|w: &mut dyn std::io::Write| w.write_all(text.as_bytes()), max_variant, None, &mut out)
        .expect("reduce failed");
    String::from_utf8(out).expect("output is utf-8")
}

/// Rewrites a GFA so every node is stored in the opposite orientation: each
/// segment's sequence is reverse-complemented and every reference to it flips
/// its orientation flag. The graph this produces is the *same* bidirected
/// graph — same nodes, same adjacencies, same haplotypes — written the other
/// way round, which is a choice the assembler makes arbitrarily per node.
/// Simplification must therefore be blind to it.
fn flip_orientation(gfa: &str) -> String {
    fn revcomp(s: &str) -> String {
        s.chars()
            .rev()
            .map(|c| match c {
                'A' => 'T',
                'C' => 'G',
                'G' => 'C',
                'T' => 'A',
                'a' => 't',
                'c' => 'g',
                'g' => 'c',
                't' => 'a',
                other => other,
            })
            .collect()
    }
    let flip = |o: &str| if o == "+" { "-" } else { "+" };

    gfa.lines()
        .map(|line| {
            let f: Vec<&str> = line.split('\t').collect();
            match f.first() {
                // S <id> <seq> [tags]: store the other strand.
                Some(&"S") if f.len() >= 3 => {
                    let mut o = vec![f[0].to_string(), f[1].to_string(), revcomp(f[2])];
                    o.extend(f[3..].iter().map(|s| s.to_string()));
                    o.join("\t")
                }
                // L <a> <oa> <b> <ob> ...: the adjacency is unchanged, but both
                // endpoints are now named in the opposite orientation.
                Some(&"L") if f.len() >= 5 => {
                    let mut o = vec![
                        f[0].to_string(),
                        f[1].to_string(),
                        flip(f[2]).to_string(),
                        f[3].to_string(),
                        flip(f[4]).to_string(),
                    ];
                    o.extend(f[5..].iter().map(|s| s.to_string()));
                    o.join("\t")
                }
                // W ... <walk>: same steps in the same order, each flipped.
                Some(&"W") if f.len() >= 7 => {
                    let walk: String = f[6]
                        .chars()
                        .map(|c| match c {
                            '>' => '<',
                            '<' => '>',
                            other => other,
                        })
                        .collect();
                    let mut o: Vec<String> = f[..6].iter().map(|s| s.to_string()).collect();
                    o.push(walk);
                    o.extend(f[7..].iter().map(|s| s.to_string()));
                    o.join("\t")
                }
                _ => line.to_string(),
            }
        })
        .collect::<Vec<_>>()
        .join("\n")
        + "\n"
}

/// Undirected adjacencies (by node id, orientation-independent) in a GFA's L lines.
fn edges(gfa: &str) -> HashSet<(String, String)> {
    let mut out = HashSet::new();
    for line in gfa.lines() {
        let f: Vec<&str> = line.split('\t').collect();
        if f.first() != Some(&"L") || f.len() < 5 {
            continue;
        }
        let (a, b) = (f[1].to_string(), f[3].to_string());
        out.insert(if a <= b { (a, b) } else { (b, a) });
    }
    out
}

/// Every node id an unchopped chain absorbed, so output edges can be compared
/// against input adjacencies: a chain `u7` stands for its member nodes.
fn chain_members(gfa: &str) -> Vec<(String, Vec<String>)> {
    // The reduced output does not list a chain's members, but a chain's own id
    // is `u<first member>` and its sequence is the concatenation — for the
    // purposes of edge checking we only need to map `u<n>` back to `<n>`.
    gfa.lines()
        .filter(|l| l.starts_with("S\t"))
        .filter_map(|l| l.split('\t').nth(1))
        .filter(|id| id.starts_with('u'))
        .map(|id| (id.to_string(), vec![id[1..].to_string()]))
        .collect()
}

fn segments(gfa: &str) -> Vec<(String, String)> {
    gfa.lines()
        .filter(|l| l.starts_with("S\t"))
        .filter_map(|l| {
            let mut f = l.split('\t');
            f.next();
            Some((f.next()?.to_string(), f.next()?.to_string()))
        })
        .collect()
}

fn ref_walk_sequence(gfa: &str) -> String {
    let seqs: std::collections::HashMap<String, String> = segments(gfa).into_iter().collect();
    let walk = gfa
        .lines()
        .find(|l| l.starts_with("W\t"))
        .and_then(|l| l.split('\t').nth(6).map(String::from))
        .unwrap_or_default();
    let mut out = String::new();
    let mut chars = walk.chars().peekable();
    while let Some(c) = chars.next() {
        if c != '>' && c != '<' {
            continue;
        }
        let mut id = String::new();
        while let Some(&n) = chars.peek() {
            if n == '>' || n == '<' {
                break;
            }
            id.push(n);
            chars.next();
        }
        // Only forward steps are concatenated directly; the reference path is
        // canonical (forward) in these fixtures, which the assertion relies on.
        assert_eq!(c, '>', "reference walk step {} is reversed", id);
        out.push_str(seqs.get(&id).map(String::as_str).unwrap_or(""));
    }
    out
}

fn int_tag(line: &str, tag: &str) -> Option<u64> {
    line.split('\t')
        .find_map(|f| f.strip_prefix(&format!("{}:i:", tag)))
        .and_then(|v| v.parse().ok())
}

#[test]
fn output_edges_existed_in_the_input() {
    for name in all_fixtures() {
        let input = fixture(name);
        let out = run_reduce(&input, 50);
        let input_edges = edges(&input);
        let chains: std::collections::HashMap<String, String> =
            chain_members(&out).into_iter().map(|(id, m)| (id, m[0].clone())).collect();

        for (a, b) in edges(&out) {
            // A chain's endpoints are its members; the id names the first one,
            // so an edge touching a chain may legitimately not match by name.
            // Skip those rather than assert on information the output omits.
            if chains.contains_key(&a) || chains.contains_key(&b) {
                continue;
            }
            assert!(
                input_edges.contains(&(a.clone(), b.clone())),
                "{}: output edge {}-{} was not an input adjacency",
                name,
                a,
                b
            );
        }
    }
}

#[test]
fn reference_sequence_is_unchanged() {
    for name in all_fixtures() {
        let input = fixture(name);
        let out = run_reduce(&input, 50);
        assert_eq!(
            ref_walk_sequence(&input),
            ref_walk_sequence(&out),
            "{}: reference sequence changed",
            name
        );
    }
}

#[test]
fn the_graph_never_grows() {
    for name in all_fixtures() {
        let input = fixture(name);
        let out = run_reduce(&input, 50);
        let x = out.lines().find(|l| l.starts_with("X\t")).expect("stats line");
        let before = int_tag(x, "SB").unwrap();
        let after = int_tag(x, "SA").unwrap();
        assert!(after <= before, "{}: {} segments became {}", name, before, after);
        assert_eq!(after as usize, segments(&out).len(), "{}: SA disagrees with S lines", name);
    }
}

/// A `W` record carrying `WT:i:k` stands for k haplotypes that took the same
/// route — GBZ-base emits that form when asked for distinct haplotypes. Counting
/// records instead of summing weights would undercount haplotypes, and the
/// counts on the `X` line are shown to the user as "haplotypes", so weighting
/// one deduplicated record by k must give exactly what k separate records give.
#[test]
fn a_weighted_walk_counts_as_many_haplotypes_as_it_stands_for() {
    // Two haplotypes taking the same route through a bubble, written both ways.
    let separate = "\
H\tVN:Z:1.1\tRS:Z:ref
S\t1\tACGTACGTAC
S\t2\tT
S\t3\tG
S\t4\tCATGCATGCA
L\t1\t+\t2\t+\t0M
L\t1\t+\t3\t+\t0M
L\t2\t+\t4\t+\t0M
L\t3\t+\t4\t+\t0M
W\tref\t0\tchr1\t0\t21\t>1>2>4
W\tunknown\t1\tchr1\t0\t21\t>1>3>4
W\tunknown\t2\tchr1\t0\t21\t>1>3>4
W\tunknown\t3\tchr1\t0\t21\t>1>3>4
";
    // The same panel as GBZ-base would emit it under `HaplotypeOutput::Distinct`.
    let weighted = "\
H\tVN:Z:1.1\tRS:Z:ref
S\t1\tACGTACGTAC
S\t2\tT
S\t3\tG
S\t4\tCATGCATGCA
L\t1\t+\t2\t+\t0M
L\t1\t+\t3\t+\t0M
L\t2\t+\t4\t+\t0M
L\t3\t+\t4\t+\t0M
W\tref\t0\tchr1\t0\t21\t>1>2>4\tWT:i:1
W\tunknown\t1\tchr1\t0\t21\t>1>3>4\tWT:i:3
";
    let a = run_reduce(separate, 50);
    let b = run_reduce(weighted, 50);
    let xa = a.lines().find(|l| l.starts_with("X\t")).expect("stats line");
    let xb = b.lines().find(|l| l.starts_with("X\t")).expect("stats line");

    for tag in ["TW", "NW"] {
        assert_eq!(
            int_tag(xa, tag),
            int_tag(xb, tag),
            "{}: weighted form gave {:?}, separate records gave {:?}",
            tag,
            int_tag(xb, tag),
            int_tag(xa, tag),
        );
    }
    assert_eq!(int_tag(xa, "TW"), Some(4), "4 haplotypes in the panel");
    // WR counts records, so it is the one tag that must differ.
    assert_eq!(int_tag(xa, "WR"), Some(4));
    assert_eq!(int_tag(xb, "WR"), Some(2));

    // Per-node coverage must weight identically, or the S-line tags would
    // disagree with the totals on the X line.
    let cov = |out: &str, id: &str| -> Option<u64> {
        out.lines()
            .filter(|l| l.starts_with("S\t"))
            .find(|l| l.split('\t').nth(1) == Some(id))
            .and_then(|l| int_tag(l, "WC"))
    };
    for id in ["1", "2", "3", "4"] {
        assert_eq!(cov(&a, id), cov(&b, id), "node {}: WC disagrees", id);
    }
}

#[test]
fn coverage_never_exceeds_the_walks_that_could_produce_it() {
    for name in all_fixtures() {
        let input = fixture(name);
        let out = run_reduce(&input, 50);
        let x = out.lines().find(|l| l.starts_with("X\t")).expect("stats line");
        let non_ref = int_tag(x, "NW").unwrap();
        for line in out.lines().filter(|l| l.starts_with("S\t")) {
            for tag in ["WC", "WS", "WE"] {
                if let Some(v) = int_tag(line, tag) {
                    assert!(v <= non_ref, "{}: {} of {} exceeds {} walks", name, tag, v, non_ref);
                }
            }
        }
    }
}

#[test]
fn a_higher_threshold_never_keeps_more_nodes() {
    // Collapsing is monotone in the threshold: raising it can only merge more.
    for name in all_fixtures() {
        let input = fixture(name);
        let mut previous = usize::MAX;
        for threshold in [10, 50, 250, 500, 1000, 5000] {
            let out = run_reduce(&input, threshold);
            let count = segments(&out).len();
            assert!(
                count <= previous,
                "{}: threshold {} kept {} nodes, more than the previous {}",
                name,
                threshold,
                count,
                previous
            );
            previous = count;
        }
    }
}

#[test]
fn simplification_is_blind_to_stored_node_orientation() {
    // Regression: `plan_unchop` originally built its merge-candidate set from
    // `!from_rev && !to_rev`, so a non-branching chain stored in reverse
    // orientation — a run of `-/-` links, topologically identical to a `+/+`
    // run — was never merged. In HPRC v1.1 this left 13.6% of 50 kb windows
    // with UM=0 and ~33% node reduction instead of ~99%, which the atlas then
    // read as biological complexity.
    for name in all_fixtures() {
        let input = fixture(name);
        let flipped = flip_orientation(&input);

        let a = run_reduce(&input, 50);
        let b = run_reduce(&flipped, 50);

        let xa = a.lines().find(|l| l.starts_with("X\t")).expect("stats line");
        let xb = b.lines().find(|l| l.starts_with("X\t")).expect("stats line");

        for tag in ["SB", "SA", "UM", "ST", "NR"] {
            assert_eq!(
                int_tag(xa, tag),
                int_tag(xb, tag),
                "{}: {} differs between a graph and the same graph stored \
                 in reverse orientation ({} vs {})",
                name,
                tag,
                int_tag(xa, tag).unwrap_or(0),
                int_tag(xb, tag).unwrap_or(0)
            );
        }
    }
}

/// Regression: a single haplotype that crosses the locus on the strand opposite
/// the reference — the reference read reverse-complemented, common where a locus
/// sits in an inverted segmental duplication — used to defeat small-variant
/// collapse across the whole backbone. Adjacency was recorded by node id in step
/// order, so the reverse traversal laid down `ref[i] -> ref[i-1]` back-edges that
/// made every downstream bubble look non-forward: nothing collapsed and the
/// reference shattered into single nodes (SMN1 jumped 35 -> 748 nodes when a
/// wider window pulled such a walk in). Adding the walk must not change what
/// collapses.
#[test]
fn a_reverse_strand_copy_of_the_reference_does_not_defeat_collapse() {
    // Backbone 1>2>4>5>7 with a SNP at 2/3 and another at 5/6.
    let base = "\
H\tVN:Z:1.1\tRS:Z:ref
S\t1\tACGTACGTAC
S\t2\tT
S\t3\tA
S\t4\tCCCCGGGGAA
S\t5\tG
S\t6\tC
S\t7\tTTTTGGGGCC
L\t1\t+\t2\t+\t0M
L\t1\t+\t3\t+\t0M
L\t2\t+\t4\t+\t0M
L\t3\t+\t4\t+\t0M
L\t4\t+\t5\t+\t0M
L\t4\t+\t6\t+\t0M
L\t5\t+\t7\t+\t0M
L\t6\t+\t7\t+\t0M
W\tref\t0\tchr1\t0\t32\t>1>2>4>5>7
W\tunknown\t1\tchr1\t0\t32\t>1>3>4>6>7
";
    // The same panel plus one haplotype that reads the whole backbone on the
    // opposite strand — visiting the reference nodes in reverse order.
    let with_rev = format!("{base}W\tunknown\t2\tchr1\t0\t32\t<7<5<4<2<1\n");

    let a = run_reduce(base, 50);
    let b = run_reduce(&with_rev, 50);
    let xa = a.lines().find(|l| l.starts_with("X\t")).expect("stats line");
    let xb = b.lines().find(|l| l.starts_with("X\t")).expect("stats line");

    // Both SNP sites collapse in the base graph (guards against a trivially
    // equal pass where nothing collapses either way)...
    assert_eq!(int_tag(xa, "ST"), Some(2), "base: both SNP sites should collapse");
    // ...and the reverse-strand copy must leave the collapse untouched.
    for tag in ["ST", "NR", "SA"] {
        assert_eq!(
            int_tag(xa, tag),
            int_tag(xb, tag),
            "{}: a reverse-strand copy of the reference changed collapse ({:?} vs {:?})",
            tag,
            int_tag(xa, tag),
            int_tag(xb, tag),
        );
    }
}

#[test]
fn constructed_graphs_collapse_exactly_as_specified() {
    for e in &SYNTHETIC {
        let out = run_reduce(&fixture(e.id), 50);
        let x = out.lines().find(|l| l.starts_with("X\t")).expect("stats line");
        let got = |tag: &str| int_tag(x, tag).unwrap_or_else(|| panic!("{}: no {}", e.id, tag));

        assert_eq!(got("ST"), e.sites, "{}: sites", e.id);
        assert_eq!(got("NR"), e.nodes_removed, "{}: nodesRemoved", e.id);
        assert_eq!(got("SN"), e.snp_count, "{}: snpCount", e.id);
        assert_eq!(got("BR"), e.bases_removed, "{}: basesRemoved", e.id);
        if let Some(n) = e.segments_after {
            assert_eq!(got("SA"), n, "{}: segments after simplify", e.id);
        }

        // A removed node must not appear in the output — neither as a segment of
        // its own nor as the name of a chain that absorbed it.
        let ids: HashSet<String> = segments(&out).into_iter().map(|(id, _)| id).collect();
        for gone in e.removed_nodes {
            assert!(
                !ids.contains(*gone) && !ids.contains(&format!("u{}", gone)),
                "{}: node {} survived",
                e.id,
                gone
            );
        }
    }
}

/// Runs both stages over a fixture keeping every walk, which the real pipeline
/// never does, so each haplotype can be compared before and after.
struct Traced {
    /// (is_ref, raw steps, after stage 1, after stage 2)
    walks: Vec<(bool, Vec<Step>, Vec<Step>, Vec<Step>)>,
    nodes: HashSet<u64>,
    /// Oriented links (`edge_key`), so a link kept in the wrong orientation shows.
    links: HashSet<crate::gfa::EdgeKey<u64>>,
}

fn trace(text: &str, threshold: usize) -> Traced {
    use crate::gfa::{self, StepIter};
    use crate::reduce::reverse_strand_of_reference;
    use crate::simplify::{plan_collapse, Aggregates, Graph};
    use std::collections::HashMap;

    let mut graph = Graph::default();
    let mut agg = Aggregates::default();
    let mut rs: Vec<String> = Vec::new();
    let mut raw: Vec<(bool, Vec<Step>, usize)> = Vec::new();
    let mut ref_idx: HashMap<u64, usize> = HashMap::new();
    for line in text.lines().map(str::as_bytes) {
        match gfa::line_type(line) {
            b'H' => rs = gfa::parse_reference_samples(line).unwrap_or(rs),
            b'S' => graph.add_segment(gfa::parse_segment(line).unwrap()),
            b'L' => graph.links.push(gfa::parse_link(line).unwrap()),
            b'W' => {
                let steps: Vec<Step> = StepIter::new(gfa::walk_field(line)).collect();
                let is_ref = !raw.iter().any(|w| w.0)
                    && rs.iter().any(|r| r.as_bytes() == gfa::walk_sample(line));
                if is_ref {
                    for (i, s) in steps.iter().enumerate() {
                        ref_idx.entry(s.id).or_insert(i);
                    }
                }
                if !is_ref && reverse_strand_of_reference(&steps, &ref_idx) {
                    agg.observe_walk(steps.iter().rev().copied());
                } else {
                    agg.observe_walk(steps.iter().copied());
                }
                raw.push((is_ref, steps, gfa::walk_weight(line)));
            }
            _ => {}
        }
    }
    agg.observe_links(&graph);
    let ref_steps: Vec<Step> = raw.iter().find(|w| w.0).map(|w| w.1.clone()).unwrap_or_default();
    let plan = plan_collapse(&graph, &agg, &ref_steps, threshold.min(crate::reduce::STAGE1_MAX));
    plan.apply_to_graph(&mut graph);
    let mut sites = crate::alleles::plan_sites(&graph, &ref_steps);
    let mut s1: Vec<Vec<Step>> = Vec::new();
    for (is_ref, steps, weight) in &raw {
        let mut out = Vec::new();
        plan.reroute(steps.iter().copied(), &mut out);
        sites.observe(&out, *weight, *is_ref);
        s1.push(out);
    }
    sites.cluster(&graph, threshold);
    sites.apply_to_graph(&mut graph);
    let walks = raw
        .into_iter()
        .zip(s1)
        .map(|((is_ref, steps, _), s1)| {
            let mut fin = Vec::new();
            sites.reroute(&s1, &mut fin);
            (is_ref, steps, s1, fin)
        })
        .collect();
    Traced {
        walks,
        nodes: graph.segments.iter().map(|s| s.id).collect(),
        links: graph.links.iter().map(|l| crate::gfa::edge_key(l.from, l.from_rev, l.to, l.to_rev)).collect(),
    }
}

#[test]
fn every_haplotype_stays_a_path_moved_only_by_small_variants() {
    for name in all_fixtures() {
        check_haplotypes(name, &fixture(name), &[50, 500, 1000]);
    }
}

/// The same checks on any GFA with walks: `EXTRA_GFA=a.gfa:b.gfa cargo test
/// --release extra_loci -- --ignored`.
#[test]
#[ignore]
fn extra_loci() {
    for path in std::env::var("EXTRA_GFA").unwrap_or_default().split(':').filter(|p| !p.is_empty()) {
        check_haplotypes(path, &fs::read_to_string(path).unwrap(), &[50, 100, 500, 1000, 5000]);
    }
}

fn check_haplotypes(name: &str, text: &str, thresholds: &[usize]) {
    {
        let text = text;
        for &threshold in thresholds {
            let t = trace(text, threshold);
            let lens: std::collections::HashMap<u64, usize> = text
                .lines()
                .filter_map(|l| crate::gfa::parse_segment(l.as_bytes()))
                .map(|s| (s.id, s.seq.len()))
                .collect();
            for (k, (is_ref, raw, s1, fin)) in t.walks.iter().enumerate() {
                let at = format!("{} t={} walk {}", name, threshold, k);
                if *is_ref {
                    assert!(raw == fin, "{}: the reference moved", at);
                }
                for s in fin {
                    assert!(t.nodes.contains(&s.id), "{}: steps on removed node {}", at, s.id);
                }
                for w in fin.windows(2) {
                    let p = crate::gfa::edge_key(w[0].id, w[0].rev, w[1].id, w[1].rev);
                    assert!(t.links.contains(&p), "{}: no link {:?}", at, p);
                }
                // Same terminals: a walk still starts and ends where it did in
                // the input — not merely where stage 1 left it.
                assert_eq!(raw.first().map(|s| s.id), fin.first().map(|s| s.id), "{}: start moved", at);
                assert_eq!(raw.last().map(|s| s.id), fin.last().map(|s| s.id), "{}: end moved", at);
                let moved = crate::alleles::largest_variant(raw, fin, |id| lens[&id]);
                let stage1 = crate::alleles::largest_variant(raw, s1, |id| lens[&id]);
                assert!(moved < threshold, "{}: moved by a {} bp variant ({} bp in stage 1)", at, moved, stage1);
            }
            // No link is drawn that the haplotypes stopped using: a link no walk
            // takes afterwards was one no walk took before either.
            let key = |p: &[Step]| crate::gfa::edge_key(p[0].id, p[0].rev, p[1].id, p[1].rev);
            let used = |pick: fn(&(bool, Vec<Step>, Vec<Step>, Vec<Step>)) -> &Vec<Step>| -> HashSet<crate::gfa::EdgeKey<u64>> {
                t.walks.iter().flat_map(|w| pick(w).windows(2).map(key).collect::<Vec<_>>()).collect()
            };
            let (before, after) = (used(|w| &w.1), used(|w| &w.3));
            for l in &t.links {
                assert!(after.contains(l) || !before.contains(l), "{} t={}: link {:?} kept but abandoned", name, threshold, l);
            }
            eprintln!("{} t={}: {} nodes, {} links", name, threshold, t.nodes.len(), t.links.len());
        }
    }
}

//-----------------------------------------------------------------------------
// Small traced graphs from the 2026-11-27 review.

/// `S`/`L` lines of a reduced GFA, by id, with their `WC`.
fn wc_of(out: &str, kind: &str, key: &str) -> Option<u64> {
    out.lines().find_map(|l| {
        let f: Vec<&str> = l.split('\t').collect();
        let k = match (kind, f.first()) {
            ("S", Some(&"S")) => f[1].to_string(),
            ("L", Some(&"L")) if f.len() >= 5 => format!("{} {} {} {}", f[1], f[2], f[3], f[4]),
            _ => return None,
        };
        (k == key).then(|| int_tag(l, "WC")).flatten()
    })
}

/// A walk that ends on a SNP's alt node keeps that end: stage 1 must not
/// collapse the SNP and move the walk's `WE` onto the reference.
#[test]
fn stage1_keeps_the_node_a_walk_ends_on() {
    let gfa = "H\tVN:Z:1.1\tRS:Z:ref\n\
S\t1\tACGTACGTAC\nS\t2\tT\nS\t3\tG\nS\t4\tCATGCATGCA\n\
L\t1\t+\t2\t+\t0M\nL\t1\t+\t3\t+\t0M\nL\t2\t+\t4\t+\t0M\nL\t3\t+\t4\t+\t0M\n\
W\tref\t0\tchr\t0\t21\t>1>2>4\n\
W\tunknown\t1\tchr\t0\t21\t>1>3>4\n\
W\tunknown\t2\tchr\t0\t11\t>1>3\n";
    check_haplotypes("walk_ends_on_alt", gfa, &[50]);
    let out = run_reduce(gfa, 50);
    let we = |id: &str| {
        out.lines()
            .find(|l| l.split('\t').nth(1) == Some(id) && l.starts_with("S\t"))
            .and_then(|l| int_tag(l, "WE"))
    };
    assert_eq!(we("3"), Some(1), "the walk >1>3 must still end on node 3:\n{}", out);
    assert_eq!(we("1"), None, "no walk ends on node 1:\n{}", out);
}

/// Ten inversion haplotypes `>1<2>3` use `1+ -> 2-`, not the reference's
/// `1+ -> 2+`.
#[test]
fn edge_coverage_keeps_link_orientation() {
    let mut gfa = String::from(
        "H\tVN:Z:1.1\tRS:Z:ref\n\
S\t1\tACGTACGTACGTACGTACGTACGTACGTACGTACGTACGTACGTACGTACGTACGTACGT\n\
S\t2\tGGGGGGGGGGCCCCCCCCCCAAAAAAAAAATTTTTTTTTTGAGAGAGAGAGAGAGAGAGAGACCCC\n\
S\t3\tTGCATGCATGCATGCATGCATGCATGCATGCATGCATGCATGCATGCATGCATGCATGCA\n\
L\t1\t+\t2\t+\t0M\nL\t2\t+\t3\t+\t0M\nL\t1\t+\t2\t-\t0M\nL\t2\t-\t3\t+\t0M\n\
W\tref\t0\tchr\t0\t184\t>1>2>3\n",
    );
    for h in 1..=10 {
        gfa.push_str(&format!("W\tunknown\t{}\tchr\t0\t184\t>1<2>3\n", h));
    }
    let out = run_reduce(&gfa, 50);
    assert_eq!(wc_of(&out, "L", "1 + 2 +"), Some(0), "forward edge is not used:\n{}", out);
    assert_eq!(wc_of(&out, "L", "1 + 2 -"), Some(10), "inversion edge:\n{}", out);
    assert_eq!(wc_of(&out, "L", "2 - 3 +"), Some(10), "inversion edge:\n{}", out);
    assert_eq!(wc_of(&out, "L", "2 + 3 +"), Some(0), "forward edge is not used:\n{}", out);
}

/// Stage 2 keeps only the links its representatives use, in the orientation
/// they use them: a link `1+ -> 2-` that no haplotype takes is dropped even
/// though `1+ -> 2+` (same node pair) is kept.
#[test]
fn stage2_keeps_links_in_their_orientation() {
    // Node 2 is a 60 bp insertion, too big for stage 1 and kept by stage 2.
    let gfa = "H\tVN:Z:1.1\tRS:Z:ref\n\
S\t1\tACGTACGTAC\n\
S\t2\tGGGGGGGGGGCCCCCCCCCCAAAAAAAAAATTTTTTTTTTGAGAGAGAGAGAGAGAGAGA\n\
S\t3\tCATGCATGCA\n\
L\t1\t+\t3\t+\t0M\nL\t1\t+\t2\t+\t0M\nL\t2\t+\t3\t+\t0M\nL\t1\t+\t2\t-\t0M\n\
W\tref\t0\tchr\t0\t20\t>1>3\n\
W\tunknown\t1\tchr\t0\t80\t>1>2>3\n";
    let t = trace(gfa, 50);
    let k = crate::gfa::edge_key::<u64>;
    assert!(t.links.contains(&k(1, false, 2, false)), "used link dropped");
    assert!(!t.links.contains(&k(1, false, 2, true)), "unused inversion link kept");
    check_haplotypes("orientation", gfa, &[50]);
}

/// A tandem repeat unit walked three times gives its self-loop the walks'
/// count, and the walk keeps its three copies.
#[test]
fn self_loops_get_their_coverage() {
    let mut gfa = String::from(
        "H\tVN:Z:1.1\tRS:Z:ref\n\
S\t4\tACGTACGTAC\nS\t5\tCAG\nS\t6\tTTGCATGCAA\n\
L\t4\t+\t5\t+\t0M\nL\t5\t+\t5\t+\t0M\nL\t5\t+\t6\t+\t0M\n\
W\tref\t0\tchr\t0\t23\t>4>5>6\n",
    );
    for h in 1..=4 {
        gfa.push_str(&format!("W\tunknown\t{}\tchr\t0\t29\t>4>5>5>5>6\n", h));
    }
    let out = run_reduce(&gfa, 50);
    assert_eq!(wc_of(&out, "L", "5 + 5 +"), Some(4), "self-loop:\n{}", out);
    assert_eq!(wc_of(&out, "L", "4 + 5 +"), Some(4), "{}", out);
    assert_eq!(wc_of(&out, "S", "5"), Some(4), "a walk counts once per node:\n{}", out);
}

/// A chain that links back to its own start (`u4 = 4,5`, then `5+ -> 4+`) is
/// a loop too: going round it twice counts the back link.
#[test]
fn a_loop_through_a_chain_is_counted() {
    let gfa = "H\tVN:Z:1.1\tRS:Z:ref\n\
S\t3\tAAAAAAAAAA\nS\t4\tCAG\nS\t5\tTTG\nS\t6\tGGGGGGGGGG\n\
L\t3\t+\t4\t+\t0M\nL\t4\t+\t5\t+\t0M\nL\t5\t+\t4\t+\t0M\nL\t5\t+\t6\t+\t0M\n\
W\tref\t0\tchr\t0\t26\t>3>4>5>6\n\
W\tunknown\t1\tchr\t0\t32\t>3>4>5>4>5>6\n";
    let out = run_reduce(gfa, 50);
    assert_eq!(wc_of(&out, "L", "u4 + u4 +"), Some(1), "loop round the chain:\n{}", out);
    assert_eq!(wc_of(&out, "L", "3 + u4 +"), Some(1), "{}", out);
}

/// Lines the reduce cannot use are counted on the `X` line, not dropped silently.
#[test]
fn unreadable_lines_are_counted() {
    let gfa = "H\tVN:Z:1.1\tRS:Z:ref\n\
S\t1\tACGT\nS\tnot_a_number\tACGT\nS\t2\tGGCC\n\
L\t1\t+\t2\t+\t0M\nL\t1\t+\n\
P\tchr\t1+,2+\t*\n\
W\tref\t0\tchr\t0\t8\t>1>2\n\
W\tunknown\t1\tchr\t0\t8\t>1>x2\n";
    let out = run_reduce(gfa, 50);
    let x = out.lines().find(|l| l.starts_with("X\t")).unwrap();
    assert_eq!(int_tag(x, "DS"), Some(1), "{}", x);
    assert_eq!(int_tag(x, "DL"), Some(1), "{}", x);
    assert_eq!(int_tag(x, "DW"), Some(1), "{}", x);
    assert_eq!(int_tag(x, "PI"), Some(1), "{}", x);
    // A clean input carries none of them.
    let clean = run_reduce(&fixture("snp"), 50);
    let x = clean.lines().find(|l| l.starts_with("X\t")).unwrap();
    assert!(["DS", "DL", "DW", "PI"].iter().all(|t| int_tag(x, t).is_none()), "{}", x);
}
