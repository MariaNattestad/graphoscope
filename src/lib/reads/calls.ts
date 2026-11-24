// Variant calls on the graph. A graph caller's VCF is the format to use (vg's
// ID and AT, or a position on the reference: vcfGraphCall, vcfPositionCall). A
// table of calls by node and offset (`*.calls.tsv`, written by our prototype
// variant caller; `calls2vcf` in crates/tracks rewrites one as a VCF) is still
// read: one site per line, from a base on one node to a base on another (both on
// the path the caller used as its backbone), with the sample's two alleles
// spelled out over that whole stretch.
//
//   #start_node start_strand start_offset end_node end_strand end_offset
//    allele1 allele2 GQ QUAL DP
//
// Offsets are 0-based on the strand given, the end base is included, and `*` is
// an empty allele.
//
// Pure (no Svelte, no DOM) so it is unit-tested directly.

import type { Gfa, Orient } from '../gfa';
import { buildNodePlaces, revcomp } from './model';

export interface GraphCall {
	/** Stable key: the start position. */
	key: string;
	startNode: string;
	startOrient: Orient;
	startOffset: number;
	endNode: string;
	endOrient: Orient;
	endOffset: number;
	/** The sample's two alleles over the whole site (may be equal). */
	alleles: [string, string];
	gq: number;
	qual: number;
	depth: number;
	/** Set for a call read from a vg VCF record (placed by its graph coordinates):
	 * the record's own CHROM:POS, its ID, and gRef nesting. */
	vcf?: {
		contig: string;
		pos: number;
		id: string;
		/** The record's REF, spelled with the site's two flanking bases like the alleles. */
		ref: string;
		/** One copy has no allele at the site (GT `.|1`): inside an insertion,
		 * the haplotype that doesn't carry the insertion. Both alleles are then
		 * the one copy's. */
		oneCopy: boolean;
		/** Insertions deep (gRef CH), and the top-level site it hangs off. */
		ch: number | null;
		anchor: { contig: string; start: number; end: number } | null;
	};
}

export function parseCalls(text: string): GraphCall[] {
	const calls: GraphCall[] = [];
	for (const line of text.split('\n')) {
		if (!line || line[0] === '#') continue;
		const f = line.split('\t');
		if (f.length < 8) continue;
		const allele = (s: string) => (s === '*' ? '' : s.toUpperCase());
		calls.push({
			key: `${f[0]}${f[1]}${f[2]}`,
			startNode: f[0],
			startOrient: f[1] === '-' ? '-' : '+',
			startOffset: Number(f[2]),
			endNode: f[3],
			endOrient: f[4] === '-' ? '-' : '+',
			endOffset: Number(f[5]),
			alleles: [allele(f[6]), allele(f[7])],
			gq: Number(f[8] ?? 0),
			qual: Number(f[9] ?? 0),
			depth: Number(f[10] ?? 0)
		});
	}
	return calls;
}

/**
 * A vg VCF record as a call on the graph, placed by its boundary nodes rather than
 * its CHROM:POS. The site runs from the last base of the start node to the first
 * base of the end node, so every allele is spelled with those two flanking bases
 * (vg leaves them out, but pads with the first when an allele would be empty).
 * `base` reads one base of an original node on the given strand; null when the
 * record has no graph coordinates, the sample carries no allele, or the boundary
 * nodes aren't in the graph.
 */
