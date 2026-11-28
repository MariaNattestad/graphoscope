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
	/** Which of several call sets laid side by side the call is from. */
	set?: number;
	/** The node walk the record gives for each of the two alleles (a vg record's
	 * AT), first and last node of the site included. Null where it gives none. */
	walks?: [{ id: string; orient: Orient }[] | null, { id: string; orient: Orient }[] | null];
	/** Every node the record's own walks name for the reference and the called
	 * alleles (a vg record's AT): the pileup keeps columns for them, so the call
	 * can be drawn on its own nodes where no read lies on them. */
	nodes?: string[];
	/** The record is phased (GT `0|1`): `alleles` are in haplotype order. `ps` is
	 * its phase set, when the record names one. */
	phased?: boolean;
	ps?: string;
	/** Set for a call read from a vg VCF record (placed by its graph coordinates):
	 * the record's own CHROM:POS, its ID, and gRef nesting. */
	vcf?: {
		contig: string;
		pos: number;
		id: string;
		/** The record's REF, spelled with the site's two flanking bases like the alleles. */
		ref: string;
		/** The record's REF column as written, to check against the reference. */
		recRef?: string;
		/** One copy has no allele at the site (GT `.|1`): inside an insertion,
		 * the haplotype that doesn't carry the insertion. Both alleles are then
		 * the one copy's. */
		oneCopy: boolean;
		/** Insertions deep (gRef CH), and the top-level site it hangs off. */
		ch: number | null;
		anchor: { contig: string; start: number; end: number } | null;
		/** The record has a reference position only (a linear caller's VCF): where it
		 * goes on the graph was worked out here, not stated by the caller. */
		byPosition?: boolean;
		/** The assembly sequence a gRef alt contig was cut from, when known: the
		 * haplotype whose bases are the record's REF. */
		source?: string | null;
		/** What the record itself says of each of the two alleles: pangenome
		 * haplotypes that carry it (INFO PH; null for the reference allele or when
		 * not given), and whether the record carries the caller's NOVEL flag. */
		ph?: [number | null, number | null];
		novelFlag?: boolean;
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
		phased?: boolean;
		ps?: string;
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
	const spellText = (a: string) => (padded ? a : lastA + a) + firstB;
	const present = v.gt.filter((i) => i >= 0);
	if (present.length === 0) return null;
	const oneCopy = present.length === 1;
	const pick = oneCopy ? [present[0], present[0]] : [present[0], present[1]];
	if (pick.every((i) => i === 0)) return null;
	// The record's walks are where it says each allele is on the graph. They are
	// used only when they spell exactly the bases REF and ALT list: a record whose
	// text was moved afterwards (left-aligned in a repeat), or whose walks are the
	// same for every allele, is placed by its position instead (null here).
	const walkSeq = (i: number): string | null => {
		const w = g.walks?.[i];
		if (!w || w.length < 2) return null;
		let q = '';
		for (let k = 1; k < w.length - 1; k++) {
			const len = nodeLen(w[k].id);
			if (len == null) return null;
			for (let o = 0; o < len; o++) {
				const b = base(w[k].id, w[k].orient, o);
				if (!b) return null;
				q += b;
			}
		}
		return lastA + q + firstB;
	};
	for (const i of new Set([0, pick[0], pick[1]])) {
		const q = walkSeq(i);
		if (q == null || q !== spellText(seqs[i] ?? v.ref)) return null;
	}
	const spellAllele = (i: number) => spellText(seqs[i] ?? v.ref);
	const nest = g.nest;
	const nodes = new Set<string>();
	for (const i of [0, pick[0], pick[1]]) for (const st of g.walks?.[i] ?? []) nodes.add(st.id);
	return {
		key: `vcf:${v.key}`,
		nodes: [...nodes],
		startNode: g.start.id,
		startOrient: g.start.orient,
		startOffset: aLen - 1,
		endNode: g.end.id,
		endOrient: g.end.orient,
		endOffset: 0,
		alleles: [spellAllele(pick[0]), spellAllele(pick[1])],
		walks: [g.walks?.[pick[0]] ?? null, g.walks?.[pick[1]] ?? null],
		gq: v.gq ?? 0,
		qual: v.qual ?? 0,
		depth: v.dp ?? 0,
		phased: !!v.phased && !oneCopy,
		ps: v.ps,
		vcf: {
			contig: v.contig,
			pos: v.pos,
			id: v.id,
			ref: spellAllele(0),
			recRef: v.ref,
			oneCopy,
			ch: nest ? nest.ch : null,
			anchor:
				nest && nest.rc && nest.rs != null && nest.rd != null
					? { contig: nest.rc, start: nest.rs, end: nest.rd }
					: null
		}
	};
}

