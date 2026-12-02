// The pileup's reference-centric columns. On the graph's own columns every
// allele has columns of its own, so a read on the reference shows a gap across
// the columns of a SNV's other base. Here the small alleles are folded onto the
// reference columns they replace, as a genome browser draws them: a substitution
// is a colored base in the reference column, a short deletion a line across the
// bases it lacks, a short insertion a tick between two columns. An allele too
// long to be a mark (a large insertion) keeps its columns.
//
// What an allele replaces is read off the graph's links: the reference node it
// follows and the one it leads to. Nothing is aligned beyond trimming the bases
// the allele shares with the reference at either end.
//
// Pure (no Svelte, no DOM) so it is unit-tested directly.

import type { MsaBlock, MsaGrid } from '../graph/msa';

/** One allele's node, folded onto reference columns. */
export interface Fold {
	segId: string;
	/** The node's bases, in column order. */
	seq: string;
	/** Per base of the node: the column it is drawn in, or -1 for a base the
	 * reference has no column for (inserted). */
	cols: Int32Array;
	/** Per base of the node: the reference base in its column ('-' when inserted). */
	refAt: string;
	/** Reference columns the allele lacks, and the index of the node's base they
	 * would come before. */
	dels: [number, number][];
	delAt: number;
	/** Bases with no column: `seq[from..to)`, drawn before `col`. */
	ins: { col: number; from: number; to: number } | null;
	/** The columns the allele lies on or changes (c1 === c0 for a bare insertion). */
	c0: number;
	c1: number;
}

/** What a haplotype row carries on the reference columns, from its folded alleles. */
export interface RowMarks {
	subs: { col: number; base: string }[];
	dels: [number, number][];
	ins: { col: number; seq: string }[];
}

export interface Folded {
	/** The grid without the folded nodes' columns. */
	grid: MsaGrid;
	folds: Map<string, Fold>;
	/** By row key. */
	marks: Map<string, RowMarks>;
	/** Per column of the grid that was folded: its column here, or -1 inside a
	 * folded node, where `colFold` is the fold and `colBase` the base of its node. */
	colMap: Int32Array;
	colFold: (Fold | null)[];
	colBase: Int32Array;
	totalBp: number;
}

/** Something drawn on columns: an allele of a call. */
export interface OnColumns {
	spans: [number, number][];
	subs: { col: number; base: string }[];
	dels: [number, number][];
	ins: { col: number; seq: string }[];
}

/** Where a column of the unfolded grid is now; inside a folded node, the next column kept. */
export function foldCol(f: Folded, col: number): number {
	for (let c = Math.max(0, col); c < f.colMap.length; c++) if (f.colMap[c] >= 0) return f.colMap[c];
	return f.totalBp;
}

/** A half-open run of columns of the unfolded grid, here. */
export function foldRun(f: Folded, [a, b]: [number, number]): [number, number] {
	if (b <= a) return [foldCol(f, a), foldCol(f, a)];
	let lo = Infinity;
	let hi = -Infinity;
	for (let c = a; c < b; c++) {
		const fo = f.colFold[c];
		const v = fo ? fo.cols[f.colBase[c]] : f.colMap[c];
		if (v < 0) continue;
		lo = Math.min(lo, v);
		hi = Math.max(hi, v + 1);
	}
	return lo === Infinity ? [foldCol(f, a), foldCol(f, a)] : [lo, hi];
}

/**
 * Something placed on the unfolded grid's columns, moved to these: where it
 * runs through a folded node it runs along the reference columns instead, with
 * the node's marks.
 */
