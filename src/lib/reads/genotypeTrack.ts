// Where one allele of a called site goes in the pileup's columns, so a call can
// be drawn like a read: on the columns of the graph it runs through.
//
// Only the call (its site and the allele's bases) and the graph's structure are
// used. No read and no haplotype walk moves an allele: it is placed on the path
// of nodes that spells it, and when the graph has no such path, on the reference
// columns of its site as the record states it.
//
// Pure (no Svelte, no DOM) so it is unit-tested directly.

import { spellOnColumns } from './fold';

/** A column block of the pileup: one node. */
export interface TrackBlock {
	segId: string;
	colStart: number;
	bpLen: number;
	isBackbone: boolean;
	/** The node's bases in column order. */
	seq: string;
}

export interface AllelePlacement {
	/**
	 * `ref`: the reference allele, on the reference columns.
	 * `graph`: a path of the graph's nodes spells the allele; it is drawn on them.
	 * `record`: no path spells it; drawn on the reference as the record states it.
	 * `unplaced`: the site could not be read off these columns.
	 */
	how: 'ref' | 'graph' | 'record' | 'unplaced';
	/** Column ranges the allele runs through (half-open), left to right. */
	spans: [number, number][];
	/** Bases that differ from the column they are drawn in. */
	subs: { col: number; base: string }[];
	/** Reference columns the allele lacks. */
	dels: [number, number][];
	/** Bases the allele has between two columns: they go in before `col`. */
	ins: { col: number; seq: string }[];
}

export interface SiteInColumns {
	/** First and last column of the site (inclusive), on the start and end node. */
	c0: number;
	c1: number;
	/** The site's reference bases, c0 to c1 along the reference. */
	refSeq: string;
}

/** Edges between blocks, left to right, from the graph's links. */
export function blockEdges(
	blocks: TrackBlock[],
	links: { from: string; to: string; fromOrient?: string; toOrient?: string }[],
	/** Blocks whose columns read the node's reverse strand. Given with oriented
	 * links, an edge between two reference blocks is kept only where the link
	 * leaves the left block's right end and enters the right block's left end as
	 * the two are drawn: a tandem duplication's back edge or an inversion's edge
	 * along the reference is not a deletion. Edges that touch a node off the
	 * reference are kept either way: where the columns do not follow the graph
	 * (a tangle of nodes in a repeat) they are the only way through. */
	reversed?: ReadonlySet<string>
): number[][] {
	const idx = new Map(blocks.map((b, i) => [b.segId, i]));
	const out: number[][] = blocks.map(() => []);
	const drawn = (i: number) => (reversed?.has(blocks[i].segId) ? '-' : '+');
	const flip = (o: string) => (o === '+' ? '-' : '+');
	for (const l of links) {
		const a = idx.get(l.from);
		const b = idx.get(l.to);
		if (a == null || b == null || a === b) continue;
		const [lo, hi] = blocks[a].colStart < blocks[b].colStart ? [a, b] : [b, a];
		if (reversed && l.fromOrient && l.toOrient && blocks[lo].isBackbone && blocks[hi].isBackbone) {
			const along =
				a === lo
					? l.fromOrient === drawn(lo) && l.toOrient === drawn(hi)
					: l.fromOrient === flip(drawn(hi)) && l.toOrient === flip(drawn(lo));
			if (!along) continue;
		}
		if (!out[lo].includes(hi)) out[lo].push(hi);
	}
	for (const o of out) o.sort((x, y) => x - y);
	return out;
}

/**
 * Keep of a widened path only what the allele needs: the site itself, out to
 * the furthest column where the path leaves the reference (a node off it, or
 * reference bases it goes round) and one base beyond.
 */
