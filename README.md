# Graphoscope

**Type a gene, get its pangenome graph.** Graphoscope explores the HPRC human
pangenome straight from the browser, with nothing to install and no server:
pick a locus, and it pulls just that region of the graph and draws it against
the reference.

**[Try it: graphoscope.omgenomics.com](https://graphoscope.omgenomics.com/)**

![LPA on CHM13 across all 465 HPRC haplotypes, simplified from 27,534 nodes to 123](docs/images/lpa.png)

*LPA on CHM13 across all 465 HPRC haplotypes, simplified from 27,534 nodes to 123,
in the browser. The loops and arcs are LPA's KIV-2 repeat: 5.5 kb units whose copy
number varies widely between people (fewer copies mean higher Lp(a), a
heart-disease risk factor). The 5.5-5.6 kb loops are extra copies, and haplotypes
with fewer copies than CHM13 skip whole units.*

## What you can do

### Simplify a tangle into its structure

Real loci are dense. Reference-guided simplification pops small variants and
merges unbranching runs, so the large-scale structure shows. At C4A and C4B, 4,990
nodes become 29.

| Simplify off: 4,990 nodes | Simplify on: 29 nodes |
|---|---|
| ![C4A and C4B with simplification off](docs/images/c4-simplify-off.png) | ![C4A and C4B with simplification on](docs/images/c4-simplify-on.png) |

C4A and C4B sit in tandem RCCX modules, and each C4 gene is long (L) or short (S)
depending on a HERV-K(C4) retrovirus in intron 9 (Blanchong et al. 2000, *J Exp Med*
191:2183). Graphoscope recovers that known structure, and each walk reads as one of
the published arrangements.

### Trace individual haplotypes

![An insertion on chr20 with the 49 walks through it traced](docs/images/trace-walk.png)

Hover a node to trace every walk through it, each in its own color. This 689 bp insertion on chr20 is carried by 49 walks, traced here around its loop and along the reference (`hover=walks` in a link). The disco-walks button left of
the graph flashes many haplotype walks in rapid succession.

### Inspect bubbles

![A 6,233 bp LINE-1 insertion next to HLA-A, carried by 6 haplotypes](docs/images/inspect-bubble.png)

Click a bubble for its size: next to HLA-A, a 6,233 bp LINE-1 insertion carried by
6 haplotypes. Each bubble shows its longest and shortest paths and its reference
span, giving an overview of how much variation each locus has.

### Drop down to the bases

![Base-level multiple sequence alignment lined up with the graph](docs/images/msa.png)

The pileup shows individual bases, lined up with the graph above, for detailed
comparison of haplotypes: every distinct walk is a row, and with a sample loaded its reads
and calls go under them.

### Lay a sample's reads and variant calls over the graph (beta)

Reads and variants are in beta: variant calling within a pangenome graph is still being
developed, and so are its formats. They are on the main page: in the query menu, Reads and
variants offers None (the graph alone, the default), the HG003 example, or your own files.
Old `/experimental` links redirect to `/` with their parameters. The
[documentation](https://graphoscope.omgenomics.com/documentation) covers it for users:
[reads and variants](https://graphoscope.omgenomics.com/documentation/reads-and-variants)
(formats, which graph to align to, making and hosting your own files, the manifest),
[the HG003 example](https://graphoscope.omgenomics.com/documentation/hg003) (how it was made,
gRef coordinates, example loci) and a [tutorial](https://graphoscope.omgenomics.com/tutorial).
Every URL parameter is in [`static/llms.txt`](static/llms.txt).

Give it reads aligned to the graph and a VCF of calls, and it draws them on the graph itself.
Nothing is surjected onto the linear reference first, so what the graph knows is kept:

- **Read depth is a ribbon along every node**, and every link is as thick as the reads
  that cross it. A read that carries an allele the graph has lies on that allele's node.
- **Each call is a dot on the node it sits on**, in its call set's color (each caller its
  own color). A half disc is one copy, a whole disc both. Clicking a call names it in the
  bar between the two views; its **Details** row gives the count
  of walks in the graph that spell each allele ("N of M walks"; counts are of
  [walks, not haplotypes](https://graphoscope.omgenomics.com/documentation/reads-and-variants#walks)).
- **The pileup shows reads base by base on the graph's node columns**, under the
  reference and the pangenome's haplotype groups, with one row per caller above the reads.
  Click a walk row to select it (hovering it previews its trace in the graph): the reads are split between it and the reference,
  and the walk is traced in the graph view in the same color. The
  **Linear mode** button on the pileup's rail (`columns=reference`) hides every allele off the reference and leaves it as a mark on the
  reference columns, as a genome browser draws them. Try it on
  [the HG003 example](https://graphoscope.omgenomics.com/?dataset=https://graphoscope-data.s3.us-west-2.amazonaws.com/hprc-v2.1/hg003/dataset.json&sample=HG003&ref=grch38&locus=chr20:43643100-43646100&pileup=1)
  with the pileup open. What every pileup control does is in `llms.txt` (`pileup`,
  `readcolor`, `columns`, `callview`, `haps`). The bar steps through the calls and filters
  them (`callfilter`: longer than 1 bp, 50 bp or longer, or where the callers differ).

![HG003 at chr20:2,241,100-2,241,500: a big insertion with more insertions inside it in the graph view, vg call and DeepVariant rows under it, and the read pileup with reads split between two picked walks](docs/images/hg003-nested-insertion.jpg)

*HG003 (Illumina, 40×) at a big insertion in a big insertion on chr20, on the HPRC v2.1
graph. Above, the graph view, with each caller's calls in its own row. Below, the read
pileup: two walks are picked (a click on each, or `haps=` in the link), and the reads are
split by which one each is closest to: 60 reads with one, 88 with the other.
[Open this view](https://graphoscope.omgenomics.com/?dataset=https://graphoscope-data.s3.us-west-2.amazonaws.com/hprc-v2.1/hg003/dataset.json&sample=HG003&ref=grch38&locus=chr20:2241100-2241500&pileup=1&bases=0&haps=unknown%2318%23chr20,unknown%2312%23chr20).*

| A small insertion and deletion, with the pileup | A call and its VCF records |
|---|---|
| ![HG003 at chr20:63,626,170-63,626,390: a 29 bp insertion and a 44 bp deletion, with both callers' rows and the reads below](docs/images/reads-small-indels.png) | ![A heterozygous T>G call at chr20:2,240,188 with the vg call and DeepVariant records in the Details row](docs/images/call-vcf-records.png) |
| *HG003 at a 29 bp insertion (chr20:63,626,230) and a 44 bp deletion (chr20:63,626,313), both on the same copy and called by both callers. In the pileup, reads on the insertion's own columns are gold and reads with the deletion show a white line across it. [Open this view](https://graphoscope.omgenomics.com/?dataset=https://graphoscope-data.s3.us-west-2.amazonaws.com/hprc-v2.1/hg003/dataset.json&sample=HG003&ref=grch38&locus=chr20:63626170-63626390).* | *A heterozygous T>G at chr20:2,240,188 that both callers report. Details shows each caller's VCF record, every column under its name; the node walks in vg call's `AT` light their nodes when hovered. [Open this view](https://graphoscope.omgenomics.com/?dataset=https://graphoscope-data.s3.us-west-2.amazonaws.com/hprc-v2.1/hg003/dataset.json&sample=HG003&ref=grch38&locus=chr20:2241100-2241500&call=chr20:2240188&details=1).* |

#### Coordinates off the reference: gRef

A base inside an insertion has no reference coordinate. vg's [Graph Reference (gRef)
coordinates](https://github.com/vgteam/vg/wiki/Graph-Coordinates-(gRef)) give it one, on an
`_alt` contig per stretch of inserted sequence (`chr20_278_alt:26`);
[the HG003 page draws it](https://graphoscope.omgenomics.com/documentation/hg003#gref).
The bar under the graph (its Details row) gives a node off the reference its gRef span, from the graph's own `gref_`
paths (try [`/gfa?example=gref&select=11`](https://graphoscope.omgenomics.com/gfa?example=gref&select=11))
or from a nested gRef VCF on the hosted graphs. Given a nested gRef VCF (`vg deconstruct -a`,
`vg call -A`, or HPRC's own `*.gref.vcf.gz`) as `calls=`, Graphoscope reads HPRC's gRef
segments table to find the `_alt` contigs hanging off the window and places each record on
the graph's nodes by its `AT` walks:

```
/?ref=chm13&locus=chr20:45868700-45869320&simplify=off&sample=HG00621&calls=https://s3-us-west-2.amazonaws.com/human-pangenomics/pangenomes/freeze/release2/minigraph-cactus/v2.1/hprc-v2.1-mc-chm13/gref/hprc-v2.1-mc-chm13.gref.vcf.gz
```

An 18 kb insertion at chr20:45,869,088 (`chr20_278_alt`): HG00621's 16 variants inside it
land on the insertion's nodes, and the G>A at `chr20_278_alt:26` is spelled by 69 of the
70 walks that cross it, as the VCF's AC=69/AN=70 says.

**Hosted examples.** The query menu's example choices, the places to look shown while one is loaded, the
loci on [`/documentation/hg003`](https://graphoscope.omgenomics.com/documentation/hg003#loci)
and the [tutorial](https://graphoscope.omgenomics.com/tutorial) all come from one list,
`src/lib/examples.ts`: add a dataset or a locus there. A dev build reads the examples from
`VITE_EXAMPLES_BASE` (a local folder served by `scripts/db-server.mjs`) when it is set.

#### Making the files

[Reads and variants](https://graphoscope.omgenomics.com/documentation/reads-and-variants)
(`src/routes/documentation/reads-and-variants/+page.svelte`) says which files to bring, how to
build and host them, and the manifest's keys. Every file is optional. The commands, one by one
(`scripts/index-sample.sh` runs them for one sample and writes the manifest;
`scripts/publish-dataset.sh` puts the result on an S3 bucket with the CORS rule a browser
needs):

| Input | Format | How to make it |
| --- | --- | --- |
| Graph | [GBZ-base](https://github.com/jltsiren/gbz-base) `.gbz.db` of the graph the reads were aligned to, or of a graph that contains it | `gbz2db graph.gbz` |
| Coverage | Graphoscope coverage track `.cov.db`: reads on every node and across every edge, split by mapping quality | `graphoscope-index coverage -o sample.cov.db sorted.gaf.gz ...` |
| Calls | A VCF (`.vcf.gz` with its `.tbi`), best a gRef VCF from vg; several callers' VCFs can be loaded side by side (`calls=` given more than once) | `bgzip calls.vcf && tabix -p vcf calls.vcf.gz` |
| Reads | GBZ-base **GAF-base** `.gaf.db`, one file or one per contig (`{contig}` in the URL), plus a small companion of wide-spanning reads | `gafsort reads.gaf.gz \| bgzip > sorted.gaf.gz`, `graphoscope-index split -o wide.gaf sorted.gaf.gz > main.gaf`, `gaf2db --ref-free graph.gbz` each, then `graphoscope-index compact *.gaf.db`. From GAM: `vg convert --gam-to-gaf`, or this repo's `crates/tracks` `gam2gaf --gbz graph.gbz reads.gam` where vg isn't installed |

**The reads must be aligned to the graph you view**
([why](https://graphoscope.omgenomics.com/documentation/reads-and-variants#match)).
`src/lib/reads/graphCheck.ts` checks it: a GAF record's walk length must equal the sum of
its nodes' lengths in the graph shown, and a coverage track cannot leave more of a node
uncovered than the node has. On a 40× Illumina sample (HG002) aligned to the
`hprc-v2.1-mc-grch38-eval` benchmark build and viewed on the stock graph, 48 of 162 nodes
of a 3 kb window failed the coverage check and every read failed the length check.

A GAF-base straight from `gaf2db` works too, but slowly from a remote host, for three
reasons these steps remove:

- Without `--ref-free`, the database holds no node sequences, and the lookup fetches the
  record of every node of every read it decodes from the multi-gigabyte graph database
  instead: dozens of scattered round trips. Stored inside, they add about 7% to the file.

- Its index of which block holds which nodes is sorted by each block's first node, and
  the lookup (blocks starting before the window's end and ending after its start) can use
  only half of that: it walks the index from the beginning up to the window. That is a
  hundred pages on one chromosome and megabytes on a whole genome, scattered through the
  file. `compact` lists the few blocks that cover a long range of nodes (about 1 in
  1,000) in a small table, so the lookup can enter the index right next to the window and
  read a few pages whatever the file's size; then SQLite's `VACUUM` puts each table's
  pages side by side. One whole-genome file is therefore as fast as one per chromosome.
- A read split between two far-apart places makes its whole block of a thousand reads a
  candidate for every window between the two, and every candidate is decoded. `split`
  moves those reads (about 1 in 2,000) into a database of their own, a megabyte or less
  per chromosome, which the manifest names as `readsWide`.

On a 40× Illumina sample (HG002), chr20, opening the pileup went from 111 requests to 11
on a first visit and 7 after, with the same reads returned. On that sample's whole genome
(927 million reads in one 28 GB file) a first pileup reads 2.5 MB of that file, and the 12.6 MB of wide-spanning
reads once; a pileup anywhere after that reads under 1 MB.

To open files on this machine, serve their folder with CORS and range requests
(`node scripts/db-server.mjs path/to/dataset-folder 8787`) and open
`/?dataset=http://localhost:8787/dataset.json&locus=chr20:1559000-1562000`.

#### No server: every file is read by range request

Graphoscope is a static site, and so is its data. Each file above is indexed by graph
node, and the browser fetches only the 64 KiB blocks a window's nodes fall in:

| What the view needs | Read from | When | Cost of a 100 kb window of a 40× Illumina sample (HG002) |
| --- | --- | --- | --- |
| Depth ribbons, reads on links | coverage track | every query, at any width | 2 to 7 requests, 0.1 to 1 MB |
| Call dots and the calls stepper | VCF, through its tabix index | every query | a few requests, tens of kB |
| The pileup | GAF-base | only when the pileup opens, for the stretch it shows | about 1,100 reads for 1.8 kb |

For scale, on the same 40× sample: coverage of chr20 to chr22 is 25 MB where the reads themselves are 1.6 GB. A
500 kb window draws with about 30 MB of JavaScript heap, because no read is in memory
until the pileup asks for some.

Fetched blocks are kept in a bounded in-memory cache (64 MiB per file) and in the
browser's origin-private file system (128 MiB per file), so a locus seen before, and the
index pages of every file, cost no network on a later visit. `window.graphoscope.fetch`
reports what each read of the current view cost.

The coverage track stores, per node, the number of reads on it and the bases those reads
left uncovered, so depth is exact without the builder ever needing the graph; and per
edge, the reads that step straight across. Both are split at mapping quality 5: depth
from reads the aligner was unsure where to place (low mapping quality) is drawn as an orange core inside the ribbon,
which is what a collapsed or duplicated sequence looks like. MAPQ 255 ("not available")
is counted with the 5-or-more reads, not as low.
A node's depth is the number of reads covering each of its bases, averaged along the
node, with a read counted once per node however often its walk visits it (`>5>6>5` is
one read on node 5, as in reads mode); a node a read visits more than once counts as fully
covered by it, and bases a read deletes inside a node count as covered. A link counts
every crossing.

Reads are standard [GAF](https://github.com/vgteam/vg/blob/master/doc/static/GAF.md), and
GAF-base is GBZ-base's own index for them, so the query stays what it was: a few range
requests into a file on a static host. How each kind of VCF is placed (a graph caller's by
`ID`/`AT`, any other along the reference), and the `.calls.tsv` table nothing hosted uses, is
in `llms.txt` under `calls`.

### Bring your own graph

Drop any GFA file on [`/gfa`](https://graphoscope.omgenomics.com/gfa). It
is parsed in your browser and never uploaded.

- Any format: GFA 1.1 walks, GFA 1.0 paths (vg, odgi), minigraph rGFA, or a bare assembly graph
- A gRef graph's `gref_` paths give nodes inside insertions their gRef coordinates
- Pick the reference: any walk or path can be the straight axis (the Backbone button on the graph's rail, or `backbone=` in the link)
- Every layout, including a force-directed assembly graph view
- Click a walk row in the pileup to trace it, or straighten it under the reference
- Graph report: N50, depth, dead ends, components (under the counts button on the global rail, with a segment lookup)
- The same rails and buttons as the locus browser: Simplify (run in your browser, for a file with walks or paths),
  the Walks panel for walks and paths alike, the pileup, the GFA tables and download, link, PNG and annotations
- What a file cannot have is said where the button is: a GFA with no walks or paths keeps a dimmed Walks button
  named "no walks or paths in this GFA"; the gene track, off-locus exits, and reads and calls are for the hosted graphs

| Fruit fly, 16 strains | Assembly graph, no reference |
|---|---|
| ![Cyp6g1 in D. melanogaster across 16 strains](docs/images/fly.png) | ![Bandage's plasmid test assembly](docs/images/assembly-graph.png) |
| *Cyp6g1 across 16 strains, with the dm6 reference as the axis. Tracing haplotypes reveals the full structure.* | *Bandage's plasmid test assembly in a reference-free layout.* |

### Experimental: gfaidx indexes

[`/gfaidx`](https://graphoscope.omgenomics.com/gfaidx?index=chr21&locus=SOD1)
opens a [gfaidx](https://github.com/fawaz-dabbaghieh/gfaidx) index (Dabbaghie &
Steinegger) instead of a GBZ-base database, still with no server. Its
haplotypes come back named, but a query is about ten times slower, so the
locus browser stays the main way in. How to build, host and open your own,
and how it runs in the browser: [`/documentation/gfaidx`](https://graphoscope.omgenomics.com/documentation/gfaidx).

## Data

Two HPRC **Release 2 (v2.1)** Minigraph-Cactus graphs are built in, switchable in
the UI:

- **GRCh38-based** (`hprc-v2.1-mc-grch38.gbz.db`, reference `GRCh38`)
- **CHM13-based / T2T** (`hprc-v2.1-mc-chm13.gbz.db`, reference `CHM13`)

Both are read directly from the public `human-pangenomics` S3 bucket (see
[Data hosting](#data-hosting)); nothing is downloaded up front.

Graphoscope is open source (MIT). It builds on the HPRC and the Minigraph-Cactus
team, [GBZ-base](https://github.com/jltsiren/gbz-base) (Sirén, Paten),
browser_wasi_shim and Bandage. AI agents can drive it entirely through URLs, see
[Query by URL](#query-by-url-and-for-ai-agents).

---

# Technical details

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

## Gene-name lookup

The Locus field accepts a gene symbol (e.g. `HLA-A`) and resolves it to
coordinates. Lookups use compact per-assembly maps shipped as static assets
(`static/genes/genes-{grch38,chm13}.json`), loaded lazily. Regenerate them with:

```sh
node scripts/build-genes.mjs grch38 gencode.v46.basic.annotation.gtf.gz
node scripts/build-genes.mjs chm13  chm13v2.0_RefSeq_Liftoff_v5.2.gff3.gz
```

(GRCh38 from GENCODE; CHM13 from the T2T-CHM13v2.0 RefSeq Liftoff annotation.)

## Query by URL (and for AI agents)

A query is a shareable link: `ref` (`grch38` or `chm13`), `locus` (a gene symbol or
`contig:start-end` on that reference) and optional `context` (bp past the locus that
haplotypes are followed, default `1000`; see [How it works](#how-it-works)). The view is in
the link too (layout, theme, zoom, selection, marks, the pileup's settings and more): the
address bar is rewritten as you change the view, the copy-link button left of the graph copies it, and
exported PNGs embed it as a `Source` text chunk. Unknown parameters and values that don't
parse are listed in a banner rather than dropped silently.

Every parameter, with its values and defaults, is in [`static/llms.txt`](static/llms.txt)
(served at [`/llms.txt`](https://graphoscope.omgenomics.com/llms.txt), written for AI agents);
the parameters themselves are defined in `src/lib/urlState.ts`. Scripts and agents should pass
`genes=0` unless they need genes: the gene track is fetched live from UCSC's servers.

```
# GRCh38-based graph, by gene symbol
https://graphoscope.omgenomics.com/?ref=grch38&locus=SMN1

# CHM13-based (T2T) graph, by coordinates, following haplotypes further
https://graphoscope.omgenomics.com/?ref=chm13&locus=chr6:161783171-162011762&context=50000

# a figure: a labelled region, light background, no UI, fixed size
https://graphoscope.omgenomics.com/?ref=grch38&locus=SMN1&mark=chr5:70,940,000-70,941,000,region%20of%20interest&theme=light&chrome=0&size=1600x900

# a bundled GFA with two haplotypes traced
https://graphoscope.omgenomics.com/gfa?example=mlph&pin=HG00438%231&pin=HG00621
```

### Knowing when a page is ready

Don't wait a fixed time before a screenshot. The locus browser and `/gfa` set
`<html data-status>` through `loading` → `querying` → `layout` → `drawing` →
`done` (or `error`), mirror it at the end of the tab title, and expose
`window.graphoscope` (`status`, `error`, `warnings`, `query`, `complexity`,
`layoutMs`, `fetch`, `sample`, and a `ready` promise; `llms.txt` describes each). `done`
means the layout, gene track and marks are drawn, a sample's coverage, calls and reads are
in, and nothing is animating. Layouts are deterministic, so the same link at the same
`size` gives the same pixels.

```js
await page.goto(url);
await page.waitForSelector('html[data-status="done"], html[data-status="error"]');
```

### Machine-readable endpoint: `/api`

For agents and scripts, `/api` runs the same query and returns **graph-complexity
stats as JSON** instead of the visualizations. It takes the same params as the app
(`ref`, `locus`, and optional `context`; default `1000`) and echoes the effective
`context` back in the response:

```
https://graphoscope.omgenomics.com/api?ref=grch38&locus=SMN1
https://graphoscope.omgenomics.com/api?ref=chm13&locus=LPA
https://graphoscope.omgenomics.com/api?ref=grch38&locus=SMN1&context=50000
```

```jsonc
{
  "ok": true,
  "query": { "graph": "grch38", "referenceSample": "GRCh38",
             "input": "SMN1", "gene": "SMN1",
             "contig": "chr5", "start": 70925029, "end": 70953942, "span": 28913,
             "context": 1000 },
  "complexity": {
    "nodes": 151, "nodesBeforeSimplification": 1400,
    "links": 221, "linksBeforeSimplification": 1975,
    "walks": 391, "walkRecords": 391,
    "totalSequenceBp": 61269, "referencePathBp": 52960,
    "variantSites": 388, "snps": 408,
    "nodesRemoved": 427, "basesRemoved": 466, "unchopMerges": 822,
    "simplified": true
  },
  // elapsedMs varies with network latency and the browser's cache
  "fetch": { "requestCount": 12, "bytesFetched": 3735552,
             "dbSizeBytes": 10050412544, "elapsedMs": 1056 }
}
```

**How to consume it.** Graphoscope has no backend — it's a static site on GitHub
Pages, and the query engine (`query.wasm` + HTTP range requests) only runs in a
browser. So `/api` is **not** a plain HTTP endpoint you can `curl`; the JSON is
produced client-side. A caller needs a JS-capable / headless browser (Puppeteer,
Playwright, or an agent's browser tool):

1. Navigate to `/api?ref=…&locus=…`.
2. Wait until `<main>`'s `data-status` attribute is `done` (or `error`) — it
   starts at `loading` while the wasm query runs.
3. Read the JSON from `#result`'s text, or from `window.graphoscopeResult`.

An error returns `{ "ok": false, "error": "…", "query": { … } }` with the same
`data-status="error"` signal. The response shape is defined in
`src/lib/apiReport.ts`.

### Keeping the AI-facing docs in sync

Agents learn the app from `static/llms.txt`, `/api`'s help and this README, not
from the UI. So a UI change that adds, renames or removes a setting, layout,
color mode, example or loading step is incomplete until it is reflected in
these places:

| What changed | Update |
| --- | --- |
| A view setting (new control, renamed option, new default) | `PARAMS` and the parser in `src/lib/urlState.ts`; seed it from `initialView` and report it in the `onParams` effect in `src/lib/graph/GraphLayoutView.svelte`, so a link sets it and the address bar follows it |
| A layout or color mode added, renamed or removed | `src/lib/graph/layoutModes.ts` / `colors.ts`, plus any alias in `parseLayoutMode` (`urlState.ts`) |
| A `/gfa` example | give it an `id` in `EXAMPLES` (`src/routes/gfa/+page.svelte`) |
| A `/gfaidx` index that can be opened by name | give it an `id` in `EXAMPLES` (`src/routes/gfaidx/+page.svelte`) |
| Any of the above | `static/llms.txt` (the parameter reference and its examples) |
| A new async step before the picture is final (a fetch, a second layout pass, an animation) | keep `done` after it: `onRenderState` in `GraphLayoutView.svelte`, `isSettled()` in `GraphCanvas.svelte`, and the `setAgentStatus` calls in `src/lib/LocusBrowser.svelte` (the page behind `/` and `/experimental`), `src/routes/gfa/+page.svelte` and `src/routes/gfaidx/+page.svelte` (`src/lib/agentStatus.ts` defines the states) |
| `/api` params or response shape | `API_PARAMS` and `help()` in `src/routes/api/+page.svelte`, `src/lib/apiReport.ts`, and the JSON example above |
| A new page | `initAgentStatus` in its `onMount`, a `pages` entry for its params in `urlState.ts`, a line in `llms.txt`'s page list, and a `<url>` in `static/sitemap.xml`; a documentation page goes under `src/routes/documentation/` with a line on the hub (`/documentation`) |
| A new kind of sample data (a file format, a track) | its loading status in `onRenderState`'s wait list, its counts in `setAgentSample` (`src/lib/LocusBrowser.svelte`), and `llms.txt`'s sample section (the parameter, the manifest key, what is drawn) |

`src/lib/urlState.test.ts` fails when `llms.txt` is missing a parameter, layout id,
color mode, `/gfa` example id or `/gfaidx` index id, and the "links for agents" tests in
`e2e/offline.spec.ts` check that a link reaches `done` with its settings applied.
Prose, defaults and examples aren't checked, so read the `llms.txt` lines you touch.

## Data hosting

The app reads the two `.gbz.db` files straight from the public
`human-pangenomics` AWS Open Data bucket, which serves them with CORS and HTTP
range support (see `DB_BASE` in `src/lib/graphs.ts`):

```
https://human-pangenomics.s3.amazonaws.com/pangenomes/freeze/release2/minigraph-cactus/v2.1/hprc-v2.1-mc-grch38/hprc-v2.1-mc-grch38.gbz.db
https://human-pangenomics.s3.amazonaws.com/pangenomes/freeze/release2/minigraph-cactus/v2.1/hprc-v2.1-mc-chm13/hprc-v2.1-mc-chm13.gbz.db
```

To serve a different graph, build its database from the `.gbz` with GBZ-base:

```sh
aws s3 cp --no-sign-request \
  s3://human-pangenomics/pangenomes/freeze/release2/minigraph-cactus/v2.1/hprc-v2.1-mc-grch38/hprc-v2.1-mc-grch38.gbz .
../gbz-base/target/release/gbz2db hprc-v2.1-mc-grch38.gbz   # → hprc-v2.1-mc-grch38.gbz.db
```

and host the `.gbz.db` on S3 / R2 / any static host. The bucket **must**:

- support HTTP range requests (S3/R2 do), and
- send CORS headers **exposing `Content-Range`**, e.g.
  `Access-Control-Allow-Origin: *` and
  `Access-Control-Expose-Headers: Content-Range, Accept-Ranges, Content-Length`.

## Run in development

```sh
npm install
npm run dev
```

The app auto-loads the default locus from S3 on open. To develop against a local
`.gbz.db` instead (no network), serve it with the included range+CORS helper and
point the graph's `dbUrl` at it temporarily:

```sh
node scripts/db-server.mjs /path/to/dir/with/db 8787
# then set dbUrl to 'http://localhost:8787/<file>.gbz.db' in src/lib/graphs.ts
```

## Analytics

Google Analytics (GA4) lives in `src/lib/analytics.ts`. It records coarse product 
usage — which widgets are used and which genomic
coordinates are queried (e.g. `chr6:31972046-32055647`) — and nothing else. That
coordinate is data about the pangenome graph, not about the visitor: no personal
data (name, email, IP-derived location, etc.) is attached to it. It also runs
**cookieless** (GA4 Consent Mode defaults to denied + `client_storage: 'none'`),
so it never writes a cookie or other device storage — see the comments in
`analytics.ts` for the specific flags and the consent-banner reasoning.

## Deploy

`npm run build` emits a static SPA in `build/` (adapter-static). Host it anywhere;
it needs no server of its own — only the `.gbz.db` files on S3 as above.

### GitHub Pages

`.github/workflows/deploy-pages.yml` builds and deploys on every push to `main`.
The site is served at the root of the custom domain
[graphoscope.omgenomics.com](https://graphoscope.omgenomics.com/), set by
`static/CNAME`.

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
