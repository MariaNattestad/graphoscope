// Every view setting a Graphoscope link can carry, parsed from and written back
// to the URL. A link is the thing an AI agent (or a colleague) can construct,
// open, and reproduce, so everything that changes what the graph looks like
// belongs here, not only the query.
//
// Pure (no Svelte, no DOM) so it's testable, and shared by the locus browser,
// the /gfa viewer, and /api's parameter listing. `PARAMS` is the one list of
// what each parameter means; static/llms.txt documents the same list, and a
// test keeps the two in step.

import { LAYOUT_MODES, type LayoutMode } from './graph/layoutModes';
import { COLOR_MODES, type ColorMode } from './graph/colors';

export interface GenomicRange {
	contig: string;
	start: number;
	end: number;
}

/** A highlighted stretch of reference (`mark=chr:start-end,label`). */
export interface Mark extends GenomicRange {
	label: string;
}

/** Which page a parameter applies to. `locus` is the locus browser at `/`,
 * with a sample's reads and variant calls when one is given. */
export type ParamPage = 'locus' | 'gfa' | 'gfaidx';

const PAGE_NAMES: Record<ParamPage, string> = {
	locus: 'the locus browser',
	gfa: 'the /gfa viewer',
	gfaidx: 'the /gfaidx page'
};

export interface ParamDoc {
	name: string;
	pages: ParamPage[];
	values: string;
	description: string;
}

