// The hosted example datasets of /experimental: a sample's reads and variant
// calls over an HPRC graph, each with a few loci picked to show one thing the
// page can draw. One list feeds the chips in the query menu, the locus chips
// shown while an example is loaded, and the gallery at /experimental/examples.
//
// Pure (no Svelte, no DOM) so it is unit-tested directly.

import type { GraphId } from './graphs';

/** Where the hosted examples live. `VITE_EXAMPLES_BASE` points a dev build at a
 * local copy (scripts/db-server.mjs), with the same file names. */
export const EXAMPLES_BASE: string =
	(import.meta.env?.VITE_EXAMPLES_BASE as string | undefined)?.replace(/\/$/, '') ||
	'https://graphoscope-data.s3.us-west-2.amazonaws.com/hprc-v2.1';

export interface ExampleLocus {
	/** Chip text: a few words. */
	label: string;
	/** `chr:start-end`, or a gene symbol. */
	locus: string;
	/** One sentence on what to look at there. */
	note: string;
	/** What the locus shows off, for the gallery's tag. */
	shows?: 'nested' | 'novel' | 'phased' | 'sv' | 'dense';
}

export interface Example {
	id: string;
	/** Button text in the query menu. */
	chip: string;
	title: string;
	/** The sample and its reads, e.g. "HG003, 40× Illumina". */
	sample: string;
	sampleName: string;
	/** The caller, as a short name and a link to its home. */
	caller: { name: string; href?: string };
	/** Two or three sentences for the gallery card. */
	blurb: string;
	/** What the calls cover, when not the whole genome. */
	scope?: string;
	/** The call sets of an example that loads several side by side, in the
	 * manifest's order: the query menu shows each as an input that can be
	 * switched off. */
	callers?: { name: string; scope: string }[];
	/** Manifest file under EXAMPLES_BASE. */
	manifest: string;
	graph: GraphId;
	/** Label of the graph, for the card. */
	graphLabel: string;
	/** The locus the example opens on. */
	locus: string;
	loci: ExampleLocus[];
	/** Route (under base) of the page that says how the data was made. */
	about?: string;
	/** False for an example that still opens from its link but is no longer
	 * offered in the query menu or the gallery. */
	listed?: boolean;
}