function clip(blocks: TrackBlock[], spans: [number, number][], site: SiteInColumns): [number, number][] {
	if (spans.length === 0) return spans;
	const backbone = (col: number) => blocks.find((b) => col >= b.colStart && col < b.colStart + b.bpLen)?.isBackbone ?? false;
	let lo = site.c0;
	let hi = site.c1 + 1;
	const note = (col: number) => {
		lo = Math.min(lo, col);
		hi = Math.max(hi, col + 1);
	};
	// A node off the reference, with the base the path has either side of it: an
	// insertion then reads the same whether the site was stated at the node (a
	// graph caller) or bases away in the repeat it sits in (a linear caller).
	spans.forEach(([a, b], i) => {
		for (let c = a; c < b; c++) {
			if (backbone(c)) continue;
			note(c);
			note(c > a ? c - 1 : i > 0 ? spans[i - 1][1] - 1 : c);
			note(c + 1 < b ? c + 1 : i + 1 < spans.length ? spans[i + 1][0] : c);
		}
	});
	for (let i = 0; i + 1 < spans.length; i++)
		for (let c = spans[i][1]; c < spans[i + 1][0]; c++)
			if (backbone(c)) {
				// With a base either side, so what is skipped shows as a gap.
				note(spans[i][1] - 1);
				note(c);
				note(spans[i + 1][0]);
			}
	const out: [number, number][] = [];
	for (const [a, b] of spans) {
		const x = Math.max(a, lo);
		const y = Math.min(b, hi);
		if (y > x) out.push([x, y]);
	}
	return out;
}

interface Piece {
	block: number;
	from: number;
	to: number; // half-open, offsets in the block
}

/** A left-to-right path of blocks from (ia, oa) to (ib, ob) inclusive that spells `target`. */
function findPath(
	blocks: TrackBlock[],
	edges: number[][],
	ia: number,
	oa: number,
	ib: number,
	ob: number,
	target: string
): Piece[] | null {
	let budget = 20000;
	const path: Piece[] = [];
	const go = (i: number, off: number, pos: number): boolean => {
		if (--budget < 0) return false;
		const seq = blocks[i].seq;
		if (i === ib) {
			const part = seq.slice(off, ob + 1);
			if (part.length === ob + 1 - off && pos + part.length === target.length && target.startsWith(part, pos)) {
				path.push({ block: i, from: off, to: ob + 1 });
				return true;
			}
			return false;
		}
		const part = seq.slice(off);
		if (part.length !== blocks[i].bpLen - off || !target.startsWith(part, pos)) return false;
		if (blocks[i].colStart > blocks[ib].colStart) return false;
		path.push({ block: i, from: off, to: seq.length });
		for (const j of edges[i]) if (go(j, 0, pos + part.length)) return true;
		path.pop();
		return false;
	};
	return go(ia, oa, 0) ? path : null;
}

/** How many times a path leaves the reference: runs of nodes off it, and jumps over reference nodes. */
function departures(blocks: TrackBlock[], bb: number[], path: Piece[]): number {
	const order = new Map(bb.map((b, i) => [b, i]));
	let n = 0;
	let off = false;
	let last = -1;
	for (const p of path) {
		const at = order.get(p.block);
		if (at == null) {
			if (!off) n++;
			off = true;
			continue;
		}
		// Reference to reference over skipped nodes; a run off the reference may
		// replace the nodes it goes round.
		if (!off && last >= 0 && at > last + 1) n++;
		off = false;
		last = at;
	}
	return n;
}

/** Reference nodes a site is widened by, one side, when a few do not find the allele. */
const FAR = 48;

/**
 * Place one allele of a site. `allele` is spelled in column order, c0 to c1.
 * The search first asks for a path between the site's own ends; a caller may
 * state a site on reference bases its allele's nodes go round, so it then
 * widens the ends along the reference, a node at a time, and asks again for
 * the allele with the reference bases added either side.
 */
export interface PlaceOptions {
	/** The nodes the record itself gives for this allele, first and last node of
	 * the site included (a vg record's AT walk): the allele is drawn on exactly
	 * those, with no search. */
	walk?: readonly { id: string }[] | null;
	/** False: never look for a path of the graph that spells the allele. It is
	 * drawn on the columns of its site as the record writes the change. */
	search?: boolean;
}