/** The parameters every Graphoscope link understands, in documentation order. */
export const PARAMS: ParamDoc[] = [
	{ name: 'ref', pages: ['locus'], values: 'grch38 | chm13', description: 'Which HPRC graph to query. Default grch38.' },
	{
		name: 'locus',
		pages: ['locus', 'gfaidx'],
		values: 'gene symbol or contig:start-end',
		description: 'What to query, e.g. SMN1 or chr5:70,925,000-70,955,000 (1-based, inclusive). `gene` is an alias.'
	},
	{
		name: 'context',
		pages: ['locus'],
		values: 'bp',
		description: 'How far past the locus haplotypes are followed. Default 10000.'
	},
	{
		name: 'simplify',
		pages: ['locus', 'gfa', 'gfaidx'],
		values: 'bp | off',
		description:
			'Pop variants under this many bp (default 50). `off` shows the unsimplified graph. On /gfa the default is `off` (the file as loaded) and a number turns Simplify on, for a GFA with walks or paths and numeric segment ids.'
	},
	{
		name: 'index',
		pages: ['gfaidx'],
		values: 'example name or https URL',
		description:
			'The gfaidx index to query on /gfaidx (experimental): the hosted example (chr21), or the URL of a gfaidx-indexed graph with its sidecars (.idx, .ndx, .pdx, .lnx, .pcx) beside it, on a host that allows CORS and range requests. See /documentation/gfaidx.'
	},
	{
		name: 'path',
		pages: ['gfaidx'],
		values: 'sample#haplotype#contig, or a sample',
		description:
			'The path of the index whose coordinates `locus` is in, e.g. CHM13#0#chr21. Default: the first reference (CHM13, GRCh38) on the contig asked for.'
	},
	{ name: 'example', pages: ['gfa'], values: 'example name', description: 'Open a bundled example graph, e.g. mlph.' },
	{ name: 'url', pages: ['gfa'], values: 'https URL', description: 'Load a GFA from a URL (it must allow CORS).' },
	{
		name: 'backbone',
		pages: ['gfa'],
		values: 'walk sample or path name',
		description:
			'Which walk sample or path of the GFA is the straight axis (the Backbone button on the graph rail). Default: the header RS sample, else the first walk or path.'
	},
	{
		name: 'layout',
		pages: ['locus', 'gfa', 'gfaidx'],
		values: LAYOUT_MODES.map((m) => m.id).join(' | '),
		description: 'Layout mode. Shown names work too: strands, skyline, untangled, dag.'
	},
	{
		name: 'theme',
		pages: ['locus', 'gfa', 'gfaidx'],
		values: 'dark | light',
		description: 'Graph canvas background. light is for figures. Default dark.'
	},
	{
		name: 'color',
		pages: ['locus', 'gfa', 'gfaidx'],
		values: COLOR_MODES.map((m) => m.mode).join(' | '),
		description: 'What node color encodes. Default coverage (length for a graph with no walks).'
	},
	{ name: 'genes', pages: ['locus', 'gfa', 'gfaidx'], values: '1 | 0', description: 'Draw the gene track. Default 1.' },
	{
		name: 'labels',
		pages: ['locus', 'gfa', 'gfaidx'],
		values: '1 | 100 | 1kb | 10kb | none',
		description: 'Label nodes at least this long with their length. Default 1kb.'
	},
	{
		name: 'bases',
		pages: ['locus', 'gfa', 'gfaidx'],
		values: '3 | 5 | 10 | none',
		description: 'Spell out the bases of nodes up to this many bp long, as colored tiles, when fewer than 20 nodes are in view. Default none.'
	},
	{
		name: 'exits',
		pages: ['locus', 'gfaidx'],
		values: '1 | 0',
		description: 'Draw cues on haplotypes cut off at the window edge. Default 1.'
	},
	{ name: 'view', pages: ['locus', 'gfa'], values: 'graph | data', description: 'Which tab is open. Default graph.' },
	{
		name: 'range',
		pages: ['locus', 'gfa', 'gfaidx'],
		values: 'contig:start-end',
		description: 'Zoom the graph to this stretch of reference after layout.'
	},
	{ name: 'select', pages: ['locus', 'gfa', 'gfaidx'], values: 'node id', description: 'Select a node and open its inspector.' },
	{
		name: 'pin',
		pages: ['locus', 'gfa', 'gfaidx'],
		values: 'walk name, repeatable',
		description: 'Trace a walk: a sample name, sample#haplotype, a full key, or "Walk 3".'
	},
	{ name: 'msa', pages: ['locus', 'gfa', 'gfaidx'], values: '1', description: 'The old name of `pileup=1`: open the pileup under the graph.' },
	{
		name: 'db',
		pages: ['locus'],
		values: 'https URL',
		description:
			'Query this GBZ-base (.gbz.db) instead of the hosted graph. `ref` still names its reference sample and gene map. It must allow CORS and range requests.'
	},
	{
		name: 'dataset',
		pages: ['locus'],
		values: 'https URL',
		description:
			'A dataset manifest (dataset.json) that names a graph and its samples\' coverage, reads and calls files. Stands for `db`, `coverage`, `reads` and `calls`; `sample` picks one of its samples.'
	},
	{
		name: 'coverage',
		pages: ['locus'],
		values: 'https URL',
		description:
			'A coverage track (.cov.db, built by graphoscope-index): read depth on every node and reads across every link, drawn at any window width without loading reads.'
	},
	{
		name: 'reads',
		pages: ['locus'],
		values: 'https URL',
		description:
			'A GAF-base (.gaf.db) of reads aligned to the graph, for the pileup. `{contig}` in the URL is replaced with the queried contig. Without `coverage`, depth is computed from the reads (windows up to 500 kb).'
	},
	{
		name: 'calls',
		pages: ['locus'],
		values: 'https URL',
		description:
			'Variant calls, as a VCF (.vcf.gz with its .tbi beside it). Repeat the parameter for several callers\' VCFs of one sample: each is a call set of its own. A graph caller\'s VCF (it declares vg\'s AT) is drawn on the graph, by ID and AT or by position, inside insertions too; any other VCF along the reference. A table of calls by node and offset (.calls.tsv, or .calls.db) is also read.'
	},
	{ name: 'sample', pages: ['locus'], values: 'name', description: 'What to call the sample whose reads and calls are loaded.' },
	{ name: 'depth', pages: ['locus'], values: '1 | 0', description: 'Draw read depth on the graph when coverage or reads are loaded. Default 1.' },
	{
		name: 'depthnumbers',
		pages: ['locus'],
		values: '1',
		description: 'Write the number of reads on deletion arcs and on links onto or off the reference. Default: no numbers; the bar gives a hovered or selected one.'
	},
	{
		name: 'pileup',
		pages: ['locus', 'gfa', 'gfaidx'],
		values: '1 | 0',
		description:
			"The pileup under the graph: the walks base by base, and a sample's reads and calls when one is loaded. Open by default (`0` closes it), except where the walks are too many to load unasked and no sample is loaded; `1` opens it there too."
	},
	{
		name: 'walkrows',
		pages: ['locus'],
		values: 'relevant | all',
		description:
			'With reads in the pileup, which walks get a row: `relevant` (default), the most common and those the reads fit best; `all`, every distinct walk, in a band scrolled on its own.'
	},
	{
		name: 'squish',
		pages: ['locus'],
		values: '1',
		description: 'In the pileup, shrink the read rows until every read is in view, with no scrolling.'
	},
	{
		name: 'readcolor',
		pages: ['locus'],
		values: 'ref | strand',
		description:
			'How the pileup colors reads. `ref` (default): gray where a read matches the reference, base colors where it does not. `strand`: blue forward, pink reverse, gold on a pangenome allele.'
	},
	{
		name: 'columns',
		pages: ['locus'],
		values: 'graph | reference',
		description:
			'What gets columns in the pileup. `graph` (default): every node of the graph, so each allele has columns of its own. `reference`: linear mode, only the reference has columns; every allele off it, whatever its length, is hidden and left as a mark on the reference columns (a colored base, a deletion line, a purple I-beam for an insertion), as a linear genome browser draws it.'
	},
	{
		name: 'follow',
		pages: ['locus'],
		values: 'pileup | graph | both',
		description:
			'Keep the two views on the same stretch of reference as one is panned or zoomed. `pileup`: the pileup follows the graph view (the middle of it, when that is too wide for the pileup). `graph`: the graph view follows the pileup. `both`: each follows the other. Off by default: the arrows between the views do it once.'
	},
	{
		name: 'callview',
		pages: ['locus'],
		values: 'record | graph',
		description:
			'How a call is drawn. `record` (default): exactly as its VCF record states it, on the nodes the record names or at its own position as REF and ALT write the change. `graph`: moved onto a path of the graph that spells the same sequence, when one is found, so the same variant from two callers lines up.'
	},
	{
		name: 'haps',
		pages: ['locus', 'gfa', 'gfaidx'],
		values: 'walk,walk,…',
		description:
			'The walk rows selected in the pileup (click a row), by walk name (`#ref` for the reference), comma-separated, up to four. Each selected walk is traced in the graph view in its color. With reads, they are grouped by the selected walks: one walk, between it and the reference; several, between them, each read with the one it fits best. A row not in the window is skipped.'
	},
	{
		name: 'graph',
		pages: ['locus', 'gfa', 'gfaidx'],
		values: '1 | 0',
		description:
			'The graph view. `0` hides it and gives the pileup the whole height (the pileup opens if it was closed). Default 1.'
	},
	{
		name: 'details',
		pages: ['locus', 'gfa', 'gfaidx'],
		values: '1',
		description:
			'Open the second row of the bar between the two views: everything about the selected call, node, gene or deletion. Default: one line only.'
	},
	{
		name: 'legendside',
		pages: ['locus', 'gfa', 'gfaidx'],
		values: 'right | left',
		description: "Which top corner of the graph view its legends are drawn in. Default right. Link only: for when something else sits over the right corner (the tutorial's card)."
	},
	{
		name: 'hover',
		pages: ['locus', 'gfa', 'gfaidx'],
		values: 'node | bubble',
		description:
			'What hovering a node in the graph lights up, and what a click selects: the `node` (default), its whole `bubble` (the pileup then marks every node of it), or `walks`: every walk through the node is traced, each in its own color (the switch in the Walks panel).'
	},
	{
		name: 'callfilter',
		pages: ['locus'],
		values: 'all | indel | sv | differ',
		description:
			'Which calls the bar steps through; the rest are drawn faint on the call tracks. `all` (default); `indel`: changes longer than 1 bp; `sv`: 50 bp or longer; `differ`: sites that not every call set shown has.'
	},
	{
		name: 'legend',
		pages: ['locus', 'gfa', 'gfaidx'],
		values: '1 | 0',
		description: 'The node color legend drawn in the top right corner of the graph view (with the reference line). It is part of the PNG. Default 1.'
	},
	{
		name: 'depthlegend',
		pages: ['locus'],
		values: '1 | 0',
		description: 'The read depth legend, in a box of its own under the node color legend in the graph view. Default 1.'
	},
	{
		name: 'pileuplegend',
		pages: ['locus', 'gfa', 'gfaidx'],
		values: '1 | 0',
		description: 'The legend drawn in the bottom right corner of the pileup (gray is the reference, gold the alt nodes; with walks selected, what each group of reads is). It is part of the PNG. Default 1.'
	},
	{
		name: 'expand',
		pages: ['locus', 'gfa', 'gfaidx'],
		values: 'contig:start-end',
		description:
			'With Simplify on, draw this stretch of reference node for node (unsimplified) inside the simplified graph, joined to the rest. It is what Simplify: Off does while the graph view is zoomed in. Up to 1,500 nodes.'
	},
	{
		name: 'spotlight',
		pages: ['locus', 'gfa', 'gfaidx'],
		values: '1 | 0',
		description: 'In the pileup, a faint column from top to bottom through the selected call, node or deletion. Default 1.'
	},
	{
		name: 'zoombuttons',
		pages: ['locus', 'gfa', 'gfaidx'],
		values: '1',
		description: 'Show zoom buttons (+, fit, −) on the pileup\'s rail. Default: none; pinch or ⌘/ctrl + scroll zooms.'
	},
	{
		name: 'call',
		pages: ['locus'],
		values: 'contig:position',
		description:
			'Point at a variant call: the record(s) at this CHROM:POS of the call set(s), on the reference (`chr20:36396348`) or inside an insertion on its gRef contig (`chr20_622_alt:3`). The call is selected, brought into view, and marked with an arrow in the graph view and in the pileup.'
	},
	{
		name: 'note',
		pages: ['locus', 'gfa', 'gfaidx'],
		values: 'node:id,text | del:from>to,text | call:contig:position,text (repeatable)',
		description:
			'An annotation: an amber arrow on one node, deletion arc or variant call, with a few words beside it (the text is optional). Drawn in the graph view and in the pileup, and in the PNG. The pen button on the global rail adds them by clicking.'
	},
	{
		name: 'mark',
		pages: ['locus', 'gfa', 'gfaidx'],
		values: 'contig:start-end,label (repeatable)',
		description: 'Highlight a stretch of reference with a labelled band. With no locus, the first mark is queried.'
	},
	{
		name: 'chrome',
		pages: ['locus', 'gfa', 'gfaidx'],
		values: '1 | 0',
		description: '0 hides the header, tabs and options panel, leaving only the graph.'
	},
	{
		name: 'size',
		pages: ['locus', 'gfa', 'gfaidx'],
		values: 'WIDTHxHEIGHT',
		description: 'Render the page at a fixed pixel size, e.g. 1600x900, so screenshots match.'
	}
];

