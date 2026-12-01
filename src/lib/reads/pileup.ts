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
import type { Fold } from './fold';

export interface PileRead {
	read: PlacedRead;
	/** Row within the read's group. */
	row: number;
	/** Which group of rows the read is in (0 unless the reads are split). */
	group: number;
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
	/** Rows in all, and in each group of reads (one group unless they are split). */
	rows: number;
	groupRows: number[];
	groupReads: number[];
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
	maxRows = 400,
	/** Split the reads into groups of rows, each packed on its own: the group of
	 * a read, from 0 to `groups - 1`. */
	split?: { groups: number; of: (r: PileRead) => number },
	/** Alleles folded onto reference columns (fold.ts): a read on one covers the
	 * reference columns it replaces and carries its marks. */
	fold?: ReadonlyMap<string, Fold>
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
		const subs: PileRead['subs'] = [];
		const ins: PileRead['ins'] = [];
		const dels: PileRead['dels'] = [];
		const loosed: PileRead['ins'] = [];
		for (const p of read.pieces) {
			const f = fold?.get(p.id);
			if (f) {
				// The read's own differences from this allele, by base of the node.
				const own = new Map<number, string>();
				for (const s of read.subs) if (s.id === p.id) own.set(s.pos, s.alt);
				const gone = new Uint8Array(f.seq.length);
				for (const d of read.dels) if (d.id === p.id) gone.fill(1, d.start, d.end);
				// The read's own insertions, by the base of the node they come before.
				const added = new Map<number, string>();
				for (const s of read.ins) {
					if (s.id !== p.id) continue;
					if (s.clip) {
						const c = s.pos < f.cols.length ? f.cols[s.pos] : -1;
						ins.push({ col: c >= 0 ? c : (f.ins?.col ?? f.c1), seq: s.seq, clip: true });
					} else added.set(s.pos, (added.get(s.pos) ?? '') + s.seq);
				}
				let any = false;
				// The allele's bases with no column, as this read has them: with its own
				// substitutions, deletions and insertions among them.
				let loose = '';
				for (let j = p.start; j <= p.end; j++) {
					const more = added.get(j);
					if (more) {
						if (f.ins && j >= f.ins.from && j <= f.ins.to) loose += more;
						else ins.push({ col: j < f.cols.length ? f.cols[j] : f.c1, seq: more, clip: false });
					}
					if (j === p.end) break;
					const c = f.cols[j];
					if (c < 0) {
						if (!gone[j]) loose += own.get(j) ?? f.seq[j];
						continue;
					}
					any = true;
					const last = spans[spans.length - 1];
					if (last && last.c1 === c && !last.alt) last.c1 = c + 1;
					else spans.push({ c0: c, c1: c + 1, alt: false });
					if (gone[j]) {
						const d = dels[dels.length - 1];
						if (d && d.c1 === c) d.c1 = c + 1;
						else dels.push({ c0: c, c1: c + 1 });
						continue;
					}
					const base = own.get(j) ?? f.seq[j];
					if (base !== f.refAt[j]) subs.push({ col: c, base, q: -1 });
				}
				if (f.dels.length && p.start <= f.delAt && p.end >= f.delAt) for (const [c0, c1] of f.dels) dels.push({ c0, c1 });
				if (loose && f.ins) loosed.push({ col: f.ins.col, seq: loose, clip: false });
				if (first && any) {
					reverse = p.orient === '-';
					first = false;
				}
				continue;
			}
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
		// Folded insertions that go in at one place (an insertion the graph spells
		// in several nodes) are listed left to right; a read on the reverse strand
		// meets its nodes right to left.
		ins.push(...(reverse ? loosed.reverse() : loosed));
		spans.sort((a, b) => a.c0 - b.c0);
		for (const s of read.subs) {
			const b = byId.get(s.id);
			if (!b) continue;
			const rev = reversed.has(b.segId);
			subs.push({ col: col(b, s.pos), base: rev ? complement(s.alt) : s.alt, q: s.q });
		}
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
			group: 0,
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
	// skip it bridge its columns below them. Split reads are packed group by group.
	reads.sort((a, b) => Number(b.offRef) - Number(a.offRef) || a.minCol - b.minCol || a.maxCol - b.maxCol);
	const nGroups = Math.max(1, split?.groups ?? 1);
	if (split) for (const r of reads) r.group = Math.min(nGroups - 1, Math.max(0, split.of(r)));
	const groupRows: number[] = [];
	const groupReads: number[] = [];
	let hidden = 0;
	// A row's runs are kept sorted and apart: whether a read fits between them is
	// a binary search, not a scan of every read already in the row.
	const at = (runs: [number, number][], lo: number) => {
		let a = 0;
		let b = runs.length;
		while (a < b) {
			const m = (a + b) >> 1;
			if (runs[m][0] < lo) a = m + 1;
			else b = m;
		}
		return a;
	};
	const fits = (runs: [number, number][], lo: number, hi: number) => {
		const i = at(runs, lo);
		return (i === 0 || runs[i - 1][1] + 2 <= lo) && (i === runs.length || hi + 2 <= runs[i][0]);
	};
	for (let g = 0; g < nGroups; g++) {
		const mine = nGroups === 1 ? reads : reads.filter((r) => r.group === g);
		const rowEnd: number[] = [];
		const taken: [number, number][][] = [];
		const firstOnRef = mine.findIndex((r) => !r.offRef);
		let shown = 0;
		for (let i = 0; i < mine.length; i++) {
			const r = mine[i];
			// The second pass fits between reads already placed, not only after them.
			let row =
				firstOnRef >= 0 && i >= firstOnRef
					? taken.findIndex((runs) => fits(runs, r.minCol, r.maxCol))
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
			taken[row].splice(at(taken[row], r.minCol), 0, [r.minCol, r.maxCol]);
			r.row = row;
			shown++;
		}
		groupRows.push(rowEnd.length);
		groupReads.push(shown);
	}
	let maxDepth = 0;
	for (let c = 0; c < total; c++) if (depth[c] > maxDepth) maxDepth = depth[c];
	return {
		reads: reads.filter((r) => r.row >= 0),
		rows: groupRows.reduce((a, b) => a + b, 0),
		groupRows,
		groupReads,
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
			// A read's span already covers the bases it deletes: they are in depth.
			const depth = pile.depth[c];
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

/**
 * How far a read is from a haplotype's path through the columns: the bases it
 * has on nodes the haplotype does not visit, and the bases of the haplotype's
 * nodes it goes round. `onPath` says, per column, whether the haplotype passes.
 */
export function readDistance(r: PileRead, onPath: Uint8Array): number {
	let d = 0;
	for (const s of r.spans) for (let c = s.c0; c < s.c1; c++) if (!onPath[c]) d++;
	for (let i = 0; i + 1 < r.spans.length; i++)
		for (let c = r.spans[i].c1; c < r.spans[i + 1].c0; c++) if (onPath[c]) d++;
	return d;
}

/**
 * The haplotype each read fits best, of those picked: its index, or
 * `paths.length` for a read that fits two or more of them equally well (it
 * does not reach a place where they part).
 */
export function assignReads(r: PileRead, paths: readonly Uint8Array[]): number {
	let best = -1;
	let bestD = Infinity;
	let tie = false;
	paths.forEach((p, i) => {
		const d = readDistance(r, p);
		if (d < bestD) {
			best = i;
			bestD = d;
			tie = false;
		} else if (d === bestD) tie = true;
	});
	return tie || best < 0 ? paths.length : best;
}

/**
 * Which haplotype rows to show when there are more than fit: the paths the
 * reads fit best, and the most common ones.
 *
 * The reads start out compared to the reference. A row is then picked if taking
 * it as well brings the reads closer (by `readDistance`, summed over the reads,
 * each read with the nearest row picked so far), the row that helps most first,
 * until `best` are picked or none helps at least `minReads` reads. The rest of
 * the `total` places go to the rows most haplotypes share.
 *
 * `rows[i].cells[b]` is null where the row does not pass through block `b`.
 * Returns indices into `rows`: `common` by size, then `best` (those not already
 * among the common) by size, and `fit`, every row the reads picked.
 */
export function relevantRows(
	rows: readonly { cells: readonly (string | null)[]; multiplicity: number }[],
	refCells: readonly (string | null)[] | null,
	blocks: readonly MsaBlock[],
	reads: readonly PileRead[],
	opts: { total?: number; best?: number; minReads?: number } = {}
): { common: number[]; best: number[]; fit: number[] } {
	const { total = 8, best = 3, minReads = 3 } = opts;
	const bySize = rows.map((_, i) => i).sort((a, b) => rows[b].multiplicity - rows[a].multiplicity || a - b);
	if (rows.length <= total) return { common: bySize, best: [], fit: [] };

	// Each read as blocks: the bases it has on each, and the blocks it goes round.
	const blockAt = (col: number) => {
		let lo = 0;
		let hi = blocks.length - 1;
		while (lo < hi) {
			const mid = (lo + hi + 1) >> 1;
			if (blocks[mid].colStart <= col) lo = mid;
			else hi = mid - 1;
		}
		return lo;
	};
	const on: [number, number][][] = [];
	const round: [number, number][][] = [];
	for (const r of reads) {
		const a: [number, number][] = [];
		const b: [number, number][] = [];
		for (const s of r.spans)
			for (let i = blockAt(s.c0); i < blocks.length && blocks[i].colStart < s.c1; i++)
				a.push([i, Math.min(s.c1, blocks[i].colStart + blocks[i].bpLen) - Math.max(s.c0, blocks[i].colStart)]);
		for (let k = 0; k + 1 < r.spans.length; k++) {
			const [g0, g1] = [r.spans[k].c1, r.spans[k + 1].c0];
			if (g1 <= g0) continue;
			for (let i = blockAt(g0); i < blocks.length && blocks[i].colStart < g1; i++)
				b.push([i, Math.min(g1, blocks[i].colStart + blocks[i].bpLen) - Math.max(g0, blocks[i].colStart)]);
		}
		on.push(a);
		round.push(b);
	}
	const dist = (k: number, cells: readonly (string | null)[]) => {
		let d = 0;
		for (const [i, n] of on[k]) if (cells[i] == null) d += n;
		for (const [i, n] of round[k]) if (cells[i] != null) d += n;
		return d;
	};
	const cur = reads.map((_, k) => (refCells ? dist(k, refCells) : Infinity));
	const d = rows.map((row) => reads.map((_, k) => dist(k, row.cells)));
	const fit: number[] = [];
	while (fit.length < best) {
		let top = -1;
		let topGain = 0;
		for (const i of bySize) {
			if (fit.includes(i)) continue;
			let gain = 0;
			let helped = 0;
			for (let k = 0; k < reads.length; k++)
				if (d[i][k] < cur[k]) {
					gain += cur[k] === Infinity ? 1 : cur[k] - d[i][k];
					helped++;
				}
			if (helped >= minReads && gain > topGain) {
				top = i;
				topGain = gain;
			}
		}
		if (top < 0) break;
		fit.push(top);
		for (let k = 0; k < reads.length; k++) cur[k] = Math.min(cur[k], d[top][k]);
	}
	let common = bySize.slice(0, total);
	let extra = fit.filter((i) => !common.includes(i));
	while (common.length && common.length + extra.length > total) {
		common = common.slice(0, -1);
		extra = fit.filter((i) => !common.includes(i));
	}
	// Then, past the cap, rows until every node a read lies on is on a row: the
	// reads are never shown on a node no haplotype row passes through (a node no
	// haplotype visits stays so).
	const shown = [...common, ...extra];
	const onRow = (b: number) => (refCells?.[b] ?? null) != null || shown.some((i) => rows[i].cells[b] != null);
	const want = new Set<number>();
	for (const a of on) for (const [b] of a) if (!onRow(b)) want.add(b);
	while (want.size) {
		let top = -1;
		let topN = 0;
		for (const i of bySize) {
			if (shown.includes(i)) continue;
			let n = 0;
			for (const b of want) if (rows[i].cells[b] != null) n++;
			if (n > topN) {
				top = i;
				topN = n;
			}
		}
		if (top < 0) break;
		shown.push(top);
		extra.push(top);
		for (const b of [...want]) if (rows[top].cells[b] != null) want.delete(b);
	}
	extra.sort((a, b) => bySize.indexOf(a) - bySize.indexOf(b));
	return { common, best: extra, fit };
}
