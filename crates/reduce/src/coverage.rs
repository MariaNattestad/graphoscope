//! Walk aggregation: instead of shipping every haplotype's step list to the
//! browser, count how many distinct walks cross each node and edge, and let the
//! walks themselves be dropped.
//!
//! This is the memory win. On a large or repetitive locus the haplotype walks
//! are ~97% of the GFA bytes (measured on a real 49.8 MB LPA query), and once
//! parsed into per-step JS objects they dominate the browser's heap. The counts
//! here carry everything the viewer's coverage heatmaps actually need.
//!
//! Counting is per *distinct walk*, once per node — matching `pathCoverage` in
//! `src/lib/graph/forceLayout.ts`, so a walk revisiting a node still counts
//! once. The reference walk is excluded (it is the backbone, not coverage).
//!
//! Edges are counted per *oriented* edge (`edge_key`): a walk `>1<2>3` uses
//! `1+ -> 2-`, not `1+ -> 2+`. A self-loop (`>5>5`, a tandem repeat unit) is an
//! edge like any other and is counted. Each walk counts once per edge however
//! often it crosses it, like the node counts.
//!
//! Walks are folded in one at a time and discarded, so this pass holds one walk
//! plus O(nodes + edges) of counts. (That bound is for this pass only; stage 2's
//! allele tally in `alleles.rs` holds every distinct allele's steps per site.)

use std::collections::{HashMap, HashSet};

use crate::gfa::{edge_key, EdgeKey};

pub struct Coverage {
    /// Distinct non-reference walks through each output segment, by index.
    pub node: Vec<u32>,
    /// Distinct non-reference walks across each oriented output edge, keyed by
    /// `edge_key` (so `a+ -> b+` and its reverse reading `b- -> a-` are one key).
    pub edge: HashMap<EdgeKey<u32>, u32>,
    /// Non-reference walks that *begin* at each segment, and that *end* there.
    ///
    /// A walk that stops inside the graph — rather than at the subgraph boundary
    /// or the far side of a bubble — is the tell for a fragmentary or artifactual
    /// haplotype. The viewer surfaces these on node click; counting them here is
    /// what keeps that diagnostic alive now that the walks themselves are gone.
    pub starts: Vec<u32>,
    pub ends: Vec<u32>,
    pub non_ref_walks: usize,
    // Scratch reused across walks so counting allocates nothing per walk.
    seen_nodes: HashSet<u32>,
    seen_edges: HashSet<EdgeKey<u32>>,
}

impl Coverage {
    pub fn new(segment_count: usize) -> Self {
        Coverage {
            node: vec![0; segment_count],
            edge: HashMap::new(),
            starts: vec![0; segment_count],
            ends: vec![0; segment_count],
            non_ref_walks: 0,
            seen_nodes: HashSet::new(),
            seen_edges: HashSet::new(),
        }
    }

    /// Folds one non-reference walk record (already rerouted and chain-mapped) in. `weight` is how many haplotypes that record
    /// stands for (its `WT` tag, or 1 when GBZ-base emitted every haplotype
    /// separately) — so the coverage numbers count haplotypes, matching `TW`,
    /// rather than counting deduplicated records.
    pub fn observe(&mut self, steps: &[(u32, bool)], weight: usize) {
        self.non_ref_walks += weight;
        let w = weight as u32;

        if let (Some(&(first, _)), Some(&(last, _))) = (steps.first(), steps.last()) {
            if let Some(c) = self.starts.get_mut(first as usize) {
                *c += w;
            }
            if let Some(c) = self.ends.get_mut(last as usize) {
                *c += w;
            }
        }

        self.seen_nodes.clear();
        for &(idx, _) in steps {
            if self.seen_nodes.insert(idx) {
                if let Some(c) = self.node.get_mut(idx as usize) {
                    *c += w;
                }
            }
        }

        self.seen_edges.clear();
        for wd in steps.windows(2) {
            let ((a, ra), (b, rb)) = (wd[0], wd[1]);
            // `a == b` is a self-loop step (`map_walk` only merges steps inside
            // a chain), so it is counted too.
            let k = edge_key(a, ra, b, rb);
            if self.seen_edges.insert(k) {
                *self.edge.entry(k).or_insert(0) += w;
            }
        }
    }
}