export function paramsFor(page: ParamPage): ParamDoc[] {
	return PARAMS.filter((p) => p.pages.includes(page));
}

// ---- parsing ---------------------------------------------------------------

const num = (s: string) => Number(s.replace(/,/g, ''));

/** `chr1:1,000-2,000` (1-based, inclusive) → a range (0-based, half-open), or an error message. */
export function parseRange(text: string): GenomicRange | string {
	const m = /^\s*([^:\s]+):\s*([\d,]+)\s*-\s*([\d,]+)\s*$/.exec(text.replace(/[\u2010-\u2015\u2212\uFE63\uFF0D]/g, '-'));
	if (!m) return `"${text}" isn't contig:start-end`;
	const start = Math.max(0, num(m[2]) - 1);
	const end = num(m[3]);
	if (!(end > start)) return `"${text}" ends before it starts`;
	return { contig: m[1], start, end };
}

/** `chr1:1,000-2,000,Alu insertion` → a mark, or an error message. The label is
 * everything after the first comma that follows the end coordinate, so commas
 * inside the coordinates are fine; with no label the coordinates stand in. */
/** An annotation: an arrow on one thing in the view, with a few words. */
export interface Note {
	/** What it points at: a node (by id), a deletion arc (`from>to`, its two
	 * reference nodes), or a variant call (`contig:position`, every caller's record there). */
	kind: 'node' | 'del' | 'call';
	id: string;
	text: string;
}