export function vcfGraphCall(
	v: {
		key: string;
		contig: string;
		pos: number;
		id: string;
		ref: string;
		alts: string[];
		gt: number[] | null;
		qual: number | null;
		gq: number | null;
		dp: number | null;
		graph: {
			start: { id: string; orient: Orient };
			end: { id: string; orient: Orient };
			walks: ({ id: string; orient: Orient }[] | null)[] | null;
			nest: { ch: number; rc: string | null; rs: number | null; rd: number | null } | null;
		} | null;
	},
	base: (node: string, orient: Orient, offset: number) => string | null,
	nodeLen: (node: string) => number | undefined
): GraphCall | null {
	const g = v.graph;
	if (!g || !v.gt) return null;
	const aLen = nodeLen(g.start.id);
	if (aLen == null || nodeLen(g.end.id) == null) return null;
	const lastA = base(g.start.id, g.start.orient, aLen - 1);
	const firstB = base(g.end.id, g.end.orient, 0);
	if (!lastA || !firstB) return null;
	const seqs = [v.ref, ...v.alts.map((a) => a.toUpperCase())];
	if (seqs.some((a) => /[<\[\]*.]/.test(a))) return null;
	// Padded: REF is one base longer than the interior of its node walk, or
	// (without AT) every allele starts with the start node's last base and
	// they differ in length.
	let padded: boolean;
	const refWalk = g.walks?.[0];
	let inner: number | null = null;
	if (refWalk && refWalk.length >= 2) {
		inner = 0;
		for (let i = 1; i < refWalk.length - 1; i++) {
			const l = nodeLen(refWalk[i].id);
			if (l == null) {
				inner = null;
				break;
			}
			inner += l;
		}
	}
	if (inner != null) padded = v.ref.length === inner + 1;
	else padded = new Set(seqs.map((a) => a.length)).size > 1 && seqs.every((a) => a[0] === lastA);
	const spellAllele = (a: string) => (padded ? a : lastA + a) + firstB;
	const present = v.gt.filter((i) => i >= 0);
	if (present.length === 0) return null;
	const oneCopy = present.length === 1;
	const pick = oneCopy ? [present[0], present[0]] : [present[0], present[1]];
	if (pick.every((i) => i === 0)) return null;
	const nest = g.nest;
	return {
		key: `vcf:${v.key}`,
		startNode: g.start.id,
		startOrient: g.start.orient,
		startOffset: aLen - 1,
		endNode: g.end.id,
		endOrient: g.end.orient,
		endOffset: 0,
		alleles: [spellAllele(seqs[pick[0]] ?? v.ref), spellAllele(seqs[pick[1]] ?? v.ref)],
		gq: v.gq ?? 0,
		qual: v.qual ?? 0,
		depth: v.dp ?? 0,
		vcf: {
			contig: v.contig,
			pos: v.pos,
			id: v.id,
			ref: spellAllele(v.ref),
			oneCopy,
			ch: nest ? nest.ch : null,
			anchor:
				nest && nest.rc && nest.rs != null && nest.rd != null
					? { contig: nest.rc, start: nest.rs, end: nest.rd }
					: null
		}
	};
}

/** A reference base's place on the graph: an original node, and the offset of
 * the base on its forward strand. */
export interface RefBase {
	node: string;
	offset: number;
	base: string;
}

/**
 * A graph caller's VCF record that carries no graph coordinates (no ID or AT: a
 * change inside a node, or an indel written as an ordinary VCF record), placed
 * by its CHROM:POS on the reference walk. The site runs over REF and one more
 * base, so an insertion after the last REF base is still between two bases of
 * the site, as a graph site spells it. `refAt` gives the reference base at a
 * 0-based position; null when any base of the site is not on the reference
 * walk drawn, or the sample carries no allele.
 */
