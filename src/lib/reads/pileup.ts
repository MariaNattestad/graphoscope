// The read pileup, laid out on the same node columns as the alignment (MSA)
// view: every graph node in the window is a block of columns, alternate alleles
// sit beside the reference stretch they replace, and a read covers the columns of
// the nodes it was aligned to.
//
// This is what a pileup against a linear reference cannot show. A read that
// carries an allele the graph already has lies on that allele's own columns, with
// nothing marked on it; only a base that differs from every walk the aligner
// could choose is drawn as a difference. And the reads that take one branch of a
// bubble are visibly apart from those that take the other.
//
// Pure (no Svelte, no DOM) so it is unit-tested directly.

import type { MsaBlock } from '../graph/msa';
import { complement, revcomp, type PlacedRead } from './model';

export interface PileRead {
	read: PlacedRead;
	row: number;
	/** Half-open column runs the read covers, left to right; `alt` marks a run on
	 * a node that is not on the reference. */
	spans: { c0: number; c1: number; alt: boolean }[];
	subs: { col: number; base: string; q: number }[];
	/** Inserted bases sit just before `col`. */
	ins: { col: number; seq: string; clip: boolean }[];
	dels: { c0: number; c1: number }[];
	minCol: number;
	maxCol: number;
	/** The read lies on the columns' reverse strand. */
	reverse: boolean;
	/** The read takes at least one node off the reference. */
	offRef: boolean;
}

export interface Pileup {
	reads: PileRead[];
	rows: number;
	/** Reads on each column. */
	depth: Uint16Array;
	/** Reads on each column whose base differs from the node, by base (A,C,G,T). */
	mismatch: [Uint16Array, Uint16Array, Uint16Array, Uint16Array];
	/** Reads with a deletion over each column, and with an insertion before it. */
	deleted: Uint16Array;
	inserted: Uint16Array;
	maxDepth: number;
	/** Reads in the window that did not fit under the row cap. */
	hidden: number;
}

const BASE_INDEX: Record<string, number> = { A: 0, C: 1, G: 2, T: 3 };

export function buildPileup(
	blocks: readonly MsaBlock[],
	/** Blocks whose columns run along the node's reverse strand. */
	reversed: ReadonlySet<string>,
	placed: readonly PlacedRead[],
	maxRows = 400
): Pileup {
	const total = blocks.length ? blocks[blocks.length - 1].colStart + blocks[blocks.length - 1].bpLen : 0;
	const byId = new Map<string, MsaBlock>();
	for (const b of blocks) byId.set(b.segId, b);
	const depth = new Uint16Array(total);
	const deleted = new Uint16Array(total);
	const inserted = new Uint16Array(total + 1);
	const mismatch: Pileup['mismatch'] = [
		new Uint16Array(total),
		new Uint16Array(total),
		new Uint16Array(total),
		new Uint16Array(total)
	];

	const col = (b: MsaBlock, pos: number) => b.colStart + (reversed.has(b.segId) ? b.bpLen - 1 - pos : pos);
	const reads: PileRead[] = [];
	for (const read of placed) {
		const spans: PileRead['spans'] = [];
		let offRef = false;
		let reverse = false;
		let first = true;
		for (const p of read.pieces) {
			const b = byId.get(p.id);
			if (!b) continue;
			const rev = reversed.has(b.segId);
			const c0 = rev ? b.colStart + b.bpLen - p.end : b.colStart + p.start;
			const c1 = rev ? b.colStart + b.bpLen - p.start : b.colStart + p.end;
			spans.push({ c0, c1, alt: !b.isBackbone });
			if (!b.isBackbone) offRef = true;
			if (first) {
				reverse = (p.orient === '-') !== rev;
				first = false;
			}
		}
		if (spans.length === 0) continue;
		spans.sort((a, b) => a.c0 - b.c0);
		const subs: PileRead['subs'] = [];
		for (const s of read.subs) {
			const b = byId.get(s.id);
			if (!b) continue;
			const rev = reversed.has(b.segId);
			subs.push({ col: col(b, s.pos), base: rev ? complement(s.alt) : s.alt, q: s.q });
		}
		const ins: PileRead['ins'] = [];
		for (const s of read.ins) {
			const b = byId.get(s.id);
			if (!b) continue;
			const rev = reversed.has(b.segId);
			ins.push({
				col: rev ? b.colStart + b.bpLen - s.pos : b.colStart + s.pos,
				seq: rev ? revcomp(s.seq) : s.seq,
				clip: s.clip
			});
		}
		const dels: PileRead['dels'] = [];
		for (const d of read.dels) {
			const b = byId.get(d.id);
			if (!b) continue;
			const rev = reversed.has(b.segId);
			dels.push(
				rev
					? { c0: b.colStart + b.bpLen - d.end, c1: b.colStart + b.bpLen - d.start }
					: { c0: b.colStart + d.start, c1: b.colStart + d.end }
			);
		}
		for (const s of spans) for (let c = s.c0; c < s.c1; c++) depth[c]++;
		for (const s of subs) {
			const i = BASE_INDEX[s.base];
			if (i != null) mismatch[i][s.col]++;
		}
		for (const d of dels) for (let c = d.c0; c < d.c1; c++) deleted[c]++;
		for (const s of ins) if (!s.clip) inserted[s.col]++;
		reads.push({
			read,
			row: -1,
			spans,
			subs,
			ins,
			dels,
			minCol: spans[0].c0,
			maxCol: spans[spans.length - 1].c1,
			reverse,
			offRef
		});
	}

	// Pack into rows, each read on the first row with room. The reads on an allele
	// off the reference go first, leftmost first, and then the rest: over an
	// insertion the reads that carry it are together at the top, and the reads that
	// skip it bridge its columns below them.
	reads.sort((a, b) => Number(b.offRef) - Number(a.offRef) || a.minCol - b.minCol || a.maxCol - b.maxCol);
	const rowEnd: number[] = [];
	const taken: [number, number][][] = [];
	let hidden = 0;
	const firstOnRef = reads.findIndex((r) => !r.offRef);
	for (let i = 0; i < reads.length; i++) {
		const r = reads[i];
		// The second pass fits between reads already placed, not only after them.
		let row =
			firstOnRef >= 0 && i >= firstOnRef
				? taken.findIndex((runs) => runs.every(([a, b]) => r.maxCol + 2 <= a || b + 2 <= r.minCol))
				: rowEnd.findIndex((end) => end + 2 <= r.minCol);
		if (row < 0) {
			if (rowEnd.length >= maxRows) {
				hidden++;
				continue;
			}
			row = rowEnd.length;
			rowEnd.push(0);
			taken.push([]);
		}
		rowEnd[row] = Math.max(rowEnd[row], r.maxCol);
		taken[row].push([r.minCol, r.maxCol]);
		r.row = row;
	}
	let maxDepth = 0;
	for (let c = 0; c < total; c++) if (depth[c] > maxDepth) maxDepth = depth[c];
	return {
		reads: reads.filter((r) => r.row >= 0),
		rows: rowEnd.length,
		depth,
		mismatch,
		deleted,
		inserted,
		maxDepth,
		hidden
	};
}

