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
		id: 'hg003',
		chip: 'HG003 · vg call and DeepVariant',
		title: 'HG003: two pangenome callers side by side',
		sample: 'HG003, 40× Illumina',
		sampleName: 'HG003',
		caller: { name: 'vg call and pangenome-aware DeepVariant' },
		blurb:
			'Two ways of calling variants with a pangenome, on the same reads. vg call genotypes the graph’s own sites and writes a gRef VCF, so a variant inside an insertion has a coordinate of its own. Pangenome-aware DeepVariant reads alignments surjected to GRCh38, with the pangenome as extra evidence, and reports on GRCh38 only. Each caller has its own row in the read pileup.',
		scope: 'calls on chr20 only',
		callers: [
			{ name: 'vg call', scope: 'chr20 only' },
			{ name: 'pangenome-aware DeepVariant', scope: 'chr20 only · GRCh38 positions' }
		],
		manifest: 'hg003/dataset.json',
		graph: 'grch38',
		graphLabel: 'HPRC v2.1, GRCh38-based: the graph on the main page',
		locus: 'chr20:63732300-63732400',
		loci: [
			{
				label: 'A deletion and an insertion',
				locus: 'chr20:63732300-63732400',
				shows: 'dense',
				note: 'A 3 bp deletion at chr20:63,732,344 and a 30 bp insertion beside it, with both callers’ calls drawn above the reads.'
			},
			{
				label: 'A 1.3 kb insertion on both copies',
				locus: 'chr20:38356095-38356215',
				shows: 'nested',
				note: 'vg call: a 1,265 bp insertion at chr20:38,356,155 on both copies, and two more homozygous calls inside it, on its gRef contig chr20_884_alt. DeepVariant, on GRCh38 positions, has no call here.'
			},
			{
				label: 'Two 1.5 kb insertions',
				locus: 'chr20:36396288-36396408',
				shows: 'nested',
				note: 'Two different insertions at chr20:36,396,348, of 1,465 and 1,662 bp, one on each copy. Three calls sit inside, on chr20_622_alt.'
			},
			{
				label: 'Two 1 kb insertions',
				locus: 'chr20:38194520-38194640',
				shows: 'nested',
				note: 'Insertions of 952 and 1,004 bp at chr20:38,194,580, one on each copy, with three heterozygous calls inside on chr20_1028_alt.'
			},
			{
				label: 'Two 530 bp insertions',
				locus: 'chr20:47670658-47670778',
				shows: 'nested',
				note: 'Insertions of 521 and 545 bp at chr20:47,670,718, one on each copy. Inside them, an SNV and two small insertions on both copies (chr20_960_alt).'
			},
			{
				label: 'Calls inside a 136 bp insertion',
				locus: 'chr20:2241100-2241500',
				shows: 'nested',
				note: 'Three heterozygous calls on sequence GRCh38 does not have, written on the insertion’s own gRef contig, chr20_3198_alt.'
			},
			{
				label: 'A tangle near the telomere',
				locus: 'chr20:1259145-1259265',
				shows: 'nested',
				note: 'Insertions of 756 and 1,067 bp at chr20:1,259,205 among dozens of alleles, with eleven calls inside on chr20_980_alt. Hard to call: compare the two callers with the reads.'
			},
			{
				label: 'An 860 bp insertion in a repeat',
				locus: 'chr20:64088794-64088914',
				shows: 'nested',
				note: 'Two versions of an 860 bp insertion at chr20:64,088,854, one on each copy, with eleven calls inside on chr20_512_alt. DeepVariant calls two SNVs beside it.'
			},
			{
				label: 'A 2.7 kb deletion on both copies',
				locus: 'chr20:43643100-43646100',
				shows: 'sv',
				note: 'A 2,724 bp deletion at chr20:43,643,224 on both copies: the reads jump the deleted nodes, which 52 pangenome haplotypes skip too.'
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