export function placeAllele(
	blocks: TrackBlock[],
	edges: number[][],
	site: SiteInColumns,
	allele: string,
	opts: PlaceOptions = {}
): AllelePlacement {
	const none: AllelePlacement = { how: 'unplaced', spans: [[site.c0, site.c1 + 1]], subs: [], dels: [], ins: [] };
	const at = (col: number) => blocks.findIndex((b) => col >= b.colStart && col < b.colStart + b.bpLen);
	const ia = at(site.c0);
	const ib = at(site.c1);
	if (ia < 0 || ib < 0) return none;
	const oa = site.c0 - blocks[ia].colStart;
	const ob = site.c1 - blocks[ib].colStart;

	// The site's reference columns: its backbone blocks, or (inside an insertion)
	// the path that spells the record's reference allele.
	let refPieces: Piece[] | null = null;
	if (blocks[ia].isBackbone && blocks[ib].isBackbone) {
		refPieces = [];
		for (let i = ia; i <= ib; i++) {
			if (!blocks[i].isBackbone) continue;
			refPieces.push({ block: i, from: i === ia ? oa : 0, to: i === ib ? ob + 1 : blocks[i].bpLen });
		}
		const spelled = refPieces.map((p) => blocks[p.block].seq.slice(p.from, p.to)).join('');
		if (site.refSeq && spelled !== site.refSeq) refPieces = null;
	}
	if (!refPieces && site.refSeq) refPieces = findPath(blocks, edges, ia, oa, ib, ob, site.refSeq);
	const toSpans = (pieces: Piece[]): [number, number][] => {
		const out: [number, number][] = [];
		for (const p of pieces) {
			const a = blocks[p.block].colStart + p.from;
			const b = blocks[p.block].colStart + p.to;
			if (b <= a) continue;
			const last = out[out.length - 1];
			if (last && last[1] === a) last[1] = b;
			else out.push([a, b]);
		}
		return out;
	};

	if (allele === site.refSeq && refPieces) return { how: 'ref', spans: toSpans(refPieces), subs: [], dels: [], ins: [] };

	// The record names the allele's nodes: it is drawn on them. The site takes
	// one base of its first and of its last node.
	if (opts.walk && opts.walk.length >= 2) {
		const byId = new Map(blocks.map((b, i) => [b.segId, i]));
		const pieces: Piece[] = [];
		let ok = true;
		opts.walk.forEach((st, k) => {
			const i = k === 0 ? ia : k === opts.walk!.length - 1 ? ib : byId.get(st.id);
			if (i == null) ok = false;
			else if (k === 0) pieces.push({ block: i, from: oa, to: oa + 1 });
			else if (k === opts.walk!.length - 1) pieces.push({ block: i, from: ob, to: ob + 1 });
			else pieces.push({ block: i, from: 0, to: blocks[i].bpLen });
		});
		if (ok) {
			const spans: [number, number][] = pieces.map((p) => [blocks[p.block].colStart + p.from, blocks[p.block].colStart + p.to]);
			return { how: 'graph', spans, subs: [], dels: [], ins: [] };
		}
	}

	// A path of the graph's own nodes.
	const direct = opts.search === false ? null : findPath(blocks, edges, ia, oa, ib, ob, allele);
	if (direct) return { how: allele === site.refSeq ? 'ref' : 'graph', spans: toSpans(direct), subs: [], dels: [], ins: [] };
	if (opts.search !== false && blocks[ia].isBackbone && blocks[ib].isBackbone) {
		const bb = blocks.map((b, i) => (b.isBackbone ? i : -1)).filter((i) => i >= 0);
		const pa = bb.indexOf(ia);
		const pb = bb.indexOf(ib);
		// Widen by `wl` reference nodes on the left and `wr` on the right, the
		// fewest first: from the last base of the node `wl` back, to the first base
		// of the node `wr` on.
		// Then one side only, much further: an insertion or deletion in a long
		// repeat of short nodes may be stated dozens of nodes from where the graph
		// has it (a linear caller left-aligns it; the graph's node is wherever the
		// graph was built with it).
		const tries: [number, number][] = [];
		for (let total = 1; total <= 6; total++)
			for (let wl = Math.min(total, 4); wl >= 0; wl--) if (total - wl <= 4) tries.push([wl, total - wl]);
		for (let w = 5; w <= FAR; w++) tries.push([0, w], [w, 0]);
		{
			for (const [wl, wr] of tries) {
				const la = bb[pa - wl];
				const rb = bb[pb + wr];
				if (la == null || rb == null) continue;
				let prefix = '';
				if (wl > 0) {
					prefix = blocks[la].seq.slice(-1);
					for (let p = pa - wl + 1; p < pa; p++) prefix += blocks[bb[p]].seq;
					prefix += blocks[ia].seq.slice(0, oa);
				}
				let suffix = '';
				if (wr > 0) {
					suffix = blocks[ib].seq.slice(ob + 1);
					for (let p = pb + 1; p < pb + wr; p++) suffix += blocks[bb[p]].seq;
					suffix += blocks[rb].seq.slice(0, 1);
				}
				if (prefix.length + suffix.length > 5000) continue;
				const wide = findPath(
					blocks,
					edges,
					la,
					wl > 0 ? blocks[la].bpLen - 1 : oa,
					rb,
					wr > 0 ? 0 : ob,
					prefix + allele + suffix
				);
				// Far from the site only a path that leaves the reference once is the
				// record's change moved along a repeat. One that leaves it several times
				// spells the same bases by other changes that cancel out, and would draw
				// one insertion as a scatter of them.
				if (wide && (wl > 4 || wr > 4) && departures(blocks, bb, wide) > 1) continue;
				if (wide) return { how: 'graph', spans: clip(blocks, toSpans(wide), site), subs: [], dels: [], ins: [] };
			}
		}
	}

	// No path: on the reference columns, as the record states the change.
	if (!refPieces || !site.refSeq) return none;
	const refCols: number[] = [];
	for (const [a, b] of toSpans(refPieces)) for (let c = a; c < b; c++) refCols.push(c);
	const ref = site.refSeq;
	let pre = 0;
	const max = Math.min(ref.length, allele.length);
	while (pre < max && ref[pre] === allele[pre]) pre++;
	let suf = 0;
	while (suf < max - pre && ref[ref.length - 1 - suf] === allele[allele.length - 1 - suf]) suf++;
	const r = ref.slice(pre, ref.length - suf);
	const a = allele.slice(pre, allele.length - suf);
	const out: AllelePlacement = { how: 'record', spans: toSpans(refPieces), subs: [], dels: [], ins: [] };
	// A replacement by a different number of bases says nothing of which new base
	// stands for which old one: lining them up would be a guess. It is drawn as
	// the record states it, the REF bases gone and the ALT bases put in.
	if (r.length > 0 && a.length > 0 && r.length !== a.length) {
		out.dels.push([refCols[pre], refCols[pre + r.length - 1] + 1]);
		out.ins.push({ col: refCols[pre], seq: a });
		return out;
	}
	const n = Math.min(r.length, a.length);
	for (let j = 0; j < n; j++) if (r[j] !== a[j]) out.subs.push({ col: refCols[pre + j], base: a[j] });
	for (let j = n; j < r.length; j++) {
		const c = refCols[pre + j];
		const last = out.dels[out.dels.length - 1];
		if (last && last[1] === c) last[1] = c + 1;
		else out.dels.push([c, c + 1]);
	}
	if (a.length > n) {
		const col = pre + n < refCols.length ? refCols[pre + n] : refCols[refCols.length - 1] + 1;
		out.ins.push({ col, seq: a.slice(n) });
	}
	return out;
}