/** `kind:id,text`, as in `note=node:113654158,carries the insertion`. */
export function parseNote(raw: string): Note | string {
	const m = /^\s*(node|del|call):([^,]+?)\s*(?:,(.*))?$/.exec(raw);
	if (!m) return `note "${raw}" isn't node:id, del:from>to or call:contig:position, then an optional ,text`;
	return { kind: m[1] as Note['kind'], id: m[2].trim(), text: (m[3] ?? '').trim() };
}
export const formatNote = (n: Note) => `${n.kind}:${n.id}${n.text ? `,${n.text}` : ''}`;

export function parseMark(text: string): Mark | string {
	const m = /^\s*([^:\s]+:\s*[\d,]*\d\s*-\s*[\d,]*\d)\s*(?:,(.*))?$/.exec(text);
	if (!m) return `mark "${text}" isn't contig:start-end,label`;
	const range = parseRange(m[1]);
	if (typeof range === 'string') return `mark ${range}`;
	const label = (m[2] ?? '').trim();
	return { ...range, label: label || formatRange(range) };
}

/** Accepts a mode id or its shown name (any case, spaces or dashes). */
export function parseLayoutMode(text: string): LayoutMode | null {
	const t = text.trim().toLowerCase().replace(/[\s_]+/g, '-');
	const alias: Record<string, LayoutMode> = {
		strands: 'stacked',
		skyline: 'classic',
		untangled: 'fm3',
		'untangled-(fm³)': 'fm3',
		force: 'simple-force',
		'simple-force-directed': 'simple-force',
		dag: 'layered',
		'layered-(dag)': 'layered',
		'assembly-graph': 'assembly'
	};
	if (alias[t]) return alias[t];
	const mode = LAYOUT_MODES.find((m) => m.id === t || m.label.toLowerCase().replace(/\s+/g, '-') === t);
	return mode?.id ?? null;
}

