# Architecture

Moved out of the README on 2026-12-04 to keep the README short. Maintenance notes for people and AI agents working on the code; users should read the [documentation](https://graphoscope.omgenomics.com/documentation).

## How it works

- **`.gbz.db`** files are [GBZ-base](https://github.com/jltsiren/gbz-base)'s
  random-access SQLite form of a `.gbz` graph (its `gbz2db` tool). The HPRC
  publishes them alongside the v2.1 graphs (~10 GB for GRCh38-based, ~11.6 GB
  for CHM13-based, roughly 1.8× the `.gbz`, with topology + sequences re-stored
  so they're seekable).
- **`query.wasm`** is this repo's own Rust program (`crates/reduce`, see
  [The locus query](#the-locus-query-cratesreduce)) compiled to `wasm32-wasip1`.
  It uses the GBZ-base library for the coordinate→subgraph extraction (with one
  SQL statement patched, the read lookup: `scripts/vendor-gbz-base.sh`), then simplifies the subgraph and aggregates its haplotype walks
  before emitting GFA. It runs in a Web Worker.
- **Context window.** The extracted subgraph is the requested locus plus a
  **context** margin (GBZ-base's `--context`, default **1,000 bp**): how far past
  the locus the graph is followed before haplotypes are cut off at the boundary.
  A haplotype that continues beyond it has its walk chopped there — the "off-locus
  exit" dangles you see in the graph view. It's adjustable in the UI (the
  *Context* field in the query popover) and via a `context=` URL param; larger
  reveals more of where those haplotypes go, at the cost of a bigger, denser
  subgraph.
- **`src/lib/vfs.ts`** backs the WASI filesystem with range requests
  (`HttpRangeReader`) or a local `File` (`BlobRangeReader`), with a 64 KiB block
  cache plus **adaptive readahead**: because SQLite's page access is clustered,
  a run of sequential block misses is coalesced into one larger range request
  (growing 1→2→…→32 blocks), which collapses round-trips to a remote host where
  latency dominates. SQLite only reads the pages it needs, so a locus query
  transfers a few MB regardless of DB size. (Measured against the v2.1 GRCh38
  database on S3: the example genes each fetch 3.4–4.3 MiB in 19–31 range
  requests of a ~10 GB DB; a 3.4 Mb window spanning the MHC fetches ~21 MiB in
  124 requests.)

## Visualizations

The parsed `Gfa` (from `src/lib/gfa.ts`) drives several views:

- **Reference-anchored graph layout** (`src/lib/graph/`) — a deterministic,
  reference-pinned layout. The default, *Strands*, pins the reference to a
  straight axis and force-relaxes each bubble into a column over the position it
  attaches to; *Skyline* instead places each bubble directly as horizontal lanes at
  true bp scale, which suits extremely dense loci. The layouts are picked from a
  list with a sketch of each. With optional reference-guided simplification
  (small-variant popping + unchop) and reference genomic coordinates drawn along
  the backbone. A **gene track** (`src/lib/graph/geneTrack.ts`, exon/UTR structure
  read from UCSC bigBed over HTTP range requests) sits under the backbone on the
  same reference axis.

  A **hover mode** menu on the graph's rail (the node / its bubble; the walks through it
  are a switch in the Walks panel) turns the graph itself into the quantitative view — the default, *the node*, is a
  plain tooltip, with the node's facts in the bar under the graph (a click keeps them
  there), and two richer modes are one switch away:
  - **Bubbles** — a *bubble* is anything that departs from the reference and
    survives simplification: a connected component of non-reference segments, or a
    skip edge (a deletion with no alternate node). They're catalogued straight from
    the reduced graph the viewer draws (`src/lib/graph/bubbles.ts`,
    `bubbles.test.ts`), anchored purely at the reference coordinates where they
    attach ("cut sites"). Hovering any node lights up every node of its bubble, and
    the bar under the graph reads out that bubble's **shortest and longest path** (in bases, as DAG
    paths over the bubble's links; a bubble whose subgraph contains a cycle, e.g.
    a self-looping tandem repeat, reports its total non-reference length for both),
    reference span, segment count and walk coverage. Deletion-only skip bubbles
    have no nodes, so their structural-link arc is made hoverable/clickable to
    inspect the same way.
  - **Walks** — hovering any node traces every walk that passes through it, each in
    its own color (a live, hover-driven version of the disco-walks spotlight).
    Hovering a deletion (skip) arc traces the walks that *take* that deletion —
    walks don't name their edges, but a walk takes a skip exactly when its projected
    path steps straight from the skip's two reference nodes with nothing between, so
    it's a cheap scan of consecutive steps. Walks live only in the full, unsimplified
    graph, so this loads the full-walk graph on demand (the same source disco uses)
    and indexes it once. (A *walk* is one W-line; a haplotype can be fragmented
    across several, so the counts are of walks, not haplotypes.)

  The walks live in the **pileup** (below): every distinct path through the window is a
  row named by how many walks take it, most common first. Click a row to trace it in the
  graph (the trace is pinned, listed over the graph and kept in the link as `pin=`);
  right-click it to **straighten** it, a layout mode that pins that one walk's
  off-reference segments to a single horizontal track a clear gap *below* the reference,
  laid out left-to-right in walk order so its alt alleles read as a second genome-browser
  track anchored near the reference nodes they branch from. The bubbles hanging directly
  off that walk get permission to settle down beside the track (a bounded BFS through
  non-backbone neighbors, exempt from the usual "stay above the line" push), while every
  unrelated bubble keeps force-relaxing above the reference (`straightenPath` in
  `forceLayout.ts`). The **disco-walks** button left of the graph: it spotlights every
  walk in turn. Straightening and disco-walks compose: straighten by one walk, then start
  disco to watch every other walk blink through that fixed arrangement. The walks live
  only in the full (unsimplified) graph, loaded when the pileup or disco asks for it. On
  the hosted locus browser they carry no sample names (a gbz-base subgraph extract does
  not identify which haplotype each walk is), so they are named `unknown` and traced as
  "Walk 1, 2, …"; on the `/gfa` viewer their real sample names are kept.

  Clicking a node (or a skip arc) **freezes** its highlight, so you can move off and
  pan/zoom around exploring what's connected. When a highlighted bubble or walk
  includes a strand chopped at the window edge, its off-locus **exit cue** is
  brightened and the inspector notes that it leaves the locus. Both modes are opt-in
  and each builds an index over the graph, so on a large locus the control warns
  before switching — Graphoscope's general rule is to show context by default unless
  it would slow the app, then keep it one switch away with a slow-down warning.
- **Simplify: On / Off.** *On* is the default and is the query's own
  simplification (below), with its threshold picked under the control. *Off* acts on
  what is in view: zoomed in, it draws every node of that stretch of reference alone,
  inside the simplified graph (`expand=contig:start-end`); with the whole locus in view
  it is the full graph (`simplify=off`). Nothing opens or folds by itself as the graph
  is panned or zoomed. Each shows how many nodes it went from and to underneath the
  control. The same choice is a button on the graph's rail, lit while Simplify is on.
  A whole uploaded GFA is shown as loaded.
- **Pileup** — one panel under the graph, open by default, switched off and on from the global rail (the
  lower half of the paired view switch) or with `pileup=0`. It lays out the sequence of every walk base
  by base along the graph's own nodes (no alignment is computed: the graph already says
  which bases correspond), across the stretch of reference in view when the
  reference-based graph is zoomed in to 6 kb or less (3 kb on a phone), otherwise
  across a window around the selected node. It reads the full graph in the background,
  while the graph above keeps its view and simplification; clicks and hovers map onto
  the simplified nodes that hold them. With no sample it shows every distinct walk as a
  row (most common first, named by how many walks take it); with a sample, the reads and
  calls go under the walks that matter (the most common and those the reads fit), or
  under every walk with **Walk rows: All** in its settings menu.