/**
 * Fit one allele onto the columns, keeping its bases exactly: every base of the
 * allele is drawn, in order, either on a column (the column's own base, or the
 * allele's base over it where they differ) or between two columns as an inserted
 * base. Columns the path passes without a base of the allele are deleted. Of the
 * paths from the site's first column to its last, the one that needs the fewest
 * such changes wins, so an allele the graph has lands on the graph's own nodes,
 * and one it lacks stays where the record writes it. `widen` lets the site grow
 * by up to that many reference columns either side (the reference bases there
 * are added to the allele), so a record written a few bases from the graph's
 * node for the same change (an indel in a repeat) can slide onto it; ties go to
 * the record's own place.
 */
export function fitAllele(
	blocks: TrackBlock[],
	edges: number[][],
	site: SiteInColumns,
	allele: string,
	widen = 0,
	maxCells = 4_000_000,
	/** The column of the record's POS on the reference (default: the site's first). */
	anchor: number = site.c0
): AllelePlacement | null {
	const at = (col: number) => blocks.findIndex((b) => col >= b.colStart && col < b.colStart + b.bpLen);
	const ia = at(site.c0);
	const ib = at(site.c1);
	if (ia < 0 || ib < 0) return null;
	const total = blocks.reduce((m, b) => Math.max(m, b.colStart + b.bpLen), 0);
	const blockOf = new Int32Array(total).fill(-1);
	blocks.forEach((b, i) => blockOf.fill(i, b.colStart, b.colStart + b.bpLen));
	const baseAt = (c: number) => blocks[blockOf[c]].seq[c - blocks[blockOf[c]].colStart] ?? 'N';
	const isBb = (c: number) => blockOf[c] >= 0 && blocks[blockOf[c]].isBackbone;
	// Widen along the reference, a column at a time, only from a site on it.
	let lo = site.c0;
	let hi = site.c1;
	let prefix = '';
	let suffix = '';
	if (widen > 0 && isBb(site.c0) && isBb(site.c1)) {
		for (let c = site.c0 - 1, n = 0; c >= 0 && n < widen; c--) {
			if (!isBb(c)) continue;
			prefix = baseAt(c) + prefix;
			lo = c;
			n++;
		}
		for (let c = site.c1 + 1, n = 0; c < total && n < widen; c++) {
			if (!isBb(c)) continue;
			suffix += baseAt(c);
			hi = c;
			n++;
		}
	}
	const T = prefix + allele + suffix;
	const n = T.length;
	const flank = (i: number) => i < prefix.length || i >= prefix.length + allele.length;
	const cols = hi - lo + 1;
	if (cols * (n + 1) > maxCells) return null;
	// Predecessors of a column: the one before it in its node, or the last column
	// of every node linked into its node.
	const into: number[][] = blocks.map(() => []);
	edges.forEach((outs, i) => {
		for (const j of outs) into[j].push(i);
	});
	const preds = (c: number): number[] => {
		const bi = blockOf[c];
		if (bi < 0) return [];
		if (c > blocks[bi].colStart) return [c - 1];
		return into[bi].map((j) => blocks[j].colStart + blocks[j].bpLen - 1);
	};
	const INF = 1e18;
	const W = n + 1;
	const D = new Float64Array(cols * W).fill(INF);
	// How each cell was reached: 0 match/sub from pred, 1 deleted from pred, 2 inserted base.
	const op = new Uint8Array(cols * W);
	const from = new Int32Array(cols * W).fill(-1);
	// The rules (a call is drawn with exactly its own bases, in their order):
	// - The reference bases added on either side (when widened) must be matched
	//   exactly: no base changed, put in or dropped there. So a call only moves
	//   where the move spells the very same haplotype (a shift in a repeat).
	// - Nothing of the call is drawn left of its POS (`anchor`): no base changed,
	//   put in or dropped there, no reference base skipped there, and no base on an
	//   alt node that leaves the reference before it. Reference bases the record
	//   shares left of POS are only matched. So a call never slides left; it may
	//   slide right, in a repeat, onto the graph's node for the same change.
	// - Following the graph costs something (0.3 to enter an alt node or take a
	//   deletion edge), less than a change of its own (1 for a base changed,
	//   1.01 for a base put in or a column dropped). So a 1 bp insertion is not
	//   drawn as a 2 bp alt node and a deletion.
	// A base put in or a column deleted costs a hair more than a base changed, so
	// an SNV is never drawn as a base elsewhere and a deletion.
	const a0 = prefix.length;
	const a1 = prefix.length + allele.length;
	const bbBefore = new Int32Array(total + 1); // reference columns left of each column
	for (let c = 0; c < total; c++) bbBefore[c + 1] = bbBefore[c] + (isBb(c) ? 1 : 0);
	// The last reference column before each column (-1: none).
	const lastBb = new Int32Array(total).fill(-1);
	for (let c = 0, last = -1; c < total; c++) {
		lastBb[c] = last;
		if (isBb(c)) last = c;
	}
	/** Column c lies left of POS: a reference column before it, or a column of an
	 * alt node that leaves the reference before the base ahead of POS. */
	// The reference base before POS (alt nodes for POS itself, as in an SNV
	// bubble, branch off there and may be laid out in columns just before POS).
	const beforePos = anchor < total ? lastBb[anchor] : -1;
	const leftOfPos = (c: number) => c < 0 || (isBb(c) ? c < anchor : lastBb[c] < beforePos);
	// A base put in after column c.
	const insCost = (i: number, c: number) => (flank(i) || leftOfPos(c) ? INF : 1.01);
	// Deleting column c with i bases spelled so far: only inside the allele or at its edges.
	// (The base at POS itself is dropped only where nothing else does as well: a tie stays as written.)
	const delCost = (c: number, i: number) =>
		i < a0 || i > a1 || leftOfPos(c) ? INF : 1.01 + (isBb(c) ? 0 : 0.0001) + (c === anchor ? 0.00001 : 0);
	// A base off the reference costs a hair more than the same base on it.
	const subCost = (c: number, i: number) => {
		const same = baseAt(c) === T[i];
		if (!same && flank(i)) return INF;
		if (leftOfPos(c) && (!same || !isBb(c))) return INF;
		return (same ? 0 : 1) + (isBb(c) ? 0 : 0.0001);
	};
	const FOLLOW = 0.3;
	// Moving from column p to column c: entering an alt node, or jumping over
	// reference columns on a deletion edge, costs FOLLOW; skipping a reference
	// column left of POS is not allowed.
	const step = (p: number, c: number) => {
		if (bbBefore[Math.min(c, anchor)] - bbBefore[Math.min(p + 1, anchor)] > 0) return INF;
		if (!isBb(c)) return c === blocks[blockOf[c]].colStart ? FOLLOW : 0;
		if (isBb(p) && bbBefore[c] - bbBefore[p + 1] > 0) return FOLLOW;
		return 0;
	};
	for (let c = lo; c <= hi; c++) {
		if (blockOf[c] < 0) continue;
		const row = (c - lo) * W;
		if (c === lo) {
			// The first column: some bases may go in before it (none, at best).
			let insPrev = INF; // the cost of putting in the first i - 1 bases before it
			let ins = 0; // ... the first i bases
			for (let i = 0; i <= n; i++) {
				if (i > 0 && insPrev < INF) {
					D[row + i] = insPrev + subCost(c, i - 1);
					op[row + i] = 0;
				}
				if (ins < INF && ins + delCost(c, i) < D[row + i]) {
					D[row + i] = ins + delCost(c, i);
					op[row + i] = 1;
				}
				insPrev = ins;
				if (i < n) ins = Math.min(INF, ins + insCost(i, c - 1));
			}
		} else {
			const ps = preds(c).filter((p) => p >= lo && p < c);
			if (ps.length === 0) continue;
			for (let i = 0; i <= n; i++) {
				for (const p of ps) {
					const prow = (p - lo) * W;
					const move = step(p, c);
					if (i > 0 && D[prow + i - 1] < INF) {
						const v = D[prow + i - 1] + subCost(c, i - 1) + move;
						if (v < D[row + i]) {
							D[row + i] = v;
							op[row + i] = 0;
							from[row + i] = p;
						}
					}
					if (D[prow + i] < INF) {
						const v = D[prow + i] + delCost(c, i) + move;
						if (v < D[row + i]) {
							D[row + i] = v;
							op[row + i] = 1;
							from[row + i] = p;
						}
					}
				}
			}
		}
		// Bases put in after this column.
		for (let i = 1; i <= n; i++) {
			const v = D[row + i - 1] + insCost(i - 1, c);
			if (v < D[row + i]) {
				D[row + i] = v;
				op[row + i] = 2;
				from[row + i] = c;
			}
		}
	}
	if (D[(hi - lo) * W + n] >= INF) return null;
	// Trace back: the path's columns, each with the allele base drawn on it (or
	// none), and the bases inserted after it.
	const steps: { col: number; base: number; after: string }[] = [];
	let c = hi;
	let i = n;
	let pending = '';
	for (;;) {
		const cell = (c - lo) * W + i;
		const o = op[cell];
		if (o === 2) {
			pending = T[i - 1] + pending;
			i--;
			continue;
		}
		steps.push({ col: c, base: o === 0 ? i - 1 : -1, after: pending });
		pending = '';
		if (o === 0) i--;
		const p = from[cell];
		if (c === lo || p < 0) break;
		c = p;
	}
	const lead = pending; // bases before the first column
	steps.reverse();
	const out: AllelePlacement = { how: 'record', spans: [], subs: [], dels: [], ins: [] };
	for (let s = 0; s < steps.length; s++) {
		const st = steps[s];
		const last = out.spans[out.spans.length - 1];
		if (last && last[1] === st.col) last[1] = st.col + 1;
		else out.spans.push([st.col, st.col + 1]);
		if (!isBb(st.col)) out.how = 'graph';
		if (s > 0 && st.col !== steps[s - 1].col + 1) {
			// The path jumps: through an edge of the graph. Reference columns it goes
			// round are the graph's own deletion.
			for (let x = steps[s - 1].col + 1; x < st.col; x++) if (isBb(x)) out.how = 'graph';
		}
		if (st.base < 0) {
			const d = out.dels[out.dels.length - 1];
			if (d && d[1] === st.col) d[1] = st.col + 1;
			else out.dels.push([st.col, st.col + 1]);
		} else if (T[st.base] !== baseAt(st.col)) out.subs.push({ col: st.col, base: T[st.base] });
		if (st.after) out.ins.push({ col: st.col + 1, seq: st.after });
	}
	if (lead) out.ins.unshift({ col: steps[0].col, seq: lead });
	return out;
}

