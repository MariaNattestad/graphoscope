// The hosted example datasets of /experimental: a sample's reads and variant
// calls over an HPRC graph, each with a few loci picked to show one thing the
// page can draw. One list feeds the example button and the locus cards in the
// query menu, and the list on /documentation/hg003.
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
	shows?: 'nested' | 'phased' | 'sv' | 'dense';
	/** A small diagram of the change, for the query menu; only loci with one
	 * are offered there (five at most). */
	diagram?: 'deletion' | 'small-indels' | 'ref-odd' | 'nested-ins' | 'calls-in-ins';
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
		locus: 'chr20:43643100-43646100',
		loci: [
			{
				label: 'A 2.7 kb deletion on both copies',
				diagram: 'deletion',
				locus: 'chr20:43643100-43646100',
				shows: 'sv',
				note: 'A 2,724 bp deletion at chr20:43,643,224 on both copies: the reads jump the deleted nodes, which 52 pangenome walks skip too.'
			},
			{
				label: 'A small insertion and deletion',
				diagram: 'small-indels',
				locus: 'chr20:63626170-63626390',
				shows: 'dense',
				note: 'Everyday indels: a 29 bp insertion at chr20:63,626,230 and a 44 bp deletion at chr20:63,626,313, both on the same copy, called by both callers, with SNVs beside them.'
			},
			{
				label: 'A deletion and an insertion',
				locus: 'chr20:63732300-63732400',
				shows: 'dense',
				note: 'A 3 bp deletion at chr20:63,732,344 and a 30 bp insertion beside it, with both callers’ calls drawn above the reads.'
			},
			{
				label: 'The reference is the odd one out',
				diagram: 'ref-odd',
				locus: 'chr20:38356095-38356215',
				shows: 'nested',
				note: 'All 463 pangenome walks here carry 1.3 kb that GRCh38 lacks, and so does HG003, on both copies: vg call writes it as a 1,265 bp insertion at chr20:38,356,155, with two more calls inside it on its gRef contig chr20_884_alt. DeepVariant, on GRCh38 positions, has no call here.'
			},
			{
				label: 'A 1.5 kb insertion, two versions',
				locus: 'chr20:36396288-36396408',
				shows: 'nested',
				note: 'One insertion at chr20:36,396,348 in two versions, 1,465 and 1,662 bp, one on each copy (vg call writes one record, genotype 2|1). They share most of their sequence, so the graph draws one loop. Three calls sit inside, on chr20_622_alt.'
			},
			{
				label: 'CCAT repeat region',
				diagram: 'calls-in-ins',
				locus: 'chr20:38194520-38194640',
				shows: 'nested',
				note: 'One insertion at chr20:38,194,580 in two versions, 952 and 1,004 bp, one on each copy (one record, genotype 2|1), drawn as one loop, with three heterozygous calls inside on chr20_1028_alt.'
			},
			{
				label: 'A 530 bp insertion, two versions',
				locus: 'chr20:47670658-47670778',
				shows: 'nested',
				note: 'One insertion at chr20:47,670,718 in two versions, 521 and 545 bp, one on each copy. Inside them, an SNV and two small insertions on both copies (chr20_960_alt).'
			},
			{
				label: 'A big insertion in a big insertion',
				diagram: 'nested-ins',
				locus: 'chr20:2241100-2241500',
				shows: 'nested',
				note: 'An insertion that has another insertion inside it, on some haplotypes. Three heterozygous calls sit on sequence GRCh38 does not have, written on the insertion’s own gRef contig, chr20_3198_alt. Shift-click two walks in the pileup to sort the reads by which one each fits.'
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
			}
		],
		about: '/documentation/hg003'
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
