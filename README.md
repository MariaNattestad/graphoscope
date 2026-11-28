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
merges unbranching runs, so the large-scale structure shows. At C4A and C4B, 4,007
nodes become 25.

| Simplify off: 4,007 nodes | Simplify on: 25 nodes |
|---|---|
| ![C4A and C4B with simplification off](docs/images/c4-simplify-off.png) | ![C4A and C4B with simplification on](docs/images/c4-simplify-on.png) |

C4A and C4B sit in tandem RCCX modules, and each C4 gene is long (L) or short (S)
depending on a HERV-K(C4) retrovirus in intron 9 (Blanchong et al. 2000, *J Exp Med*
191:2183). Graphoscope recovers that known structure, and each walk reads as one of
the published arrangements.

### Trace individual haplotypes

![Hovering one MLPH node traces the single haplotype that carries it](docs/images/trace-walk.png)

Hover a node to trace every walk through it, each in its own colour. This MLPH
node is carried by one haplotype, whose walk runs the outer ring. Turn on
"disco-walks" to flash many haplotype walks in rapid succession.

### Inspect bubbles

![A 6,233 bp LINE-1 insertion next to HLA-A, carried by 6 haplotypes](docs/images/inspect-bubble.png)

Click a bubble for its size: next to HLA-A, a 6,233 bp LINE-1 insertion carried by
6 haplotypes. Each bubble shows its longest and shortest paths and its reference
span, giving an overview of how much variation each locus has.

### Drop down to the bases

![Base-level multiple sequence alignment lined up with the graph](docs/images/msa.png)

The MSA view shows individual bases, lined up with the graph above, for detailed
comparison of haplotypes.

### Lay a sample's reads and variant calls over the graph (beta)

**This lives on its own page, [Graphoscope experimental](https://graphoscope.omgenomics.com/experimental)
(`/experimental`), while it is in beta.** Variant calling within a pangenome graph is still
being developed, and so are its formats, so what follows may change. The main locus
browser at `/` stays the graph alone; its query menu and Reads tab link here.

Give `/experimental` a database of reads aligned to the graph and a table of variant
calls in graph coordinates, and it draws them on the graph itself. Nothing is surjected
onto the linear reference first, so what the graph knows is kept:

- **Read depth is a ribbon along every node**, and every link is as thick as the reads
  that cross it. A read that carries an allele already in the pangenome lies on that
  allele's node. A homozygous deletion is a stretch of reference with no ribbon and the
  reads on the deletion arc; a heterozygous insertion is a half-thick ribbon on both
  branches of its bubble.
- **Each call is a dot on the node it sits on**, green when one of the graph's haplotypes
  spells the called allele and pink when none does, with the count of haplotypes that
  carry it.
- **The pileup shows reads base by base on the graph's node columns**, under the
  reference and the pangenome's haplotype groups. A read is grey where it matches the
  reference and base-coloured where it does not, so a read on an alternate allele shows
  that allele's bases. Shift-click a haplotype row (or right-click it and choose
  "Compare reads to this haplotype") to group the reads between it and the reference;
  shift-click more rows for more groups, and a picked row again to take it out. Each
  read goes with the haplotype it fits best, in that haplotype's colour where it follows
  it off the reference and gold on an allele the haplotype lacks; the left margin gives
  each group's read count and share. /experimental opens on the HG003 example with the
  pileup open (`dataset=none` for no sample, `pileup=0` to close it). The pileup opens on what the graph shows and then stays
  put while the graph is panned or zoomed; hovering a node or a call in either view
  marks it in the other, and a click in the graph moves the pileup only to something
  that is not on screen there. Above the reads each caller has a row with two
  halves, one per copy of the genome: a heterozygous call fills half the row's height, a
  homozygous one all of it, a copy called as the reference is left empty, and phased
  calls are joined along each half. The haplotype rows are the paths the reads fit best
  (a dot before the count), the most common ones, and as many more as it takes for every
  node a read lies on to be on a row. The **Reference-centric** button
  (`columns=reference`) folds alleles of up to 10 bp onto the reference columns as
  marks (a coloured base, a deletion line, an insertion tick), as a genome browser
  draws them; longer alleles keep columns of their own, and so does a short node
  that cannot be read left to right on the reference columns (in a repeat, one node
  may both stand in for a reference base and begin an insertion beside it). Folding
  never changes the bases a read or a call spells. A node off the reference is shown
  on the strand the haplotypes read it on, and one insertion is drawn on the graph's
  node for it whichever caller stated it, when its record puts it within 48 reference
  nodes of that node along a repeat. The
  panel can go full screen. The gear at the panel's top right squishes the rows until every read
  is in view (`squish=1`) and switches to strand colours (`readcolor=strand`: blue
  forward, pink reverse, gold on a known alternate allele, a base coloured only where it
  differs from the graph walk the read was aligned to; the screenshots below use it).