export function foldPlacement<T extends OnColumns>(f: Folded, p: T): T {
	const spans: [number, number][] = [];
	const subs: OnColumns['subs'] = [];
	const dels: [number, number][] = [];
	const ins: OnColumns['ins'] = [];
	const cover = (c: number) => {
		const last = spans[spans.length - 1];
		if (last && last[1] === c) last[1] = c + 1;
		else spans.push([c, c + 1]);
	};
	let run: { fo: Fold; next: number; entry: { col: number; seq: string } } | null = null;
	for (const [a, b] of p.spans)
		for (let c = a; c < b; c++) {
			const fo = f.colFold[c];
			if (!fo) {
				if (f.colMap[c] >= 0) cover(f.colMap[c]);
				continue;
			}
			const j = f.colBase[c];
			const v = fo.cols[j];
			if (v >= 0) {
				cover(v);
				if (fo.seq[j] !== fo.refAt[j]) subs.push({ col: v, base: fo.seq[j] });
			}
			// Its bases with no column, as far as the run goes through them (a site
			// may begin on the last base of an inserted node).
			if (fo.ins && j >= fo.ins.from && j < fo.ins.to) {
				if (run && run.fo === fo && run.next === j) {
					run.entry.seq += fo.seq[j];
					run.next = j + 1;
				} else {
					const entry: { col: number; seq: string } = { col: fo.ins.col, seq: fo.seq[j] };
					ins.push(entry);
					run = { fo, next: j + 1, entry };
				}
			}
			if (fo.dels.length && j === Math.min(fo.delAt, fo.seq.length - 1)) dels.push(...fo.dels);
		}
	for (const q of p.subs) if (f.colMap[q.col] >= 0) subs.push({ col: f.colMap[q.col], base: q.base });
	for (const d of p.dels) {
		const [x, y] = foldRun(f, d);
		if (y > x) dels.push([x, y]);
	}
	for (const q of p.ins) ins.push({ col: foldCol(f, q.col), seq: q.seq });
	return { ...p, spans, subs, dels, ins };
}

/**
 * The bases something drawn on columns spells, left to right: the column's base
 * unless it is replaced or deleted, with the inserted bases before their column.
 * Folding must not change this.
 */
export function spellOnColumns(p: OnColumns, colSeq: string): string {
	const subs = new Map(p.subs.map((q) => [q.col, q.base]));
	const gone = new Set<number>();
	for (const [a, b] of p.dels) for (let c = a; c < b; c++) gone.add(c);
	const ins = p.ins.map((q, i) => ({ ...q, i })).sort((x, y) => x.col - y.col || x.i - y.i);
	let out = '';
	let k = 0;
	for (const [a, b] of p.spans)
		for (let c = a; c < b; c++) {
			while (k < ins.length && ins[k].col <= c) out += ins[k++].seq;
			if (!gone.has(c)) out += subs.get(c) ?? colSeq[c] ?? 'N';
		}
	while (k < ins.length) out += ins[k++].seq;
	return out;
}

export interface FoldOptions {
	/** Longest allele, and longest stretch of reference replaced, that is folded. */
	maxBp: number;
	/** Blocks whose columns read the node's reverse strand (`seqs` is in column
	 * order already): their ends of a link are read the other way round. */
	reversed?: ReadonlySet<string>;
	/** Leave no allele on columns of its own: one that cannot be placed on the
	 * reference (an inversion, a walk's dead end) becomes an insertion mark where
	 * its columns were, and the selected node is folded like any other. */
	all?: boolean;
}

/**
 * Fold the small alleles of `grid` onto the reference columns. `seqs[i]` is the
 * bases of block `i` in column order; `links` are the graph's, from → to.
 */
