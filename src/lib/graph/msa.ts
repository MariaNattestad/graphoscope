// Build the MSA view's grid for a window of a pangenome graph: the reference
// plus the haplotypes crossing that window, laid out base by base along the
// reference axis. This is the data model behind the MSA view and the read pileup (reads/PileupPanel.svelte).
// The window is either a fixed stretch of reference (what the graph has in view)
// or centered on a clicked node.
//
// NO ALIGNMENT IS COMPUTED HERE. The name "MSA" is borrowed from multiple sequence
// alignment because the picture looks like one, but nothing is aligned: the graph
// already says which bases correspond. The grid is *node-block* based, the same
// idea the 1D pangenome tools use: a graph node is a run of shared sequence, so
// every path that visits it shares those bases by construction. Each node becomes
// a block of `bpLen` columns; a row (path) either fills a block with that node's
// bases or shows a gap. Divergent alleles between the same two anchors sit in
// adjacent blocks and the rows "trade off" between them, which reads cleanly and
// is exact for the sequence the graph actually stores.
//
// Kept as a pure module (no Svelte, no DOM) so it can be unit-tested directly.
import type { Gfa } from '../gfa';

export type Orient = '+' | '-';

export interface MsaBlock {
	/** Displayed segment id this block draws. */
	segId: string;
	/** Short local name within this window: R1,R2,… along the reference (left to
	 * right), A1,A2,… for the alt nodes. Stable for the life of the window; shared
	 * with the graph view so the same node reads the same in both. */
	simpleName: string;
	/** Node length in bp = number of base columns in the block. */
	bpLen: number;
	/** Cumulative bp offset of the block's left edge from the window's left. */
	colStart: number;
	/** On the reference/backbone walk (vs. an alt/insertion node). */
	isBackbone: boolean;
	/** The node of the simplified graph on screen that holds this one, when
	 * `groupOf` was given: consecutive blocks of one group are one drawn node. */
	group?: string;
	/** The clicked node — highlighted across every row. */
	isSelected: boolean;
	/** Reference coordinate at the block's left edge (backbone blocks only). */
	refStart?: number;
	/** The block's columns read the node's reverse strand: most walks through
	 * it (the reference, for a backbone node) cross it on `-`. */
	reversed?: boolean;
	contig?: string;
}

export interface MsaRow {
	/** Stable id (walk name); reference row is `#ref`. */
	key: string;
	label: string;
	sample: string;
	isReference: boolean;
	/** Identical rows are collapsed; this many walks share this trace. */
	multiplicity: number;
	/** Every walk in the row, by key (`key` is the first). */
	members: string[];
	/** At least one walk in this (deduped) row passes through the selected node. Rows
	 * through the selected node are ordered first (just under the reference); the rest
	 * of the window's walks follow. */
	throughSelected: boolean;
	/** The path visits a shared backbone node in the opposite orientation — an
	 * inversion relative to the reference axis. Flagged, not re-laid-out. */
	hasInversion: boolean;
	/** One entry per block (same order and length as `blocks`):
	 *   - `null`   — a gap: the path does not visit this node.
	 *   - `''`     — the path visits the node but its sequence is unknown (rGFA `*`).
	 *   - a string of length `bpLen` — the oriented bases (revcomp'd on `-`). */
	cells: (string | null)[];
}

export interface MsaGrid {
	blocks: MsaBlock[];
	rows: MsaRow[];
	/** Displayed segment id → its short local name (R1/A1/…) within this window. */
	nameBySeg: Map<string, string>;
	/** Total bp across all blocks (the horizontal extent, in base columns). */
	totalBp: number;
	/** The highlighted node, or null for a plain window with nothing selected. */
	selectedSegId: string | null;
	/** Whether the selected node sits on the reference backbone. */
	selectedOnBackbone: boolean;
	contig: string | null;
	/** Reference-coordinate span the window covers (backbone-derived). */
	window: { start: number; end: number } | null;
	/** Rows dropped by the row cap. */
	truncatedRows: number;
	/** The bp window was clamped by the column cap. */
	truncatedWindow: boolean;
	/** At least one block carries real sequence (vs. length-only rGFA nodes). */
	hasSequence: boolean;
	/** Non-fatal explanation when the grid is empty or degraded. */
	note?: string;
}

