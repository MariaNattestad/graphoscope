// A sample's tracks on a window, from Graphoscope's node-keyed track databases
// (`.cov.db` and `.calls.db`, built by `graphoscope-index`; see
// crates/tracks/src/trackdb.rs). The locus query returns only what lies on the
// window's nodes, so a whole-genome sample costs a window a few kilobytes:
//
//   @NL id:len ...                              node lengths of the window
//   C   <the caller's table line>               a variant call
//   D   node reads missed reads_low missed_low  coverage of a node
//   E   from orient to orient reads reads_low   reads stepping across an edge
//
// `buildCoverageTrack` turns the coverage into what the graph view draws (depth
// along each drawn node, reads across each drawn link) without a single read in
// memory. Reads are then fetched only for the stretch the pileup shows.
//
// Pure (no Svelte, no DOM) so it is unit-tested directly.

import type { Gfa, Orient } from '../gfa';
import { parseCalls, type GraphCall } from './calls';
import {
	buildNodePlaces,
	depthBaseline,
	referenceWalkOf,
	DEPTH_BIN_BP,
	type ReadTrack,
	type SegDepth
} from './model';

/** Coverage of one node. Index 0 counts every read, index 1 those below
 * LOW_MAPQ. `missed` adds up the node's bases each read left uncovered, so
 * aligned bases are `reads * length - missed`. */
export interface NodeCover {
	reads: [number, number];
	missed: [number, number];
}

export interface EdgeCover {
	from: string;
	fromOrient: Orient;
	to: string;
	toOrient: Orient;
	/** Reads stepping straight across: all of them, and those below LOW_MAPQ. */
	reads: [number, number];
}

export interface Coverage {
	nodes: Map<string, NodeCover>;
	edges: EdgeCover[];
}

export interface ParsedTracks {
	nodeLengths: Map<string, number>;
	/** Null when the query did not ask for that track. */
	calls: GraphCall[] | null;
	coverage: Coverage | null;
}

export function parseTracks(text: string, want: { calls: boolean; coverage: boolean }): ParsedTracks {
	const nodeLengths = new Map<string, number>();
	const callLines: string[] = [];
	const nodes = new Map<string, NodeCover>();
	const edges: EdgeCover[] = [];
	let from = 0;
	while (from < text.length) {
		let to = text.indexOf('\n', from);
		if (to < 0) to = text.length;
		const tag = text.charCodeAt(from);
		if (tag === 67 /* C */) callLines.push(text.slice(from + 2, to));
		else if (tag === 68 /* D */) {
			const f = text.slice(from + 2, to).split('\t');
			const hi = Number(f[1]);
			const lo = Number(f[3]);
			nodes.set(f[0], { reads: [hi + lo, lo], missed: [Number(f[2]) + Number(f[4]), Number(f[4])] });
		} else if (tag === 69 /* E */) {
			const f = text.slice(from + 2, to).split('\t');
			const lo = Number(f[5]);
			edges.push({
				from: f[0],
				fromOrient: f[1] === '-' ? '-' : '+',
				to: f[2],
				toOrient: f[3] === '-' ? '-' : '+',
				reads: [Number(f[4]) + lo, lo]
			});
		} else if (text.startsWith('@NL\t', from)) {
			for (const item of text.slice(from + 4, to).split('\t')) {
				const at = item.lastIndexOf(':');
				if (at > 0) nodeLengths.set(item.slice(0, at), Number(item.slice(at + 1)));
			}
		}
		from = to + 1;
	}
	return {
		nodeLengths,
		calls: want.calls ? parseCalls(callLines.join('\n')) : null,
		coverage: want.coverage ? { nodes, edges } : null
	};
}

const flip = (o: Orient): Orient => (o === '+' ? '-' : '+');

/** Depth along every drawn node and reads across every drawn link, from a
 * coverage track.
 *
 * A drawn link stands for an edge of the full graph, plus the small alleles
 * Simplify folded between its two ends: the reads on it are those stepping
 * straight across and those detouring through folded nodes no longer than
 * `foldBp` in all. */