/**
 * An off-panel record of vg call (`--off-panel`, INFO `OP`): a change the reads
 * carry inside a node, which no walk of the graph spells. Its two AT walks are
 * the same nodes, so they do not say what the allele is; its ID does say where
 * it is: `op<node>.<offset>.<kind>`, the first REF base at that offset of the
 * walk's first node. The record is placed there, like one that names its own
 * place (vcfExactCall). Null when the ID or the walk can't be read.
 */
export function vcfOffPanelCall(
	v: Parameters<typeof vcfGraphCall>[0],
	base: (node: string, orient: Orient, offset: number) => string | null,
	nodeLen: (node: string) => number | undefined,
	refAt?: (pos0: number) => RefBase | null
): GraphCall | null {
	const m = /^op(\d+)\.(\d+)\./.exec(v.id);
	const walk = v.graph?.walks?.[0];
	if (!m || !walk || walk.length === 0 || walk[0].id !== m[1]) return null;
	const offset = Number(m[2]);
	// The base after REF, along the walk.
	let rest = offset + v.ref.length;
	let end: { node: string; orient: Orient; offset: number } | null = null;
	for (const step of walk) {
		const len = nodeLen(step.id);
		if (len == null) return null;
		if (rest < len) {
			end = { node: step.id, orient: step.orient, offset: rest };
			break;
		}
		rest -= len;
	}
	if (!end) return null;
	const call = vcfExactCall(
		{ ...v, at: { start: { node: walk[0].id, orient: walk[0].orient, offset }, end } },
		base,
		refAt
	);
	const nest = v.graph?.nest;
	if (call?.vcf && nest) {
		call.vcf.ch = nest.ch;
		call.vcf.anchor = nest.rc && nest.rs != null && nest.rd != null ? { contig: nest.rc, start: nest.rs, end: nest.rd } : null;
	}
	return call;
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
 * (and the base before REF, when an allele changes REF's first base)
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
		phased?: boolean;
		ps?: string;
		qual: number | null;
		gq: number | null;
		dp: number | null;
	},
	refAt: (pos0: number) => RefBase | null
): GraphCall | null {
	if (!v.gt) return null;
	const seqs = [v.ref, ...v.alts].map((a) => a.toUpperCase());
	if (seqs.some((a) => !/^[ACGTN]+$/.test(a))) return null;
	const first = v.pos - 1;
	const last = first + v.ref.length;
	// When an allele changes REF's first base (an SNV, an MNP), the site takes in
	// the base before REF too: the change then has a shared base either side, as
	// a graph caller's site has. An indel already starts on a shared base.
	const unanchored = seqs.some((q) => q[0] !== seqs[0][0]);
	const before = unanchored && first > 0 ? refAt(first - 1) : null;
	const a = before ?? refAt(first);
	const b = refAt(last);
	if (!a || !b) return null;
	const lead = before ? before.base : '';
	const present = v.gt.filter((i) => i >= 0);
	if (present.length === 0) return null;
	const oneCopy = present.length === 1;
	const pick = oneCopy ? [present[0], present[0]] : [present[0], present[1]];
	if (pick.every((i) => i === 0)) return null;
	const spell = (s: string) => lead + s + b.base;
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
		phased: !!v.phased && !oneCopy,
		ps: v.ps,
		vcf: { contig: v.contig, pos: v.pos, id: v.id, ref: spell(seqs[0]), recRef: v.ref, oneCopy, ch: null, anchor: null, byPosition: true }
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
		phased?: boolean;
		ps?: string;
		qual: number | null;
		gq: number | null;
		dp: number | null;
		at: { start: { node: string; orient: Orient; offset: number }; end: { node: string; orient: Orient; offset: number } } | null;
		altContig?: { source: string | null; anchor: { contig: string; start: number; end: number } | null } | null;
		panelHaps?: (number | null)[] | null;
		novel?: boolean;
	},
	base: (node: string, orient: Orient, offset: number) => string | null,
	/** The reference base at a 0-based position of the record's contig, when the
	 * record is on the reference walk drawn: it finds the base before REF where
	 * that is on another node. */
	refAt?: (pos0: number) => RefBase | null
): GraphCall | null {
	if (!v.at || !v.gt) return null;
	const seqs = [v.ref, ...v.alts].map((a) => a.toUpperCase());
	if (seqs.some((a) => !/^[ACGTN]+$/.test(a))) return null;
	const { end } = v.at;
	let { start } = v.at;
	const after = base(end.node, end.orient, end.offset);
	if (!after || !base(start.node, start.orient, start.offset)) return null;
	// The base before REF, when the start node has one: see vcfPositionCall.
	const unanchored = seqs.some((q) => q[0] !== seqs[0][0]);
	let lead = unanchored && start.offset > 0 ? (base(start.node, start.orient, start.offset - 1) ?? '') : '';
	if (lead) start = { ...start, offset: start.offset - 1 };
	else if (unanchored && refAt && start.orient === '+' && v.pos >= 2) {
		// REF starts a node: the base before it is the reference's, on the node before.
		const here = refAt(v.pos - 1);
		const prev = refAt(v.pos - 2);
		if (prev && here && here.node === start.node && here.offset === start.offset) {
			lead = prev.base;
			start = { node: prev.node, orient: '+', offset: prev.offset };
		}
	}
	const present = v.gt.filter((i) => i >= 0);
	if (present.length === 0) return null;
	const oneCopy = present.length === 1;
	const pick = oneCopy ? [present[0], present[0]] : [present[0], present[1]];
	if (pick.every((i) => i === 0)) return null;
	const spell = (s: string) => lead + s + after;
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
		phased: !!v.phased && !oneCopy,
		ps: v.ps,
		vcf: {
			contig: v.contig,
			pos: v.pos,
			id: v.id,
			ref: spell(seqs[0]),
			recRef: v.ref,
			oneCopy,
			ch: null,
			anchor: v.altContig?.anchor ?? null,
			source: v.altContig?.source ?? null,
			ph: v.panelHaps ? [pick[0] > 0 ? (v.panelHaps[pick[0] - 1] ?? null) : null, pick[1] > 0 ? (v.panelHaps[pick[1] - 1] ?? null) : null] : undefined,
			novelFlag: v.panelHaps ? !!v.novel : undefined
		}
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
	/** Haplotype walks compared with the alleles: those that cross the site, and
	 * those that go round one end of it and rejoin the reference within a few
	 * nodes. Null when walks aren't loaded. */
	haplotypes: number | null;
	/** Haplotype walks that reach one end of the site and could not be compared
	 * even after widening it: a larger variant in the graph spans it. */
	bypass: number | null;
	/** Some called allele is carried by no haplotype in the graph. Null while
	 * that isn't known. */
	novel: boolean | null;
	/** One line for a tooltip. */
	label: string;
}

