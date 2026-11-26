// Where one allele of a called site goes in the pileup's columns, so a call can
// be drawn like a read: on the columns of the graph it runs through.
//
// Only the call (its site and the allele's bases) and the graph's structure are
// used. No read and no haplotype walk moves an allele: it is placed on the path
// of nodes that spells it, and when the graph has no such path, on the reference
// columns of its site as the record states it.
//
// Pure (no Svelte, no DOM) so it is unit-tested directly.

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
export function blockEdges(blocks: TrackBlock[], links: { from: string; to: string }[]): number[][] {
	const idx = new Map(blocks.map((b, i) => [b.segId, i]));
	const out: number[][] = blocks.map(() => []);
	for (const l of links) {
		const a = idx.get(l.from);
		const b = idx.get(l.to);
		if (a == null || b == null || a === b) continue;
		const [lo, hi] = blocks[a].colStart < blocks[b].colStart ? [a, b] : [b, a];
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
export function placeAllele(
	blocks: TrackBlock[],
	edges: number[][],
	site: SiteInColumns,
	allele: string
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

	// A path of the graph's own nodes.
	const direct = findPath(blocks, edges, ia, oa, ib, ob, allele);
	if (direct) return { how: allele === site.refSeq ? 'ref' : 'graph', spans: toSpans(direct), subs: [], dels: [], ins: [] };
	if (blocks[ia].isBackbone && blocks[ib].isBackbone) {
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