- **Three rails and one bar, no side panel.** The two views have the full width, and
  their controls are icon buttons in columns (SVG icons, `src/lib/Icon.svelte`), never
  over a drawing:
  - the **global rail**, left of both views, for what belongs to the whole picture: the
    node / link / walk counts (click for the query report), GFA, a
    paired switch that turns each view on or off (`graph=0` leaves the pileup alone, at
    full height), copy link, the one PNG button (the views that are on), the annotation pen (arrows with a
    few words on nodes, deletion arcs and calls; `note=` in the link, and in the PNG) and the theme;
  - the **graph's rail**, inside its box: Walks, Simplify on/off and reset view, with settings and keys at the
    foot. A base tile (T) shows or hides the bases of short nodes, and "Pileup follows
    the graph" keeps the pileup on the stretch the graph view is moved to (`follow=pileup`; the pileup's
    rail has the reverse, `follow=graph`). The hover mode is in
    the settings.
    **Walks** opens a panel listing every distinct path through the locus with its walk
    count; a click selects a path (the same selection as a clicked walk row of the
    pileup, `haps` in the link), a switch traces the walks through a hovered node, and a
    button plays through every path (disco-walks);
  - the **pileup's rail**, inside its box: linear mode, clear the selected walks, settings, and zoom buttons when switched
    on (`zoombuttons=1`). The pileup has no header row.
  - the **bar between the views** is the inspector: one line for what is hovered or
    selected (a node, call, gene, deletion or read; the pileup's stretch and counts
    otherwise), a **Details** button for a second row with everything about it
    (`details=1`; it never opens by itself), the calls stepper with its filter and the
    call sets' switches (`callfilter`). Stepping selects a call and moves the pileup to
    it; the graph view stays where it is. A node or a deletion arc shows the sample's
    read depth there as a small ribbon, drawn as on the graph. A call the
    filter leaves out is drawn faint on its track; the selected call carries its own
    short label there, so a PNG shows it.

  The graph's settings menu and the pileup's are the same
  component (`src/lib/settings/`): sections of segmented choices and switches, a line
  under each.
