// Were these reads aligned to this graph?
//
// Reads, coverage and calls name nodes by id, and an id means nothing outside
// the graph it was made in: the same number is a different stretch of sequence
// in another build (or another release, or a graph rebuilt without a sample).
// Nothing in a GAF names its graph, so Graphoscope checks what the data itself
// proves.
//
//  - A GAF record carries its walk's length (column 7): the sum of the lengths
//    of its nodes in the graph the aligner used. In the right graph that sum is
//    exact for every read; in another graph it almost never is.
//  - A coverage track counts, per node, the bases its reads left uncovered, and
//    no read leaves more bases uncovered than the node has. A node that
//    breaks that is shorter in the graph shown than in the graph the reads
//    were aligned to.
//
// Pure (no Svelte, no DOM) so it is unit-tested directly.

import type { ReadAln } from './gaf';
import type { Coverage } from './tracks';

export interface GraphCheck {
	/** What was compared: reads' walk lengths, or coverage counts. */
	source: 'reads' | 'coverage';
	/** How many reads (or nodes) could be compared. */
	checked: number;
	/** How many of them disagree with the graph shown. */
	bad: number;
	/** True when the disagreement is too widespread to be anything but another graph. */
	mismatch: boolean;
	/** One disagreement, in words, for the message. */
	example?: string;
}

/** The share of comparisons that may fail before it stops looking like noise.
 * In the right graph none do, so this is a guard against one odd record, not a
 * tolerance. */
const MISMATCH_SHARE = 0.05;

export function checkReadsAgainstGraph(
	reads: readonly ReadAln[],
	nodeLength: (id: string) => number | undefined
): GraphCheck {
	let checked = 0;
	let bad = 0;
	let example: string | undefined;
	for (const r of reads) {
		let sum = 0;
		let known = 0;
		for (const s of r.steps) {
			const len = nodeLength(s.id);
			if (len == null) continue;
			sum += len;
			known++;
		}
		if (known === 0) {
			// Not one of the read's nodes is in the graph shown, though the read was
			// asked for by this graph's nodes.
			checked++;
			bad++;
			example ??= `${r.name} is aligned to nodes ${r.steps
				.slice(0, 3)
				.map((s) => s.id)
				.join(', ')}${r.steps.length > 3 ? '…' : ''}, which this graph does not have`;
			continue;
		}
		// A read that runs off the window past nodes not loaded has no sum to compare.
		if (known < r.steps.length) continue;
		checked++;
		if (sum !== r.pathLen) {
			bad++;
			example ??= `${r.name} was aligned to a ${r.pathLen.toLocaleString()} bp walk over nodes ${r.steps
				.slice(0, 3)
				.map((s) => s.id)
				.join(', ')}${r.steps.length > 3 ? '…' : ''}; in this graph those nodes add up to ${sum.toLocaleString()} bp`;
		}
	}
	return { source: 'reads', checked, bad, mismatch: bad > 0 && bad >= MISMATCH_SHARE * checked, example };
}

export function checkCoverageAgainstGraph(
	coverage: Coverage,
	nodeLengths: Map<string, number>
): GraphCheck {
	let checked = 0;
	let bad = 0;
	let example: string | undefined;
	for (const [id, c] of coverage.nodes) {
		const len = nodeLengths.get(id);
		if (len == null || c.reads[0] === 0) continue;
		checked++;
		if (c.missed[0] > c.reads[0] * len) {
			bad++;
			example ??= `node ${id} is ${len.toLocaleString()} bp here, but ${c.reads[0].toLocaleString()} reads left ${c.missed[0].toLocaleString()} of its bases uncovered`;
		}
	}
	return { source: 'coverage', checked, bad, mismatch: bad >= 3 && bad >= MISMATCH_SHARE * checked, example };
}

/** The message the sample box shows, or null when nothing is wrong. */
export function mismatchMessage(checks: (GraphCheck | null)[]): string | null {
	const found = checks.filter((c): c is GraphCheck => !!c && c.mismatch);
	if (found.length === 0) return null;
	const c = found[0];
	const what = c.source === 'reads' ? 'reads' : 'coverage counts';
	return `These ${what} do not fit this graph: ${c.bad.toLocaleString()} of ${c.checked.toLocaleString()} ${
		c.source === 'reads' ? 'reads' : 'nodes'
	} disagree with it (${c.example}). They were probably aligned to a different graph, so what is drawn from them is wrong. Use the graph they were aligned to.`;
}