export const EXAMPLES: Example[] = [
	{
		id: 'hg003-vgcall',
		chip: 'HG003 · vg call',
		title: 'HG003 called with vg call',
		sample: 'HG003, 40× Illumina',
		sampleName: 'HG003',
		caller: { name: 'vg call', href: 'https://github.com/vgteam/vg' },
		blurb:
			'Every read of HG003 aligned with Giraffe to a personal graph of 32 haplotypes sampled from the full HPRC v2.1 pangenome, then genotyped with vg call’s read-likelihood model. The VCF is on HPRC’s gRef paths, so a variant inside an insertion has a coordinate of its own.',
		scope: 'calls on chr20 only',
		manifest: 'hg003/dataset-vgcall.json',
		graph: 'grch38',
		graphLabel: 'HPRC v2.1, GRCh38-based: the graph on the main page',
		locus: 'chr20:2241100-2241500',
		loci: [
			{
				label: 'Calls inside an insertion',
				locus: 'chr20:2241100-2241500',
				shows: 'nested',
				note: 'Three heterozygous calls on sequence GRCh38 does not have. Each is written on the insertion’s own gRef contig, chr20_3198_alt.'
			},
			{
				label: 'A 304 bp insertion',
				locus: 'chr20:10397100-10397420',
				shows: 'sv',
				note: 'A heterozygous insertion from the pangenome, genotyped from short reads: 34 reads follow the inserted nodes, 22 the reference.'
			},
			{
				label: 'A 183 bp deletion',
				locus: 'chr20:8206850-8207300',
				shows: 'sv',
				note: 'A heterozygous deletion: the read depth ribbon halves across the deleted nodes.'
			},
			{
				label: 'Off-panel SNV',
				locus: 'chr20:101300-101450',
				shows: 'novel',
				note: 'T>C at chr20:101,371, in 34 of 58 reads but on no walk of the graph: vg call’s off-panel call (INFO flag OP).'
			}
		],
		about: '/experimental/hg003'
	},
	{
		id: 'hg003-pgcall',
		chip: 'HG003 · our variant caller prototype',
		title: 'HG003 called with our variant caller prototype',
		sample: 'HG003, 40× Illumina',
		sampleName: 'HG003',
		caller: { name: 'our variant caller prototype' },
		blurb:
			'The same alignments, called by our variant caller prototype. It works from the reads on the graph, so it also reports variants that no haplotype in the pangenome carries. Written as a gRef VCF, with each call’s place in the graph and the number of pangenome haplotypes that carry it.',
		manifest: 'hg003/dataset-pgcall.json',
		graph: 'grch38',
		graphLabel: 'HPRC v2.1, GRCh38-based: the graph on the main page',
		locus: 'chr7:117637370-117637570',
		loci: [
			{
				label: 'A new SNV in CFTR',
				locus: 'chr7:117637370-117637570',
				shows: 'novel',
				note: 'G>A at chr7:117,637,467, within CFTR, heterozygous in 44 reads. None of the pangenome’s haplotypes has it (PH=0), so the record carries the NOVEL flag.'
			},
			{
				label: 'Two new SNVs in TTN',
				locus: 'chr2:178770700-178775000',
				shows: 'novel',
				note: 'C>T at chr2:178,770,800 and G>A at 178,774,909, both heterozygous and both absent from every pangenome haplotype.'
			},
			{
				label: 'HLA-DRB1: calls inside an insertion',
				locus: 'chr6:32584800-32585150',
				shows: 'nested',
				note: 'A hard region to call: 107 heterozygous calls on chr6_460_alt, sequence in the HLA-DRB cluster that GRCh38 does not have. Use the pileup to judge them; reads from the DRB paralogs meet here.'
			},
			{
				label: 'A new 1 bp insertion',
				locus: 'chr20:5749480-5749650',
				shows: 'novel',
				note: 'A>AT at chr20:5,749,565: an insertion the reads carry and no pangenome haplotype does.'
			},
			{
				label: 'Calls inside an insertion',
				locus: 'chr20:36396300-36396430',
				shows: 'nested',
				note: 'HG003 has an insertion of about 1.5 kb here. Two more calls sit inside it, on its gRef contig chr20_622_alt, with the number of pangenome haplotypes that share each.'
			},
			{
				label: 'A dense stretch',
				locus: 'chr20:63731400-63731600',
				shows: 'dense',
				note: 'Twenty calls in 2 kb around ZGPAT, some shared with hundreds of haplotypes and some new.'
			}
		],
		about: '/experimental/hg003'
	},
	{
		id: 'hg003-three',
		chip: 'HG003 · three callers',
		title: 'HG003: three graph-based callers side by side',
		sample: 'HG003, 40× Illumina',
		sampleName: 'HG003',
		caller: { name: 'vg call, pangenome-aware DeepVariant, our variant caller prototype' },
		blurb:
			'Three ways of calling variants with a pangenome, on the same reads. vg call genotypes the graph’s own sites and writes a gRef VCF. Pangenome-aware DeepVariant reads alignments surjected to GRCh38, with the pangenome as extra evidence, and reports on GRCh38 only. Our prototype calls from the reads on the graph, including alleles no haplotype has. Each caller has its own row in the read pileup.',
		scope: 'vg call and DeepVariant calls on chr20 only',
		callers: [
			{ name: 'vg call', scope: 'chr20 only' },
			{ name: 'pangenome-aware DeepVariant', scope: 'chr20 only · GRCh38 positions' },
			{ name: 'our variant caller prototype', scope: 'whole genome' }
		],
		manifest: 'hg003/dataset-three.json',
		graph: 'grch38',
		graphLabel: 'HPRC v2.1, GRCh38-based: the graph on the main page',
		locus: 'chr20:63732300-63732400',
		loci: [
			{
				label: 'A deletion and an insertion',
				locus: 'chr20:63732300-63732400',
				shows: 'dense',
				note: 'A 3 bp deletion at chr20:63,732,344 and a 30 bp insertion beside it, with every caller’s calls drawn above the reads.'
			},
			{
				label: 'A 1.6 kb insertion',
				locus: 'chr20:36396300-36396430',
				shows: 'nested',
				note: 'HG003 carries an insertion here. Compare which callers report it, and which report variants inside it: DeepVariant’s records have a GRCh38 position only.'
			},
			{
				label: 'Calls inside an insertion',
				locus: 'chr20:2241100-2241500',
				shows: 'nested',
				note: 'vg call’s three heterozygous calls on sequence GRCh38 does not have, beside what the other two callers report there.'
			},
			{
				label: 'A dense stretch',
				locus: 'chr20:63731400-63731600',
				shows: 'dense',
				note: 'Twenty calls in 2 kb around ZGPAT, some shared with hundreds of haplotypes and some new.'
			},
			{
				label: 'A new 1 bp insertion',
				locus: 'chr20:5749480-5749650',
				shows: 'novel',
				note: 'A>AT at chr20:5,749,565: an insertion the reads carry and no pangenome haplotype does. Which callers report it?'
			},
			{
				label: 'A new SNV in CFTR',
				locus: 'chr7:117637370-117637570',
				shows: 'novel',
				note: 'G>A at chr7:117,637,467, within CFTR. Off chr20, so only our prototype has calls here.'
			},
			{
				label: 'HLA-DRB1: calls inside an insertion',
				locus: 'chr6:32584800-32585150',
				shows: 'nested',
				note: 'A hard region: calls on chr6_460_alt, sequence in the HLA-DRB cluster that GRCh38 does not have. Off chr20, so only our prototype has calls here.'
			}
		],
		about: '/experimental/hg003'
	},
	{
		id: 'hg002-graph',
		chip: 'HG002 · graph-space calls',
		title: 'HG002 with calls in graph coordinates',
		sample: 'HG002, 40× Illumina',
		sampleName: 'HG002',
		caller: { name: 'our variant caller prototype' },
		listed: false,
		blurb:
			'HG002 over a benchmark build of the graph that leaves HG002 out. The calls are a table by node and offset, not a VCF: each one names the walk through the graph that the reads support.',
		manifest: 'dataset.json',
		graph: 'grch38',
		graphLabel: 'HPRC v2.1 GRCh38 benchmark build (HG002, HG005 and NA19240 held out)',
		locus: 'chr20:1559000-1562000',
		loci: []
	},
	{
		id: 'hg002-deepvariant',
		chip: 'HG002 · DeepVariant VCF (chr20)',
		title: 'HG002 with a linear-reference VCF',
		sample: 'HG002, 40× Illumina',
		sampleName: 'HG002',
		caller: { name: 'pangenome-aware DeepVariant 1.10', href: 'https://github.com/google/deepvariant' },
		blurb:
			'The same HG002 reads with calls from an ordinary GRCh38 VCF: pangenome-aware DeepVariant on these alignments, surjected to GRCh38. Each record is placed on the graph by its reference position.',
		scope: 'calls on chr20 only',
		listed: false,
		manifest: 'dataset-deepvariant.json',
		graph: 'grch38',
		graphLabel: 'HPRC v2.1 GRCh38 benchmark build (HG002, HG005 and NA19240 held out)',
		locus: 'chr20:1559000-1562000',
		// Picked for the most graph left after simplification and many calls in the
		// window: CHRNA4 89 nodes, 138 calls (five indels of 20 bp or more); NTSR1 38,
		// 149; SIRPB1, the locus the example opens on, 264 calls; PLCG1 12, 60;
		// BCL2L1 9, 73; GNAS 4, 61; PRNP, 28.
		loci: ['CHRNA4', 'NTSR1', 'SIRPB1', 'PLCG1', 'BCL2L1', 'GNAS', 'PRNP'].map((g) => ({
			label: g,
			locus: g,
			note: `Calls across ${g}.`
		}))
	}
];

/** The examples offered in the query menu and the gallery. */
export const LISTED_EXAMPLES: Example[] = EXAMPLES.filter((ex) => ex.listed !== false);

export const exampleDatasetUrl = (ex: Example) => `${EXAMPLES_BASE}/${ex.manifest}`;

/** The example a dataset URL belongs to, if any. */
export function exampleByDataset(url: string): Example | undefined {
	const bare = url.trim().split(/[?#]/)[0];
	if (!bare) return undefined;
	return EXAMPLES.find((ex) => bare === exampleDatasetUrl(ex));
}

/** A link that opens an example at a locus, with the pileup open. */
export function exampleHref(base: string, ex: Example, locus: string = ex.locus): string {
	const q = `dataset=${exampleDatasetUrl(ex)}&sample=${encodeURIComponent(ex.sampleName)}&ref=${ex.graph}&locus=${encodeURIComponent(locus).replace(/%3A/g, ':')}&pileup=1`;
	return `${base}/experimental?${q}`;
}
