// What the page hands the graph view about a sequenced sample laid over the
// pangenome: its reads on the current window (from a GAF-base) and its variant
// calls (pgcall's graph-coordinate table).

import type { ParsedGaf } from './gaf';
import type { GraphCall } from './calls';

export interface SampleData {
	/** What to call the sample in the UI. */
	label: string;
	/** Reads on the current window; null when none are loaded. */
	reads: ParsedGaf | null;
	readsStatus: 'none' | 'loading' | 'ready' | 'too-wide' | 'error';
	/** Why there are no reads, for 'too-wide' and 'error'. */
	readsNote?: string;
	/** Every call of the file; the view keeps those on the graph it shows. */
	calls: GraphCall[] | null;
	callsNote?: string;
}

/** Reads are fetched for windows up to this wide, and with base qualities up to
 * `READS_QUALITY_MAX_BP`. At 40× short reads that is about 130,000 reads. */
export const READS_MAX_BP = 500_000;
export const READS_QUALITY_MAX_BP = 60_000;