export interface BuildOptions {
	referenceSample?: string;
	/** Node to center on and highlight. Optional when `window` is given. */
	selectedSegId?: string | null;
	/** Half-window on the reference axis, in bp (columns each side of center).
	 * Ignored when `window` is given. */
	windowBp: number;
	/** Show exactly this reference-coordinate window (e.g. the part of the
	 * reference in view), instead of a window centered on the selected node. */
	window?: { start: number; end: number };
	/** Hard caps (clamped, with truncation flags set). */
	maxColumns?: number;
	maxRows?: number;
	/** Max alt nodes recorded per inter-anchor gap, to bound pathological loci. */
	maxAltsPerGap?: number;
	/** Alt nodes that are shown whatever the cap: the ones reads lie on. */
	keepSegs?: ReadonlySet<string>;
	/** The node drawn on screen that stands for a node of this graph (a merged or
	 * folded one holds several), or null for a node the drawing leaves out. The
	 * alt nodes of one drawn node are then kept side by side, in the place of the
	 * first of them, and every block is tagged with its `group`. */
	groupOf?: (segId: string) => string | null | undefined;
}

/**
 * Keep the alt nodes that one drawn node holds together: each group goes where
 * its first node is, with its nodes in the order they had. A node the drawing
 * leaves out (a small variant folded into its neighbor) stays with the node
 * before it.
 */
export function groupGapAlts(alts: string[], groupOf: (segId: string) => string | null | undefined): string[] {
	if (alts.length < 3) return alts;
	const order: string[] = [];
	const members = new Map<string, string[]>();
	let last: string | null = null;
	for (const id of alts) {
		const g: string = groupOf(id) ?? last ?? `:${id}`;
		last = g;
		let list = members.get(g);
		if (!list) {
			members.set(g, (list = []));
			order.push(g);
		}
		list.push(id);
	}
	return order.flatMap((g) => members.get(g)!);
}

const COMPLEMENT: Record<string, string> = {
	A: 'T', T: 'A', G: 'C', C: 'G', a: 't', t: 'a', g: 'c', c: 'g',
	U: 'A', u: 'a', N: 'N', n: 'n'
};

/** Reverse-complement a DNA string; unknown symbols are passed through reversed. */
export function revcomp(seq: string): string {
	let out = '';
	for (let i = seq.length - 1; i >= 0; i--) out += COMPLEMENT[seq[i]] ?? seq[i];
	return out;
}

/** The oriented base string a path reads at a node, upper-cased. */
function orientedSeq(seq: string, orient: Orient): string {
	const s = seq.toUpperCase();
	return orient === '-' ? revcomp(s) : s;
}

interface Walkish {
	sample: string;
	hapIndex: number;
	seqId: string;
	start?: number;
	steps: { id: string; orient: Orient }[];
	kind?: string;
}

interface Projected {
	/** Collapsed run of displayed segments the walk visits, with orientation. */
	steps: { id: string; orient: Orient }[];
}

/** Map original node ids onto the displayed segment that stands for them (itself,
 * or the unchop-merged u-chain that swallowed it). Identity on a full GFA. */
function buildOrigToDisplayed(gfa: Gfa): Map<string, string> {
	const m = new Map<string, string>();
	for (const seg of gfa.segments.values()) {
		m.set(seg.id, seg.id);
		if (seg.members) for (const orig of seg.members) m.set(orig, seg.id);
	}
	return m;
}

/** Project a walk onto displayed segments: map through origToDisplayed, drop
 * unrepresented steps, collapse consecutive steps in the same displayed node. */
function project(steps: { id: string; orient: Orient }[], o2d: Map<string, string>): Projected {
	const out: { id: string; orient: Orient }[] = [];
	let last: string | null = null;
	for (const s of steps) {
		const id = o2d.get(s.id);
		if (!id || id === last) continue;
		out.push({ id, orient: s.orient });
		last = id;
	}
	return { steps: out };
}