- **Assembly graph** layout (`src/lib/graph/assemblyLayout.ts`, under
  Reference-free) — a force layout that reads like an assembly-graph view: the
  reference as a backbone running left to right, each variant a visible bubble or
  loop. Each part has its own switch: collapse unbranched chains for the layout;
  bp→drawn-length presets (Compress pulls long and short nodes toward the mean so
  small alleles open into bubbles); route each deletion through a hidden node half
  the length it skips, drawn as a dashed arc; seed the reference along x and rotate
  it left to right; and, for drawing, Catmull-Rom smoothed flat-ended strands with
  tangent edges, a rainbow reference, width by haplotype carriage, and length
  labels. Best with Simplify on.
- **Raw data** (`src/lib/RawDataView.svelte`) — walks / segments / links / raw GFA. Opened from the GFA button on the global rail; "← Back to the graph" returns.

### Simplification playground

[`/playground`](https://graphoscope.omgenomics.com/playground) is a
standalone sandbox for the reference-guided simplification algorithm behind the
graph layout: the real HPRC loci first, then the synthetic examples that still
have alt alleles after Simplify, each in its own row, the original graph beside what Simplify makes of it at one shared threshold, with
the same exit cues the locus browser draws. It's where the simplification approach
gets prototyped and stress-tested independently of the main query flow — the
synthetic fixtures are also what the Rust unit tests assert on
(`crates/reduce/src/tests.rs`), including the trivial ones the page leaves out.

### Reads and calls (`src/lib/reads/`)

- **The query.** `query.wasm --reads /data/reads.db` extracts the same subgraph as the
  locus query, then asks GBZ-base's `ReadSet` for the alignments of a GAF-base that lie on
  it, clipped to it, and writes them as GAF with one extra header line, `@NL`, giving every
  node's length (the viewer needs the lengths of nodes that Simplify removed). The worker
  mounts the reads database beside the graph database, each read lazily by range request.
- **Placing reads** (`model.ts`). A GAF record is a walk plus a `cs` difference string;
  `placeRead` turns it into the stretch of each node the read covers and where it differs,
  in node coordinates. `buildReadTrack` adds the reads up over the graph on screen: depth
  in 20 bp bins along every drawn node (a merged node's members and their lengths, the
  reducer's `MB`/`ML` tags, place a position on it), and reads across every drawn link.
  On a simplified graph a read is projected the way Simplify projects a haplotype: it may
  only step along links the drawn graph has, so a read carrying a small allele that was
  folded away is not drawn on the large allele it was folded into.
- **Calls** (`calls.ts`). A site runs from a base on one node to a base on another, with
  the sample's two alleles spelled out over it. Each allele is compared with what every
  walk of the full graph spells between the same two bases, to count the walks that spell
  it. A vg VCF record (`vcfGraphCall`) becomes such a site
  from its boundary nodes (ID or `AT`): from the start node's last base to the end node's
  first, each allele spelled with those two bases (vg pads with the first only when an
  allele would be empty; a REF one base longer than its `AT` walk's interior is padded).
  A record of a graph caller's VCF (one that declares `AT`) with no `ID` or `AT`
  (`vcfPositionCall`) becomes a site by its position on the reference walk drawn: REF and
  the next base, so an insertion after REF's last base is still between two of its bases.
- **gRef** (`../gref.ts`). A node → (contig, offset, strand) index, filled from a graph's
  `gref_` paths, or from a nested VCF's records: the REF `AT` walk lies on CHROM starting
  at POS (POS+1 when padded). vg writes only sites with variation, so `fillGrefGaps` places
  the invariant nodes between two records by the one walk whose length is exactly the gap
  (left alone when two fit, as an SNP's two alleles do). The segments table
  (`*.gref-segs.tsv.gz`, a few MB per HPRC graph, fetched once) says which `_alt` contigs
  hang off a window.
- **Pileup** (`pileup.ts`, `PileupPanel.svelte`). The walks' node columns, with reads
  as rows packed like a genome browser's. A read on an allele that is not on the reference
  lies on that allele's columns, and a base is marked only where it differs from the
  allele. `findDifferences` lists the places where reads agree on a difference from the
  node under them (4 reads and a quarter of those there); the panel counts them, says how
  many are on nodes off the reference, and steps through them. A node with reads on it is
  always given its columns, also where a site has more alleles than the layout keeps.
- **`crates/tracks`** holds `gam2gaf`, a native GAM → GAF converter that follows vg's GAF
  conventions (`cs`, `bq`, `fn`/`fp`, soft clips as insertions), for machines without vg.

## The locus query (`crates/reduce`)

The wasm at `static/query.wasm` is built from **`crates/reduce`**, this repo's own
Rust crate. It does three things per query:

1. **Retrieve** the locus subgraph, using
   [GBZ-base](https://github.com/jltsiren/gbz-base), pinned and vendored by
   `scripts/vendor-gbz-base.sh` with two SQL statements patched (how the blocks of
   reads on a window are found, and how they are counted when the file opens) — retrieval is what it's for, and it's the only
   thing it does here.
2. **Simplify** the subgraph, in two stages, then merge non-branching chains.
   Stage 1 (`src/simplify.rs`) collapses small reference-anchored superbubbles
   onto the reference: a site collapses only if its *longest* entry→exit path is
   under the threshold (capped at 50 bp), so a small deletion spanning a long
   reference stretch survives, and only if no haplotype walk starts or ends on one
   of its alt nodes (a walk's end is evidence; stage 2 keeps it). Stage 2 (`src/alleles.rs`) works per haplotype:
   it cuts the graph into sites along the reference, reads each haplotype's
   allele at each site from its walk, and folds every allele into the first
   kept allele (the reference first, then the most carried) that differs from it
   by no single variant at least the threshold. Alleles that start or stop
   inside a site — a haplotype leaving the window, or a path that ends in the
   pangenome — only fold into alleles that start and stop at the same place, so
   no exit is lost. The site then keeps only the kept alleles' nodes and links,
   and every walk is rewritten to its kept allele. So every link drawn is one a
   haplotype uses, every haplotype is still a path through the graph, and none
   is moved by a variant of the threshold or more. The threshold (`--max-variant`,
   50 bp by default) is the *variants under* control beside *Simplify*; changing it
   re-runs the query.
3. **Aggregate the walks** (`src/coverage.rs`): count how many distinct haplotype
   walks cross each node and each oriented edge (`>1<2` uses `L 1 + 2 -`, not
   `L 1 + 2 +`; a self-loop `>5>5` counts on `L 5 + 5 +`), emit those as `WC` tags,
   and drop the walks.

Step 3 is the reason large loci render at all. Haplotype walks are ~97% of a GFA's
bytes on a repetitive locus (measured on the v2.0 graph: 48.5 MB of a 49.8 MB LPA
query), and once parsed into per-step JS objects they dominate the browser's
heap. Counting them here instead means what the browser holds is governed by
graph topology, not haplotype count — for that LPA query, 404 MB of parsed heap
became 7.6 MB. (On the v2.1 GRCh38 graph, LPA reduces from 10,238 to 467 nodes.)

The output is a "reduced" GFA: segments and links carrying `WC:i:<n>` coverage
tags (plus `WS`/`WE` counts of walks starting/ending at a node), an `X` line of
locus-level counts (with `DS`/`DL`/`DW` for `S`, `L` and `W` lines that failed to parse
and `PI` for ignored `P` lines, when there are any; a file with no `RS:Z:` reference
gets a warning on stderr), and only the reference `W` line. The full, unsimplified
subgraph with every walk (`--raw`) is fetched separately on demand — for the
walk tracing, the pileup, the "show all nodes" view and the
GFA download — when the device can hold it.

```sh
scripts/build-wasm.sh     # → static/query.wasm
```

`static/query.wasm` is checked in deliberately, so a clone builds and deploys with
no Rust toolchain and the Pages workflow stays a plain static build. Rebuild it
(and commit the result) only when `crates/reduce` changes.

The script fetches a pinned `simple-sds` and applies
`scripts/simple-sds-wasm32.patch` — it doesn't build for 32-bit wasm as published
(it defaults to a `libc`/mmap feature wasm lacks, and two size constants overflow a
32-bit `usize`). Tested on Apple Silicon; for another host change `WASI_SDK_ARCH`
near the top of the script (e.g. `x86_64-linux`).

You can also run it natively, which is useful for debugging a locus:

```sh
cd crates/reduce && cargo build --release
./target/release/graphoscope-reduce --sample GRCh38 --contig chr5 \
  -i 70925029..70953942 /path/to/hprc-v2.1-mc-grch38.gbz.db
```