/** The length-label slider's stops: label nodes at least this many bp long, or
 * (null) none at all. */
export const LENGTH_LABEL_STEPS: (number | null)[] = [1, 100, 1000, 10000, null];
export const LENGTH_LABEL_DEFAULT = 1000;

/** `labels=` value → a slider stop, or undefined when it isn't one. Takes bp
 * counts with an optional bp/kb suffix, and none/off/0 for no labels. */
export function parseLengthLabels(text: string): number | null | undefined {
	const t = text.trim().toLowerCase().replace(/,/g, '');
	if (t === 'none' || t === 'off' || t === '0') return null;
	const m = /^(\d+(?:\.\d+)?)\s*(bp|kb)?$/.exec(t);
	if (!m) return undefined;
	const bp = Number(m[1]) * (m[2] === 'kb' ? 1000 : 1);
	return LENGTH_LABEL_STEPS.includes(bp) ? bp : undefined;
}

/** The base-tile slider's stops: spell out nodes up to this many bp, or (null) none. */
export const BASES_STEPS: (number | null)[] = [null, 3, 5, 10];

/** `bases=` value → a slider stop, or undefined when it isn't one. `1` is the
 * switch it used to be (on: 5 bp), `0` off. */
export function parseBases(text: string): number | null | undefined {
	const t = text.trim().toLowerCase().replace(/\s*bp$/, '');
	if (['none', 'never', 'off', '0', 'false', 'no'].includes(t)) return null;
	if (['1', 'true', 'on', 'yes'].includes(t)) return 5;
	const n = Number(t);
	return BASES_STEPS.includes(n) ? n : undefined;
}

