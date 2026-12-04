# Graphoscope

**Type a gene, get its pangenome graph.** Graphoscope explores the HPRC human
pangenome straight from the browser, with nothing to install and no server:
pick a locus, and it pulls just that region of the graph and draws it against
the reference.

**[Try it: graphoscope.omgenomics.com](https://graphoscope.omgenomics.com/)** ·
[Tutorial](https://graphoscope.omgenomics.com/tutorial) ·
[Documentation](https://graphoscope.omgenomics.com/documentation)

![LPA on CHM13 across all 465 HPRC haplotypes, simplified from 27,534 nodes to 123](docs/images/lpa.png)<br>
*LPA on CHM13 across all 465 HPRC haplotypes, simplified from 27,534 nodes to 123,
in the browser. The loops are LPA's KIV-2 repeat: 5.5 kb units whose copy number
varies widely between people (fewer copies mean higher Lp(a), a heart-disease
risk factor).*

## What you can do

### Simplify a tangle into its structure

Real loci are dense. Reference-guided simplification pops small variants and
merges unbranching runs, so the large-scale structure shows. At C4A and C4B, 4,990
nodes become 29.

| Simplify off: 4,990 nodes | Simplify on: 29 nodes |
|---|---|
| ![C4A and C4B with simplification off](docs/images/c4-simplify-off.png) | ![C4A and C4B with simplification on](docs/images/c4-simplify-on.png) |

Each C4 gene is long or short depending on a HERV-K(C4) retrovirus in intron 9
(Blanchong et al. 2000, *J Exp Med* 191:2183). The simplified graph recovers that
known structure. [How Simplify works](https://graphoscope.omgenomics.com/documentation/simplify).

### Drop down to the bases

![The graph view with bases on its nodes, and the pileup of every distinct walk below it](docs/images/msa.png)

The pileup shows individual bases, lined up with the graph above: every distinct
walk is a row. Here, 463 walks through 92 bp of HLA-A take 8 distinct paths.

### Trace a haplotype

![A 689 bp insertion on chr20: one walk row selected in the pileup, and the same walk traced around the insertion's loop in the graph](docs/images/trace-walk.png)

Click a walk row in the pileup (hovering previews it): the row is colored all
the way across, and that path is traced through the graph above in the same
color. Here the path that 44 of the 463 walks take goes around the loop of a
689 bp insertion on chr20, which fills the middle of its pileup row.
[Open this view](https://graphoscope.omgenomics.com/?ref=grch38&locus=chr20:61385000-61395000&range=chr20:61390150-61390800&haps=unknown%237%23chr20).

### Lay a sample's reads and variant calls over the graph (beta)

Give it reads aligned to the graph and a VCF of calls, and it draws them on the
graph itself. Nothing is surjected onto the linear reference first, so a read
carrying an allele the graph has lies on that allele's node.

![HG003 at a 29 bp insertion and a 44 bp deletion, with both callers' rows and the reads below](docs/images/reads-small-indels.png)<br>
*HG003 (Illumina, 40×) at a 29 bp insertion and a 44 bp deletion on the same copy,
called by both callers. Above, the graph with read depth as a ribbon and each
caller's calls in its own row. Below, the pileup: the reads on the graph's own columns.
[Open this view](https://graphoscope.omgenomics.com/?dataset=https://graphoscope-data.s3.us-west-2.amazonaws.com/hprc-v2.1/hg003/dataset.json&sample=HG003&ref=grch38&locus=chr20:63626170-63626390).*

<br>

![HG003 at chr20:2,241,100-2,241,500: a big insertion with more insertions inside it, and the read pileup split between two picked walks](docs/images/hg003-nested-insertion.jpg)<br>
*Reads grouped by haplotype walk, at an insertion inside an insertion on chr20: two
walks are picked in the pileup, and the reads are split by which one each fits
best (60 and 88).
[Open this view](https://graphoscope.omgenomics.com/?dataset=https://graphoscope-data.s3.us-west-2.amazonaws.com/hprc-v2.1/hg003/dataset.json&sample=HG003&ref=grch38&locus=chr20:2241100-2241500&pileup=1&bases=0&haps=unknown%2318%23chr20,unknown%2312%23chr20).*

<br>

![A heterozygous T>G call with the vg call and DeepVariant records in the Details row](docs/images/call-vcf-records.png)<br>
*A heterozygous T>G that both callers report, with each caller's VCF record.
[Open this view](https://graphoscope.omgenomics.com/?dataset=https://graphoscope-data.s3.us-west-2.amazonaws.com/hprc-v2.1/hg003/dataset.json&sample=HG003&ref=grch38&locus=chr20:2241100-2241500&call=chr20:2240188&details=1).*

This is in beta: variant calling within a pangenome graph is still being
developed, and so are its formats. To bring your own sample, see
[reads and variants](https://graphoscope.omgenomics.com/documentation/reads-and-variants)
(formats, making and hosting the files) and
[the HG003 example](https://graphoscope.omgenomics.com/documentation/hg003)
(how it was made, gRef coordinates for bases inside insertions).

### Bring your own graph

Drop any GFA file on [`/gfa`](https://graphoscope.omgenomics.com/gfa). It is
parsed in your browser and never uploaded. GFA 1.1 walks, GFA 1.0 paths (vg,
odgi), minigraph rGFA and bare assembly graphs all work; any walk or path can be
the reference axis.

| Fruit fly, 16 strains | Assembly graph, no reference |
|---|---|
| ![Cyp6g1 in D. melanogaster across 16 strains, simplified](docs/images/fly.png) | ![Bandage's plasmid test assembly in the assembly layout](docs/images/assembly-graph.png) |
| *Cyp6g1 across 16 strains on the dm6 reference, simplified in the browser from 3,959 nodes to 30.* | *Bandage's plasmid test assembly in the reference-free assembly layout.* |

[`/gfaidx`](https://graphoscope.omgenomics.com/gfaidx?index=chr21&locus=SOD1) is
an experimental second way in, through a
[gfaidx](https://github.com/fawaz-dabbaghieh/gfaidx) index
([details](https://graphoscope.omgenomics.com/documentation/gfaidx)).

## Data

Two HPRC **Release 2 (v2.1)** Minigraph-Cactus graphs are built in: GRCh38-based
and CHM13-based (T2T). Both are read by HTTP range request from the public
`human-pangenomics` S3 bucket: a few MB per locus, out of files of 10 GB and more. There is
no backend: the query runs in your browser as WebAssembly.

## Links, scripts and AI agents

Every query and view setting is in the URL, so any view is a shareable link:

```
https://graphoscope.omgenomics.com/?ref=grch38&locus=SMN1
https://graphoscope.omgenomics.com/?ref=chm13&locus=chr6:161783171-162011762&context=50000
https://graphoscope.omgenomics.com/gfa?example=mlph&pin=HG00438%231&pin=HG00621
```

[`/llms.txt`](https://graphoscope.omgenomics.com/llms.txt) ([source](static/llms.txt))
lists every parameter and is written for AI agents. For a screenshot, wait for
`html[data-status="done"]` instead of a fixed time. `/api?ref=…&locus=…` gives
graph-complexity numbers as JSON; it runs in a browser too, so it needs a
headless one, not `curl`.

## Development

```sh
npm install
npm run dev        # the app, reading the graphs from S3
npm test           # unit tests
npm run test:e2e   # Playwright, offline
```

`npm run build` emits a static site in `build/`; pushes to `main` deploy it to
GitHub Pages. `static/query.wasm` is checked in, so no Rust toolchain is needed
unless you change `crates/reduce` (then `scripts/build-wasm.sh`).

Notes for people and AI agents working on the code are in [`docs/dev/`](docs/dev):

- [architecture.md](docs/dev/architecture.md): how a query runs, the views, the simplification
- [sample-data.md](docs/dev/sample-data.md): building and hosting reads, coverage and calls
- [operations.md](docs/dev/operations.md): hosting a graph, gene maps, the ready signal, `/api`, analytics
- [keeping-docs-in-sync.md](docs/dev/keeping-docs-in-sync.md): what to update when the UI changes

## Credits

Open source (MIT). Graphoscope builds on the HPRC and the Minigraph-Cactus team,
[GBZ-base](https://github.com/jltsiren/gbz-base) (Sirén, Paten),
browser_wasi_shim and Bandage.
