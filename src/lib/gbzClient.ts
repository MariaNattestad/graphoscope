// Main-thread client for the query worker. Turns the worker's message protocol
// into a promise-based API and builds query arguments from a locus request.

import type { QueryRequest, QueryResult, QuerySource } from './query.worker';
import { base } from '$app/paths';

export type { QuerySource, QueryResult };

// Computed on the main thread (safe here — `$app/paths` needs `window`, which
// only exists outside the worker) and sent with every request instead of
// re-derived inside the worker. See the long comment on QueryRequest.wasmUrl
// for why deriving this inside the worker is unsafe.
const WASM_URL = `${base}/query.wasm`;

/** Subgraph context margin (bp) used when the URL has no `context` param. The
 * app and /api always pass it to the wasm explicitly (whose own fallback, in
 * crates/reduce, is 100), so this constant is the one that counts. Shared so the
 * app and the /api endpoint agree on what "no context param" means. */
export const DEFAULT_CONTEXT = 1000;

/** The reducer's own Simplify threshold (crates/reduce DEFAULT_MAX_VARIANT): what a
 * query collapses at unless asked otherwise. */
export const SITES_DEFAULT = 50;
/** Thresholds offered for Simplify; anything but the default re-runs the query. */
export const SITES_STEPS = [50, 100, 250, 500, 1000, 2500, 5000];

export interface LocusQuery {
	sample: string; // e.g. "GRCh38"
	contig: string; // e.g. "chr6"
	start: number; // 0-based
	end: number; // half-open
	/** Longest-path bp threshold for collapsing a small variant. */
	maxVariant?: number;
	/** Subgraph context radius in bp: how far past the locus GBZ-base follows the
	 * graph before cutting haplotypes off (the app default is DEFAULT_CONTEXT). Larger shows
	 * more of where the haplotypes go, at the cost of a bigger subgraph. */
	context?: number;
	/** Ask for the unsimplified subgraph (every haplotype walk) instead of the
	 * reduced GFA. Only for the download button — this is the response the app
	 * deliberately never parses. */
	raw?: boolean;
}

export class GbzClient {
	private worker: Worker;
	private nextId = 1;
	private pending = new Map<number, (r: QueryResult) => void>();

	constructor() {
		this.worker = new Worker(new URL('./query.worker.ts', import.meta.url), { type: 'module' });
		this.worker.onmessage = (ev: MessageEvent<QueryResult>) => {
			const cb = this.pending.get(ev.data.id);
			if (cb) {
				this.pending.delete(ev.data.id);
				cb(ev.data);
			}
		};
	}

	private send(source: QuerySource, args: string[], mounts?: Record<string, QuerySource>): Promise<QueryResult> {
		const id = this.nextId++;
		const req: QueryRequest = { id, source, mounts, args, wasmUrl: WASM_URL };
		return new Promise((resolve) => {
			this.pending.set(id, resolve);
			this.worker.postMessage(req);
		});
	}

	/**
	 * Extract the subgraph for a locus. The wasm binary (crates/reduce) always
	 * returns the reduced GFA — simplified, with haplotype walks aggregated into
	 * per-node/edge counts — so there's no output-format choice to make here.
	 */
	query(source: QuerySource, locus: LocusQuery): Promise<QueryResult> {
		const args = [
			'--sample',
			locus.sample,
			'--contig',
			locus.contig,
			'--interval',
			`${locus.start}..${locus.end}`
		];
		if (locus.context != null) args.push('--context', String(locus.context));
		if (locus.raw) args.push('--raw');
		else if (locus.maxVariant != null) args.push('--max-variant', String(locus.maxVariant));
		return this.send(source, args);
	}

	/**
	 * The read alignments of a GAF-base that lie on the locus's subgraph, as GAF
	 * text in the result's `gfa` field (clipped to the subgraph, with an `@NL`
	 * header of node lengths). The same window as {@link query}, so the reads
	 * name the nodes that query returned.
	 */
	reads(
		source: QuerySource,
		reads: QuerySource,
		locus: LocusQuery,
		quality = true,
		/** The companion GAF-base of wide-spanning reads (`graphoscope-index split`). */
		wide?: QuerySource | null
	): Promise<QueryResult> {
		const args = [
			'--sample',
			locus.sample,
			'--contig',
			locus.contig,
			'--interval',
			`${locus.start}..${locus.end}`,
			'--reads',
			'/data/reads.db'
		];
		const mounts: Record<string, QuerySource> = { 'reads.db': reads };
		if (wide) {
			mounts['reads-wide.db'] = wide;
			args.push('--reads-wide', '/data/reads-wide.db');
		}
		if (locus.context != null) args.push('--context', String(locus.context));
		if (!quality) args.push('--no-quality');
		return this.send(source, args, mounts);
	}

	/**
	 * A sample's tracks on the locus's subgraph, from Graphoscope's node-keyed
	 * track databases (built by `graphoscope-index`): the variant calls that
	 * start on its nodes and the read coverage of its nodes and edges. Only the
	 * blocks those nodes fall in are fetched. The text (in the result's `gfa`
	 * field) is parsed by `parseTracks` in src/lib/reads/tracks.ts.
	 */
	tracks(
		source: QuerySource,
		tracks: { calls?: QuerySource; coverage?: QuerySource },
		locus: LocusQuery
	): Promise<QueryResult> {
		const args = ['--sample', locus.sample, '--contig', locus.contig, '--interval', `${locus.start}..${locus.end}`];
		if (locus.context != null) args.push('--context', String(locus.context));
		const mounts: Record<string, QuerySource> = {};
		if (tracks.calls) {
			mounts['calls.db'] = tracks.calls;
			args.push('--calls', '/data/calls.db');
		}
		if (tracks.coverage) {
			mounts['cov.db'] = tracks.coverage;
			args.push('--coverage', '/data/cov.db');
		}
		return this.send(source, args, mounts);
	}

	terminate() {
		this.worker.terminate();
	}
}

/** Parse "chr6:31,972,046-32,055,647" (or with a sample prefix) into a LocusQuery.
 * The text is 1-based and inclusive, as in a genome browser; the query is 0-based, half-open. */
export function parseLocus(input: string, defaultSample = 'GRCh38'): LocusQuery {
	let sample = defaultSample;
	let rest = input.trim();
	// Optional "SAMPLE#..#contig:.." or "SAMPLE contig:.." prefix.
	const hashParts = rest.split('#');
	if (hashParts.length === 3) {
		sample = hashParts[0];
		rest = hashParts[2];
	}
	const m = rest.match(/^([\w.]+):([\d,]+)\s*-\s*([\d,]+)$/);
	if (!m) {
		throw new Error(`Could not parse locus "${input}". Expected e.g. chr6:31972046-32055647`);
	}
	const contig = m[1];
	const start = Math.max(0, Number(m[2].replace(/,/g, '')) - 1);
	const end = Number(m[3].replace(/,/g, ''));
	if (!(end > start)) throw new Error('End coordinate must not be before start.');
	return { sample, contig, start, end };
}