export function foldSmallAlleles(
	grid: MsaGrid,
	seqs: readonly string[],
	links: readonly { from: string; to: string; fromOrient?: string; toOrient?: string }[],
	opts: FoldOptions
): Folded {
	const { blocks } = grid;
	const idx = new Map(blocks.map((b, i) => [b.segId, i]));
	// Reference blocks in order: an allele replaces a run of them.
	const bbOrder: number[] = [];
	const bbPos = new Map<number, number>();
	blocks.forEach((b, i) => {
		if (!b.isBackbone) return;
		bbPos.set(i, bbOrder.length);
		bbOrder.push(i);
	});
	const before: number[][] = blocks.map(() => []);
	const after: number[][] = blocks.map(() => []);
	// An allele joined to its neighbor through a reversed end (an inversion) is
	// left on its own columns.
	const turned = new Set<number>();
	for (const l of links) {
		let a = idx.get(l.from);
		let b = idx.get(l.to);
		if (a == null || b == null || a === b) continue;
		// The strand each end is on, as its columns read it: a node the graph stores
		// on its reverse strand is entered on '-' by every haplotype, and that is
		// no inversion.
		const ra = (l.fromOrient === '-') !== !!opts.reversed?.has(l.from);
		const rb = (l.toOrient === '-') !== !!opts.reversed?.has(l.to);
		if (ra !== rb) {
			turned.add(a);
			turned.add(b);
			continue;
		}
		if (ra) [a, b] = [b, a];
		if (!before[b].includes(a)) before[b].push(a);
		if (!after[a].includes(b)) after[a].push(b);
	}

	// Where each allele starts and ends on the reference: the first and the last
	// reference block it replaces (end = start - 1 for an insertion). From its
	// reference neighbors first, then through alleles that follow one another
	// with no reference node between them.
	const start = new Map<number, number>();
	const end = new Map<number, number>();
	const bad = new Set<number>();
	const alts = blocks.map((b, i) => (b.isBackbone ? -1 : i)).filter((i) => i >= 0);
	for (const i of alts) {
		for (const j of before[i]) {
			const p = bbPos.get(j);
			if (p == null) continue;
			if (start.has(i) && start.get(i) !== p + 1) bad.add(i);
			start.set(i, p + 1);
		}
		for (const j of after[i]) {
			const p = bbPos.get(j);
			if (p == null) continue;
			if (end.has(i) && end.get(i) !== p - 1) bad.add(i);
			end.set(i, p - 1);
		}
	}
	for (let round = 0, moved = true; moved && round < 8; round++) {
		moved = false;
		for (const i of alts) {
			if (!start.has(i))
				for (const j of before[i])
					if (!bbPos.has(j) && end.has(j)) {
						start.set(i, end.get(j)! + 1);
						moved = true;
						break;
					}
			if (!end.has(i))
				for (const j of after[i])
					if (!bbPos.has(j) && start.has(j)) {
						end.set(i, start.get(j)! - 1);
						moved = true;
						break;
					}
		}
	}

	// An insertion spelled by several nodes in a row (a node, a bubble inside it,
	// another node): only its first node follows the reference and only its last
	// leads back to it, so the ones between know neither end. Where the chain
	// leaves the reference and rejoins it at the very next base, every node of it
	// is a bare insertion at that place.
	const chainStart = new Map(start);
	const chainEnd = new Map(end);
	for (let round = 0, moved = true; moved && round < 64; round++) {
		moved = false;
		for (const i of alts) {
			if (!chainStart.has(i))
				for (const j of before[i])
					if (!bbPos.has(j) && chainStart.has(j)) {
						chainStart.set(i, chainStart.get(j)!);
						moved = true;
						break;
					}
			if (!chainEnd.has(i))
				for (const j of after[i])
					if (!bbPos.has(j) && chainEnd.has(j)) {
						chainEnd.set(i, chainEnd.get(j)!);
						moved = true;
						break;
					}
		}
	}
	for (const i of alts) {
		if (start.has(i) && end.has(i)) continue;
		const cs = chainStart.get(i);
		const ce = chainEnd.get(i);
		if (cs == null || ce == null || ce !== cs - 1) continue;
		start.set(i, cs);
		end.set(i, ce);
	}

	/** Alleles with no place on the reference, hidden all the same (`opts.all`). */
	const forced = new Set<number>();
	const replaced = (i: number) => (forced.has(i) ? [] : bbOrder.slice(start.get(i)!, end.get(i)! + 1));
	const fits = (i: number): boolean => {
		if (bad.has(i) || turned.has(i) || !start.has(i) || !end.has(i)) return false;
		const s = start.get(i)!;
		const e = end.get(i)!;
		if (e < s - 1 || s < 0 || e >= bbOrder.length) return false;
		const b = blocks[i];
		if ((b.isSelected && !opts.all) || b.bpLen > opts.maxBp || (seqs[i] ?? '').length !== b.bpLen) return false;
		// Every neighbor has to agree on where the allele sits.
		for (const j of before[i]) if (!bbPos.has(j) && end.has(j) && end.get(j)! + 1 !== s) return false;
		for (const j of after[i]) if (!bbPos.has(j) && start.has(j) && start.get(j)! - 1 !== e) return false;
		let refBp = 0;
		for (const r of replaced(i)) {
			refBp += blocks[r].bpLen;
			if (opts.reversed?.has(blocks[r].segId) || (seqs[r] ?? '').length !== blocks[r].bpLen) return false;
		}
		return refBp <= opts.maxBp;
	};
	const folded = new Set(alts.filter(fits));

	// Lay the columns out for a set of folded nodes, and say where each goes.
	const layout = () => {
		// The columns left: every block that is not folded, closed up.
		const newIndex = new Map<number, number>();
		const outBlocks: MsaBlock[] = [];
		let col = 0;
		blocks.forEach((b, i) => {
			if (folded.has(i) || forced.has(i)) return;
			newIndex.set(i, outBlocks.length);
			outBlocks.push({ ...b, colStart: col });
			col += b.bpLen;
		});
		const totalBp = col;

		// Where a bare insertion's bases go in: before the reference block it leads
		// to, or before a node that follows it and kept its own columns (an
		// insertion a repeat spells in pieces, some too long to fold), whichever
		// comes first. Later nodes first, so one that leads to another bare
		// insertion goes in at the same place.
		const insAt = new Map<number, number>();
		for (const i of [...folded].sort((x, y) => y - x)) {
			if (replaced(i).length > 0) continue;
			const next = bbOrder[start.get(i)!];
			let at = next != null ? outBlocks[newIndex.get(next)!].colStart : totalBp;
			for (const j of after[i]) {
				if (bbPos.has(j) || j < i) continue;
				const ni = newIndex.get(j);
				if (ni != null) at = Math.min(at, outBlocks[ni].colStart);
				else if (insAt.has(j)) at = Math.min(at, insAt.get(j)!);
			}
			insAt.set(i, at);
		}

		// One with no place on the reference: where its own columns were.
		for (const i of forced) {
			let at = totalBp;
			for (let k = i + 1; k < blocks.length; k++) {
				const ni = newIndex.get(k);
				if (ni != null) {
					at = outBlocks[ni].colStart;
					break;
				}
			}
			insAt.set(i, at);
		}

		const folds = new Map<string, Fold>();
		const byBlock = new Map<number, Fold>();
		for (const i of [...folded, ...forced]) {
			const seq = (seqs[i] ?? '').length === blocks[i].bpLen ? seqs[i] : 'N'.repeat(blocks[i].bpLen);
			const refCols: number[] = [];
			let ref = '';
			for (const r of replaced(i)) {
				const nb = outBlocks[newIndex.get(r)!];
				for (let j = 0; j < nb.bpLen; j++) refCols.push(nb.colStart + j);
				ref += seqs[r];
			}
			const n = seq.length;
			const m = ref.length;
			let pre = 0;
			while (pre < Math.min(n, m) && seq[pre] === ref[pre]) pre++;
			let suf = 0;
			while (suf < Math.min(n, m) - pre && seq[n - 1 - suf] === ref[m - 1 - suf]) suf++;
			const k = Math.min(n - pre - suf, m - pre - suf);
			const cols = new Int32Array(n).fill(-1);
			let refAt = '';
			for (let j = 0; j < n; j++) {
				const r = j < pre + k ? j : j >= n - suf ? m - (n - j) : -1;
				if (r >= 0) cols[j] = refCols[r];
				refAt += r >= 0 ? ref[r] : '-';
			}
			const dels: [number, number][] = [];
			for (let r = pre + k; r < m - suf; r++) {
				const c = refCols[r];
				const last = dels[dels.length - 1];
				if (last && last[1] === c) last[1] = c + 1;
				else dels.push([c, c + 1]);
			}
			// Where bases with no column go in: before the reference base that follows them.
			let boundary: number;
			if (pre + k < m) boundary = refCols[pre + k];
			else if (m > 0) boundary = refCols[m - 1] + 1;
			else boundary = insAt.get(i) ?? totalBp;
			const ins = n - suf > pre + k ? { col: boundary, from: pre + k, to: n - suf } : null;
			const touched = [...refCols];
			const f: Fold = {
				segId: blocks[i].segId,
				seq,
				cols,
				refAt,
				dels,
				delAt: pre + k,
				ins,
				c0: touched.length ? touched[0] : boundary,
				c1: touched.length ? touched[touched.length - 1] + 1 : boundary
			};
			folds.set(f.segId, f);
			byBlock.set(i, f);
		}
		return { newIndex, outBlocks, totalBp, folds, byBlock };
	};

	// A path through the graph has to read left to right on these columns too:
	// along every link, the columns of the node it leaves end before those of the
	// node it enters begin. Where a repeat makes one node both a substitute for a
	// reference base and a piece of an insertion beside it, no reference columns
	// do that for every path through it, and the node keeps its own columns.
	let lay = layout();
	for (let round = 0; round < 6; round++) {
		const range = (i: number): [number, number] => {
			const f = lay.byBlock.get(i);
			if (f) return [f.c0, f.c1];
			const nb = lay.outBlocks[lay.newIndex.get(i)!];
			return [nb.colStart, nb.colStart + nb.bpLen];
		};
		const undo = new Set<number>();
		for (const i of folded)
			for (const [list, mine] of [
				[before[i], 1],
				[after[i], 0]
			] as const)
				for (const j of list) {
					const [a, b] = mine ? [j, i] : [i, j];
					if (range(a)[1] > range(b)[0]) {
						undo.add(i);
						if (folded.has(j)) undo.add(j);
					}
				}
		if (undo.size === 0) break;
		for (const i of undo) folded.delete(i);
		lay = layout();
	}
	if (opts.all) {
		for (const i of alts) if (!folded.has(i)) forced.add(i);
		if (forced.size) lay = layout();
	}
	const { newIndex, outBlocks, totalBp, byBlock, folds } = lay;

	// Rows: a haplotype on a folded allele runs along the reference it replaces,
	// with the allele's marks.
	const marks = new Map<string, RowMarks>();
	const rows = grid.rows.map((row) => {
		const cells: (string | null)[] = outBlocks.map(() => null);
		row.cells.forEach((c, i) => {
			const ni = newIndex.get(i);
			if (ni != null) cells[ni] = c;
		});
		let mk: RowMarks | null = null;
		for (const [i, f] of byBlock) {
			if (row.cells[i] == null) continue;
			for (const r of replaced(i)) {
				const ni = newIndex.get(r)!;
				if (cells[ni] == null) cells[ni] = seqs[r];
			}
			mk ??= { subs: [], dels: [], ins: [] };
			for (let j = 0; j < f.seq.length; j++)
				if (f.cols[j] >= 0 && f.seq[j] !== f.refAt[j]) mk.subs.push({ col: f.cols[j], base: f.seq[j] });
			mk.dels.push(...f.dels);
			if (f.ins) mk.ins.push({ col: f.ins.col, seq: f.seq.slice(f.ins.from, f.ins.to) });
		}
		if (mk) marks.set(row.key, mk);
		return { ...row, cells };
	});

	const nameBySeg = new Map<string, string>();
	for (const b of outBlocks) nameBySeg.set(b.segId, b.simpleName);
	const colMap = new Int32Array(grid.totalBp).fill(-1);
	const colFold: (Fold | null)[] = new Array(grid.totalBp).fill(null);
	const colBase = new Int32Array(grid.totalBp);
	blocks.forEach((b, i) => {
		const ni = newIndex.get(i);
		const fo = byBlock.get(i) ?? null;
		for (let j = 0; j < b.bpLen; j++) {
			if (ni != null) colMap[b.colStart + j] = outBlocks[ni].colStart + j;
			colFold[b.colStart + j] = fo;
			colBase[b.colStart + j] = j;
		}
	});
	return { grid: { ...grid, blocks: outBlocks, rows, nameBySeg, totalBp }, folds, marks, colMap, colFold, colBase, totalBp };
}