export function formatLengthLabels(min: number | null): string {
	if (min == null) return 'none';
	return min >= 1000 ? `${min / 1000}kb` : String(min);
}

function parseColor(text: string): ColorMode | null {
	const t = text.trim().toLowerCase();
	const mode = COLOR_MODES.find((m) => m.mode.toLowerCase() === t || m.label.toLowerCase() === t);
	return mode?.mode ?? (t === 'bubble-size' ? 'bubbleSize' : null);
}

function parseBool(text: string): boolean | null {
	const t = text.trim().toLowerCase();
	if (['1', 'true', 'on', 'yes'].includes(t)) return true;
	if (['0', 'false', 'off', 'no'].includes(t)) return false;
	return null;
}

/** Settings the graph view (GraphLayoutView) owns. Absent = its own default. */
export interface GraphViewParams {
	layout?: LayoutMode;
	theme?: 'light' | 'dark';
	color?: ColorMode;
	genes?: boolean;
	/** Base tiles on nodes up to this many bp; null = none. */
	bases?: number | null;
	exits?: boolean;
	/** Minimum node length that gets a length label; null = no labels. */
	labels?: number | null;
	range?: GenomicRange;
	select?: string;
	pin?: string[];
	msa?: boolean;
	/** Draw the sample's read depth on the graph. */
	depth?: boolean;
	/** Open the pileup under the graph. */
	pileup?: boolean;
	/** With reads, which walks the pileup gives a row. */
	walkrows?: 'relevant' | 'all';
	/** Pileup rows shrunk until every read is in view. */
	squish?: boolean;
	/** How the pileup colors reads. */
	readcolor?: 'strand' | 'ref';
	/** What gets columns in the pileup. */
	columns?: 'graph' | 'reference';
	/** How calls are drawn: as written, or on the graph's alleles. */
	callview?: 'record' | 'graph';
	/** The pileup's haplotype rows picked to compare the reads to, by walk name. */
	haps?: string[];
	/** A variant call to point at, by its record's CHROM and POS. */
	call?: { contig: string; pos: number };
	/** Read counts written on the graph's links. */
	depthnumbers?: boolean;
	/** Show the graph view (false: the pileup alone). */
	graph?: boolean;
	/** The bar's second row, with everything about the selection, is open. */
	details?: boolean;
	/** Which calls the bar steps through. */
	callfilter?: 'all' | 'indel' | 'sv' | 'differ';
	/** The corner of the graph view its legends are drawn in. */
	legendside?: 'right' | 'left';
	/** What hovering a node lights up. */
	hover?: 'node' | 'bubble' | 'walks';
	/** Annotations: arrows with a few words, on nodes, deletion arcs and calls. */
	notes?: Note[];
	/** The legends drawn inside the graph view and the pileup. */
	legend?: boolean;
	depthlegend?: boolean;
	pileuplegend?: boolean;
	/** The pileup's faint column through the selection. */
	spotlight?: boolean;
	/** A stretch drawn unsimplified inside the simplified graph. */
	expand?: GenomicRange;
	/** Which view follows the other as it moves. */
	follow?: 'pileup' | 'graph' | 'both';
	/** Zoom buttons on the pileup's rail. */
	zoombuttons?: boolean;
	marks: Mark[];
}

/** Settings the page owns around the graph view. */
export interface PageParams {
	view?: 'graph' | 'data';
	/** A variant threshold in bp, or 'off' for the unsimplified graph. */
	simplify?: number | 'off';
	chrome: boolean;
	size?: { width: number; height: number };
}

export interface ParsedParams {
	graph: GraphViewParams;
	page: PageParams;
	/** Human-readable problems: unknown parameters and values that didn't parse.
	 * Shown on the page and in window.graphoscope.warnings, never silently dropped. */
	warnings: string[];
}

/** Parse the view settings in a query string. Query parameters the page itself
 * handles (ref, locus, example, …) are left to it but count as known here. */