/** A place where the reads agree with each other and not with the node they
 * lie on: what a caller would make a variant of. */
export interface PileDifference {
	/** Half-open column run (one column for a substitution or an insertion). */
	c0: number;
	c1: number;
	kind: 'sub' | 'del' | 'ins';
	/** The base the reads carry instead, for a substitution. */
	base?: string;
	/** Reads that differ, of the reads on the column. */
	count: number;
	depth: number;
	/** The node the column belongs to, and whether it is off the reference. */
	segId: string;
	alt: boolean;
}

/**
 * Columns where at least `minReads` reads, and `minFrac` of those there, carry
 * the same difference from the node. Runs of deleted columns are one place.
 */
export function findDifferences(
	pile: Pileup,
	blocks: readonly MsaBlock[],
	minReads = 4,
	minFrac = 0.25
): PileDifference[] {
	const out: PileDifference[] = [];
	const bases = ['A', 'C', 'G', 'T'];
	for (const b of blocks) {
		let del: PileDifference | null = null;
		for (let c = b.colStart; c < b.colStart + b.bpLen; c++) {
			const depth = pile.depth[c] + pile.deleted[c];
			const enough = (n: number) => n >= minReads && n >= minFrac * depth;
			if (enough(pile.deleted[c])) {
				if (del && del.c1 === c) {
					del.c1 = c + 1;
					del.count = Math.max(del.count, pile.deleted[c]);
					del.depth = Math.max(del.depth, depth);
				} else {
					del = { c0: c, c1: c + 1, kind: 'del', count: pile.deleted[c], depth, segId: b.segId, alt: !b.isBackbone };
					out.push(del);
				}
			}
			let best = -1;
			for (let i = 0; i < 4; i++) if (best < 0 || pile.mismatch[i][c] > pile.mismatch[best][c]) best = i;
			if (enough(pile.mismatch[best][c]))
				out.push({ c0: c, c1: c + 1, kind: 'sub', base: bases[best], count: pile.mismatch[best][c], depth, segId: b.segId, alt: !b.isBackbone });
			if (enough(pile.inserted[c]))
				out.push({ c0: c, c1: c + 1, kind: 'ins', count: pile.inserted[c], depth, segId: b.segId, alt: !b.isBackbone });
		}
	}
	return out.sort((a, b) => a.c0 - b.c0);
}
