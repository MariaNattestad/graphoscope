// The screenshot-ready signal: where the current render is, published three
// ways so any kind of agent can wait on it instead of sleeping blind:
//
//   • <html data-status="…">        for browser tools that wait on a selector
//   • window.graphoscope             for tools that evaluate JS (and `.ready`,
//                                    a promise that settles at done or error)
//   • the tab title ("… · done")     for agents that only see screenshots
//
// Stages, in order: loading → querying → layout → drawing → done, or error at
// any point. A new query starts the sequence over (and `ready` with it).
//
// Only pages that call initAgentStatus publish anything; elsewhere (the
// playground, dev pages) setAgentStatus is a no-op.

export type AgentStage = 'loading' | 'querying' | 'layout' | 'drawing' | 'done' | 'error';

export interface FetchCost {
	requests: number;
	bytes: number;
	diskBlocks: number;
	ms: number;
}

export interface AgentSample {
	name: string;
	/** Alignments loaded (for the window, or for the stretch the pileup shows when
	 * there is a coverage track); null when no reads were given. */
	reads: number | null;
	readsStatus: string;
	coverage: 'none' | 'loading' | 'ready' | 'error';
	/** Graph-coordinate calls loaded (a table by node and offset, or a calls track); null for none. */
	graphCalls: number | null;
	/** Variants from a VCF on this window; null when the calls are not a VCF.
	 * For a nested gRef VCF, `insideInsertions` of them are on the `_alt` contigs
	 * named in `grefContigs` (placed on the graph's nodes); both null otherwise. */
	vcf: {
		variants: number | null;
		sample: string | null;
		status: string;
		note: string;
		insideInsertions?: number | null;
		grefContigs?: string[] | null;
	} | null;
	/** Set when the reads or coverage were aligned to another graph: what disagrees. */
	graphMismatch: string | null;
	/** Problems loading any of it, in words. */
	notes: string[];
}

export interface AgentState {
	status: AgentStage;
	error: string | null;
	/** Problems with the URL parameters (unknown names, values that didn't parse). */
	warnings: string[];
	/** What was queried or loaded, once known. */
	query: Record<string, unknown> | null;
	/** Graph size and complexity, once known (the same shape /api returns). */
	complexity: Record<string, unknown> | null;
	/** How long the layout took, in ms. */
	layoutMs: number | null;
	/** What each remote read of the current view cost: `graph` (the locus
	 * query), `tracks` (coverage and calls on the window), `reads` (the pileup's
	 * reads). `diskBlocks` are 64 KiB blocks served from the browser's on-disk
	 * store instead of the network. */
	fetch: Record<string, FetchCost>;
	/** A sample laid over the graph, once loaded: what came in for this window,
	 * so an agent can tell what a picture holds without reading it. Null without
	 * a sample. */
	sample: AgentSample | null;
	/** How the graph view draws the sample's calls: `onGraph` as dots on the
	 * graph (records on a gRef `_alt` contig or a node, and a call table's calls),
	 * `inBand` in the band under the graph (records on the reference). Null
	 * without calls. */
	calls: { onGraph: number; inBand: number } | null;
	/** Settles with this object when the current render reaches done or error. */
	ready: Promise<AgentState>;
}

let state: AgentState | null = null;
let resolveReady: ((s: AgentState) => void) | null = null;
let titleBase = '';

function freshReady(): Promise<AgentState> {
	return new Promise((resolve) => (resolveReady = resolve));
}

function publish() {
	if (!state || typeof document === 'undefined') return;
	document.documentElement.dataset.status = state.status;
	document.title = `${titleBase} · ${state.status}`;
}

/** Start publishing for this page. `title` is the tab title without a status. */
export function initAgentStatus(title: string): void {
	titleBase = title;
	state = {
		status: 'loading',
		error: null,
		warnings: [],
		query: null,
		complexity: null,
		layoutMs: null,
		fetch: {},
		sample: null,
		calls: null,
		ready: freshReady()
	};
	(window as unknown as { graphoscope: AgentState }).graphoscope = state;
	publish();
}

export function setAgentStatus(status: AgentStage, patch: Partial<Omit<AgentState, 'status' | 'ready'>> = {}): void {
	if (!state) return;
	const wasTerminal = state.status === 'done' || state.status === 'error';
	const isTerminal = status === 'done' || status === 'error';
	if (wasTerminal && !isTerminal) state.ready = freshReady();
	Object.assign(state, patch, { status });
	if (status !== 'error') state.error = patch.error ?? null;
	publish();
	if (isTerminal && !wasTerminal) resolveReady?.(state);
}

export function agentStatus(): AgentStage | null {
	return state?.status ?? null;
}

export function setAgentWarnings(warnings: string[]): void {
	if (state) state.warnings = warnings;
}

export function setAgentSample(sample: AgentSample | null): void {
	if (state) state.sample = sample;
}

export function setAgentCalls(calls: AgentState['calls']): void {
	if (state) state.calls = calls;
}

/** Record what one remote read cost (see AgentState.fetch). */
export function noteFetch(
	kind: string,
	stats: { requestCount: number; bytesFetched: number; diskHits?: number; elapsedMs: number } | undefined | null
): void {
	if (!state || !stats) return;
	state.fetch = {
		...state.fetch,
		[kind]: { requests: stats.requestCount, bytes: stats.bytesFetched, diskBlocks: stats.diskHits ?? 0, ms: stats.elapsedMs }
	};
}
export function clearFetch(): void {
	if (state) state.fetch = {};
}
