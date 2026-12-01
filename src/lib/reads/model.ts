// Places read alignments on the graph. A GAF record says "this read follows this
// walk, with these differences"; `placeRead` turns that into the stretch of each
// node the read covers and where on each node it differs. `buildReadTrack` then
// adds the reads up into what the graph view draws: read depth along every
// drawn node, and how many reads cross every drawn link.
//
// Everything a read differs by here is a difference from the graph walk it was
// aligned to, not from the reference: a read that follows an alternate allele
// already in the graph covers that allele's node and has no difference there.
//
// Pure (no Svelte, no DOM) so it is unit-tested directly.

import type { Gfa, Orient } from '../gfa';
import type { ReadAln } from './gaf';

const COMP: Record<string, string> = { A: 'T', C: 'G', G: 'C', T: 'A', N: 'N' };
export const complement = (b: string) => COMP[b] ?? b;
export function revcomp(seq: string): string {
	let out = '';
	for (let i = seq.length - 1; i >= 0; i--) out += complement(seq[i]);
	return out;
}

/** The part of one node a read covers. Coordinates are on the node's forward
 * strand, whichever way the read crosses it. */
export interface ReadPiece {
	id: string;
	orient: Orient;
	start: number;
	end: number;
}

export interface ReadSub {
	id: string;
	/** Forward-strand offset on the node. */
	pos: number;
	/** The node's base and the read's, both as the node's forward strand reads. */
	ref: string;
	alt: string;
	/** Phred quality of the read base, or -1 when qualities aren't carried. */
	q: number;
}

export interface ReadIns {
	id: string;
	/** The inserted bases sit just before this forward-strand offset. */
	pos: number;
	/** Inserted bases, as the node's forward strand reads. */
	seq: string;
	/** A soft clip (unaligned read end) rather than an insertion. */
	clip: boolean;
}

export interface ReadDel {
	id: string;
	start: number;
	end: number;
}

export interface PlacedRead {
	aln: ReadAln;
	pieces: ReadPiece[];
	subs: ReadSub[];
	ins: ReadIns[];
	dels: ReadDel[];
}

/** Place one read on its nodes. Null when a node's length is unknown, or when
 * the difference string runs past the walk before placing anything; when it
 * runs past after placing some of the read, the part placed is returned. */
export function placeRead(aln: ReadAln, nodeLength: (id: string) => number | undefined): PlacedRead | null {
	const pieces: ReadPiece[] = [];
	const subs: ReadSub[] = [];
	const ins: ReadIns[] = [];
	const dels: ReadDel[] = [];
	let step = 0;
	let len = nodeLength(aln.steps[0].id);
	if (len == null) return null;
	// Offset on the current node, in the direction the read crosses it.
	let off = aln.pathStart;
	let pieceFrom = off;
	let readPos = 0;
	const fwd = (o: number) => (aln.steps[step].orient === '+' ? o : len! - o);
	const closePiece = () => {
		if (off > pieceFrom) {
			const s = aln.steps[step];
			const [a, b] = s.orient === '+' ? [pieceFrom, off] : [len! - off, len! - pieceFrom];
			pieces.push({ id: s.id, orient: s.orient, start: a, end: b });
		}
	};
	/** Move on to the next node when the current one is used up. */
	const advance = (): boolean => {
		while (off >= len!) {
			closePiece();
			if (step + 1 >= aln.steps.length) return false;
			step++;
			len = nodeLength(aln.steps[step].id);
			if (len == null) return false;
			off = 0;
			pieceFrom = 0;
		}
		return true;
	};
	const phred = (i: number) => (aln.qual ? aln.qual.charCodeAt(i) - 33 : -1);

	for (let k = 0; k < aln.cs.length; k++) {
		const op = aln.cs[k];
		if (op.op === '+') {
			const rev = aln.steps[step].orient === '-';
			// An insertion at a node's end belongs to that end, not to the next node.
			ins.push({
				id: aln.steps[step].id,
				pos: fwd(off),
				seq: rev ? revcomp(op.seq) : op.seq,
				clip: k === 0 || k === aln.cs.length - 1
			});
			readPos += op.seq.length;
			continue;
		}
		let left = op.op === '*' ? 1 : op.len;
		while (left > 0) {
			if (!advance()) return len == null ? null : pieces.length ? { aln, pieces, subs, ins, dels } : null;
			const take = Math.min(left, len! - off);
			const s = aln.steps[step];
			if (op.op === '*') {
				const rev = s.orient === '-';
				subs.push({
					id: s.id,
					pos: rev ? len! - off - 1 : off,
					ref: rev ? complement(op.ref) : op.ref,
					alt: rev ? complement(op.alt) : op.alt,
					q: phred(readPos)
				});
			} else if (op.op === '-') {
				const [a, b] = s.orient === '+' ? [off, off + take] : [len! - off - take, len! - off];
				dels.push({ id: s.id, start: a, end: b });
			}
			off += take;
			left -= take;
			if (op.op !== '-') readPos += take;
		}
	}
	closePiece();
	return pieces.length ? { aln, pieces, subs, ins, dels } : null;
}