/**
 * Where a record's allele is drawn: the one placement the pileup draws. A record that names its allele's nodes (a walk)
 * is drawn on them when they spell its bases on the columns; any other allele is
 * fitted onto the columns with its own bases (fitAllele), never left of POS.
 */
export function placeRecordAllele(
	blocks: TrackBlock[],
	edges: number[][],
	site: SiteInColumns,
	seq: string,
	opts: {
		walk?: readonly { id: string }[] | null;
		/** `record` drawing: the allele stays on its own site. */
		asWritten?: boolean;
		/** The column of the record's POS. */
		anchor?: number;
		/** Every column's base, left to right. */
		colSeq: string;
	}
): AllelePlacement {
	const onWalk = opts.walk ? placeAllele(blocks, edges, site, seq, { walk: opts.walk, search: false }) : null;
	return (
		(onWalk && onWalk.how !== 'unplaced' && spellOnColumns(onWalk, opts.colSeq) === seq ? onWalk : null) ??
		(seq === site.refSeq ? onWalk : null) ??
		(seq === site.refSeq ? null : fitAllele(blocks, edges, site, seq, opts.asWritten ? 0 : 30, undefined, opts.anchor ?? site.c0)) ??
		// A walk that cannot be followed along the columns (it reads a node on
		// the strand opposite to how it is drawn) gives way to the record's own site.
		(onWalk && onWalk.how !== 'unplaced' ? onWalk : null) ??
		placeAllele(blocks, edges, site, seq, { search: false })
	);
}