export function buildCoverageTrack(
	coverage: Coverage,
	nodeLengths: Map<string, number>,
	gfa: Gfa,
	referenceSample?: string,
	foldBp = 50
): ReadTrack {
	const places = buildNodePlaces(gfa);
	const sums = new Map<string, { bins: Float32Array; lowBins: Float32Array; binBp: number; bp: number; lowBp: number }>();
	const single = new Map<string, NodeCover>();
	for (const [id, c] of coverage.nodes) {
		const place = places.get(id);
		const len = nodeLengths.get(id) ?? gfa.segments.get(id)?.length;
		if (!place || !len) continue;
		const seg = gfa.segments.get(place.seg);
		if (!seg) continue;
		let s = sums.get(place.seg);
		if (!s) {
			const n = Math.max(1, Math.ceil(seg.length / DEPTH_BIN_BP));
			s = { bins: new Float32Array(n), lowBins: new Float32Array(n), binBp: seg.length / n, bp: 0, lowBp: 0 };
			sums.set(place.seg, s);
		}
		const bases = Math.max(0, c.reads[0] * len - c.missed[0]);
		const lowBases = Math.max(0, c.reads[1] * len - c.missed[1]);
		s.bp += bases;
		s.lowBp += lowBases;
		// A node's bases are spread evenly along it: nodes are short (1 kb at most).
		const a = place.offset;
		const b = place.offset + len;
		for (let i = Math.floor(a / s.binBp); i < s.bins.length && i * s.binBp < b; i++) {
			const part = (Math.min(b, (i + 1) * s.binBp) - Math.max(a, i * s.binBp)) / len;
			s.bins[i] += bases * part;
			s.lowBins[i] += lowBases * part;
		}
		if (!seg.members || seg.members.length === 1) single.set(place.seg, c);
	}

	// Edges of the full graph, read both ways: handle → [next handle, reads].
	const next = new Map<string, [string, number][]>();
	const addEdge = (a: string, b: string, n: number) => {
		const list = next.get(a);
		if (list) list.push([b, n]);
		else next.set(a, [[b, n]]);
	};
	for (const e of coverage.edges) {
		addEdge(e.from + e.fromOrient, e.to + e.toOrient, e.reads[0]);
		addEdge(e.to + flip(e.toOrient), e.from + flip(e.fromOrient), e.reads[0]);
	}
	const endMember = (segId: string, last: boolean) => {
		const m = gfa.segments.get(segId)?.members;
		return m && m.length ? m[last ? m.length - 1 : 0] : segId;
	};
	/** Reads from handle `a` to handle `b`, straight or through folded nodes. */
	const crossing = (a: string, b: string): number => {
		let total = 0;
		let budget = 400; // steps; a window's folded detours are a few nodes long
		const walk = (at: string, used: number, bottleneck: number) => {
			for (const [to, n] of next.get(at) ?? []) {
				if (budget-- <= 0) return;
				const flow = Math.min(bottleneck, n);
				if (flow <= 0) continue;
				if (to === b) {
					total += flow;
					continue;
				}
				const id = to.slice(0, -1);
				if (places.has(id)) continue; // a drawn node: not a folded detour
				const len = nodeLengths.get(id) ?? 0;
				if (used + len <= foldBp) walk(to, used + len, flow);
			}
		};
		walk(a, 0, Infinity);
		return total;
	};
	const linkReads = new Map<string, number>();
	// Reads arriving at each end of a drawn node (`segId<` its start, `segId>` its end).
	const endReads = new Map<string, number>();
	const seenLinks = new Set<string>();
	for (const l of gfa.links) {
		const key = `${l.from}${l.fromOrient}${l.to}${l.toOrient}`;
		if (seenLinks.has(key)) continue;
		seenLinks.add(key);
		const a = endMember(l.from, l.fromOrient === '+') + l.fromOrient;
		const b = endMember(l.to, l.toOrient === '-') + l.toOrient;
		const n = crossing(a, b);
		if (n <= 0) continue;
		linkReads.set(`${l.from}>${l.to}`, (linkReads.get(`${l.from}>${l.to}`) ?? 0) + n);
		if (l.from !== l.to) linkReads.set(`${l.to}>${l.from}`, (linkReads.get(`${l.to}>${l.from}`) ?? 0) + n);
		const fromEnd = l.from + (l.fromOrient === '+' ? '>' : '<');
		const toEnd = l.to + (l.toOrient === '+' ? '<' : '>');
		endReads.set(fromEnd, (endReads.get(fromEnd) ?? 0) + n);
		endReads.set(toEnd, (endReads.get(toEnd) ?? 0) + n);
	}

	const ref = referenceWalkOf(gfa, referenceSample);
	const onRef = new Set<string>();
	for (const st of ref?.steps ?? []) onRef.add(st.id);
	const depth = new Map<string, SegDepth>();
	for (const [segId, s] of sums) {
		if (s.bp <= 0) continue;
		const len = Math.max(1, gfa.segments.get(segId)?.length ?? 1);
		// A node shorter than the fold, off the reference, can be kept in the drawing
		// because it starts a large variant while most reads on it carry only a small
		// allele that was folded away. Reads vouch for it only as far as they also
		// take its drawn links, on both sides.
		let scale = 1;
		if (!onRef.has(segId) && len <= foldBp) {
			const through = Math.min(endReads.get(`${segId}<`) ?? 0, endReads.get(`${segId}>`) ?? 0);
			const mean = s.bp / len;
			if (through < mean) scale = through / mean;
		}
		if (scale <= 0) continue;
		for (let i = 0; i < s.bins.length; i++) {
			s.bins[i] = (s.bins[i] / s.binBp) * scale;
			s.lowBins[i] = (s.lowBins[i] / s.binBp) * scale;
		}
		const c = scale === 1 ? single.get(segId) : undefined;
		depth.set(segId, {
			mean: (s.bp / len) * scale,
			bins: s.bins,
			low: (s.lowBp / len) * scale,
			lowBins: s.lowBins,
			reads: c ? c.reads[0] : null,
			lowReads: c ? c.reads[1] : null
		});
	}

	return {
		source: 'coverage',
		placed: [],
		unplaced: 0,
		depth,
		linkReads,
		baseline: depthBaseline(gfa, depth, ref),
		onRemoved: 0,
		folded: 0
	};
}
