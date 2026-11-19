// Graph Reference (gRef) coordinates: a position for a base off the linear
// reference.
//
// vg (`vg paths -u`) covers a graph with reference-sense paths under a `gref_`
// sample: the base reference itself (`gref_CHM13#0#chr1`, identical to
// `CHM13#0#chr1`) plus one `_alt` contig per stretch of inserted sequence
// (`gref_CHM13#0#chr1_3_alt`), each a contiguous interval of one haplotype. A
// base inside an insertion then has a coordinate like `chr1_3_alt:1,204`, the
// same one vg's nested VCFs (`vg deconstruct -a`, `vg call -A`) and surjected
// BAMs use. See https://github.com/vgteam/vg/wiki/Graph-Coordinates-(gRef).
//
// Two sources fill the index here, both node-keyed:
//  - a graph's own gRef paths (a GFA exported from a gRef graph): every node they
//    visit, exactly;
//  - vg VCF records on `_alt` contigs, whose `AT` field spells the reference
//    allele's node walk and whose POS places it on the contig: the nodes of every
//    site, exactly, where the hosted graphs carry no gRef paths.
// The segments table (`*.gref-segs.tsv.gz`) says where each `_alt` contig hangs
// off the base reference, which is how a locus finds the contigs to read.
//
// Graph coordinates themselves are vg's: a node and an offset, and a site named
// by its two boundary nodes, `>start>end`.
//
// Pure (no Svelte, no DOM) so it is unit-tested directly.

import type { Gfa, Orient, Step, Walk } from './gfa';

/** Sample prefix vg gives gRef paths. */
export const GREF_PREFIX = 'gref_';

export const isGrefSample = (sample: string) => sample.startsWith(GREF_PREFIX);

/** A gRef contig covering inserted sequence (`chr1_3_alt`), not the base reference. */
export const isAltContig = (contig: string) => /_\d+_alt$/.test(contig);

/** The base contig an `_alt` contig belongs to: `chr1_3_alt` → `chr1`. */
export const altBaseContig = (contig: string) => contig.replace(/_\d+_alt$/, '');

/** Where a node lies on a gRef contig. */
export interface GrefPlace {
	/** Short contig name, as vg call and `vg deconstruct -C` write CHROM. */
	contig: string;
	/** Full path name, e.g. `gref_CHM13#0#chr1_3_alt`, when known. */
	path: string | null;
	/** 0-based position on the contig of the node's first base on the contig's strand. */
	start: number;
	/** The node's orientation along the contig. */
	orient: Orient;
	len: number;
}

/** Where an `_alt` contig hangs off the base reference (a segments-table row). */
export interface GrefSeg {
	/** Haplotype path the contig is an interval of, and the interval. */
	sourcePath: string;
	sourceStart: number;
	sourceEnd: number;
	/** Short contig name, e.g. `chr1_3_alt`. */
	contig: string;
	path: string;
	/** Nesting level: 1 branches straight off the base reference. */
	level: number;
	strand: Orient;
	/** Base reference contig (short) and the 0-based span of the top-level site. */
	refContig: string;
	refStart: number;
	refEnd: number;
	/** The top-level site, `>start>end`. */
	snarl: string;
}

export interface GrefIndex {
	byNode: Map<string, GrefPlace>;
	/** `_alt` contigs known here, by short name. */
	segs: Map<string, GrefSeg>;
}

export const emptyGref = (): GrefIndex => ({ byNode: new Map(), segs: new Map() });

/** Split a gRef path name into sample and contig. W-lines carry them apart; a
 * P-line (or a PanSN name) carries `gref_CHM13#0#chr1_3_alt`, possibly with a
 * vg subpath suffix `[offset]` or `[start-end]`. */