// ---- adding reads up over the drawn graph ----------------------------------

/** Where an original node sits on the segment the graph view draws for it. */
export interface NodePlace {
	seg: string;
	/** Offset of the node's first base on the drawn segment. */
	offset: number;
	/** Position among the drawn segment's members. */
	index: number;
}

/** Original node id → its place on a drawn segment: itself, or the merged run
 * that absorbed it. Nodes Simplify removed are not in the map. */
export function buildNodePlaces(gfa: Gfa): Map<string, NodePlace> {
	const places = new Map<string, NodePlace>();
	for (const seg of gfa.segments.values()) {
		if (!seg.members || !seg.memberLengths) {
			places.set(seg.id, { seg: seg.id, offset: 0, index: 0 });
			continue;
		}
		let offset = 0;
		seg.members.forEach((m, index) => {
			places.set(m, { seg: seg.id, offset, index });
			offset += seg.memberLengths![index] ?? 0;
		});
	}
	return places;
}

/** Depth bins are this many bp wide at most; a short node gets one bin. */
export const DEPTH_BIN_BP = 20;

/** Reads below this mapping quality are counted apart: the aligner was unsure
 * of their place, as in a segmental duplication (at MAPQ 0, a guess between
 * equally good places).
 * Matches LOW_MAPQ in crates/tracks/src/trackdb.rs. */
export const LOW_MAPQ = 5;

export interface SegDepth {
	/** Mean read depth over the segment. */
	mean: number;
	/** Depth along the segment, forward strand, in equal bins. */
	bins: Float32Array;
	/** The part of `mean` and of `bins` that comes from reads below LOW_MAPQ. */
	low: number;
	lowBins: Float32Array;
	/** Reads with at least one aligned base on the segment, and those of them
	 * below LOW_MAPQ. Null when the depth came from a coverage track and the
	 * segment stands for several nodes (a read on two of them would count twice). */
	reads: number | null;
	lowReads: number | null;
}

export interface ReadTrack {
	/** Where depth and link counts came from: the reads themselves, or a
	 * coverage track (which needs no reads loaded). */
	source: 'reads' | 'coverage';
	placed: PlacedRead[];
	/** Reads the query returned that could not be placed (should be none). */
	unplaced: number;
	/** Drawn segment id → depth. Segments no read touches are absent. */
	depth: Map<string, SegDepth>;
	/** `${from}>${to}` (both orders) of drawn segments → reads that cross from
	 * one straight to the other. */
	linkReads: Map<string, number>;
	/** The sample's typical depth here: the median over the reference path's bins
	 * that have reads. 0 when there are no reads. */
	baseline: number;
	/** Reads with aligned bases on nodes Simplify removed (small alleles). */
	onRemoved: number;
	/** Reads carrying a small allele that Simplify folded into a drawn one. */
	folded: number;
}

