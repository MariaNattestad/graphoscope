// What the page hands the graph view about a sequenced sample laid over the
// pangenome: its reads on the current window (from a GAF-base) and its variant
// calls (a VCF, or a table of calls by node and offset).

import type { GrefSeg } from '../gref';
import type { VcfAnchor } from './vcf';
import type { ParsedGaf } from './gaf';
import type { GraphCall } from './calls';
import type { Coverage } from './tracks';
import type { VcfFieldDocs, VcfVariant } from './vcf';

export interface SampleData {
	/** What to call the sample in the UI. */
	label: string;
	/** Reads: on the whole window when there is no coverage track, otherwise on
	 * the stretch the pileup asked for. Null when none are loaded. */
	reads: ParsedGaf | null;
	/** `on-demand`: a coverage track draws the depth, and reads are fetched only
	 * for the stretch the pileup shows, when it opens. */
	readsStatus: 'none' | 'on-demand' | 'loading' | 'ready' | 'too-wide' | 'error';
	/** Read coverage of the window's nodes and edges, from a coverage track. */
	coverage: { coverage: Coverage; nodeLengths: Map<string, number> } | null;
	coverageStatus: 'none' | 'loading' | 'ready' | 'error';
	coverageNote?: string;
	/** Why there are no reads, for 'too-wide' and 'error'. */
	readsNote?: string;
	/** The calls to place: every call of a table, or those on the window from a
	 * calls track. The view keeps those on the graph it shows. */
	calls: GraphCall[] | null;
	callsNote?: string;
	/** Calls from an ordinary VCF instead: in reference coordinates, the window's
	 * only, drawn along the reference. Null when the calls are not a VCF. */
	vcf?: {
		variants: VcfVariant[] | null;
		status: 'loading' | 'ready' | 'error';
		/** The VCF sample read, when it has samples. */
		sample: string | null;
		note?: string;
		/** A nested gRef VCF: the `_alt` contigs hanging off this window that were
		 * read (their variants are among `variants`, placed on the graph by their
		 * node walks), and where each record puts its nodes on its contig. */
		gref?: { segs: GrefSeg[]; anchors: VcfAnchor[]; skipped: number } | null;
		/** A graph caller's VCF (it declares vg's AT): every record goes on the graph. */
		onGraph?: boolean;
		/** What the VCF's header says its INFO and FORMAT keys mean (one VCF; with
		 * several, each set has its own). */
		fields?: VcfFieldDocs;
		/** Several callers' VCFs laid side by side: `variants` holds every one's,
		 * each tagged with its `set`. Every record is then placed on the graph, by
		 * its graph coordinates or else its reference position, so each caller
		 * gets its own rows in the pileup. */
		sets?: CallSetInfo[];
	} | null;
	/** Set when the reads or coverage cannot have been aligned to the graph shown:
	 * what disagrees, in words (see graphCheck.ts). */
	graphMismatch?: string | null;
}

export interface CallSetInfo {
	name: string;
	/** Records on the window, alt contigs included. */
	variants: number;
	/** The VCF names graph coordinates for its records. */
	onGraph: boolean;
	note?: string;
	error?: boolean;
	fields?: VcfFieldDocs;
}

/** Reads are fetched for windows up to this wide, and with base qualities up to
 * `READS_QUALITY_MAX_BP`. At 40× short reads that is about 130,000 reads. */
export const READS_MAX_BP = 500_000;
export const READS_QUALITY_MAX_BP = 60_000;
/** The pileup's reads are fetched for the stretch it shows plus this much graph
 * context, so a read that hangs over the edge is still whole. */
export const PILEUP_READS_CONTEXT_BP = 200;

/** Colors of call sets laid side by side, by set index. Kept away from the
 * base colors (green, blue, orange, red), the insertion purple and the pink
 * and lime of call markers, since a caller's rows are filled with its color. */
export const CALL_SET_COLORS = ['#2bb3a3', '#c9a66b', '#9d8cf0', '#7c93b8', '#d98fb0'];
export const callSetColor = (i: number) => CALL_SET_COLORS[i % CALL_SET_COLORS.length];