/** Reference nodes a site is widened by, each side, to compare walks that go
 * round one of its ends. */
const WIDEN = 4;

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
	// The reference walks, and where each node first occurs on them: a site is
	// widened along these when an allele's path goes round one of its ends.
	const refWalks = walks.filter((w) => w.sample === referenceSample);
	const refAt = new Map<string, { w: WalkLike; i: number }>();
	for (const w of refWalks) w.steps.forEach((s, i) => !refAt.has(s.id) && refAt.set(s.id, { w, i }));
	if (full) {
		occ = new Map();
		const wanted = new Set<string>();
		for (const c of calls)
			if (places.has(c.startNode)) {
				wanted.add(c.startNode);
				wanted.add(c.endNode);
				const a = refAt.get(c.startNode);
				const b = refAt.get(c.endNode);
				if (a) for (let k = 1; k <= WIDEN; k++) if (a.w.steps[a.i - k]) wanted.add(a.w.steps[a.i - k].id);
				if (b) for (let k = 1; k <= WIDEN; k++) if (b.w.steps[b.i + k]) wanted.add(b.w.steps[b.i + k].id);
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
	type End = { node: string; orient: Orient; offset: number };
	/** What every walk spells from `a` to `b` (offsets inclusive, on each end's
	 * own strand), once per time it passes `a`. A walk may cross on either strand. */
	const crossings = (a: End, b: End): { w: number; seq: string }[] => {
		const found: { w: number; seq: string }[] = [];
		if (!full || !occ) return found;
		for (const { w, i } of occ.get(a.node) ?? []) {
			const steps = walks[w].steps;
			let seq: string | null = null;
			if (steps[i].orient === a.orient) {
				for (let j = i; j < steps.length && j < i + 400; j++) {
					if (steps[j].id === b.node && steps[j].orient === b.orient && (j > i || b.offset >= a.offset)) {
						seq = spell(full, steps, i, j, a.offset, b.offset);
						break;
					}
				}
			} else {
				for (let j = i; j >= 0 && j > i - 400; j--) {
					if (steps[j].id === b.node && steps[j].orient !== b.orient && (j < i || b.offset >= a.offset)) {
						// Read the walk backwards: spell j..i on the walk's strand, then flip.
						const lenB = full.segments.get(b.node)?.length ?? 0;
						const lenA = full.segments.get(a.node)?.length ?? 0;
						const s = spell(full, steps, j, i, lenB - 1 - b.offset, lenA - 1 - a.offset);
						seq = s == null ? null : revcomp(s);
						break;
					}
				}
			}
			if (seq != null) found.push({ w, seq });
		}
		return found;
	};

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

		let bypass: number | null = null;
		if (full && occ) {
			haplotypes = 0;
			carriers[0] = 0;
			carriers[1] = 0;
			const start: End = { node: call.startNode, orient: call.startOrient, offset: call.startOffset };
			const end: End = { node: call.endNode, orient: call.endOrient, offset: call.endOffset };
			const compared = new Set<number>();
			for (const { w, seq } of crossings(start, end)) {
				// The reference is not one of the pangenome's haplotypes: it gives the
				// site's bases, and is not counted.
				if (walks[w].sample === referenceSample) {
					if (!refSeq) refSeq = seq;
					compared.add(w);
					continue;
				}
				// A walk that crosses the site twice (round a tandem repeat) counts once.
				if (compared.has(w)) continue;
				compared.add(w);
				haplotypes++;
				if (seq === call.alleles[0]) carriers[0]!++;
				if (seq === call.alleles[1]) carriers[1]!++;
			}
			// Walks that reach one end of the site and go round the other: they carry
			// an allele whose nodes leave the reference outside the site as the record
			// states it (a deletion written from a base inside the node it skips). The
			// site is widened along the reference, the fewest nodes first, and each is
			// compared there with the alleles and the reference bases added either side.
			const touching = new Set<number>();
			for (const n of [call.startNode, call.endNode]) for (const o of occ.get(n) ?? []) touching.add(o.w);
			const a = refAt.get(call.startNode);
			const b = refAt.get(call.endNode);
			const onRef =
				a && b && a.w === b.w && b.i >= a.i && a.w.steps[a.i].orient === call.startOrient && a.w.steps[b.i].orient === call.endOrient;
			if (onRef && [...touching].some((w) => !compared.has(w))) {
				const steps = a.w.steps;
				const site = spell(full, steps, a.i, b.i, call.startOffset, call.endOffset);
				frames: for (let total = 1; site != null && total <= 2 * WIDEN; total++) {
					for (let wl = Math.min(total, WIDEN); wl >= 0; wl--) {
						const wr = total - wl;
						if (wr > WIDEN) continue;
						const la = steps[a.i - wl];
						const rb = steps[b.i + wr];
						if (!la || !rb) continue;
						const lenR = full.segments.get(rb.id)?.length ?? 0;
						const from: End = wl > 0 ? { node: la.id, orient: la.orient, offset: 0 } : start;
						const to: End = wr > 0 ? { node: rb.id, orient: rb.orient, offset: lenR - 1 } : end;
						const wide = spell(full, steps, a.i - wl, b.i + wr, from.offset, to.offset);
						if (wide == null) continue;
						let pre = wl > 0 ? call.startOffset : 0;
						for (let k = a.i - wl; k < a.i; k++) pre += full.segments.get(steps[k].id)?.length ?? 0;
						const prefix = wide.slice(0, pre);
						const suffix = wide.slice(pre + site.length);
						for (const { w, seq } of crossings(from, to)) {
							if (compared.has(w) || !touching.has(w)) continue;
							compared.add(w);
							if (walks[w].sample === referenceSample) continue;
							haplotypes++;
							if (seq === prefix + call.alleles[0] + suffix) carriers[0]!++;
							if (seq === prefix + call.alleles[1] + suffix) carriers[1]!++;
						}
						if (![...touching].some((w) => !compared.has(w))) break frames;
					}
				}
			}
			bypass = 0;
			for (const w of touching) if (!compared.has(w) && walks[w].sample !== referenceSample) bypass++;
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
		// The caller's own word on it comes first (its record's NOVEL flag): the
		// count made here looks only between the site's two ends, and misses a
		// haplotype that spells the same sequence through nodes outside them.
		const novel = call.vcf?.novelFlag ?? (haplotypes == null ? null : nonRef.some((a) => a.carriers === 0));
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