export function buildReadTrack(
	reads: readonly ReadAln[],
	nodeLengths: Map<string, number>,
	gfa: Gfa,
	referenceSample?: string,
	/** Simplify's threshold: the largest variant folded out of the drawn graph. */
	foldBp = 50
): ReadTrack {
	const places = buildNodePlaces(gfa);
	const lengthOf = (id: string) => nodeLengths.get(id) ?? gfa.segments.get(id)?.length;
	const placed: PlacedRead[] = [];
	let unplaced = 0;
	for (const aln of reads) {
		const p = placeRead(aln, lengthOf);
		if (p) placed.push(p);
		else unplaced++;
	}

	const sums = new Map<
		string,
		{ bins: Float32Array; lowBins: Float32Array; binBp: number; bp: number; lowBp: number; reads: number; lowReads: number }
	>();
	const sumFor = (seg: string) => {
		let s = sums.get(seg);
		if (!s) {
			const len = gfa.segments.get(seg)?.length ?? 1;
			const n = Math.max(1, Math.ceil(len / DEPTH_BIN_BP));
			sums.set(
				seg,
				(s = { bins: new Float32Array(n), lowBins: new Float32Array(n), binBp: len / n, bp: 0, lowBp: 0, reads: 0, lowReads: 0 })
			);
		}
		return s;
	};
	const linkReads = new Map<string, number>();
	const bump = (a: string, b: string) => {
		linkReads.set(`${a}>${b}`, (linkReads.get(`${a}>${b}`) ?? 0) + 1);
		if (a !== b) linkReads.set(`${b}>${a}`, (linkReads.get(`${b}>${a}`) ?? 0) + 1);
	};
	// Simplify folds small alleles into the allele they barely differ from, so a
	// read can name a node that is still drawn but reach it by a link that is not:
	// a 1 bp allele kept because it also starts a large deletion, say. Drawing the
	// read there would claim the deletion. So a read is projected the way Simplify
	// projects a haplotype: it may only step between drawn segments along a drawn
	// link, entering and leaving each within `foldBp` of its end; a short piece
	// that breaks this is a small variant, and is left to the pileup.
	const links = new Set<string>();
	for (const l of gfa.links) {
		links.add(`${l.from}>${l.to}`);
		links.add(`${l.to}>${l.from}`);
	}
	const ref = referenceWalkOf(gfa, referenceSample);
	const onRef = new Set<string>();
	for (const st of ref?.steps ?? []) onRef.add(st.id);
	interface Kept {
		piece: ReadPiece;
		place: NodePlace;
	}
	const segLen = (seg: string) => gfa.segments.get(seg)?.length ?? 0;
	/** Bases of its segment that lie beyond a piece's node, in the read's direction (or behind it). */
	const beyond = (k: Kept, ahead: boolean) => {
		const len = lengthOf(k.piece.id) ?? 0;
		const after = segLen(k.place.seg) - k.place.offset - len;
		return (k.piece.orient === '+') === ahead ? after : k.place.offset;
	};
	const inside = (a: Kept, b: Kept) =>
		a.place.seg === b.place.seg &&
		a.piece.orient === b.piece.orient &&
		(b.piece.orient === '+' ? b.place.index > a.place.index : b.place.index < a.place.index);
	const steps = (a: Kept, b: Kept) =>
		inside(a, b) ||
		(links.has(`${a.place.seg}>${b.place.seg}`) && beyond(a, true) + beyond(b, false) <= foldBp);

	let onRemoved = 0;
	let folded = 0;
	const touched = new Set<string>();
	const kept: Kept[] = [];
	for (const r of placed) {
		kept.length = 0;
		let removed = false;
		let fold = false;
		for (const piece of r.pieces) {
			const place = places.get(piece.id);
			if (!place) {
				removed = true;
				continue;
			}
			const next: Kept = { piece, place };
			const last = kept[kept.length - 1];
			if (!last || steps(last, next)) {
				kept.push(next);
				continue;
			}
			const small = (k: Kept) => k.piece.end - k.piece.start <= foldBp;
			const before = kept[kept.length - 2];
			if (small(last) && (!before || steps(before, next))) {
				kept[kept.length - 1] = next;
				fold = true;
			} else if (small(next)) fold = true;
			else kept.push(next); // a jump the drawn graph has no link for: count the bases, not a link
		}
		// A read that ends on a segment shorter than the fold never shows which of
		// that segment's links it would have taken, so it cannot vouch for an
		// allele off the reference.
		const tiny = (k: Kept | undefined) => !!k && !onRef.has(k.place.seg) && segLen(k.place.seg) <= foldBp;
		if (kept.length > 1 && tiny(kept[kept.length - 1])) {
			kept.pop();
			fold = true;
		}
		if (kept.length > 1 && tiny(kept[0])) {
			kept.shift();
			fold = true;
		}
		if (removed) onRemoved++;
		if (fold) folded++;
		touched.clear();
		let prev: Kept | null = null;
		for (const k of kept) {
			const s = sumFor(k.place.seg);
			const a = k.place.offset + k.piece.start;
			const b = k.place.offset + k.piece.end;
			const lowQ = r.aln.mapq < LOW_MAPQ;
			s.bp += b - a;
			if (lowQ) s.lowBp += b - a;
			for (let i = Math.floor(a / s.binBp); i < s.bins.length && i * s.binBp < b; i++) {
				const part = Math.min(b, (i + 1) * s.binBp) - Math.max(a, i * s.binBp);
				s.bins[i] += part;
				if (lowQ) s.lowBins[i] += part;
			}
			if (!touched.has(k.place.seg)) {
				touched.add(k.place.seg);
				s.reads++;
				if (lowQ) s.lowReads++;
			}
			if (prev && !inside(prev, k) && steps(prev, k)) bump(prev.place.seg, k.place.seg);
			prev = k;
		}
	}

	const depth = new Map<string, SegDepth>();
	for (const [seg, s] of sums) {
		const len = Math.max(1, gfa.segments.get(seg)?.length ?? 1);
		for (let i = 0; i < s.bins.length; i++) {
			s.bins[i] /= s.binBp;
			s.lowBins[i] /= s.binBp;
		}
		depth.set(seg, {
			mean: s.bp / len,
			bins: s.bins,
			low: s.lowBp / len,
			lowBins: s.lowBins,
			reads: s.reads,
			lowReads: s.lowReads
		});
	}
	return { source: 'reads', placed, unplaced, depth, linkReads, baseline: depthBaseline(gfa, depth, ref), onRemoved, folded };
}