export function vcfPositionCall(
	v: {
		key: string;
		contig: string;
		pos: number;
		id: string;
		ref: string;
		alts: string[];
		gt: number[] | null;
		qual: number | null;
		gq: number | null;
		dp: number | null;
	},
	refAt: (pos0: number) => RefBase | null
): GraphCall | null {
	if (!v.gt) return null;
	const seqs = [v.ref, ...v.alts].map((a) => a.toUpperCase());
	if (seqs.some((a) => !/^[ACGTN]+$/.test(a))) return null;
	const start = v.pos - 1;
	const last = start + v.ref.length;
	const a = refAt(start);
	const b = refAt(last);
	if (!a || !b) return null;
	const present = v.gt.filter((i) => i >= 0);
	if (present.length === 0) return null;
	const oneCopy = present.length === 1;
	const pick = oneCopy ? [present[0], present[0]] : [present[0], present[1]];
	if (pick.every((i) => i === 0)) return null;
	const spell = (s: string) => s + b.base;
	return {
		key: `vcf:${v.key}`,
		startNode: a.node,
		startOrient: '+',
		startOffset: a.offset,
		endNode: b.node,
		endOrient: '+',
		endOffset: b.offset,
		alleles: [spell(seqs[pick[0]] ?? v.ref), spell(seqs[pick[1]] ?? v.ref)],
		gq: v.gq ?? 0,
		qual: v.qual ?? 0,
		depth: v.dp ?? 0,
		vcf: { contig: v.contig, pos: v.pos, id: v.id, ref: spell(seqs[0]), oneCopy, ch: null, anchor: null }
	};
}

/**
 * A record that names its own place in the graph (pgcall's INFO/GRAPH): the first
 * REF base and the base after REF, each as node, strand and offset. The site runs
 * over REF and that one more base, like a record placed by position, but needs no
 * reference walk, so it also places records on gRef alt contigs, inside
 * insertions, and new variants inside a node. Null when the sample carries no
 * allele or the base after REF is not in the graph drawn.
 */
export function vcfExactCall(
	v: {
		key: string;
		contig: string;
		pos: number;
		id: string;
		ref: string;
		alts: string[];
		gt: number[] | null;
		qual: number | null;
		gq: number | null;
		dp: number | null;
		at: { start: { node: string; orient: Orient; offset: number }; end: { node: string; orient: Orient; offset: number } } | null;
	},
	base: (node: string, orient: Orient, offset: number) => string | null
): GraphCall | null {
	if (!v.at || !v.gt) return null;
	const seqs = [v.ref, ...v.alts].map((a) => a.toUpperCase());
	if (seqs.some((a) => !/^[ACGTN]+$/.test(a))) return null;
	const { start, end } = v.at;
	const after = base(end.node, end.orient, end.offset);
	if (!after || !base(start.node, start.orient, start.offset)) return null;
	const present = v.gt.filter((i) => i >= 0);
	if (present.length === 0) return null;
	const oneCopy = present.length === 1;
	const pick = oneCopy ? [present[0], present[0]] : [present[0], present[1]];
	if (pick.every((i) => i === 0)) return null;
	const spell = (s: string) => s + after;
	return {
		key: `vcf:${v.key}`,
		startNode: start.node,
		startOrient: start.orient,
		startOffset: start.offset,
		endNode: end.node,
		endOrient: end.orient,
		endOffset: end.offset,
		alleles: [spell(seqs[pick[0]] ?? v.ref), spell(seqs[pick[1]] ?? v.ref)],
		gq: v.gq ?? 0,
		qual: v.qual ?? 0,
		depth: v.dp ?? 0,
		vcf: { contig: v.contig, pos: v.pos, id: v.id, ref: spell(seqs[0]), oneCopy, ch: null, anchor: null }
	};
}

/** What one allele does to the reference sequence of its site, with the bases
 * they share at either end trimmed away. */
export interface AlleleChange {
	kind: 'ref' | 'snv' | 'mnv' | 'ins' | 'del' | 'complex';
	/** Reference bases replaced, and what replaces them. */
	ref: string;
	alt: string;
	/** Offset of the change from the site's first base. */
	offset: number;
	/** Short description, e.g. "A>G", "+3 bp", "−12 bp". */
	label: string;
}