export function grefName(w: Pick<Walk, 'sample' | 'seqId' | 'start' | 'kind'>): {
	sample: string;
	contig: string;
	path: string;
	start: number;
} | null {
	if (!isGrefSample(w.sample)) return null;
	if (w.kind !== 'P' && w.sample !== w.seqId) {
		return { sample: w.sample, contig: w.seqId, path: `${w.sample}#0#${w.seqId}`, start: w.start };
	}
	const m = /^([^#]+)#[^#]*#([^[]+)(?:\[(\d+)(?:-\d+)?\])?$/.exec(w.seqId);
	if (!m) return null;
	return { sample: m[1], contig: m[2], path: `${m[1]}#0#${m[2]}`, start: m[3] ? Number(m[3]) : w.start };
}

/** The graph without its gRef paths, and those paths: they duplicate stretches of
 * the reference and of haplotypes, so they are no extra haplotypes to count. */
export function splitGref(gfa: Gfa): { gfa: Gfa; gref: Walk[] } {
	const gref = gfa.walks.filter((w) => isGrefSample(w.sample));
	if (gref.length === 0) return { gfa, gref };
	return {
		gfa: {
			...gfa,
			walks: gfa.walks.filter((w) => !isGrefSample(w.sample)),
			referenceSamples: gfa.referenceSamples.filter((s) => !isGrefSample(s))
		},
		gref
	};
}

/** Index every node a graph's gRef paths visit. The base reference path is kept
 * too (its coordinates are the reference's own), but an `_alt` contig wins a node
 * both claim, which cannot happen in a well-formed gRef cover. */
export function addGrefWalks(index: GrefIndex, walks: readonly Walk[], nodeLen: (id: string) => number | undefined) {
	for (const w of walks) {
		const name = grefName(w);
		if (!name) continue;
		let cursor = name.start;
		for (const s of w.steps) {
			const len = nodeLen(s.id) ?? 0;
			const had = index.byNode.get(s.id);
			if (!had || (isAltContig(name.contig) && !isAltContig(had.contig)))
				index.byNode.set(s.id, { contig: name.contig, path: name.path, start: cursor, orient: s.orient, len });
			cursor += len;
		}
	}
}

/** Parse a vg node walk: `>1>2<3`. */
export function parseNodeWalk(s: string): Step[] | null {
	const out: Step[] = [];
	const re = /([<>])([^<>]+)/g;
	let m: RegExpExecArray | null;
	let seen = 0;
	while ((m = re.exec(s))) {
		out.push({ id: m[2], orient: m[1] === '>' ? '+' : '-' });
		seen += m[0].length;
	}
	return out.length > 0 && seen === s.length ? out : null;
}

export const fmtStep = (s: Step) => `${s.orient === '+' ? '>' : '<'}${s.id}`;

/** vg's name for the site between two nodes, `>start>end`. */
export const snarlName = (a: Step, b: Step) => `${fmtStep(a)}${fmtStep(b)}`;

/**
 * Index the nodes of one vg VCF record: the reference allele's walk (the first
 * `AT` traversal) lies on the record's CHROM, its interior starting at POS (or one
 * base later, when vg padded the alleles with the base before the site, which it
 * does only when some allele would otherwise be empty). The boundary nodes are
 * indexed too: the start node ends right before the interior, the end node starts
 * right after.
 */
export function addVcfRecord(
	index: GrefIndex,
	rec: { contig: string; pos: number; ref: string; at: Step[] | null },
	nodeLen: (id: string) => number | undefined
): boolean {
	const walk = rec.at;
	if (!walk || walk.length < 2) return false;
	let inner = 0;
	for (let i = 1; i < walk.length - 1; i++) {
		const l = nodeLen(walk[i].id);
		if (l == null) return false;
		inner += l;
	}
	const padded = rec.ref.length === inner + 1;
	if (!padded && rec.ref.length !== inner) return false;
	let cursor = rec.pos - 1 + (padded ? 1 : 0);
	const a = walk[0];
	const aLen = nodeLen(a.id);
	const put = (s: Step, start: number, len: number) => {
		const had = index.byNode.get(s.id);
		if (had && (had.path || had.contig === rec.contig)) return; // a path is exact; keep the first
		if (had && isAltContig(had.contig) && !isAltContig(rec.contig)) return;
		index.byNode.set(s.id, { contig: rec.contig, path: null, start, orient: s.orient, len });
	};
	if (aLen != null && cursor - aLen >= 0) put(a, cursor - aLen, aLen);
	for (let i = 1; i < walk.length - 1; i++) {
		const len = nodeLen(walk[i].id)!;
		put(walk[i], cursor, len);
		cursor += len;
	}
	const b = walk[walk.length - 1];
	const bLen = nodeLen(b.id);
	if (bLen != null) put(b, cursor, bLen);
	return true;
}

/** A base's gRef coordinate: contig and 1-based position. */
export interface GrefPos {
	contig: string;
	path: string | null;
	/** 1-based, as in a VCF or a samtools region. */
	pos: number;
	/** Whether the node runs along the contig's strand. */
	forward: boolean;
}

/** The gRef coordinate of base `offset` (0-based, on the node's forward strand). */
export function grefPosition(index: GrefIndex, node: string, offset: number): GrefPos | null {
	const p = index.byNode.get(node);
	if (!p) return null;
	const o = Math.max(0, Math.min(p.len - 1, offset));
	const at = p.orient === '+' ? p.start + o : p.start + (p.len - 1 - o);
	return { contig: p.contig, path: p.path, pos: at + 1, forward: p.orient === '+' };
}

/** The gRef span (1-based, inclusive) a run of original nodes covers, when they
 * all lie on one contig; null otherwise. */
export function grefSpan(index: GrefIndex, nodes: readonly string[]): { contig: string; start: number; end: number } | null {
	let contig: string | null = null;
	let lo = Infinity;
	let hi = -Infinity;
	for (const n of nodes) {
		const p = index.byNode.get(n);
		if (!p) return null;
		if (contig != null && p.contig !== contig) return null;
		contig = p.contig;
		lo = Math.min(lo, p.start + 1);
		hi = Math.max(hi, p.start + p.len);
	}
	return contig == null ? null : { contig, start: lo, end: hi };
}

export const fmtGref = (contig: string, start: number, end?: number) =>
	`${contig}:${start.toLocaleString()}${end != null && end !== start ? `–${end.toLocaleString()}` : ''}`;

const shortContig = (path: string) => path.split('#').pop() ?? path;

/** Parse a gRef segments table (`vg paths --gref-segs`). */
export function parseGrefSegs(text: string, onlyRefContig?: string): GrefSeg[] {
	const out: GrefSeg[] = [];
	for (const line of text.split('\n')) {
		if (!line || line[0] === '#') continue;
		const f = line.split('\t');
		if (f.length < 10) continue;
		const refContig = shortContig(f[6]);
		if (onlyRefContig && refContig !== onlyRefContig) continue;
		out.push({
			sourcePath: f[0],
			sourceStart: Number(f[1]),
			sourceEnd: Number(f[2]),
			contig: shortContig(f[3]),
			path: f[3],
			level: Number(f[4]),
			strand: f[5] === '-' ? '-' : '+',
			refContig,
			refStart: Number(f[7]),
			refEnd: Number(f[8]),
			snarl: f[9]
		});
	}
	return out;
}

/** The `_alt` contigs hanging off `contig:start-end` (0-based, half-open), nearest
 * the base reference first, as many as fit in `maxBp` of contig sequence. */
export function segsInWindow(
	segs: readonly GrefSeg[],
	contig: string,
	start: number,
	end: number,
	maxBp = Infinity
): { segs: GrefSeg[]; dropped: number } {
	const hit = segs
		.filter((s) => s.refContig === contig && s.refEnd >= start && s.refStart <= end)
		.sort((a, b) => a.level - b.level || b.sourceEnd - b.sourceStart - (a.sourceEnd - a.sourceStart));
	const kept: GrefSeg[] = [];
	let bp = 0;
	for (const s of hit) {
		const len = s.sourceEnd - s.sourceStart;
		if (bp + len > maxBp) continue;
		bp += len;
		kept.push(s);
	}
	return { segs: kept, dropped: hit.length - kept.length };
}

/**
 * Fill in the nodes between two VCF records on one contig: vg reports only sites
 * with variation, so a run of invariant nodes between them has no record. Where
 * consecutive indexed nodes on a contig leave a gap, the graph is searched for a
 * walk between them whose length is exactly the gap; when there is one and only
 * one, its nodes take the positions it gives them. Gaps over `maxGap` bp, or that
 * need more than `maxSteps` nodes, are left.
 */
export function fillGrefGaps(
	index: GrefIndex,
	next: (s: Step) => readonly Step[],
	nodeLen: (id: string) => number | undefined,
	maxGap = 20_000,
	maxSteps = 64
): number {
	const byContig = new Map<string, [string, GrefPlace][]>();
	for (const e of index.byNode) {
		if (e[1].path) continue; // a gRef path already places every node it visits
		let arr = byContig.get(e[1].contig);
		if (!arr) byContig.set(e[1].contig, (arr = []));
		arr.push(e);
	}
	let filled = 0;
	for (const [contig, arr] of byContig) {
		arr.sort((a, b) => a[1].start - b[1].start);
		for (let k = 0; k + 1 < arr.length; k++) {
			const [aId, a] = arr[k];
			const [bId, b] = arr[k + 1];
			const gap = b.start - (a.start + a.len);
			if (gap <= 0 || gap > maxGap) continue;
			const found: Step[][] = [];
			const path: Step[] = [];
			// States (node, strand, bp so far) known to reach no end: a tangle (a
			// tandem repeat) has exponentially many walks but few states.
			const dead = new Set<string>();
			let budget = 50_000;
			let truncated = false;
			/** Whether every walk on from this state was looked at. */
			const dfs = (from: Step, bp: number): boolean => {
				const key = `${from.id}${from.orient}${bp}`;
				if (dead.has(key)) return true;
				if (--budget < 0 || path.length >= maxSteps) {
					truncated = true;
					return false;
				}
				const before = found.length;
				let complete = true;
				for (const s of next(from)) {
					if (found.length > 1) return false;
					if (s.id === bId && s.orient === b.orient) {
						if (bp === gap) found.push([...path]);
						continue;
					}
					if (index.byNode.has(s.id)) continue;
					const l = nodeLen(s.id);
					if (l == null || bp + l > gap) continue;
					path.push(s);
					if (!dfs(s, bp + l)) complete = false;
					path.pop();
				}
				if (complete && found.length === before) dead.add(key);
				return complete;
			};
			dfs({ id: aId, orient: a.orient }, 0);
			// A second walk may lie past the search's limits: not provably unique.
			if (truncated) continue;
			if (found.length !== 1) continue;
			let cursor = a.start + a.len;
			for (const s of found[0]) {
				const len = nodeLen(s.id)!;
				index.byNode.set(s.id, { contig, path: null, start: cursor, orient: s.orient, len });
				cursor += len;
				filled++;
			}
		}
	}
	return filled;
}

/** Oriented successors of a step, from a graph's links. */
export function linkSuccessors(links: readonly { from: string; fromOrient: Orient; to: string; toOrient: Orient }[]) {
	const flip = (o: Orient): Orient => (o === '+' ? '-' : '+');
	const out = new Map<string, Step[]>();
	const add = (id: string, o: Orient, s: Step) => {
		const k = `${id}${o}`;
		let arr = out.get(k);
		if (!arr) out.set(k, (arr = []));
		arr.push(s);
	};
	for (const l of links) {
		add(l.from, l.fromOrient, { id: l.to, orient: l.toOrient });
		add(l.to, flip(l.toOrient), { id: l.from, orient: flip(l.fromOrient) });
	}
	return (s: Step): readonly Step[] => out.get(`${s.id}${s.orient}`) ?? [];
}