/** The walk depth is measured against: the reference sample's, else the first real one. */
export function referenceWalkOf(gfa: Gfa, referenceSample?: string) {
	return gfa.walks.find((w) => w.sample === referenceSample) ?? gfa.walks.find((w) => w.kind !== 'synthetic') ?? null;
}

/** The sample's typical depth in the window: the depth that half of the bases
 * aligned along the reference walk sit at or below (a median over bins, each
 * weighted by its own depth). A plain median follows whatever most of the window
 * is, so a window that is mostly one homozygous deletion, thinly covered by
 * stray reads, would call that trickle typical; weighting by depth asks instead
 * where the reads are. */
export function depthBaseline(
	gfa: Gfa,
	depth: Map<string, SegDepth>,
	ref: { steps: { id: string }[] } | null
): number {
	const covered: number[] = [];
	let total = 0;
	const seen = new Set<string>();
	for (const step of ref?.steps ?? []) {
		if (seen.has(step.id)) continue;
		seen.add(step.id);
		const d = depth.get(step.id);
		if (!d) continue;
		// Bins of one segment are equally wide, but segments differ: weigh by bp.
		const w = (gfa.segments.get(step.id)?.length ?? d.bins.length) / d.bins.length;
		for (const v of d.bins)
			if (v > 0) {
				covered.push(v, w);
				total += v * w;
			}
	}
	if (total <= 0) return 0;
	const order = Array.from({ length: covered.length / 2 }, (_, i) => i).sort((x, y) => covered[2 * x] - covered[2 * y]);
	let acc = 0;
	for (const i of order) {
		acc += covered[2 * i] * covered[2 * i + 1];
		if (acc >= total / 2) return covered[2 * i];
	}
	return covered[2 * order[order.length - 1]];
}