export function describeAllele(refSeq: string, allele: string): AlleleChange {
	if (allele === refSeq) return { kind: 'ref', ref: '', alt: '', offset: 0, label: 'reference' };
	let pre = 0;
	const max = Math.min(refSeq.length, allele.length);
	while (pre < max && refSeq[pre] === allele[pre]) pre++;
	let suf = 0;
	while (suf < max - pre && refSeq[refSeq.length - 1 - suf] === allele[allele.length - 1 - suf]) suf++;
	const ref = refSeq.slice(pre, refSeq.length - suf);
	const alt = allele.slice(pre, allele.length - suf);
	const short = (s: string) => (s.length > 12 ? `${s.slice(0, 5)}…${s.slice(-4)}` : s);
	if (ref.length === 1 && alt.length === 1) return { kind: 'snv', ref, alt, offset: pre, label: `${ref}>${alt}` };
	if (ref.length === 0) return { kind: 'ins', ref, alt, offset: pre, label: `+${alt.length} bp ${short(alt)}` };
	if (alt.length === 0) return { kind: 'del', ref, alt, offset: pre, label: `−${ref.length} bp ${short(ref)}` };
	if (ref.length === alt.length)
		return { kind: 'mnv', ref, alt, offset: pre, label: `${short(ref)}>${short(alt)}` };
	return {
		kind: 'complex',
		ref,
		alt,
		offset: pre,
		label: `${short(ref)}>${short(alt)} (${alt.length - ref.length > 0 ? '+' : '−'}${Math.abs(alt.length - ref.length)} bp)`
	};
}

/** One allele of a called site, set against the graph. */
export interface CalledAllele {
	seq: string;
	change: AlleleChange;
	/** Haplotype walks of the graph that spell exactly this allele across the
	 * site; null when the graph's walks aren't loaded. */
	carriers: number | null;
}

export interface SiteCall {
	call: GraphCall;
	/** Displayed segment the site starts on, and where on it. */
	seg: string;
	segOffset: number;
	/** Displayed segment the site ends on, and its last base there; null when
	 * that node is not drawn. */
	endSeg: string | null;
	endSegOffset: number;
	/** Reference coordinates (0-based, half-open) of the site, when the start
	 * node is on the reference walk. */
	refStart: number | null;
	refEnd: number | null;
	/** Reference sequence of the site; '' when it can't be read off this graph. */
	refSeq: string;
	alleles: [CalledAllele, CalledAllele];
	/** Non-reference on both chromosomes. */
	hom: boolean;
	/** Haplotype walks that cross the whole site; null when walks aren't loaded. */
	haplotypes: number | null;
	/** Haplotype walks that reach the site's last node without passing its first:
	 * they carry a larger variant that spans the site's start. */
	bypass: number | null;
	/** Some called allele is carried by no haplotype in the graph. Null while
	 * that isn't known. */
	novel: boolean | null;
	/** One line for a tooltip. */
	label: string;
}

interface WalkLike {
	steps: { id: string; orient: Orient }[];
	kind?: string;
	sample: string;
}

/** Sequence spelled along `steps[i..j]`, from `startOffset` on the first step
 * through `endOffset` (inclusive) on the last, each on the step's own strand. */
function spell(gfa: Gfa, steps: { id: string; orient: Orient }[], i: number, j: number, startOffset: number, endOffset: number): string | null {
	let out = '';
	for (let k = i; k <= j; k++) {
		const seg = gfa.segments.get(steps[k].id);
		if (!seg || !seg.seq) return null;
		const s = steps[k].orient === '+' ? seg.seq.toUpperCase() : revcomp(seg.seq.toUpperCase());
		out += s.slice(k === i ? startOffset : 0, k === j ? endOffset + 1 : undefined);
		if (out.length > 100000) return null;
	}
	return out;
}

/**
 * Set every call that lies on this graph against it.
 *
 * `shown` is the graph on screen (it places the call and gives its reference
 * coordinates); `full` is the unsimplified graph with every haplotype walk, when
 * loaded. With it, each called allele is compared with what every haplotype
 * spells between the site's two ends: an allele some haplotype spells is already
 * in the pangenome, and one that none spells is new to it.
 */