export function parseParams(p: URLSearchParams, page: ParamPage): ParsedParams {
	const graph: GraphViewParams = { marks: [] };
	const out: PageParams = { chrome: true };
	const warnings: string[] = [];
	const known = new Set(paramsFor(page).map((d) => d.name));
	if (page !== 'gfa') known.add('gene');
	const bad = (name: string, value: string, expected: string) =>
		warnings.push(`Ignored ${name}=${value}: expected ${expected}.`);

	for (const key of new Set(p.keys())) {
		if (!known.has(key)) {
			const elsewhere = PARAMS.find((d) => d.name === key);
			warnings.push(
				elsewhere
					? `Ignored ${key}: it only applies to ${elsewhere.pages.map((n) => PAGE_NAMES[n]).join(' and ')}.`
					: `Ignored unknown parameter "${key}". See llms.txt for the list.`
			);
		}
	}

	const one = (name: string) => {
		const v = p.get(name);
		return v == null || v.trim() === '' ? null : v.trim();
	};
	const doc = (name: string) => PARAMS.find((d) => d.name === name)!.values;

	let v: string | null;
	if ((v = one('layout'))) {
		const mode = parseLayoutMode(v);
		if (mode) graph.layout = mode;
		else bad('layout', v, doc('layout'));
	}
	if ((v = one('theme'))) {
		if (v === 'light' || v === 'dark') graph.theme = v;
		else bad('theme', v, 'dark or light');
	}
	if ((v = one('color'))) {
		const c = parseColor(v);
		if (c) graph.color = c;
		else bad('color', v, doc('color'));
	}
	for (const name of ['genes', 'exits', 'msa', 'depth', 'pileup', 'squish', 'graph', 'details', 'zoombuttons', 'depthnumbers', 'spotlight', 'legend', 'depthlegend', 'pileuplegend', 'chrome'] as const) {
		if (!known.has(name) || (v = one(name)) == null) continue;
		const b = parseBool(v);
		if (b == null) bad(name, v, '1 or 0');
		else if (name === 'chrome') out.chrome = b;
		else graph[name] = b;
	}
	if (known.has('readcolor') && (v = one('readcolor'))) {
		const c = v.toLowerCase();
		if (c === 'strand' || c === 'ref') graph.readcolor = c;
		else bad('readcolor', v, 'ref or strand');
	}
	if (known.has('walkrows') && (v = one('walkrows'))) {
		const c = v.toLowerCase();
		if (c === 'relevant' || c === 'all') graph.walkrows = c;
		else bad('walkrows', v, 'relevant or all');
	}
	if (known.has('callview') && (v = one('callview'))) {
		const c = v.toLowerCase();
		if (c === 'record' || c === 'graph') graph.callview = c;
		else bad('callview', v, 'record or graph');
	}
	if (known.has('legendside') && (v = one('legendside'))) {
		const side = v.toLowerCase();
		if (side === 'right' || side === 'left') graph.legendside = side;
		else bad('legendside', v, 'right or left');
	}
	if (known.has('hover') && (v = one('hover'))) {
		const h = v.toLowerCase();
		if (h === 'node' || h === 'bubble' || h === 'walks') graph.hover = h;
		else bad('hover', v, 'node, bubble or walks');
	}
	if (known.has('callfilter') && (v = one('callfilter'))) {
		const c = v.toLowerCase();
		if (c === 'all' || c === 'indel' || c === 'sv' || c === 'differ') graph.callfilter = c;
		else bad('callfilter', v, 'all, indel, sv or differ');
	}
	if (known.has('haps') && (v = one('haps'))) {
		const keys = v
			.split(',')
			.map((k) => k.trim())
			.filter(Boolean);
		if (keys.length) graph.haps = keys.slice(0, 4);
	}
	if (known.has('call') && (v = one('call'))) {
		const m = /^([^:]+):([\d,]+)$/.exec(v.trim());
		const pos = m ? Number(m[2].replace(/,/g, '')) : NaN;
		if (m && Number.isFinite(pos) && pos > 0) graph.call = { contig: m[1], pos };
		else bad('call', v, 'contig:position, such as chr20:36396348 or chr20_622_alt:3');
	}
	if (known.has('follow') && (v = one('follow'))) {
		const c = v.toLowerCase();
		if (c === 'pileup' || c === 'graph' || c === 'both') graph.follow = c;
		else bad('follow', v, 'pileup, graph or both');
	}
	if (known.has('columns') && (v = one('columns'))) {
		const c = v.toLowerCase();
		if (c === 'graph' || c === 'reference') graph.columns = c;
		else bad('columns', v, 'graph or reference');
	}
	if ((v = one('labels'))) {
		const min = parseLengthLabels(v);
		if (min === undefined) bad('labels', v, doc('labels'));
		else graph.labels = min;
	}
	if ((v = one('bases'))) {
		const max = parseBases(v);
		if (max === undefined) bad('bases', v, doc('bases'));
		else graph.bases = max;
	}
	if (known.has('expand') && (v = one('expand'))) {
		const r = parseRange(v);
		if (typeof r === 'string') warnings.push(`Ignored expand: ${r}.`);
		else graph.expand = r;
	}
	if ((v = one('range'))) {
		const r = parseRange(v);
		if (typeof r === 'string') warnings.push(`Ignored range: ${r}.`);
		else graph.range = r;
	}
	if ((v = one('select'))) graph.select = v;
	const pins = p.getAll('pin').map((s) => s.trim()).filter(Boolean);
	if (pins.length) graph.pin = pins;
	for (const raw of p.getAll('note')) {
		const n = parseNote(raw);
		if (typeof n === 'string') warnings.push(`Ignored ${n}.`);
		else (graph.notes ??= []).push(n);
	}
	for (const raw of p.getAll('mark')) {
		const m = parseMark(raw);
		if (typeof m === 'string') warnings.push(`Ignored ${m}.`);
		else graph.marks.push(m);
	}

	if (known.has('view') && (v = one('view'))) {
		if (v === 'graph' || v === 'data') out.view = v;
		else bad('view', v, 'graph or data');
	}
	if (known.has('simplify') && (v = one('simplify'))) {
		const n = num(v);
		if (v.toLowerCase() === 'off') out.simplify = 'off';
		else if (Number.isInteger(n) && n > 0) out.simplify = n;
		else bad('simplify', v, 'a positive number of bp, or off');
	}
	if ((v = one('size'))) {
		const m = /^(\d+)\s*[x×*]\s*(\d+)$/i.exec(v);
		const width = m ? Number(m[1]) : 0;
		const height = m ? Number(m[2]) : 0;
		if (width >= 200 && height >= 200 && width <= 8000 && height <= 8000) out.size = { width, height };
		else bad('size', v, 'WIDTHxHEIGHT between 200 and 8000 px, e.g. 1600x900');
	}
	return { graph, page: out, warnings };
}

