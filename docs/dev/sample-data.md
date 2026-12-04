# Sample data: reads, coverage and calls

Moved out of the README on 2026-12-04 to keep the README short. Maintenance notes for people and AI agents working on the code; users should read the [documentation](https://graphoscope.omgenomics.com/documentation).

## Making the files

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

## No server: every file is read by range request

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

## Coordinates off the reference: gRef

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