interface BackboneNode {
	segId: string;
	refStart: number;
	refEnd: number;
	orient: Orient;
}

/** Pick the reference/backbone walk: the first walk of the named reference
 * sample, else the first non-synthetic walk, else the first walk at all. */
function pickReferenceWalk(gfa: Gfa, referenceSample?: string): Walkish | null {
	const walks = gfa.walks as Walkish[];
	if (referenceSample) {
		const r = walks.find((w) => w.sample === referenceSample);
		if (r) return r;
	}
	return walks.find((w) => w.kind !== 'synthetic') ?? walks[0] ?? null;
}

/** Build the ordered backbone (reference walk projected onto displayed nodes,
 * each carrying its running reference coordinate). First occurrence wins if a
 * node recurs, matching the graph view's `refCoords`. */
function buildBackbone(ref: Walkish, gfa: Gfa, o2d: Map<string, string>): {
	nodes: BackboneNode[];
	index: Map<string, number>;
} {
	const nodes: BackboneNode[] = [];
	const index = new Map<string, number>();
	const proj = project(ref.steps, o2d);
	let cursor = (ref.start ?? 0) as number;
	for (const step of proj.steps) {
		const len = gfa.segments.get(step.id)?.length ?? 0;
		if (!index.has(step.id)) {
			index.set(step.id, nodes.length);
			nodes.push({ segId: step.id, refStart: cursor, refEnd: cursor + len, orient: step.orient });
		}
		cursor += len;
	}
	return { nodes, index };
}

/**
 * Put the alt nodes of one gap in the order the walks take them. Walks are read
 * in turn and a node is first met in whichever walk takes it first, so in first-met
 * order an allele the first walk skipped (the other base of a SNP inside an
 * insertion, say) would land after everything that walk took, at the far end of
 * the gap. Instead every node goes after the nodes some walk takes just before
 * it; among the nodes free to go next, the one met first goes first. A loop
 * (walks that disagree on the order) is broken at the node met first.
 */
export function orderGapAlts(alts: string[], runs: readonly string[][]): string[] {
	if (alts.length < 2) return alts;
	const known = new Set(alts);
	const next = new Map<string, Set<string>>();
	const before = new Map<string, number>(alts.map((id) => [id, 0]));
	for (const run of runs) {
		const r = run.filter((id) => known.has(id));
		for (let i = 0; i + 1 < r.length; i++) {
			const [a, b] = [r[i], r[i + 1]];
			if (a === b) continue;
			let out = next.get(a);
			if (!out) next.set(a, (out = new Set()));
			if (out.has(b)) continue;
			out.add(b);
			before.set(b, before.get(b)! + 1);
		}
	}
	const order: string[] = [];
	const placed = new Set<string>();
	while (order.length < alts.length) {
		const id =
			alts.find((x) => !placed.has(x) && before.get(x)! <= 0) ?? alts.find((x) => !placed.has(x))!;
		placed.add(id);
		order.push(id);
		for (const b of next.get(id) ?? []) before.set(b, before.get(b)! - 1);
	}
	return order;
}