export function placeCalls(
	calls: readonly GraphCall[],
	shown: Gfa,
	full: Gfa | null,
	referenceSample?: string
): SiteCall[] {
	const places = buildNodePlaces(shown);
	// Reference coordinate of every displayed reference segment's first base.
	const refWalk = shown.walks.find((w) => w.sample === referenceSample) ?? shown.walks[0];
	const refStartOf = new Map<string, number>();
	if (refWalk) {
		let cursor = refWalk.start;
		for (const st of refWalk.steps) {
			if (!refStartOf.has(st.id)) refStartOf.set(st.id, cursor);
			cursor += shown.segments.get(st.id)?.length ?? 0;
		}
	}

	// Full graph: where each node occurs in each walk.
	let occ: Map<string, { w: number; i: number }[]> | null = null;
	const walks: WalkLike[] = full ? (full.walks as WalkLike[]).filter((w) => w.kind !== 'synthetic') : [];
	if (full) {
		occ = new Map();
		const wanted = new Set<string>();
		for (const c of calls)
			if (places.has(c.startNode)) {
				wanted.add(c.startNode);
				wanted.add(c.endNode);
			}
		walks.forEach((w, wi) => {
			w.steps.forEach((s, i) => {
				if (!wanted.has(s.id)) return;
				let arr = occ!.get(s.id);
				if (!arr) occ!.set(s.id, (arr = []));
				arr.push({ w: wi, i });
			});
		});
	}

	const out: SiteCall[] = [];
	for (const call of calls) {
		const place = places.get(call.startNode);
		if (!place) continue;
		const segLen = shown.segments.get(place.seg)?.length ?? 0;
		const startLen = (shown.segments.get(place.seg)?.memberLengths ?? [segLen])[place.index] ?? segLen;
		const segOffset =
			place.offset + (call.startOrient === '+' ? call.startOffset : Math.max(0, startLen - 1 - call.startOffset));
		const segRef = refStartOf.get(place.seg);
		const endPlace = places.get(call.endNode);
		const endSegLen = endPlace ? (shown.segments.get(endPlace.seg)?.length ?? 0) : 0;
		const endLen = endPlace
			? ((shown.segments.get(endPlace.seg)?.memberLengths ?? [endSegLen])[endPlace.index] ?? endSegLen)
			: 0;
		const endSegOffset = endPlace
			? endPlace.offset + (call.endOrient === '+' ? call.endOffset : Math.max(0, endLen - 1 - call.endOffset))
			: 0;
		let refSeq = '';
		let haplotypes: number | null = null;
		const carriers: [number | null, number | null] = [null, null];

		if (full && occ) {
			haplotypes = 0;
			carriers[0] = 0;
			carriers[1] = 0;
			for (const { w, i } of occ.get(call.startNode) ?? []) {
				const steps = walks[w].steps;
				// The walk may cross the site on either strand.
				const fwd = steps[i].orient === call.startOrient;
				let seq: string | null = null;
				if (fwd) {
					for (let j = i; j < steps.length && j < i + 400; j++) {
						if (steps[j].id === call.endNode && steps[j].orient === call.endOrient && (j > i || call.endOffset >= call.startOffset)) {
							seq = spell(full, steps, i, j, call.startOffset, call.endOffset);
							break;
						}
					}
				} else {
					for (let j = i; j >= 0 && j > i - 400; j--) {
						if (steps[j].id === call.endNode && steps[j].orient !== call.endOrient) {
							// Read the walk backwards: spell j..i on the walk's strand, then flip.
							const lenEnd = full.segments.get(call.endNode)?.length ?? 0;
							const lenStart = full.segments.get(call.startNode)?.length ?? 0;
							const s = spell(full, steps, j, i, lenEnd - 1 - call.endOffset, lenStart - 1 - call.startOffset);
							seq = s == null ? null : revcomp(s);
							break;
						}
					}
				}
				if (seq == null) continue;
				haplotypes++;
				if (walks[w].sample === referenceSample && !refSeq) refSeq = seq;
				if (seq === call.alleles[0]) carriers[0]!++;
				if (seq === call.alleles[1]) carriers[1]!++;
			}
		}
		let bypass: number | null = null;
		if (full && occ && call.endNode !== call.startNode) {
			const through = new Set((occ.get(call.startNode) ?? []).map((o) => o.w));
			const atEnd = new Set((occ.get(call.endNode) ?? []).map((o) => o.w));
			bypass = 0;
			for (const w of atEnd) if (!through.has(w)) bypass++;
		}
		// No haplotype crosses the whole site (it runs past the window): unknown,
		// not new.
		if (haplotypes === 0) {
			haplotypes = null;
			carriers[0] = null;
			carriers[1] = null;
		}
		// A vg record names its own reference allele (on a gRef contig, the
		// insertion's), which no reference walk crosses.
		if (!refSeq && call.vcf) refSeq = call.vcf.ref;
		if (!refSeq && refWalk) {
			// Without the full graph: the site lies on the reference walk of the graph
			// on screen, whose merged segments still hold the reference sequence.
			const endPlace = places.get(call.endNode);
			if (endPlace) {
				const i = refWalk.steps.findIndex((s) => s.id === place.seg);
				const j = refWalk.steps.findIndex((s, k) => k >= i && s.id === endPlace.seg);
				if (i >= 0 && j >= i && refWalk.steps[i].orient === '+' && call.startOrient === '+' && call.endOrient === '+') {
					const s = spell(shown, refWalk.steps, i, j, segOffset, endPlace.offset + call.endOffset);
					if (s != null) refSeq = s;
				}
			}
		}

		const alleles = call.alleles.map((seq, k) => ({
			seq,
			change: refSeq ? describeAllele(refSeq, seq) : ({ kind: 'complex', ref: '', alt: seq, offset: 0, label: 'allele' } as AlleleChange),
			carriers: carriers[k]
		})) as [CalledAllele, CalledAllele];
		const nonRef = alleles.filter((a) => a.change.kind !== 'ref');
		const hom = nonRef.length === 2 && !call.vcf?.oneCopy;
		const novel = haplotypes == null ? null : nonRef.some((a) => a.carriers === 0);
		const names = [...new Set(nonRef.map((a) => a.change.label))];
		const zyg = call.vcf?.oneCopy ? 'one copy' : !hom ? 'het' : alleles[0].seq === alleles[1].seq ? 'hom' : 'two alt alleles';
		const where =
			novel == null ? '' : novel ? ' · not in the pangenome' : ' · in the pangenome';
		out.push({
			call,
			seg: place.seg,
			segOffset,
			endSeg: endPlace?.seg ?? null,
			endSegOffset,
			refStart: segRef == null ? null : segRef + segOffset,
			refEnd: segRef == null || !refSeq ? null : segRef + segOffset + refSeq.length,
			refSeq,
			alleles,
			hom,
			haplotypes,
			bypass,
			novel,
			label: `${names.join(' / ') || 'call'} · ${zyg}${where} · GQ ${call.gq}`
		});
	}
	return out;
}

/**
 * Where a VCF would put the call: the 1-based reference position of the first
 * base an allele changes, or for a pure insertion or deletion the base before
 * it. The site itself starts earlier: it is padded with bases every allele
 * shares. Null when the site is not on the reference.
 */
export function callPosition(site: SiteCall): number | null {
	if (site.refStart == null) return null;
	const changes = site.alleles.map((a) => a.change).filter((c) => c.kind !== 'ref');
	if (changes.length === 0) return site.refStart + 1;
	const c = changes.reduce((a, b) => (b.offset < a.offset ? b : a));
	const indel = c.kind === 'ins' || c.kind === 'del';
	return site.refStart + c.offset + (indel && c.offset > 0 ? 0 : 1);
}
