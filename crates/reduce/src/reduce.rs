//! The reduce pipeline itself, decoupled from where the GFA comes from.
//!
//! `serialize` is whatever can write a subgraph as GFA — in production that is
//! GBZ-base's `Subgraph::write_gfa`, and in tests it is a fixture's text. It is
//! called once per pass (three times), and its output is consumed a line at a time and
//! dropped, so no walk is kept. (Stage 2 does keep each site's distinct alleles
//! until it clusters them; see `main.rs`.)

use std::collections::HashMap;
use std::io::{self, Write};

use crate::alleles;
use crate::coverage::Coverage;
use crate::gfa::{self, LineSink, NodeId, ReduceStats, RefWalk, Step, StepIter};
use crate::simplify::{self, Aggregates, Graph};

/// Stage 1's threshold never exceeds this; see `reduce`.
pub(crate) const STAGE1_MAX: usize = 50;

/// Whether a walk crosses the reference nodes predominantly in *decreasing*
/// reference order — the signature of the locus read on the strand opposite the
/// reference. Only consecutive reference-node transitions vote (non-reference
/// nodes between them are skipped, so an allele that dips off the backbone
/// doesn't count); a walk that is forward with a local inversion still nets
/// increasing and is left as read. Ties and walks touching <2 reference nodes
/// are not reversed.
pub(crate) fn reverse_strand_of_reference(steps: &[Step], ref_idx: &HashMap<NodeId, usize>) -> bool {
    let (mut inc, mut dec) = (0usize, 0usize);
    let mut prev: Option<usize> = None;
    for s in steps {
        let Some(&idx) = ref_idx.get(&s.id) else { continue };
        if let Some(p) = prev {
            if idx > p {
                inc += 1;
            } else if idx < p {
                dec += 1;
            }
        }
        prev = Some(idx);
    }
    dec > inc
}