export function buildMsaGrid(gfa: Gfa, opts: BuildOptions): MsaGrid {
	const {
		referenceSample,
		selectedSegId = null,
		windowBp,
		window: fixedWindow,
		maxColumns = 6000,
		maxRows = 300,
		maxAltsPerGap = 24,
		keepSegs,
		groupOf
	} = opts;

	const empty = (note: string): MsaGrid => ({
		blocks: [], rows: [], nameBySeg: new Map(), totalBp: 0, selectedSegId,
		selectedOnBackbone: false, contig: null, window: null,
		truncatedRows: 0, truncatedWindow: false, hasSequence: false, note
	});

	const o2d = buildOrigToDisplayed(gfa);
	let selected: string | null = selectedSegId ? (o2d.get(selectedSegId) ?? selectedSegId) : null;
	if (selected && !gfa.segments.has(selected)) {
		if (!fixedWindow) return empty('The selected node is not in this graph.');
		selected = null; // a window doesn't need a selection to show
	}
	if (!selected && !fixedWindow) return empty('Select a node, or a stretch of reference to show.');

	const ref = pickReferenceWalk(gfa, referenceSample);
	if (!ref) return empty('This graph has no reference walk to lay the sequences out along.');
	const { nodes: backbone, index: backboneIdx } = buildBackbone(ref, gfa, o2d);
	if (backbone.length === 0) return empty('The reference walk has no nodes to anchor on.');
	const contig = ref.seqId ?? null;

	// Relevant walks: every non-synthetic walk that passes through the selected
	// node (mapped through origToDisplayed), deduped by name.
	const walks = gfa.walks as Walkish[];
	const throughSelected: Walkish[] = [];
	const seenNames = new Set<string>();
	for (const w of walks) {
		if (w === ref) continue; // the reference is its own row, not a "through" haplotype
		if (w.kind === 'synthetic') continue;
		if (w.steps.length < 1 || !selected) continue;
		let hits = false;
		for (const s of w.steps) if (o2d.get(s.id) === selected) { hits = true; break; }
		if (!hits) continue;
		const name = `${w.sample}#${w.hapIndex}#${w.seqId}`;
		if (seenNames.has(name)) continue;
		seenNames.add(name);
		throughSelected.push(w);
	}
	// Project once; reused for gap discovery and cell filling.
	const projSelected = throughSelected.map((w) => ({ w, p: project(w.steps, o2d) }));
	const projRef = project(ref.steps, o2d);

	// --- center the window on the reference axis --------------------------------
	let center: number;
	let selectedOnBackbone = false;
	if (selected && backboneIdx.has(selected)) selectedOnBackbone = true;
	if (fixedWindow) {
		center = (fixedWindow.start + fixedWindow.end) / 2;
	} else if (selected && backboneIdx.has(selected)) {
		const b = backbone[backboneIdx.get(selected)!];
		center = (b.refStart + b.refEnd) / 2;
		selectedOnBackbone = true;
	} else {
		// An alt node: center between the nearest backbone anchors flanking the
		// selected step in some walk that carries it.
		center = NaN;
		for (const { p } of projSelected) {
			const at = p.steps.findIndex((s) => s.id === selected);
			if (at < 0) continue;
			let leftEnd: number | null = null;
			let rightStart: number | null = null;
			for (let i = at - 1; i >= 0; i--) {
				const bi = backboneIdx.get(p.steps[i].id);
				if (bi != null) { leftEnd = backbone[bi].refEnd; break; }
			}
			for (let i = at + 1; i < p.steps.length; i++) {
				const bi = backboneIdx.get(p.steps[i].id);
				if (bi != null) { rightStart = backbone[bi].refStart; break; }
			}
			if (leftEnd != null && rightStart != null) { center = (leftEnd + rightStart) / 2; break; }
			if (leftEnd != null) { center = leftEnd; break; }
			if (rightStart != null) { center = rightStart; break; }
		}
		if (Number.isNaN(center)) {
			// Unanchored: fall back to the middle of the whole backbone.
			center = (backbone[0].refStart + backbone[backbone.length - 1].refEnd) / 2;
		}
	}

	// --- backbone nodes inside the window --------------------------------------
	let lo = fixedWindow ? fixedWindow.start : center - windowBp;
	let hi = fixedWindow ? fixedWindow.end : center + windowBp;
	const inWindow = (b: BackboneNode) => b.refEnd > lo && b.refStart < hi;
	let firstIdx = backbone.findIndex(inWindow);
	if (firstIdx < 0) {
		// Window fell between backbone nodes; snap to the nearest one.
		firstIdx = 0;
		let best = Infinity;
		for (let i = 0; i < backbone.length; i++) {
			const d = Math.abs((backbone[i].refStart + backbone[i].refEnd) / 2 - center);
			if (d < best) { best = d; firstIdx = i; }
		}
	}
	let lastIdx = firstIdx;
	for (let i = firstIdx; i < backbone.length; i++) if (inWindow(backbone[i])) lastIdx = i;

	// Clamp the window so the backbone bp alone can't blow past the column cap.
	let truncatedWindow = false;
	const backboneBp = (a: number, b: number) =>
		backbone.slice(a, b + 1).reduce((s, n) => s + (n.refEnd - n.refStart), 0);
	while (lastIdx > firstIdx && backboneBp(firstIdx, lastIdx) > maxColumns) {
		// Trim from whichever end is further from center.
		const distFirst = center - backbone[firstIdx].refEnd;
		const distLast = backbone[lastIdx].refStart - center;
		if (distFirst > distLast) firstIdx++;
		else lastIdx--;
		truncatedWindow = true;
	}
	lo = backbone[firstIdx].refStart;
	hi = backbone[lastIdx].refEnd;

	const windowBackbone = new Set<string>();
	for (let i = firstIdx; i <= lastIdx; i++) windowBackbone.add(backbone[i].segId);

	// --- every walk that touches the window -------------------------------------
	// Not just the walks through the selected node: we show all haplotypes crossing
	// this window, so the alternative alleles at the locus are visible too. Each is
	// flagged `through` (does it visit the selected node) so the rows can be ordered
	// with the through-selected walks first, right under the reference.
	const windowWalks: { w: Walkish; p: Projected; through: boolean }[] = [];
	const seenWindowNames = new Set<string>();
	for (const w of walks) {
		if (w === ref || w.kind === 'synthetic' || w.steps.length < 1) continue;
		const name = `${w.sample}#${w.hapIndex}#${w.seqId}`;
		if (seenWindowNames.has(name)) continue;
		const p = project(w.steps, o2d);
		let hits = false;
		let through = false;
		for (const s of p.steps) {
			if (s.id === selected) {
				through = true;
				hits = true;
			} else if (windowBackbone.has(s.id)) {
				hits = true;
			}
		}
		if (!hits) continue; // the walk never enters this window
		seenWindowNames.add(name);
		windowWalks.push({ w, p, through });
	}

	// --- discover alt (non-backbone) nodes per inter-anchor gap ----------------
	// Attribute each alt node to the gap after the last backbone-in-window node
	// the walk was at, preserving first-seen order.
	const gapAlts: string[][] = Array.from({ length: lastIdx - firstIdx + 1 }, () => []);
	const altSeen = new Set<string>();
	const recordAlt = (windowPos: number, segId: string) => {
		if (windowPos < 0) return;
		if (backboneIdx.has(segId)) return; // a backbone node is never an alt
		if (altSeen.has(segId)) return;
		if (gapAlts[windowPos].length >= maxAltsPerGap && !keepSegs?.has(segId)) return;
		if ((gfa.segments.get(segId)?.length ?? 0) <= 0) return;
		altSeen.add(segId);
		gapAlts[windowPos].push(segId);
	};
	// The runs of alt nodes each walk takes through each gap, in walk order: what
	// the gap's columns are put in order by. Each run also notes the backbone node
	// the walk comes back to after it.
	const gapRuns: string[][][] = gapAlts.map(() => []);
	const runsSeen: { pos: number; nodes: string[]; rejoin: number }[] = [];
	for (const { p } of windowWalks) {
		let lastPos = -1;
		let entered = false;
		let run: { pos: number; nodes: string[]; rejoin: number } | null = null;
		for (const s of p.steps) {
			const bi = backboneIdx.get(s.id);
			if (bi != null && bi >= firstIdx && bi <= lastIdx) {
				if (run && run.nodes.length) run.rejoin = bi - firstIdx;
				lastPos = bi - firstIdx;
				entered = true;
				run = { pos: lastPos, nodes: [], rejoin: -1 };
				gapRuns[lastPos].push(run.nodes);
				runsSeen.push(run);
			} else if (bi != null) {
				// A backbone node outside the window: the walk has left it, on either
				// side (a walk stored on the other strand leaves to the left). Stop
				// collecting until it comes back in, so the flank's alleles never
				// land in the window's first or last gap.
				entered = false;
				run = null;
			} else if (entered) {
				recordAlt(lastPos, s.id);
				run?.nodes.push(s.id);
			}
		}
	}
	// An allele that stands in for reference nodes (it leaves after node i and
	// comes back at node j > i + 1) goes after the last node it replaces, not
	// before the first: an SNV's other base sits right after the reference base,
	// to the right of where the variant starts. An insertion (j = i + 1) stays
	// where it is. Each node moves with the first run it was seen in.
	const moveTo = new Map<string, number>();
	for (const r of runsSeen) {
		if (r.rejoin <= r.pos + 1) continue;
		for (const id of r.nodes) if (!moveTo.has(id)) moveTo.set(id, r.rejoin - 1);
	}
	for (const r of runsSeen) for (const id of r.nodes) if (!moveTo.has(id)) moveTo.set(id, -1);
	if ([...moveTo.values()].some((t) => t >= 0)) {
		const moved: string[][] = gapAlts.map(() => []);
		for (let i = 0; i < gapAlts.length; i++)
			gapAlts[i] = gapAlts[i].filter((id) => {
				const t = moveTo.get(id) ?? -1;
				if (t < 0 || t === i) return true;
				moved[t].push(id);
				return false;
			});
		for (let i = 0; i < gapAlts.length; i++) {
			if (!moved[i].length) continue;
			// The nodes moved here first (they replace this node), then the gap's own.
			gapAlts[i] = [...moved[i], ...gapAlts[i]];
			const runsHere = runsSeen.filter((r) => r.nodes.some((id) => moved[i].includes(id))).map((r) => r.nodes);
			gapRuns[i].push(...runsHere);
		}
	}
	for (let i = 0; i < gapAlts.length; i++) {
		gapAlts[i] = orderGapAlts(gapAlts[i], gapRuns[i]);
		if (groupOf) gapAlts[i] = groupGapAlts(gapAlts[i], groupOf);
	}
	// Ensure the selected alt node is always present, even if capped out (a fixed
	// window shows only what's inside it).
	if (selected && !fixedWindow && !selectedOnBackbone && !altSeen.has(selected)) {
		// Place it in the gap nearest the window center.
		const mid = Math.round((lastIdx - firstIdx) / 2);
		gapAlts[mid].unshift(selected);
		altSeen.add(selected);
	}

	// --- assemble blocks in global left-to-right order -------------------------
	const blocks: MsaBlock[] = [];
	const nameBySeg = new Map<string, string>();
	let col = 0;
	let hasSequence = false;
	let refCount = 0;
	let altCount = 0;
	let lastGroup: string | undefined;
	const pushBlock = (segId: string, isBackbone: boolean, bb?: BackboneNode) => {
		const seg = gfa.segments.get(segId);
		const bpLen = seg?.length ?? 0;
		if (bpLen <= 0) return;
		if (seg?.seq && seg.seq.length > 0) hasSequence = true;
		const simpleName = isBackbone ? `R${++refCount}` : `A${++altCount}`;
		nameBySeg.set(segId, simpleName);
		// A node the drawing leaves out belongs with the block before it.
		const group = groupOf ? (groupOf(segId) ?? lastGroup ?? segId) : undefined;
		lastGroup = group;
		blocks.push({
			segId, simpleName, bpLen, colStart: col,
			isBackbone, isSelected: segId === selected, group,
			refStart: bb?.refStart, contig: isBackbone ? contig ?? undefined : undefined
		});
		col += bpLen;
	};
	for (let i = firstIdx; i <= lastIdx; i++) {
		const pos = i - firstIdx;
		pushBlock(backbone[i].segId, true, backbone[i]);
		for (const alt of gapAlts[pos]) pushBlock(alt, false);
	}
	const totalBp = col;
	if (blocks.length === 0) return empty('Nothing to show in this window.');

	// --- fill rows -------------------------------------------------------------
	const blockIndex = new Map<string, number>();
	blocks.forEach((b, i) => blockIndex.set(b.segId, i));

	// Which strand each block is drawn on: the walks through it vote.
	const strandVote = new Array<number>(blocks.length).fill(0);
	const cellsFor = (proj: Projected): { cells: (string | null)[]; inversion: boolean } => {
		const cells: (string | null)[] = new Array(blocks.length).fill(null);
		let inversion = false;
		for (const s of proj.steps) {
			const bi = blockIndex.get(s.id);
			if (bi == null || cells[bi] != null) continue; // first visit wins
			strandVote[bi] += s.orient === '-' ? -1 : 1;
			const b = blocks[bi];
			const seg = gfa.segments.get(s.id);
			const raw = seg?.seq ?? '';
			cells[bi] = raw.length > 0 ? orientedSeq(raw, s.orient) : '';
			if (b.isBackbone) {
				const bb = backbone[backboneIdx.get(s.id)!];
				if (bb.orient !== s.orient) inversion = true;
			}
		}
		return { cells, inversion };
	};

	const rows: MsaRow[] = [];
	const refRes = cellsFor(projRef);
	rows.push({
		key: '#ref',
		label: referenceLabel(ref),
		sample: ref.sample,
		isReference: true,
		multiplicity: 1,
		members: ['#ref'],
		throughSelected: false,
		hasInversion: refRes.inversion,
		cells: refRes.cells
	});

	// Dedup non-reference rows by their exact cell signature; collapse into one
	// row carrying a multiplicity, so a 400-haplotype locus stays legible. The
	// walks through the selected node come first (right under the reference), then
	// the rest of the window's walks — preserving first-seen order within each group.
	const bySig = new Map<string, MsaRow>();
	const orderThrough: string[] = [];
	const orderOther: string[] = [];
	let truncatedRows = 0;
	for (const { w, p, through } of windowWalks) {
		const { cells, inversion } = cellsFor(p);
		const sig = cells.map((c) => (c === null ? '.' : c === '' ? '?' : c)).join('|');
		const existing = bySig.get(sig);
		if (existing) {
			existing.multiplicity++;
			existing.members.push(`${w.sample}#${w.hapIndex}#${w.seqId}`);
			existing.throughSelected ||= through;
			continue;
		}
		if (bySig.size >= maxRows - 1) { truncatedRows++; continue; }
		const row: MsaRow = {
			key: `${w.sample}#${w.hapIndex}#${w.seqId}`,
			label: walkLabel(w),
			sample: w.sample,
			isReference: false,
			multiplicity: 1,
			members: [`${w.sample}#${w.hapIndex}#${w.seqId}`],
			throughSelected: through,
			hasInversion: inversion,
			cells
		};
		bySig.set(sig, row);
		(through ? orderThrough : orderOther).push(sig);
	}
	for (const sig of orderThrough) rows.push(bySig.get(sig)!);
	for (const sig of orderOther) rows.push(bySig.get(sig)!);

	blocks.forEach((b, i) => {
		const bb = b.isBackbone ? backbone[backboneIdx.get(b.segId)!] : null;
		b.reversed = bb ? bb.orient === '-' : strandVote[i] < 0;
	});
	return {
		blocks, rows, nameBySeg, totalBp, selectedSegId: selected, selectedOnBackbone,
		contig, window: { start: lo, end: hi },
		truncatedRows, truncatedWindow, hasSequence
	};
}

function referenceLabel(w: Walkish): string {
	if (w.kind === 'synthetic') return 'reference (computed backbone)';
	return w.sample === 'unknown' ? 'reference' : w.sample;
}

function walkLabel(w: Walkish): string {
	// Anonymised walks (a gbz-base subgraph extract labels every haplotype
	// 'unknown', so only the contig — e.g. "chr5" — distinguishes them, which says
	// nothing useful): call them what they are rather than repeating the contig.
	if (w.sample === 'unknown') return 'non-reference walk';
	const hap = w.hapIndex != null ? ` (hap ${w.hapIndex})` : '';
	return `${w.sample}${hap}`;
}