![HG002 short reads over the HPRC graph at SIRPB1: a 33 kb stretch of reference with no reads, and 14 reads on the deletion arc](docs/images/reads-sirpb1.png)

*HG002 (Illumina, 40×) at SIRPB1, on the HPRC v2.1 graph. The ribbon stops for 33 kb of
reference and 14 reads cross the deletion arc: both copies carry the deletion. Dots are
variant calls from our prototype variant caller.*

| A heterozygous deletion and an insertion, with the pileup | A call set against the pangenome |
|---|---|
| ![Reads on a 3.8 kb deletion arc and a 290 bp insertion, pileup below](docs/images/reads-het-deletion.png) | ![A heterozygous CA>TG call: 8 of 458 haplotypes carry it; reads carrying it are gold](docs/images/reads-call-pileup.png) |
| *26 reads take the 3.8 kb deletion while the reference under it keeps about half its depth; 21 enter a 290 bp insertion. In the pileup, reads on the insertion's own columns are gold.* | *A heterozygous CA>TG: 8 of the 458 haplotypes in the graph spell it. The reads that carry it show it in gold, and carry the next variant too, so the two are on the same chromosome.* |

#### Coordinates off the reference: gRef

A base inside an insertion has no reference coordinate. vg's [Graph Reference (gRef)
coordinates](https://github.com/vgteam/vg/wiki/Graph-Coordinates-(gRef)) give it one: the
graph is covered by the reference plus one `_alt` contig per stretch of inserted sequence
(`chr20_278_alt`), so a base inside an insertion is `chr20_278_alt:26`, the coordinate vg's
nested VCFs and surjected BAMs use. Graphoscope reports it wherever it knows it:

- **Nodes.** The node inspector gives a node off the reference its gRef span and where its
  contig branches off the reference, next to the graph coordinate (its node id, or the
  original nodes a merged one stands for). It comes from the graph's own `gref_` paths
  (any GFA exported from a gRef graph; try [`/gfa?example=gref&select=11`](https://graphoscope.omgenomics.com/gfa?example=gref&select=11)),
  or from a nested gRef VCF on the hosted graphs.
- **Variants inside insertions.** A nested gRef VCF (`vg deconstruct -a`, `vg call -A`,
  or HPRC's own `*.gref.vcf.gz` beside each hosted graph) puts them on `_alt` contigs, in
  the insertion's coordinates. Given one as `calls=` on `/experimental`, Graphoscope reads HPRC's gRef
  segments table to find the `_alt` contigs hanging off the window, reads each, and places
  every record on the graph's nodes by its `AT` node walks, as a call compared with the
  pangenome. Its card gives the gRef coordinate, the graph coordinate (`>start>end`, the
  record's ID) and the reference site the insertion sits in.

```
/experimental?ref=chm13&locus=chr20:45868700-45869320&simplify=off&sample=HG00621&calls=https://s3-us-west-2.amazonaws.com/human-pangenomics/pangenomes/freeze/release2/minigraph-cactus/v2.1/hprc-v2.1-mc-chm13/gref/hprc-v2.1-mc-chm13.gref.vcf.gz
```

An 18 kb insertion at chr20:45,869,088 (`chr20_278_alt`): HG00621's 16 variants inside it
land on the insertion's nodes, and the G>A at `chr20_278_alt:26` is spelled by 69 of the
70 haplotypes that cross it, as the VCF's AC=69/AN=70 says.

**Hosted examples.** The query menu's example chips, the loci shown while one is loaded and the
gallery at [`/experimental/examples`](https://graphoscope.omgenomics.com/experimental/examples) all
come from one list, `src/lib/examples.ts`: add a dataset or a locus there. A dev build reads the
examples from `VITE_EXAMPLES_BASE` (a local folder served by `scripts/db-server.mjs`) when it is set.
[`/experimental/hg003`](https://graphoscope.omgenomics.com/experimental/hg003) says how the HG003
example (vg call's gRef VCF on the main page's graph, beside pangenome-aware DeepVariant) was made.

**New to this? The [reads and calls guide](https://graphoscope.omgenomics.com/experimental/guide)
(`src/routes/experimental/guide/+page.svelte`) draws what you need, which files are optional,
how to build and host them, and the software we use.** Every file is optional: bring what you have.

Inputs, as one dataset manifest (`dataset=`), as separate URLs (`db=`, `coverage=`,
`calls=`, `reads=`, `sample=`), or as local files picked in the query menu (read in place,
never uploaded):

| Input | Format | How to make it |
| --- | --- | --- |
| Graph | [GBZ-base](https://github.com/jltsiren/gbz-base) `.gbz.db` of the graph the reads were aligned to, or of a graph that contains it | `gbz2db graph.gbz` |
| Coverage | Graphoscope coverage track `.cov.db`: reads on every node and across every edge, split by mapping quality | `graphoscope-index coverage -o sample.cov.db sorted.gaf.gz ...` |
| Calls | A VCF (`.vcf.gz` with its `.tbi` beside it, read a window at a time). A **gRef VCF** from vg (`vg call`, `vg deconstruct`) names each record's graph site in `ID` and `AT`, so in the read pileup its calls are drawn on the nodes and compared with the pangenome, inside insertions too. In the graph view every record on the reference is in its caller's row of the band under the graph, and records inside insertions (on `_alt` contigs) are dots on the insertion's nodes; any other caller's VCF is placed along the reference. | `bgzip calls.vcf && tabix -p vcf calls.vcf.gz`; a table of calls by node and offset becomes one with `calls2vcf` (`crates/tracks`) |
| Reads | GBZ-base **GAF-base** `.gaf.db`, one file or one per contig (`{contig}` in the URL), plus a small companion of wide-spanning reads | `gafsort reads.gaf.gz \| bgzip > sorted.gaf.gz`, `graphoscope-index split -o wide.gaf sorted.gaf.gz > main.gaf`, `gaf2db --ref-free graph.gbz` each, then `graphoscope-index compact *.gaf.db`. From GAM: `vg convert --gam-to-gaf`, or this repo's `crates/tracks` `gam2gaf --gbz graph.gbz reads.gam` where vg isn't installed |

**The reads must be aligned to the graph you view.** Node ids mean nothing in another
build, so Graphoscope checks (`src/lib/reads/graphCheck.ts`): a GAF record's walk length
must equal the sum of its nodes' lengths in the graph shown, and a coverage track cannot
leave more of a node uncovered than the node has. A mismatch shows a red warning in the
Reads tab of the sidebar (and in `window.graphoscope.warnings`) instead of a convincing wrong picture.
HG002's example reads are on the `hprc-v2.1-mc-grch38-eval` benchmark build, not the
stock graph: on the stock one, 48 of 162 nodes of a 3 kb window fail the coverage check
and every read fails the length check.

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

On HG002 chr20, opening the pileup went from 111 requests to 11 on a first visit and 7
after, with the same reads returned. On the whole HG002 genome (927 million reads in one
28 GB file) a first pileup reads 2.5 MB of that file, and the 12.6 MB of wide-spanning
reads once; a pileup anywhere after that reads under 1 MB.

`scripts/index-sample.sh` runs all of that for one sample and writes the manifest;
`scripts/publish-dataset.sh` puts the result on an S3 bucket with the CORS rule a browser
needs.

#### No server: every file is read by range request

Graphoscope is a static site, and so is its data. Each file above is indexed by graph
node, and the browser fetches only the 64 KiB blocks a window's nodes fall in:

| What the view needs | Read from | When | Cost of a 100 kb window of HG002 (40×) |
| --- | --- | --- | --- |
| Depth ribbons, reads on links | coverage track | every query, at any width | 2 to 7 requests, 0.1 to 1 MB |
| Call dots and the call list | VCF, through its tabix index | every query | a few requests, tens of kB |
| The pileup | GAF-base | only when the pileup opens, for the stretch it shows | about 1,100 reads for 1.8 kb |

For scale: HG002's whole-genome calls (4.5 million sites) are an 88 MB bgzipped VCF (written from the graph by `calls2vcf` in about 50 minutes); coverage of chr20 to chr22 is 25 MB where the reads themselves are 1.6 GB. A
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
which is what a collapsed or duplicated sequence looks like.

![The end of the 33 kb SIRPB1 deletion: the little depth on the deleted copy is drawn orange, all of it from reads with mapping quality below 5](docs/images/reads-low-mapq.png)

*The right end of the SIRPB1 deletion, drawn from the coverage track alone. The thin depth
on the deleted copy is orange: every read there has a mapping quality below 5, because
the sequence repeats 33 kb upstream. The three pink calls sit on it.*

A manifest names a dataset in one URL:

```json
{
  "name": "HPRC v2.1 with HG002",
  "graph": { "url": "hprc-v2.1-mc-grch38-eval.gbz.db", "reference": "grch38" },
  "samples": [
    { "name": "HG002", "coverage": "HG002.cov.db", "calls": "HG002.vcf.gz",
      "reads": "HG002.{contig}.gaf.db", "readsWide": "HG002.{contig}.wide.gaf.db",
      "readsContigs": ["chr20", "chr21", "chr22"] }
  ]
}
```

`calls` can also be a list, to lay several callers' VCFs of one sample side by side:
`"calls": [{ "name": "vg call", "url": "a.vcf.gz" }, { "name": "DeepVariant", "url": "b.vcf.gz" }]`.
Each call set gets its own row in the read pileup and a switch in the Reads tab.

Reads are standard [GAF](https://github.com/vgteam/vg/blob/master/doc/static/GAF.md), and
GAF-base is GBZ-base's own index for them, so the query stays what it was: a few range
requests into a file on a static host. Calls are VCF too: vg's gRef VCFs (see
[gRef](#coordinates-off-the-reference-gref)) name each site by its boundary nodes in `ID`
(`>start>end`) and each allele's node walk in `AT`, and put variants inside insertions on
`_alt` contigs with coordinates of their own. That is all Graphoscope needs to put a call on
the graph, and an allele the graph lacks is still an ALT sequence at its site.

The HG002 demo's calls come from our prototype variant caller, which calls a sample's reads
against the graph and writes each site by node and offset. `calls2vcf` (`crates/tracks`)
rewrites such a table as a VCF in the graph reference's coordinates: it walks the graph's
reference paths in the `.gbz.db`, and writes a site between two nodes as vg does (`ID`
`>start>end`, `AT` the reference walk) and a change inside a node as an ordinary record. A
graph caller's VCF declares `AT` in its header, and Graphoscope places all its records on
the graph: by `ID` and `AT` when they have them, by `CHROM:POS` on the reference otherwise.
A VCF without it (DeepVariant's, say) is drawn along the reference.

```bash
calls2vcf --db graph.gbz.db --reference GRCh38 --sample HG002 -o HG002.vcf calls.tsv
```

On HG002 chr20 it wrote all 98,922 of the caller's sites (every one on the reference path), in
16 s; in GIAB's truth set for a 2 Mb slice, 2,145 of its 2,483 calls there match a truth
record exactly. Graphoscope still reads the caller's own table (`.calls.tsv`, or a
`.calls.db` built with `graphoscope-index calls`), but nothing hosted uses it.

### Bring your own graph

Drop any GFA file on [`/gfa`](https://graphoscope.omgenomics.com/gfa). It
is parsed in your browser and never uploaded.

- Any format: GFA 1.1 walks, GFA 1.0 paths (vg, odgi), minigraph rGFA, or a bare assembly graph
- A gRef graph's `gref_` paths give nodes inside insertions their gRef coordinates
- Pick the reference: any walk or path can be the straight axis
- Every layout, including a force-directed assembly graph view
- Click a walk to trace it, or straighten it under the reference
- Graph report: N50, depth, dead ends, components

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
and how it runs in the browser: [`/gfaidx-docs`](https://graphoscope.omgenomics.com/gfaidx-docs).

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

  A **node inspector** control (None / Info / Bubbles / Walks) turns the graph
  itself into the quantitative view — the default, *Info*, is a plain tooltip
  with click-to-inspect, and two richer modes are one switch away:
  - **Bubbles** — a *bubble* is anything that departs from the reference and
    survives simplification: a connected component of non-reference segments, or a
    skip edge (a deletion with no alternate node). They're catalogued straight from
    the reduced graph the viewer draws (`src/lib/graph/bubbles.ts`,
    `bubbles.test.ts`), anchored purely at the reference coordinates where they
    attach ("cut sites"). Hovering any node lights up every node of its bubble, and
    the inspector reads out that bubble's **shortest and longest path** (in bases, as DAG
    paths over the bubble's links; a bubble whose subgraph contains a cycle, e.g.
    a self-looping tandem repeat, reports its total non-reference length for both),
    reference span, segment count and walk coverage. Deletion-only skip bubbles
    have no nodes, so their structural-link arc is made hoverable/clickable to
    inspect the same way.
  - **Walks** — hovering any node traces every walk that passes through it, each in
    its own colour (a live, hover-driven version of the disco-walks spotlight).
    Hovering a deletion (skip) arc traces the walks that *take* that deletion —
    walks don't name their edges, but a walk takes a skip exactly when its projected
    path steps straight from the skip's two reference nodes with nothing between, so
    it's a cheap scan of consecutive steps. Walks live only in the full, unsimplified
    graph, so this loads the full-walk graph on demand (the same source disco uses)
    and indexes it once. (A *walk* is one W-line; a haplotype can be fragmented
    across several, so the counts are of walks, not haplotypes.)

  The side panel's **Walks** tab holds the disco-walks spotlight and the list of distinct haplotypes: walks that
  take the same path through the graph (either way along) are one row with their count (×N), most common first, as
  in the pileup; a row traces its first walk, and its tooltip names the others. The walks
  live only in the full (unsimplified) graph, so the box loads it — automatically when
  that graph is light enough that the fetch + parse costs nothing noticeable, and behind
  an explicit "Load haplotypes" button past a size threshold (the full graph is walks
  ~97% of the payload, tens of MB at a repetitive locus). The size is known up front from
  the reduced graph's stats — node count and W-line count — and the thresholds are lower
  on small/touch screens; they're provisional, pending an app-wide tuning pass. On the
  hosted locus browser the walks carry no sample names (a gbz-base subgraph extract does not
  identify which haplotype each walk is), so they are named `unknown` and show as
  "Walk 1, 2, …" ("Walk", not "Haplotype", since several of these fragments can belong
  to the same haplotype); on
  the `/gfa` viewer their real sample names are kept. It's the paused counterpart to
  disco-walks: hover a row to preview its path, click to pin one or several in their
  own colours for side-by-side comparison, or from the node inspector restrict the list
  to the walks through a clicked node. Each row also has a **straighten** (📐) toggle —
  a layout mode that pins that one walk's off-reference segments to a single horizontal
  track a clear gap *below* the reference, laid out left-to-right in walk order so its
  alt alleles read as a second genome-browser track anchored near the reference nodes
  they branch from. The bubbles hanging directly off that walk get permission to settle
  down beside the track (a bounded BFS through non-backbone neighbours, exempt from the
  usual "stay above the line" push), while every unrelated bubble keeps force-relaxing
  above the reference (`straightenPath` in `forceLayout.ts`). Straightening and
  disco-walks compose: straighten by one walk, then start disco to watch every other
  walk blink through that fixed arrangement.

  Clicking a node (or a skip arc) **freezes** its highlight, so you can move off and
  pan/zoom around exploring what's connected. When a highlighted bubble or walk
  includes a strand chopped at the window edge, its off-locus **exit cue** is
  brightened and the inspector notes that it leaves the locus. Both modes are opt-in
  and each builds an index over the graph, so on a large locus the control warns
  before switching — Graphoscope's general rule is to show context by default unless
  it would slow the app, then keep it one switch away with a slow-down warning.
- **Simplify: On / Off.** *On* is the default and is the query's own
  simplification (below), with its threshold picked under the control; *Off* is the
  full graph. Each shows how many nodes it went from and to underneath the control.
  A whole uploaded GFA is shown as loaded.
- **MSA view** — opened from the node inspector. It lays out the sequence of
  every haplotype base by base along the graph's own nodes (no alignment is
  computed: the graph already says which bases correspond), across the stretch of
  reference in view when the reference-based graph is zoomed in to 6 kb or less
  (3 kb on a phone), otherwise across a window around the selected node. It reads
  the full graph in the background, while the graph above keeps its view and
  simplification; MSA node names and clicks map onto the simplified nodes
  that hold them.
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
- **Raw data** (`src/lib/RawDataView.svelte`) — walks / segments / links / raw GFA. Opened from "Raw data (GFA) →" at the foot of the side panel (the locus browser has no tabs); "← Back to the graph" returns.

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
  haplotype walk of the full graph spells between the same two bases: carried by some
  haplotypes (how many), or by none. A vg VCF record (`vcfGraphCall`) becomes such a site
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
- **Pileup** (`pileup.ts`, `PileupPanel.svelte`). The MSA view's node columns, with reads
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

A query is a shareable link. These params drive the app:

- `ref` — which graph: `grch38` or `chm13`
- `locus` — a gene symbol (`SMN1`) **or** coordinates in the graph's reference
  system (`contig:start-end`, e.g. `chr5:70925029-70953942`)
- `context` — optional subgraph context margin in bp (see [How it works](#how-it-works));
  default `1000`, omitted from the URL when it's the default
- `dataset` — optional, `/experimental` only (a link to `/` with any of these is forwarded
  there): a dataset manifest naming a graph and its samples' files
- `db`, `coverage`, `calls`, `reads`, `sample` — optional, the same files one by one: a
  graph database of your own, a coverage track, a VCF of calls (gRef or any caller's), a GAF-base
  of reads, and a name for the sample (see
  [Lay a sample's reads and variant calls over the graph](#lay-a-samples-reads-and-variant-calls-over-the-graph))

```
# GRCh38-based graph, by gene symbol
https://graphoscope.omgenomics.com/?ref=grch38&locus=SMN1

# CHM13-based (T2T) graph, by coordinates
https://graphoscope.omgenomics.com/?ref=chm13&locus=chr6:161783171-162011762

# wider context to follow haplotypes further past the locus
https://graphoscope.omgenomics.com/?ref=grch38&locus=SMN1&context=50000
```

Opening the app writes the current `ref`/`locus` (and `context`, when non-default)
back into the address bar, so whatever you're looking at is always a link you can
copy.

The view is in the link too: `layout`, `theme`, `color`, `genes`, `labels`, `exits`,
`simplify`, `view`, `range` (zoom), `select`, `pin`, `msa`, `mark`, `chrome` and
`size`, and on `/experimental` also `depth`, `pileup`, `squish`, `readcolor`, `columns`, `callview` and `haps` (the haplotype rows picked to compare the reads to). The address bar is rewritten as you change the view, the **Copy link**
button copies it, and exported PNGs embed it as a `Source` text chunk. The full
reference, written for AI agents, is [`static/llms.txt`](static/llms.txt) (served at
`/llms.txt`); the parameters themselves are defined in `src/lib/urlState.ts`.

```
# a figure: a labelled region, light background, no UI, fixed size
https://graphoscope.omgenomics.com/?ref=grch38&locus=SMN1&mark=chr5:70,940,000-70,941,000,region%20of%20interest&theme=light&chrome=0&size=1600x900

# a bundled GFA with two haplotypes traced
https://graphoscope.omgenomics.com/gfa?example=mlph&pin=HG00438%231&pin=HG00621
```

Unknown parameters and values that don't parse are listed in a banner on the
page rather than dropped silently.

### Knowing when a page is ready

Don't wait a fixed time before a screenshot. The locus browser and `/gfa` set
`<html data-status>` through `loading` → `querying` → `layout` → `drawing` →
`done` (or `error`), mirror it at the end of the tab title, and expose
`window.graphoscope` (`status`, `error`, `warnings`, `query`, `complexity`,
`layoutMs`, `fetch`, `sample`, and a `ready` promise). `done` means the layout, gene
track and marks are drawn, a sample's coverage, calls (or VCF window) and reads are
in, and nothing is animating. `sample` says what a sample loaded for the window
(read, graph-call and VCF-variant counts, and `graphMismatch` when the reads were
aligned to another graph), so an agent can check a picture's contents without
reading it.

A dataset of your own opens by its manifest's URL, from any host that allows
CORS and range requests, including this machine while you work on it:

```bash
node scripts/db-server.mjs path/to/dataset-folder 8787
# then open /experimental?dataset=http://localhost:8787/dataset.json&locus=chr20:1559000-1562000
``` Layouts are deterministic, so the same link at
the same `size` gives the same pixels.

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
colour mode, example or loading step is incomplete until it is reflected in
these places:

| What changed | Update |
| --- | --- |
| A view setting (new control, renamed option, new default) | `PARAMS` and the parser in `src/lib/urlState.ts`; seed it from `initialView` and report it in the `onParams` effect in `src/lib/graph/GraphLayoutView.svelte`, so a link sets it and the address bar follows it |
| A layout or colour mode added, renamed or removed | `src/lib/graph/layoutModes.ts` / `colors.ts`, plus any alias in `parseLayoutMode` (`urlState.ts`) |
| A `/gfa` example | give it an `id` in `EXAMPLES` (`src/routes/gfa/+page.svelte`) |
| A `/gfaidx` index that can be opened by name | give it an `id` in `EXAMPLES` (`src/routes/gfaidx/+page.svelte`) |
| Any of the above | `static/llms.txt` (the parameter reference and its examples) and the [Query by URL](#query-by-url-and-for-ai-agents) section above |
| A new async step before the picture is final (a fetch, a second layout pass, an animation) | keep `done` after it: `onRenderState` in `GraphLayoutView.svelte`, `isSettled()` in `GraphCanvas.svelte`, and the `setAgentStatus` calls in `src/lib/LocusBrowser.svelte` (the page behind `/` and `/experimental`), `src/routes/gfa/+page.svelte` and `src/routes/gfaidx/+page.svelte` (`src/lib/agentStatus.ts` defines the states) |
| `/api` params or response shape | `API_PARAMS` and `help()` in `src/routes/api/+page.svelte`, `src/lib/apiReport.ts`, and the JSON example above |
| A new page | `initAgentStatus` in its `onMount`, a `pages` entry for its params in `urlState.ts`, a line in `llms.txt`'s page list, and a `<url>` in `static/sitemap.xml` |
| A new kind of sample data (a file format, a track) | its loading status in `onRenderState`'s wait list, its counts in `setAgentSample` (`src/lib/LocusBrowser.svelte`), and `llms.txt`'s sample section (the parameter, the manifest key, what is drawn) |

`src/lib/urlState.test.ts` fails when `llms.txt` is missing a parameter, layout id,
colour mode, `/gfa` example id or `/gfaidx` index id, and the "links for agents" tests in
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
   reference stretch survives. Stage 2 (`src/alleles.rs`) works per haplotype:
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
   walks cross each node and edge, emit those as `WC` tags, and drop the walks.

Step 3 is the reason large loci render at all. Haplotype walks are ~97% of a GFA's
bytes on a repetitive locus (measured on the v2.0 graph: 48.5 MB of a 49.8 MB LPA
query), and once parsed into per-step JS objects they dominate the browser's
heap. Counting them here instead means what the browser holds is governed by
graph topology, not haplotype count — for that LPA query, 404 MB of parsed heap
became 7.6 MB. (On the v2.1 GRCh38 graph, LPA reduces from 10,238 to 467 nodes.)

The output is a "reduced" GFA: segments and links carrying `WC:i:<n>` coverage
tags (plus `WS`/`WE` counts of walks starting/ending at a node), an `X` line of
locus-level counts, and only the reference `W` line. The full, unsimplified
subgraph with every walk (`--raw`) is fetched separately on demand — for the
haplotype list, walk tracing, the MSA panel, the "show all nodes" view and the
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