/// Runs both simplification stages and the walk aggregation, writing the
/// reduced GFA to `out`.
pub fn reduce<S>(
    serialize: S,
    max_variant: usize,
    window: Option<(&str, Option<usize>)>,
    out: &mut impl Write,
) -> io::Result<()>
where
    S: Fn(&mut dyn Write) -> io::Result<()>,
{
    // ---- Pass 1: graph structure + walk-derived aggregates ------------------
    let mut graph = Graph::default();
    let mut agg = Aggregates::default();
    let mut reference_samples: Vec<String> = Vec::new();
    let mut ref_walk: Option<RefWalk> = None;
    // Reference node -> its position on the reference path. Built from the
    // reference walk, which GBZ-base emits first, and used to spot (and reverse)
    // haplotypes that cross the locus on the strand opposite the reference — see
    // `reverse_strand_of_reference`. A reused step buffer avoids per-walk
    // allocation while keeping peak memory O(one walk).
    let mut ref_idx: HashMap<NodeId, usize> = HashMap::new();
    let mut buf: Vec<Step> = Vec::new();
    let mut total_walks = 0usize;
    let mut walk_records = 0usize;
    let mut samples: std::collections::HashSet<String> = std::collections::HashSet::new();
    let (mut bad_s, mut bad_l, mut bad_w, mut p_lines) = (0usize, 0usize, 0usize, 0usize);

    {
        let mut sink = LineSink::new(|line: &[u8]| match gfa::line_type(line) {
            b'H' => {
                if let Some(rs) = gfa::parse_reference_samples(line) {
                    reference_samples = rs;
                }
            }
            b'S' => match gfa::parse_segment(line) {
                Some(seg) => graph.add_segment(seg),
                None => bad_s += 1,
            },
            b'L' => match gfa::parse_link(line) {
                Some(l) => graph.links.push(l),
                None => bad_l += 1,
            },
            // Paths are not read: the reference and haplotypes must be W lines.
            b'P' => p_lines += 1,
            b'W' => {
                // `WT` counts the haplotypes collapsed into this record (1 when
                // absent). Counting records instead would count traversal
                // fragments, which at repetitive loci run into the tens of
                // thousands — see `walk_weight`.
                total_walks += gfa::walk_weight(line);
                walk_records += 1;
                let sample = gfa::walk_sample(line);
                samples.insert(String::from_utf8_lossy(sample).into_owned());
                let is_ref = ref_walk.is_none()
                    && reference_samples.iter().any(|rs| rs.as_bytes() == sample);
                let field = gfa::walk_field(line);
                if !gfa::walk_field_is_clean(field) {
                    bad_w += 1;
                }
                if is_ref {
                    // The reference defines "forward": record each node's position
                    // so later walks can be oriented against it.
                    let steps: Vec<Step> = StepIter::new(field).collect();
                    for (i, s) in steps.iter().enumerate() {
                        ref_idx.entry(s.id).or_insert(i);
                    }
                    agg.observe_walk(steps.iter().copied());
                    match gfa::parse_walk_meta(line) {
                        Some((sample, hap, seq_id, start, end)) => {
                            ref_walk = Some(RefWalk { sample, hap, seq_id, start, end, steps })
                        }
                        None => bad_w += 1,
                    }
                } else {
                    // A haplotype that crosses the reference nodes predominantly in
                    // decreasing reference order is the locus read on the opposite
                    // strand (common where the locus sits in an inverted segmental
                    // duplication). Fold it in reversed, so its backbone edges point
                    // forward like every other walk's instead of laying down a chain
                    // of spurious `ref[i] -> ref[i-1]` back-edges that make every
                    // downstream bubble look non-forward and defeat collapse. A walk
                    // that is merely forward with a local inversion stays as read.
                    buf.clear();
                    buf.extend(StepIter::new(field));
                    if reverse_strand_of_reference(&buf, &ref_idx) {
                        agg.observe_walk(buf.iter().rev().copied());
                    } else {
                        agg.observe_walk(buf.iter().copied());
                    }
                }
            }
            _ => {}
        });
        serialize(&mut sink)?;
        sink.finish();
    }
    agg.observe_links(&graph);

    // Say so when the input could not be read in full, rather than dropping it.
    if ref_walk.is_none() {
        if reference_samples.is_empty() {
            eprintln!(
                "Warning: no RS:Z: reference sample on the H line, so there is no reference walk: \
                 nothing is simplified and walk coverage includes every walk"
            );
        } else {
            eprintln!(
                "Warning: no W line for reference sample(s) {}: nothing is simplified",
                reference_samples.join(" ")
            );
        }
    }
    if bad_s + bad_l + bad_w + p_lines > 0 {
        eprintln!(
            "Warning: {} S and {} L lines failed to parse and were dropped, {} W lines had \
             unreadable steps, {} P lines were ignored (only W lines are read)",
            bad_s, bad_l, bad_w, p_lines
        );
    }

    let segments_before = graph.segments.len();
    let links_before = graph.links.len();

    // ---- Planning: pure graph operations, no walks needed -------------------
    let ref_steps: Vec<Step> = ref_walk.as_ref().map(|w| w.steps.clone()).unwrap_or_default();
    // Stage 1 only ever pops bubbles under 50 bp, whatever the threshold: its
    // search for a bubble's exit grows with the threshold and, at a few hundred
    // bp, gives up on bubbles it would pop at 50. Everything larger is stage 2's.
    let plan = simplify::plan_collapse(&graph, &agg, &ref_steps, max_variant.min(STAGE1_MAX));
    drop(agg); // the aggregates are no longer needed
    plan.apply_to_graph(&mut graph);

    // ---- Pass 2: count each site's alleles, after stage 1 -------------------
    let mut sites = alleles::plan_sites(&graph, &ref_steps);
    {
        let mut rerouted: Vec<Step> = Vec::new();
        let mut seen_ref = false;
        let ref_sample: Option<String> = ref_walk.as_ref().map(|w| w.sample.clone());
        let mut sink = LineSink::new(|line: &[u8]| {
            if gfa::line_type(line) != b'W' {
                return;
            }
            let is_ref = !seen_ref
                && ref_sample.as_deref().map(str::as_bytes) == Some(gfa::walk_sample(line));
            seen_ref |= is_ref;
            plan.reroute(StepIter::new(gfa::walk_field(line)), &mut rerouted);
            sites.observe(&rerouted, gfa::walk_weight(line), is_ref);
        });
        serialize(&mut sink)?;
        sink.finish();
    }
    sites.cluster(&graph, max_variant);
    sites.apply_to_graph(&mut graph);
    let unchop = simplify::plan_unchop(&graph);

    // ---- Pass 3: replay each walk, reroute, map, count, discard -------------
    let mut cov = Coverage::new(unchop.segments.len());
    {
        let mut rerouted: Vec<Step> = Vec::new();
        let mut alleled: Vec<Step> = Vec::new();
        let mut mapped: Vec<(u32, bool)> = Vec::new();
        let mut seen_ref = false;
        let ref_sample: Option<String> = ref_walk.as_ref().map(|w| w.sample.clone());
        let mut sink = LineSink::new(|line: &[u8]| {
            if gfa::line_type(line) != b'W' {
                return;
            }
            // Skip the reference walk itself — it is the backbone, not coverage.
            if !seen_ref
                && ref_sample.as_deref().map(str::as_bytes) == Some(gfa::walk_sample(line))
            {
                seen_ref = true;
                return;
            }
            plan.reroute(StepIter::new(gfa::walk_field(line)), &mut rerouted);
            sites.reroute(&rerouted, &mut alleled);
            unchop.map_walk(&alleled, &mut mapped);
            cov.observe(&mapped, gfa::walk_weight(line));
        });
        serialize(&mut sink)?;
        sink.finish();
    }

    // The reference walk is mapped through the chains for output.
    let mut ref_steps_out: Vec<(u32, bool)> = Vec::new();
    if let Some(w) = ref_walk.as_ref() {
        unchop.map_walk(&w.steps, &mut ref_steps_out);
    }

    let stats = ReduceStats {
        segments_before,
        segments_after: unchop.segments.len(),
        links_before,
        links_after: unchop.links.len(),
        sites: plan.sites,
        nodes_removed: plan.nodes_removed,
        snp_count: plan.snp_count,
        bases_removed: plan.bases_removed,
        unchop_merges: unchop.merges,
        allele_sites: sites.allele_sites,
        alleles: sites.alleles,
        alleles_shown: sites.alleles_shown,
        allele_nodes_removed: sites.nodes_removed,
        total_walks,
        non_ref_walks: cov.non_ref_walks,
        samples: samples.len(),
        walk_records,
        total_sequence_bp: unchop.segments.iter().map(|s| s.length).sum(),
        window: window.map(|(kind, _)| kind.to_string()),
        window_budget_nodes: window.and_then(|(_, n)| n),
        dropped_segments: bad_s,
        dropped_links: bad_l,
        dropped_walks: bad_w,
        ignored_paths: p_lines,
    };

    gfa::write_reduced(
        &reference_samples,
        &stats,
        &unchop.segments,
        &unchop.links,
        &cov.node,
        &cov.starts,
        &cov.ends,
        &cov.edge,
        ref_walk.as_ref(),
        &ref_steps_out,
        out,
    )
}