// ---- writing ---------------------------------------------------------------

/** A change to the address bar: a value sets the parameter, an array sets a
 * repeatable one, null removes it. */
export type ParamPatch = Record<string, string | string[] | null>;

export function applyPatch(p: URLSearchParams, patch: ParamPatch): URLSearchParams {
	for (const [key, value] of Object.entries(patch)) {
		p.delete(key);
		if (value == null) continue;
		for (const v of Array.isArray(value) ? value : [value]) p.append(key, v);
	}
	return p;
}

/** Query string with `:`, `,` and `/` left readable — URLSearchParams escapes them,
 * which turns chr1:1,000-2,000 into chr1%3A1%2C000-2%2C000. Both are legal in
 * a query component, and a legible link is the point. */
export function formatQuery(p: URLSearchParams): string {
	return p.toString().replace(/%3A/gi, ':').replace(/%2C/gi, ',').replace(/%2F/gi, '/');
}

export function formatRange(r: GenomicRange): string {
	// Shown 1-based and inclusive.
	return `${r.contig}:${Math.round(r.start) + 1}-${Math.max(Math.round(r.start) + 1, Math.round(r.end))}`;
}

export function formatMark(m: Mark): string {
	const coords = formatRange(m);
	return m.label === coords ? coords : `${coords},${m.label}`;
}
