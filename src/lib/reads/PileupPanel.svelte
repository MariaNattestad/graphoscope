<script lang="ts" module>
	/** What the pileup shows, told to the bar above it. */
	/** The colors of the selected walks, in the order they were selected (the
	 * reference has none). The graph view traces each selected walk in the same one.
	 * No yellow: gold is an allele the read's group does not have. */
	export const WALK_PICK_COLORS = ['#22d3ee', '#e879f9', '#4ade80', '#fb7185'];
	/** Each selected walk's color, by key. */
	export function walkPickColors(picked: readonly string[]): Map<string, string> {
		const m = new Map<string, string>();
		picked.filter((k) => k !== '#ref').forEach((k, i) => m.set(k, WALK_PICK_COLORS[i % WALK_PICK_COLORS.length]));
		return m;
	}
	export interface PileupStatus {
		/** Nothing is drawn, and why (or what to do). */
		message?: string;
		/** Nothing to draw until the graph is zoomed in or something is selected. */
		idle?: boolean;
		/** The stretch of reference in the window, as `contig:start–end`. */
		region?: string;
		/** Why the window is less than the stretch asked for. */
		regionNote?: string;
		reads?: number;
		readsLoading?: boolean;
		/** Reads on alleles off the reference. */
		offRef?: number;
		/** Reads the row cap leaves out. */
		hidden?: number;
		walks?: number;
		/** Zoomed in far enough that the bases are written out as letters. */
		letters?: boolean;
		/** Distinct walks (the walks-only view). */
		distinct?: number;
		notes?: string[];
	}
</script>

<script lang="ts">
	// The read pileup panel: a sample's reads laid out base by base on the graph's
	// own nodes, under the reference and the haplotypes of the pangenome (pileup.ts
	// places them; the node columns are the alignment view's, from graph/msa.ts).
	// The window is the stretch of reference the graph is zoomed in on, or one
	// centered on the selected node or call.
	import { untrack } from 'svelte';
	import { tips } from '../tips';
	import type { Gfa } from '../gfa';
	import { buildMsaGrid, type MsaBlock, type MsaGrid } from '../graph/msa';
	import { baseThemeDark, baseThemeLight, baseFill } from '../graph/colors';
	import { limits } from '../limits.svelte';
	import { findDifferences, buildPileup, assignReads, relevantRows, type PileRead } from './pileup';
	import { foldSmallAlleles, foldPlacement, foldCol, foldRun, spellOnColumns } from './fold';
	import type { PlacedRead } from './model';
	import type { SiteCall } from './calls';
	import { callSetColor } from './sample';
	import { blockEdges, placeAllele, placeRecordAllele, type AllelePlacement, type TrackBlock } from './genotypeTrack';
	import { revcomp } from './model';
	import SettingsMenu from '../settings/SettingsMenu.svelte';
	import Icon from '../Icon.svelte';
	import SettingsSection from '../settings/SettingsSection.svelte';
	import SettingsChoice from '../settings/SettingsChoice.svelte';
	import SettingsSwitch from '../settings/SettingsSwitch.svelte';

	let {
		gfa,
		referenceSample,
		placed,
		calls = [],
		callSets = [],
		activeCallKey = null,
		anchorSegId = null,
		selectedSegIds = null,
		groupOf,
		focus = null,
		hoverSegIds = null,
		hoverCallKey = null,
		region = null,
		regionNote = '',
		readsLoading = false,
		sampleLabel = 'sample',
		lightMode = false,
		loadingFullGraph = false,
		fullGraphBlocked = false,
		squish = $bindable(false),
		readColor = $bindable('ref'),
		columns = $bindable('graph'),
		graphFollows = $bindable(false),
		canFollow = false,
		callDraw = $bindable('graph'),
		picked = $bindable([]),
		zoomButtons = $bindable(false),
		spotlight = $bindable(true),
		legend = $bindable(true),
		notes = null,
		spotRef = null,
		onStatus,
		onClearWalks,
		onHoverWalk,
		onNodeFlash,
		onReadSelect,
		onCallSelect,
		onSettled,
		onNodeWindow,
		onHoverNode,
		onHoverExact,
		pointCallKeys = null,
		onHoverCall,
		onReady,
		onVisible,
		simplifyOff = null,
		walksOnly = false,
		rowHighlights = null,
		onWalkStraighten,
		straightenKey = null,
		walkRows = $bindable('relevant')
	}: {
		/** No sample: the pangenome's walks alone, every distinct one a row, with no
		 * reads and no calls. */
		walksOnly?: boolean;
		/** With reads, which walks get a row: those the reads fit and the most common
		 * (`relevant`), or every distinct one (`all`, scrolled on their own). */
		walkRows?: 'relevant' | 'all';
		/** Straighten a walk (by key) into a track below the reference in the graph view. */
		onWalkStraighten?: (walkKey: string) => void;
		/** The walk straightened in the graph view, if any. */
		straightenKey?: string | null;
		/** Walk key → the color it is traced in on the graph: its row's label echoes it. */
		rowHighlights?: ReadonlyMap<string, string> | null;
		/** The graph view's "simplify off where the reads are": a switch in the gear menu. */
		simplifyOff?: { on: boolean; count: number; canForce: boolean; set: (on: boolean) => void; force: () => void } | null;
		/** The full graph (every node and haplotype walk), or null while it loads. */
		gfa: Gfa | null;
		referenceSample?: string;
		placed: readonly PlacedRead[];
		calls?: SiteCall[];
		/** Call sets shown side by side (two or more): each gets its own row, in
		 * this order. `index` is the `set` of its calls. */
		callSets?: { index: number; name: string }[];
		activeCallKey?: string | null;
		/** Node (an id in `gfa`) the window is laid out around when there is no `region`. */
		anchorSegId?: string | null;
		/** Every node of `gfa` the selection on screen stands for (a merged or
		 * folded node holds several): all are marked. Selecting does not move the view. */
		selectedSegIds?: readonly string[] | null;
		/** The node drawn in the graph view that holds a node of `gfa`: its nodes are
		 * kept side by side here, and only the edges between drawn nodes are ruled. */
		groupOf?: (segId: string) => string | null | undefined;
		/** Bring these nodes or this call into view: panned to when they are in the
		 * window and off screen. A new `nonce` asks again.
		 * `ref`: a stretch of the reference instead (a deletion, a variant with no place on
		 * the graph). `center`: put it in the middle even when it is on screen already. */
		focus?: { segIds?: readonly string[]; callKey?: string; ref?: { start: number; end: number }; center?: boolean; nonce: number } | null;
		/** Nodes and the call under the pointer in the graph view: marked here. */
		hoverSegIds?: readonly string[] | null;
		hoverCallKey?: string | null;
		region?: { start: number; end: number } | null;
		/** Why `region` is less than the stretch asked for, shown beside it. */
		regionNote?: string;
		/** Reads for the stretch shown are on their way. */
		readsLoading?: boolean;
		sampleLabel?: string;
		lightMode?: boolean;
		loadingFullGraph?: boolean;
		fullGraphBlocked?: boolean;
		/** Shrink the read rows until every read is in view, with no scrolling. */
		squish?: boolean;
		/** How reads are colored. `ref`: gray where a read matches the haplotype it
		 * is compared to (the reference, until another row is picked), base colors
		 * where it does not. `strand`: by strand, with gold on alleles off the reference. */
		readColor?: 'strand' | 'ref';
		/** What gets columns. `graph`: every node of the graph, so each allele has
		 * its own. `reference`: reference-centric, small alleles are folded onto the
		 * reference columns they replace and drawn as marks (fold.ts). */
		columns?: 'graph' | 'reference';
		/** The graph view follows this view as it is panned or zoomed (the button on the rail). */
		graphFollows?: boolean;
		/** Offer that button: there is a graph view to follow. */
		canFollow?: boolean;
		/** How a call is drawn. `record`: exactly as its VCF record states it. `graph`:
		 * moved onto a path of the graph that spells the same sequence, when one is
		 * found, so the same variant from two callers lines up. */
		callDraw?: 'record' | 'graph';
		/** Haplotype rows (keys: walk names, `#ref`) picked to compare the reads to. */
		picked?: string[];
		/** Show the zoom buttons (+, fit, −) on the panel's rail. Off: pinch or ⌘/ctrl + scroll. */
		zoomButtons?: boolean;
		/** A faint column, top to bottom, through what is selected: the selected call,
		 * the selected nodes, or `spotRef`. */
		spotlight?: boolean;
		/** Annotations: an arrow over the columns of a call (any of `callKeys`), of
		 * nodes, or of a stretch of the reference, with a few words beside it. */
		notes?: { callKeys?: string[]; segIds?: string[]; ref?: { start: number; end: number }; text: string }[] | null;
		/** The key to the colors, drawn in a corner of the panel (so a PNG has it). */
		legend?: boolean;
		/** A selected stretch of the reference with no call or node of its own here (a deletion). */
		spotRef?: { start: number; end: number } | null;
		/** What the panel shows, for the bar above it: its counts, or why it shows nothing. */
		onStatus?: (status: PileupStatus | null) => void;
		/** The walk row under the pointer (by key), or null: the graph view traces it while it is there. */
		onHoverWalk?: (walkKey: string | null) => void;
		/** The clear button was pressed: drop the walks traced from outside too (`rowHighlights`). */
		onClearWalks?: () => void;
		/** A node column was clicked; flash it in the graph. */
		onNodeFlash?: (segId: string) => void;
		/** A read was clicked (or cleared); trace it on the graph. */
		onReadSelect?: (read: PlacedRead | null) => void;
		onCallSelect?: (key: string) => void;
		/** Whether the pileup has drawn what it was given. */
		onSettled?: (settled: boolean) => void;
		/** With no `region`, the stretch of reference shown around the selected
		 * node: the reads for it are still to be asked for. */
		onNodeWindow?: (w: { seg: string; start: number; end: number } | null) => void;
		/** The node, and the call, under the pointer here. */
		onHoverNode?: (segId: string | null) => void;
		/** The one node under the pointer on the node track, by its own id (onHoverNode
		 * names the drawn node of the graph view that holds it). */
		onHoverExact?: (segId: string | null) => void;
		/** Calls a link points at: each gets an arrow over its marker. */
		pointCallKeys?: ReadonlySet<string> | null;
		onHoverCall?: (key: string | null) => void;
		/** The panel's drawing for a PNG export, once its canvas is there. */
		onReady?: (api: { renderImage: (scale: number) => HTMLCanvasElement | null }) => void;
		/** What is on screen, and what the window holds off screen. */
		/** `ref`: the stretch of the reference on screen (0-based, half-open), or null. */
		onVisible?: (v: { segs: Set<string>; calls: Set<string>; windowSegs: Set<string>; windowCalls: Set<string>; ref: { start: number; end: number } | null }) => void;
	} = $props();

	const theme = $derived(lightMode ? baseThemeLight : baseThemeDark);
	const hasTarget = $derived(!!region || !!anchorSegId);
	const usable = $derived(!!gfa && gfa.reduced === undefined);

	/** Nodes the reads lie on, and those the calls name: an allele with reads or a
	 * call is shown even where a site has more alleles than the layout otherwise keeps. */
	const readSegs = $derived.by(() => {
		const set = new Set<string>();
		for (const r of placed) for (const p of r.pieces) set.add(p.id);
		// And the nodes a call's own walks name: its alleles are drawn on them.
		for (const c of calls) for (const n of c.call.nodes ?? []) set.add(n);
		if (anchorSegId) set.add(anchorSegId);
		return set;
	});
	const fullGrid = $derived(
		gfa && usable && hasTarget
			? buildMsaGrid(gfa, {
					keepSegs: readSegs,
					referenceSample,
					selectedSegId: anchorSegId,
					groupOf,
					window: region ?? undefined,
					windowBp: walksOnly ? limits.maxMsaColumns : 400,
					maxColumns: limits.maxMsaColumns,
					maxRows: walksOnly ? limits.maxMsaRows : 300
				})
			: null
	);
	const fullOk = $derived(!!fullGrid && !fullGrid.note && fullGrid.blocks.length > 0);
	/**
	 * The bases each block's columns hold: the node as the reference reads it, and
	 * for a node off the reference as the haplotypes through it do (most of them,
	 * when they disagree). An insertion the graph stores on its reverse strand is
	 * then shown, and matched with calls, as the bases it adds to the reference.
	 */
	function seqsOf(g: MsaGrid): string[] {
		const ref = g.rows.find((r) => r.isReference) ?? g.rows[0];
		return g.blocks.map((b, i) => {
			const fwd = (gfa?.segments.get(b.segId)?.seq ?? '').toUpperCase();
			if (ref?.cells[i]) return ref.cells[i]!;
			const votes = new Map<string, number>();
			for (const r of g.rows) {
				const cell = r.cells[i];
				if (cell) votes.set(cell, (votes.get(cell) ?? 0) + r.multiplicity);
			}
			let best = fwd;
			let n = votes.get(fwd) ?? 0;
			for (const [cell, v] of votes)
				if (v > n) {
					best = cell;
					n = v;
				}
			return best;
		});
	}
	/** Blocks whose columns read the node's reverse strand. */
	function reversedOf(g: MsaGrid, seqs: string[]): Set<string> {
		const set = new Set<string>();
		g.blocks.forEach((b, i) => {
			const seq = gfa?.segments.get(b.segId)?.seq;
			if (seqs[i] && seq && seqs[i] !== seq.toUpperCase()) set.add(b.segId);
		});
		return set;
	}
	const fullSeqs = $derived(fullGrid && fullOk && gfa ? seqsOf(fullGrid) : ([] as string[]));
	const fullReversed = $derived(fullGrid && fullOk && gfa ? reversedOf(fullGrid, fullSeqs) : new Set<string>());
	// Linear mode hides every allele off the reference, whatever its length: only
	// marks are left on the reference columns, as in a linear genome browser. An
	// allele with no place between two reference nodes (an inversion, a walk's dead
	// end) is an insertion mark where its columns were.
	const FOLD_MAX_BP = Infinity;
	const folded = $derived(
		columns === 'reference' && fullGrid && fullOk && gfa
			? foldSmallAlleles(fullGrid, fullSeqs, gfa.links, { maxBp: FOLD_MAX_BP, reversed: fullReversed, all: true })
			: null
	);
	const grid = $derived(folded ? folded.grid : fullGrid);
	const ok = $derived(!!grid && !grid.note && grid.blocks.length > 0);
	$effect(() => {
		if (region) return;
		const w = ok && anchorSegId ? grid?.window : null;
		const seg = anchorSegId;
		untrack(() => onNodeWindow?.(w && seg ? { seg, start: w.start, end: w.end } : null));
	});

	// The columns kept hold what they held before the folding.
	const blockSeqs = $derived.by(() => {
		if (!folded || !grid || !fullGrid) return fullSeqs;
		const at = new Map(fullGrid.blocks.map((b, i) => [b.segId, i]));
		return grid.blocks.map((b) => fullSeqs[at.get(b.segId) ?? -1] ?? '');
	});
	const reversed = $derived(fullReversed);
	/** The base in every column, the blocks' sequences end to end. */
	const colSeq = $derived(blockSeqs.map((q, i) => q.padEnd(grid?.blocks[i].bpLen ?? 0, 'N')).join(''));

	// The settings gear popover, as in the MSA panel.
	let settingsOpen = $state(false);
	/** Where the settings menu opens: beside the gear, raised (over the graph view
	 *  if need be) until the whole menu fits in the window. */
	const settingsPos = $derived.by(() => {
		if (!settingsOpen || !gearWrap) return null;
		const r = gearWrap.getBoundingClientRect();
		const top = Math.max(8, Math.min(r.top - 60, window.innerHeight - 640));
		return { top, left: r.right + 8, maxH: Math.max(220, window.innerHeight - top - 12) };
	});
	let gearWrap = $state<HTMLElement>();
	$effect(() => {
		if (!settingsOpen) return;
		const onDoc = (e: PointerEvent) => {
			if (gearWrap && !gearWrap.contains(e.target as Node)) settingsOpen = false;
		};
		window.addEventListener('pointerdown', onDoc);
		return () => window.removeEventListener('pointerdown', onDoc);
	});

	// Read options in the gear menu.
	let minMapq = $state(0);
	let shadeMapq = $state(true);
	let shadeQual = $state(true);
	let showClips = $state(true);
	/** Which bases a read (and a haplotype row) shows in base colors: only where it
	 * differs from the graph (`novel`), also on alt nodes (`alt`), or every base. */
	// The MSA spells out the alleles off the reference from the start.
	// Until one is chosen it follows what the panel shows: with reads, only the
	// differences (a panel that opened before its reads arrived must not keep the
	// walks' setting, and spell out every base off the reference on a zoom).
	let readBasesChoice = $state<'novel' | 'alt' | 'all' | null>(null);
	const readBases = $derived(readBasesChoice ?? (walksOnly ? 'alt' : 'novel'));
	const shownReads = $derived(minMapq > 0 ? placed.filter((r) => r.aln.mapq >= minMapq) : placed);
	const selSet = $derived(new Set(selectedSegIds ?? []));
	// The pangenome's haplotypes over this window, most carried first: which of the
	// blocks each group of haplotypes passes through.
	const HAP_ROWS = 6;
	const refRow = $derived(grid && ok ? (grid.rows.find((r) => r.isReference) ?? null) : null);
	// The reads on the graph's own columns, whatever columns are shown: which
	// haplotype a read fits is a matter of the nodes it lies on.
	const basePile = $derived(fullGrid && fullOk ? buildPileup(fullGrid.blocks, fullReversed, shownReads, 4000) : null);
	/** Which haplotype groups get a row: the paths the reads fit best, and the
	 * most common ones (relevantRows). Keys of rows. */
	/** Every distinct walk gets a row: always without reads, by choice with them. */
	const allWalks = $derived(walksOnly || walkRows === 'all');
	const hapPick = $derived.by(() => {
		if (walksOnly || !fullGrid || !fullOk) return null;
		const all = fullGrid.rows.filter((r) => !r.isReference);
		const ref = fullGrid.rows.find((r) => r.isReference);
		const pick = relevantRows(all, ref?.cells ?? null, fullGrid.blocks, basePile?.reads ?? [], {
			total: all.length <= HAP_ROWS + 1 ? all.length : HAP_ROWS
		});
		const keys = (list: number[]) => list.map((i) => all[i].key);
		return { common: keys(pick.common), best: keys(pick.best), fit: new Set(keys(pick.fit)) };
	});
	/** The reference first, then the haplotype groups: the most common by size,
	 * then (after a break) the ones shown because the reads fit them. */
	const hapRows = $derived.by(() => {
		if (!grid || !ok) return [];
		if (allWalks) {
			// Every distinct walk, most common first.
			const haps = grid.rows.filter((r) => !r.isReference).sort((a, b) => b.multiplicity - a.multiplicity);
			return refRow ? [refRow, ...haps] : haps;
		}
		if (!hapPick) return [];
		const byKey = new Map(grid.rows.map((r) => [r.key, r]));
		const haps = [...hapPick.common, ...hapPick.best].map((k) => byKey.get(k)).filter((r) => r != null);
		return refRow ? [refRow, ...haps] : haps;
	});
	/** The first row after the break between the most common paths and the ones
	 * the reads picked, or -1. */
	const hapBreak = $derived(!allWalks && hapPick?.best.length ? (refRow ? 1 : 0) + hapPick.common.length : -1);
	const refName = $derived(referenceSample || 'reference');
	// The row the reads are compared to: the reference, until another is picked
	// (right-click a row). A window without the picked row falls back to it.
	// A click picks one, more clicks several: the reads are then split between the picked rows,
	// each read with the one it fits best.
	// A row is picked when any walk in it is: a walk selected in the graph view's
	// list may not be the one this window's row is named after.
	const inRow = (r: (typeof hapRows)[number], k: string) => r.key === k || r.members.includes(k);
	const pickedRows = $derived(hapRows.filter((r) => picked.some((k) => inRow(r, k))));
	// Picking a haplotype groups the reads at once: with one picked, between it and
	// the reference. There is no state of one row picked alone.
	const splitRows = $derived(
		walksOnly ? [] : pickedRows.length >= 2 ? pickedRows : pickedRows.length === 1 && !pickedRows[0].isReference ? (refRow ? [refRow, pickedRows[0]] : pickedRows) : []
	);
	const compareRow = $derived(refRow);
	const SPLIT_COLORS = WALK_PICK_COLORS;
	const pickColorOf = $derived(walkPickColors(picked));
	/** A picked row's color: that of the first selected walk in it. */
	const rowColor = (r: (typeof hapRows)[number]) => {
		for (const [k, c] of pickColorOf) if (inRow(r, k)) return c;
		return SPLIT_COLORS[0];
	};
	const SPLIT_TIE = '#64748b';
	/** A picked row's color: the reference stays gray, the others are colorful. */
	const splitColor = (i: number) => (!splitRows[i] || splitRows[i].isReference ? '#cbd5e1' : rowColor(splitRows[i]));
	/** A walk row's name: how many walks take that path, as the Walks tab counts them. */
	const walksName = (n: number) => `${n.toLocaleString()} walk${n === 1 ? '' : 's'}`;
	/** Per column, whether a row has the column's own base there: it passes
	 * through, and (reference-centric) carries no mark on it. `subs` are the
	 * bases it has instead. */
	function rowMask(row: (typeof hapRows)[number]): { byCol: Uint8Array; subs: Map<number, string> } {
		const m = new Uint8Array(grid?.totalBp ?? 0);
		grid?.blocks.forEach((b, i) => {
			if (row.cells[i] != null) m.fill(1, b.colStart, b.colStart + b.bpLen);
		});
		const subs = new Map<number, string>();
		const mk = folded?.marks.get(row.key);
		if (mk) {
			for (const q of mk.subs) {
				m[q.col] = 0;
				subs.set(q.col, q.base);
			}
			for (const [a, b] of mk.dels) m.fill(0, a, b);
		}
		return { byCol: m, subs };
	}
	/** The haplotype each read fits best of those picked, by read. */
	const readGroup = $derived.by(() => {
		if (!splitRows.length || !basePile || !fullGrid) return null;
		const paths = splitRows.map((row) => {
			const full = fullGrid.rows.find((r) => r.key === row.key);
			const m = new Uint8Array(fullGrid.totalBp);
			fullGrid.blocks.forEach((b, i) => {
				if (full?.cells[i] != null) m.fill(1, b.colStart, b.colStart + b.bpLen);
			});
			return m;
		});
		const out = new Map<PlacedRead, number>();
		for (const r of basePile.reads) out.set(r.read, assignReads(r, paths));
		return out;
	});
	/** What each group of split reads is compared to: its own haplotype, and for
	 * the reads that fit several equally, any of them. */
	const groupCmp = $derived.by(() => {
		if (!splitRows.length) return null;
		const masks = splitRows.map(rowMask);
		const any = new Uint8Array(grid?.totalBp ?? 0);
		const subs = new Map<number, string>();
		for (const p of masks) {
			for (let c = 0; c < any.length; c++) any[c] |= p.byCol[c];
			for (const [c, b] of p.subs) subs.set(c, b);
		}
		return [...masks, { byCol: any, subs }];
	});
	// Squished rows are thin enough to show every read, so the row cap is lifted.
	const pile = $derived(
		grid && ok
			? buildPileup(
					grid.blocks,
					reversed,
					shownReads,
					squish ? 4000 : 400,
					readGroup
						? { groups: splitRows.length + 1, of: (r) => readGroup.get(r.read) ?? splitRows.length }
						: undefined,
					folded?.folds
				)
			: null
	);
	function togglePick(row: (typeof hapRows)[number]) {
		// The first pick joins the row the reads are already compared to.
		const base = picked.length ? picked : compareRow ? [compareRow.key] : [];
		picked = base.some((k) => inRow(row, k)) ? base.filter((k) => !inRow(row, k)) : [...base, row.key].slice(-SPLIT_COLORS.length - 1);
		readColor = 'ref';
		scrollY = 0;
	}
	const comparesRef = $derived(!compareRow || compareRow.isReference);
	const compareLabel = $derived(
		splitRows.length
			? 'its closest picked haplotype'
			: comparesRef
				? refName
				: `the haplotype group ×${compareRow?.multiplicity}`
	);
	/** Per block, and per column: whether the compared row passes through it. */
	const onCompare = $derived.by(() => {
		const blocks = grid && ok ? grid.blocks : [];
		const byBlock = blocks.map((b, i) => (compareRow ? compareRow.cells[i] != null : b.isBackbone));
		if (compareRow && grid && ok) return { byBlock, ...rowMask(compareRow) };
		const byCol = new Uint8Array(grid && ok ? grid.totalBp : 0);
		blocks.forEach((b, i) => {
			if (byBlock[i]) byCol.fill(1, b.colStart, b.colStart + b.bpLen);
		});
		return { byBlock, byCol, subs: new Map<number, string>() };
	});
	function compareTo(row: (typeof hapRows)[number]) {
		picked = row.isReference ? [] : refRow ? [refRow.key, row.key] : [row.key];
		readColor = 'ref';
		menu = null;
	}
	/** Whether a walk row is selected. */
	const isPicked = (row: (typeof hapRows)[number]) =>
		walksOnly ? picked.some((k) => inRow(row, k)) : splitRows.includes(row);
	/** Select a walk row, or take it out (a click): the one way to select a walk.
	 * With reads, they are grouped by the selected walks; either way the graph view
	 * traces each selected walk in its color. */
	function selectWalk(row: (typeof hapRows)[number]) {
		menu = null;
		if (walksOnly) {
			if (row.isReference) return;
			picked = picked.some((k) => inRow(row, k))
				? picked.filter((k) => !inRow(row, k))
				: [...picked, row.key].slice(-SPLIT_COLORS.length);
			return;
		}
		if (picked.length || row.isReference) togglePick(row);
		else compareTo(row);
	}
	/** The selected rows' colors, by row key (the reference has none: it is the gray group). */
	const pickColors = $derived.by(() => {
		const m = new Map<string, string>();
		for (const r of walksOnly ? pickedRows : splitRows) if (!r.isReference) m.set(r.key, rowColor(r));
		return m;
	});
	/** Places the reads agree on a difference from the node under them. */
	const diffs = $derived(grid && ok && pile ? findDifferences(pile, grid.blocks) : []);
	const diffLabel = (d: (typeof diffs)[number]) =>
		`${d.count} of ${d.depth} reads ${d.kind === 'sub' ? `have ${d.base}` : d.kind === 'del' ? `delete ${d.c1 - d.c0} bp` : 'insert bases'} here${d.alt ? ', on a node off the reference' : ''}`;

	// The right-click menu of a haplotype row.
	let menu = $state<{ x: number; y: number; row: (typeof hapRows)[number] } | null>(null);
	let menuEl = $state<HTMLElement>();
	$effect(() => {
		if (!menu) return;
		const onDoc = (e: PointerEvent) => {
			if (menuEl && !menuEl.contains(e.target as Node)) menu = null;
		};
		const onKey = (e: KeyboardEvent) => {
			if (e.key === 'Escape') menu = null;
		};
		window.addEventListener('pointerdown', onDoc);
		window.addEventListener('keydown', onKey);
		return () => {
			window.removeEventListener('pointerdown', onDoc);
			window.removeEventListener('keydown', onKey);
		};
	});
	const hapTotal = $derived(
		grid && ok ? grid.rows.reduce((s, r) => s + (r.isReference ? 0 : r.multiplicity), 0) : 0
	);

	/** Column range of each call that lies in the window, on the graph's own columns. */
	/**
	 * Records whose REF is not the reference's sequence at POS: invalid as written,
	 * so they are flagged and not drawn. Checked where the window holds every base of
	 * REF on the reference; N in REF (or in the reference) matches anything.
	 * Call key → the reference's bases there.
	 */
	const badRef = $derived.by(() => {
		const out = new Map<string, string>();
		if (!fullGrid || !fullOk) return out;
		const name = (c: string | null | undefined) => (c ?? '').split('#').pop()!.replace(/^chr/i, '');
		const here = name(fullGrid.contig);
		const bb = fullGrid.blocks
			.map((b, i) => ({ b, seq: fullSeqs[i] ?? '' }))
			.filter(({ b }) => b.isBackbone && b.refStart != null)
			.sort((x, y) => x.b.refStart! - y.b.refStart!);
		const refAt = (p0: number) => {
			for (const { b, seq } of bb) if (p0 >= b.refStart! && p0 < b.refStart! + b.bpLen) return seq[p0 - b.refStart!] ?? null;
			return null;
		};
		for (const site of calls) {
			const v = site.call.vcf;
			const rec = v?.recRef;
			if (!v || !rec || name(v.contig) !== here) continue;
			let genome = '';
			let bad = false;
			for (let i = 0; i < rec.length; i++) {
				const g = refAt(v.pos - 1 + i);
				if (g == null) {
					bad = false;
					genome = '';
					break;
				}
				genome += g;
				const r = rec[i].toUpperCase();
				const G = g.toUpperCase();
				if (r !== 'N' && G !== 'N' && r !== G) bad = true;
			}
			if (bad) out.set(site.call.key, genome);
		}
		return out;
	});
	const fullBands = $derived.by(() => {
		const grid = fullGrid;
		const reversed = fullReversed;
		const blockSeqs = fullSeqs;
		if (!grid || !fullOk) return [];
		const byId = new Map(grid.blocks.map((b) => [b.segId, b]));
		const out: { key: string; c0: number; c1: number; flip: boolean; site: SiteCall; runs: [number, number][]; hot: [number, number][] }[] = [];
		for (const site of calls) {
			const a = byId.get(site.call.startNode);
			const b = byId.get(site.call.endNode);
			if (!a || !b) continue;
			const colOf = (blk: typeof a, pos: number) =>
				blk.colStart + (reversed.has(blk.segId) ? blk.bpLen - 1 - pos : pos);
			const x = colOf(a, site.call.startOffset);
			const y = colOf(b, site.call.endOffset);
			const c0 = Math.min(x, y);
			const c1 = Math.max(x, y) + 1;
			// The site lies on the caller's backbone, so it is marked on the reference
			// blocks it covers and not on the alternate alleles that sit between them.
			const runs: [number, number][] = [];
			for (const blk of grid.blocks) {
				if (!blk.isBackbone) continue;
				const lo = Math.max(c0, blk.colStart);
				const hi = Math.min(c1, blk.colStart + blk.bpLen);
				if (hi > lo) runs.push([lo, hi]);
			}
			// Within the site, what an allele changes: the reference bases it replaces
			// or deletes, and the columns of the graph's own node for the new bases,
			// which sit beside them. A pure insertion marks its inserted columns only.
			// The site itself is padded with the bases either side that every allele shares.
			const refCols: number[] = [];
			for (const [lo, hi] of runs) for (let c = lo; c < hi; c++) refCols.push(c);
			const altBlocks = grid.blocks
				.map((blk, i) => ({ blk, seq: blockSeqs[i] ?? '' }))
				.filter(({ blk }) => !blk.isBackbone && blk.colStart >= c0 && blk.colStart + blk.bpLen <= c1);
			const hot: [number, number][] = [];
			for (const a of site.alleles) {
				const ch = a.change;
				if (ch.kind === 'ref' || !site.refSeq || refCols.length !== site.refSeq.length) continue;
				for (let j = 0; j < ch.ref.length; j++) {
					const c = refCols[ch.offset + j];
					const last = hot[hot.length - 1];
					if (last && last[1] === c) last[1] = c + 1;
					else hot.push([c, c + 1]);
				}
				if (!ch.alt) continue;
				// The node(s) that spell the new bases: one that is the whole of them,
				// else every node that is a piece of them.
				const whole = altBlocks.filter(({ seq }) => seq === ch.alt);
				const own = whole.length ? whole : altBlocks.filter(({ seq }) => seq && ch.alt.includes(seq));
				for (const { blk } of own) hot.push([blk.colStart, blk.colStart + blk.bpLen]);
				if (ch.ref.length === 0 && own.length === 0) {
					// Inserted bases the graph has no node for: the boundary they go in at.
					const at = refCols[Math.min(ch.offset, refCols.length - 1)];
					hot.push(ch.offset < refCols.length ? [at, at] : [at + 1, at + 1]);
				}
			}
			out.push({ key: site.call.key, c0, c1, flip: x > y, site, runs: runs.length ? runs : [[c0, c1]], hot });
		}
		return out;
	});

	/** The same, on the columns shown. */
	const callBands = $derived.by(() => {
		const f = folded;
		if (!f || !grid) return fullBands;
		return fullBands.map((band) => {
			const c0 = foldCol(f, band.c0);
			// The site's last column where it is kept; nodes folded inside the site
			// may lie on reference columns past it.
			const end = f.colMap[band.c1 - 1];
			const c1 = Math.max(c0 + 1, end >= 0 ? end + 1 : foldRun(f, [band.c0, band.c1])[1]);
			const runs: [number, number][] = [];
			for (const blk of grid.blocks) {
				if (!blk.isBackbone) continue;
				const lo = Math.max(c0, blk.colStart);
				const hi = Math.min(c1, blk.colStart + blk.bpLen);
				if (hi > lo) runs.push([lo, hi]);
			}
			return { ...band, c0, c1, runs: runs.length ? runs : ([[c0, c1]] as [number, number][]), hot: band.hot.map((h) => foldRun(f, h)) };
		});
	});

	/**
	 * The sample's two copies at every called site, each placed on the columns its
	 * allele runs through: from the call and the graph alone (genotypeTrack.ts).
	 */
	const genoTracks = $derived.by(() => {
		if (!grid || !ok || !gfa || !fullGrid || callBands.length === 0) return [];
		// Each allele is placed on the graph's own columns, whatever columns are
		// shown: the same variant then lands on the same bases whoever called it.
		const tb: TrackBlock[] = fullGrid.blocks.map((b, i) => ({
			segId: b.segId,
			colStart: b.colStart,
			bpLen: b.bpLen,
			isBackbone: b.isBackbone,
			seq: (fullSeqs[i] ?? '').padEnd(b.bpLen, 'N')
		}));
		// The strand each block is drawn on, as the layout's walks cross it: an
		// edge is a way along the columns only where it leaves and enters the
		// blocks on those strands.
		const drawnReversed = new Set(fullGrid.blocks.filter((b) => b.reversed).map((b) => b.segId));
		const edges = blockEdges(tb, gfa.links, drawnReversed);
		// The columns shown, for an allele the folding cannot carry over.
		let foldedTb: { tb: TrackBlock[]; edges: number[][] } | null = null;
		if (folded) {
			const ftb: TrackBlock[] = grid.blocks.map((b, i) => ({
				segId: b.segId,
				colStart: b.colStart,
				bpLen: b.bpLen,
				isBackbone: b.isBackbone,
				seq: (blockSeqs[i] ?? '').padEnd(b.bpLen, 'N')
			}));
			foldedTb = { tb: ftb, edges: blockEdges(ftb, gfa.links, drawnReversed) };
		}
		const fullColSeq = tb.map((b) => b.seq).join('');
		const bb = new Uint8Array(grid.totalBp);
		for (const b of grid.blocks) if (b.isBackbone) bb.fill(1, b.colStart, b.colStart + b.bpLen);
		const tracks = callBands.map((band, at) => {
			const turn = (q: string) => (band.flip ? revcomp(q) : q);
			const full = fullBands[at];
			const site = { c0: full.c0, c1: full.c1 - 1, refSeq: turn(band.site.refSeq) };
			// Every base of a record is drawn, in its order. A record that names its
			// allele's nodes (a walk that spells exactly its REF and ALT) is drawn on
			// them. Any other is fitted onto the columns (fitAllele): its bases go on the
			// graph's nodes where those have them and between columns where not, never
			// changed. Fitted to the graph (the default), it may slide a few reference
			// bases off its written place onto the graph's node for the same change;
			// at its place (`record`), it stays on its own site.
			const asWritten = callDraw === 'record';
			// The column of the record's POS: nothing of the call is drawn left of it.
			const pos = band.flip ? null : band.site.call.vcf?.pos;
			const posBlk =
				pos == null ? null : fullGrid.blocks.find((b) => b.isBackbone && b.refStart != null && pos - 1 >= b.refStart && pos - 1 < b.refStart + b.bpLen);
			const anchor = posBlk && pos != null ? Math.max(site.c0, posBlk.colStart + (pos - 1 - posBlk.refStart!)) : site.c0;
			const fullPlaced: AllelePlacement[] = [];
			const placed2 = band.site.alleles.map((a, ai) => {
				const walk = band.flip ? null : (band.site.call.walks?.[ai] ?? null);
				const seq = turn(a.seq);
				// A walk is used only where it spells the record's bases on the columns: a
				// node the walk reads on its other strand shows the haplotypes' strand
				// there, so the record is then fitted with its own bases instead.
				const p = placeRecordAllele(tb, edges, site, seq, { walk, asWritten, anchor, colSeq: fullColSeq });
				fullPlaced[ai] = p;
				// Reference-centric: through a folded node, along the reference with its marks.
				if (!folded) return p;
				const q = foldPlacement(folded, p);
				// The folded drawing has to spell the bases the unfolded one does. Where
				// the graph is too tangled for that (a repeat whose nodes are not left
				// to right on the columns), the allele is drawn from the record itself,
				// on the reference columns of its site.
				const same = spellOnColumns(q, colSeq) === spellOnColumns(p, fullColSeq);
				if (!same && foldedTb && p.how !== 'unplaced') {
					const fc0 = folded.colMap[full.c0] >= 0 ? folded.colMap[full.c0] : foldCol(folded, full.c0);
					const last = folded.colMap[full.c1 - 1];
					const fc1 = last >= 0 ? last : Math.max(fc0, foldRun(folded, [full.c0, full.c1])[1] - 1);
					const r = placeAllele(foldedTb.tb, foldedTb.edges, { c0: fc0, c1: fc1, refSeq: site.refSeq }, turn(a.seq), asWritten ? { search: false } : {});
					if (r.how !== 'unplaced') return r;
				}
				return q.spans.length ? q : { ...q, spans: [[band.c0, band.c1]] as [number, number][] };
			}) as [AllelePlacement, AllelePlacement];
			// Where a called copy leaves the reference: its own nodes, the reference
			// bases it goes round, and for an allele the graph lacks the bases the
			// record changes.
			const cols = new Set<number>();
			const ticks: [number, number][] = [];
			for (const p of placed2) {
				if (p.how !== 'graph' && p.how !== 'record') continue;
				for (const [x, y] of p.spans) for (let c = x; c < y; c++) if (!bb[c]) cols.add(c);
				for (let i = 0; i + 1 < p.spans.length; i++)
					for (let c = p.spans[i][1]; c < p.spans[i + 1][0]; c++) if (bb[c]) cols.add(c);
				for (const q of p.subs) cols.add(q.col);
				for (const [x, y] of p.dels) for (let c = x; c < y; c++) cols.add(c);
				for (const q of p.ins) ticks.push([q.col, q.col]);
			}
			const hot: [number, number][] = [];
			for (const c of [...cols].sort((x, y) => x - y)) {
				const last = hot[hot.length - 1];
				if (last && last[1] === c) last[1] = c + 1;
				else hot.push([c, c + 1]);
			}
			hot.push(...ticks);
			// Callers state one variant on sites of different widths (a graph caller
			// on the graph's own site, a linear one on the record's REF), so a copy is
			// drawn over what the call changes and one base it has either side: the
			// same variant then looks the same whoever called it.
			let lo = Math.min(...placed2.flatMap((p) => p.spans.map((q) => q[0])), band.c0);
			let hi = Math.max(...placed2.flatMap((p) => p.spans.map((q) => q[1])), band.c1);
			let hotLo = lo;
			let hotHi = hi;
			// Each copy over what it changes itself: of a site with two alternate
			// alleles, one copy does not reach as far as the other.
			const own: ([number, number] | null)[] = placed2.map(() => null);
			if (hot.length) {
				hotLo = Math.min(...hot.map((h) => h[0]));
				hotHi = Math.max(...hot.map((h) => h[1]));
				let l = hotLo;
				let r = hotHi;
				// Only the copies that are drawn decide the width: a copy called as the
				// reference sits on the record's own site, which for a left-aligned
				// record in a repeat is bases away from the nodes its allele is drawn on.
				const refCopy = band.site.alleles.map((al) => al.change.kind === 'ref');
				placed2.forEach((p, i) => {
					if (refCopy[i] && refCopy.some((x) => !x)) return;
					let a = hotLo;
					let b = hotHi;
					if (p.how === 'graph' || p.how === 'record') {
						const mine: number[] = [];
						for (const [x, y] of p.spans) for (let c = x; c < y; c++) if (!bb[c]) mine.push(c, c + 1);
						for (let k = 0; k + 1 < p.spans.length; k++)
							for (let c = p.spans[k][1]; c < p.spans[k + 1][0]; c++) if (bb[c]) mine.push(c, c + 1);
						for (const q of p.subs) mine.push(q.col, q.col + 1);
						for (const [x, y] of p.dels) mine.push(x, y);
						for (const q of p.ins) mine.push(q.col);
						if (mine.length) {
							a = Math.min(...mine);
							b = Math.max(...mine);
						}
					}
					let left = -1;
					let right = Infinity;
					for (const [x, y] of p.spans) {
						if (x < a) left = Math.max(left, Math.min(y, a) - 1);
						if (y > b) right = Math.min(right, Math.max(x, b));
					}
					const range: [number, number] = [left >= 0 ? left : a, right < Infinity ? right + 1 : b];
					own[i] = range;
					l = Math.min(l, range[0]);
					r = Math.max(r, range[1]);
				});
				lo = l;
				hi = r;
			}
			const cut = (p: AllelePlacement, i: number): AllelePlacement =>
				p.how === 'unplaced'
					? p
					: {
							...p,
							spans: p.spans
								.map(([x, y]) => [Math.max(x, own[i]?.[0] ?? lo), Math.min(y, own[i]?.[1] ?? hi)] as [number, number])
								.filter(([x, y]) => y > x)
						};
			// A caller's row has two halves, one per copy. A copy called as the
			// reference is left empty, so a heterozygous call is half the row's height
			// and a homozygous one all of it.
			const isRef = band.site.alleles.map((al) => al.change.kind === 'ref');
			const copies = placed2.map(cut) as [AllelePlacement, AllelePlacement];
			// Which copy goes in the top half. A phased record keeps its order: the
			// halves are its two haplotypes. Unphased, the order of the genotype means
			// nothing, so the alternate allele always goes on top.
			const phased = !!band.site.call.phased;
			const order: [number, number] = !phased && isRef[0] && !isRef[1] ? [1, 0] : [0, 1];
			// As written, an allele may still be one the graph has, written elsewhere:
			// said in the tooltip, not drawn.
			const sameAsPath =
				asWritten &&
				band.site.alleles.some(
					(a, ai) => !isRef[ai] && placed2[ai].how === 'record' && placeAllele(tb, edges, site, turn(a.seq)).how === 'graph'
				);
			return { band, copies, fullPlaced, lo, hi, hot, hotLo, hotHi, order, isRef, phased, sameAsPath, lane: 0 };
		});
		// Records of one caller that change the same bases go on further rows.
		const ends = new Map<number, number[]>();
		for (const t of [...tracks].sort((x, y) => x.hotLo - y.hotLo)) {
			const set = t.band.site.call.set ?? 0;
			let lanes = ends.get(set);
			if (!lanes) ends.set(set, (lanes = []));
			let lane = lanes.findIndex((end) => end <= t.hotLo);
			if (lane < 0) lane = lanes.length < MAX_LANES ? lanes.length : 0;
			lanes[lane] = Math.max(lanes[lane] ?? 0, t.hotHi, t.hotLo + 1);
			t.lane = lane;
		}
		return tracks;
	});

	/** What each call's marker covers: the columns where a called copy leaves the reference. */
	const hotByKey = $derived.by(() => {
		const out = new Map<string, [number, number][]>();
		for (const t of genoTracks) if (t.hot.length) out.set(t.band.key, t.hot);
		return out;
	});
	const hotOf = (band: (typeof callBands)[number]) => hotByKey.get(band.key) ?? band.hot;

	// Bases the reads or the calls put in that no node of the graph has: they get
	// columns of their own, on a white background, so they can be read like the
	// rest. An insertion longer than its columns is a bar with its length.
	let expandIns = $state(true);
	const INS_MAX = 24;
	/** Inserted columns before a column: column → how many. */
	const slots = $derived.by(() => {
		const m = new Map<number, number>();
		// Reference-centric columns are a linear genome browser's: an insertion is a
		// mark between two columns, as there, not columns of its own.
		if (!expandIns || !pile || folded) return m;
		const want = (col: number, len: number) => m.set(col, Math.max(m.get(col) ?? 0, Math.min(len, INS_MAX)));
		for (const t of genoTracks)
			t.copies.forEach((p, i) => {
				if (!t.isRef[i] && p.how !== 'unplaced') for (const q of p.ins) want(q.col, q.seq.length);
			});
		// A read's own insertion gets columns when another read has one there too.
		for (const r of pile.reads) for (const q of r.ins) if (!q.clip && pile.inserted[q.col] >= 2) want(q.col, q.seq.length);
		return m;
	});
	const slotIdx = $derived.by(() => {
		const cols = [...slots.keys()].sort((a, b) => a - b);
		const cum = [0];
		for (const c of cols) cum.push(cum[cum.length - 1] + (slots.get(c) ?? 0));
		return { cols, cum };
	});
	/** Inserted columns before column `col` (`incl`: and the ones just before it). */
	function slotsBefore(col: number, incl: boolean): number {
		const { cols, cum } = slotIdx;
		let lo = 0;
		let hi = cols.length;
		while (lo < hi) {
			const mid = (lo + hi) >> 1;
			if (incl ? cols[mid] <= col : cols[mid] < col) lo = mid + 1;
			else hi = mid;
		}
		return cum[lo];
	}
	/** Where a column starts on screen, in columns, after any inserted ones before it. */
	const dcol = (col: number) => col + slotsBefore(Math.floor(col), true);
	/** Where a stretch that ends before `col` ends: before any inserted columns there. */
	const dend = (col: number) => col + slotsBefore(Math.ceil(col), false);
	/** The column at a place on screen (inside inserted columns: the column after them). */
	function ucol(d: number): number {
		const { cols, cum } = slotIdx;
		for (let i = 0; i < cols.length; i++) {
			const start = cols[i] + cum[i];
			if (d < start) return d - cum[i];
			if (d < start + (slots.get(cols[i]) ?? 0)) return cols[i] - 0.01;
		}
		return d - cum[cols.length];
	}

	// --- geometry ---------------------------------------------------------------
	const GUTTER = 76;
	// The ruler holds, top to bottom: coordinates, the calls' markers, the node track.
	/**
	 * The node track is a small graph: the reference's nodes in a row just above
	 * their bases, a node off it raised one level per node between it and the
	 * reference, and lines for the edges that are not two nodes side by side.
	 */
	const LEVEL_H = 15;
	/** Three rows at most: the reference and two above it. */
	const MAX_LEVEL = 2;
	const nodeGraph = $derived.by(() => {
		const level = new Map<string, number>();
		if (!grid || !ok || !gfa) return { level, edges: [] as [number, number, boolean][], top: 0 };
		const blocks = grid.blocks;
		const at = new Map(blocks.map((b, i) => [b.segId, i]));
		// The graph's links, both ways. Two drawn nodes are joined by an edge when a
		// link joins them, or a run of nodes not drawn here does (dashed, `hidden`).
		const links = new Map<string, string[]>();
		const add = (x: string, y: string) => {
			const l = links.get(x);
			if (l) l.push(y);
			else links.set(x, [y]);
		};
		for (const l of gfa.links) {
			add(l.from, l.to);
			add(l.to, l.from);
		}
		const nbr: number[][] = blocks.map(() => []);
		const edges: [number, number, boolean][] = [];
		const seen = new Set<string>();
		const join = (a: number, b: number, hidden: boolean) => {
			const [x, y] = blocks[a].colStart < blocks[b].colStart ? [a, b] : [b, a];
			const k = `${x}:${y}`;
			if (a === b || seen.has(k)) return;
			seen.add(k);
			nbr[a].push(b);
			nbr[b].push(a);
			edges.push([x, y, hidden]);
		};
		blocks.forEach((b, a) => {
			for (const n of links.get(b.segId) ?? []) {
				const j = at.get(n);
				if (j != null) {
					join(a, j, false);
					continue;
				}
				// Through nodes not drawn here, up to a few dozen of them.
				const visited = new Set([b.segId, n]);
				let front = [n];
				for (let step = 0; step < 40 && front.length; step++) {
					const next: string[] = [];
					for (const x of front)
						for (const y of links.get(x) ?? []) {
							if (visited.has(y)) continue;
							visited.add(y);
							const k = at.get(y);
							if (k != null) join(a, k, true);
							else next.push(y);
						}
					front = next.slice(0, 200);
				}
			}
		});
		// Levels, left to right: a node off the reference one level up from it. At
		// a fork off such a node, the branch most haplotypes take stays on its
		// level and the others go one up, so an insertion with small bubbles in it
		// is one row with those bubbles' alleles above it.
		const support = blocks.map((_, i) => grid.rows.reduce((n, r) => n + (r.cells[i] != null ? r.multiplicity : 0), 0));
		const rightOf = blocks.map(() => [] as number[]);
		const leftOf = blocks.map(() => [] as number[]);
		for (const [x, y] of edges) {
			rightOf[x].push(y);
			leftOf[y].push(x);
		}
		const main = (from: number[]) => from.reduce((m, j) => (m < 0 || support[j] > support[m] ? j : m), -1);
		const lv = blocks.map((b) => (b.isBackbone ? 0 : Infinity));
		const order = blocks.map((_, i) => i).sort((x, y) => blocks[x].colStart - blocks[y].colStart);
		for (const i of order) {
			if (blocks[i].isBackbone) continue;
			for (const a of leftOf[i]) {
				const l = blocks[a].isBackbone ? 1 : lv[a] + (main(rightOf[a]) === i ? 0 : 1);
				lv[i] = Math.min(lv[i], l);
			}
		}
		// A node entered only from the right (or not at all) takes its level from there.
		for (const i of [...order].reverse()) {
			if (blocks[i].isBackbone || Number.isFinite(lv[i])) continue;
			for (const a of rightOf[i]) if (Number.isFinite(lv[a])) lv[i] = Math.min(lv[i], blocks[a].isBackbone ? 1 : lv[a]);
		}
		let top = 0;
		blocks.forEach((b, i) => {
			const l = Math.min(MAX_LEVEL, Number.isFinite(lv[i]) ? lv[i] : 1);
			level.set(b.segId, l);
			top = Math.max(top, l);
		});
		return { level, edges, top };
	});
	const GRAPH_H = $derived(nodeGraph.top * LEVEL_H);
	const RULER_H = $derived(40 + GRAPH_H);
	/** The node track: one pill per node, just above its bases. Nodes are hovered here only. */
	const NODE_H = 13;
	/** Bottom of the calls' markers. */
	const MARK_Y = $derived(RULER_H - NODE_H - GRAPH_H - 2);
	const REF_H = 16;
	let width = $state(800);
	let height = $state(300);
	// The MSA's walk rows are tall enough for letters; the pileup's are thin strips.
	const HAP_H = $derived(walksOnly ? 14 : 10);
	const COV_H = $derived(walksOnly ? 0 : 46);
	const HAP_BREAK = 8;
	const hapY = (r: number) => r * HAP_H + (hapBreak >= 0 && r >= hapBreak ? HAP_BREAK : 0);
	const hapBandFull = $derived(hapRows.length ? hapY(hapRows.length) + 8 : 0);
	/** Every walk over the reads: a band of at most a third of the panel, scrolled on its own. */
	const hapBand = $derived(
		!walksOnly && walkRows === 'all' ? Math.min(hapBandFull, Math.max(64, Math.round(height * 0.34))) : hapBandFull
	);
	const maxHapScroll = $derived(walksOnly ? 0 : Math.max(0, hapBandFull - hapBand));
	/** Top of the walk rows; without reads they scroll under the reference row. */
	const HAP_TOP = $derived(RULER_H + REF_H + 4);
	// A caller's row: two halves of this height, one per copy of the genome.
	const GENO_H = 8;
	const LANE_H = 2 * GENO_H + 3;
	const MAX_LANES = 3;
	// One row per call set: one caller, or several laid side by side. A caller
	// with records that overlap gets a further row for them.
	const SET_GAP = 3;
	const setRows = $derived(callSets.length > 1 ? callSets : [{ index: 0, name: '' }]);
	const showGeno = $derived(genoTracks.length > 0 || callSets.length > 1);
	const setOf = (t: { band: { site: SiteCall } }) => t.band.site.call.set ?? 0;
	const setLanes = $derived.by(() => {
		const m = new Map<number, number>();
		for (const t of genoTracks) {
			const set = callSets.length > 1 ? setOf(t) : 0;
			m.set(set, Math.max(m.get(set) ?? 1, t.lane + 1));
		}
		return m;
	});
	const setTops = $derived.by(() => {
		const tops: number[] = [];
		const lanes: number[] = [];
		let y = 0;
		for (const cs of setRows) {
			const n = setLanes.get(cs.index) ?? 1;
			tops.push(y);
			lanes.push(n);
			y += n * LANE_H + SET_GAP;
		}
		return { tops, lanes, total: y - SET_GAP };
	});
	const genoBand = $derived(showGeno ? setTops.total + 8 : 0);
	/** Top of half a call row: `slot` is the set's place among those shown, `row` 0 or 1. */
	const genoY = (yGeno: number, slot: number, lane: number, row: number) =>
		yGeno + setTops.tops[slot] + lane * LANE_H + row * GENO_H;
	// Split reads: a strip over them that stays put, with each haplotype's share.
	const READS_TOP = $derived(RULER_H + REF_H + hapBand + COV_H + genoBand + 6);
	const LETTER_MIN_PX = 7.5;

	let canvasEl: HTMLCanvasElement | undefined = $state();
	let wrapEl: HTMLDivElement | undefined = $state();
	let pxPerBp = $state(4);
	let panX = $state(0);
	let scrollY = $state(0);
	/** With reads and every walk shown, how far the walk band is scrolled. */
	let hapScrollY = $state(0);
	/** How far the walk rows are scrolled: with the panel without reads, in their band with them. */
	const hapScroll = $derived(walksOnly ? scrollY : Math.min(hapScrollY, maxHapScroll));
	/** How far down the walk rows are drawn. */
	const hapClipH = $derived(walksOnly ? height - HAP_TOP + 2 : hapBand - 4);
	let userAdjusted = false;
	let selectedRead = $state<PileRead | null>(null);
	let hover = $state<{ x: number; y: number; lines: string[] } | null>(null);

	const matrixW = $derived(Math.max(10, width - GUTTER));
	const stackRowH = $derived(pxPerBp >= LETTER_MIN_PX ? 9 : pxPerBp >= 2 ? 5 : 3);
	/** Squished: the row height at which the last row ends at the bottom edge,
	 * and never taller than a stacked row. */
	// Split reads: a heading over each group of rows.
	const GROUP_H = 18;
	const GROUP_GAP = 6;
	const groupHeads = $derived(splitRows.length ? (splitRows.length + 1) * (GROUP_H + GROUP_GAP) : 0);
	/** The row height at which the last row ends at the bottom edge. */
	const fillRowH = $derived(pile?.rows ? (height - READS_TOP - 8 - groupHeads) / pile.rows : 0);
	// Stacked rows are thin when zoomed out, so many reads fit. When every row
	// fits with room to spare, the rows take that room instead (up to the full
	// 9 px), so a window with few rows of reads does not sit thin over empty space.
	const rowH = $derived(
		squish && pile?.rows
			? Math.min(stackRowH, Math.max(0.2, fillRowH))
			: Math.max(stackRowH, Math.min(9, Math.floor(fillRowH)))
	);
	const totalBp = $derived(grid?.totalBp ?? 0);
	/** Columns on screen end to end, inserted ones included. */
	const dispTotal = $derived(totalBp + (slotIdx.cum[slotIdx.cum.length - 1] ?? 0));
	/** Where each group's first row starts, below READS_TOP. */
	const groupTops = $derived.by(() => {
		const tops: number[] = [];
		let y = 0;
		for (const n of pile?.groupRows ?? [0]) {
			if (splitRows.length) y += GROUP_H;
			tops.push(y);
			y += n * rowH + (splitRows.length ? GROUP_GAP : 0);
		}
		return { tops, total: y };
	});
	const maxScrollY = $derived(
		walksOnly
			? Math.max(0, Math.ceil(hapBand - (height - HAP_TOP)))
			: Math.max(0, Math.ceil(groupTops.total - (height - READS_TOP) + 8))
	);

	function clamp() {
		const minPan = matrixW - dispTotal * pxPerBp - 30;
		panX = Math.min(30, Math.max(Math.min(30, minPan), panX));
		scrollY = Math.min(maxScrollY, Math.max(0, scrollY));
	}
	/** The columns a stretch of the reference has in this window, or null. */
	function refCols(r: { start: number; end: number }): [number, number] | null {
		let lo = Infinity;
		let hi = -Infinity;
		for (const b of grid?.blocks ?? []) {
			if (!b.isBackbone || b.refStart == null) continue;
			const s = Math.max(r.start, b.refStart);
			const e = Math.min(r.end, b.refStart + b.bpLen);
			if (e < s) continue;
			lo = Math.min(lo, b.colStart + (s - b.refStart));
			hi = Math.max(hi, b.colStart + (e - b.refStart));
		}
		return lo === Infinity ? null : [lo, Math.max(hi, lo + 1)];
	}
	// The key to the colors, drawn in the panel's corner. Plain while nothing is
	// selected (gray is the reference, gold the alt nodes); with walks selected it
	// says what each group of reads is.
	const LEGEND_W = 216;
	const legendKey = $derived.by((): { title: string | null; items: { color: string; text: string }[] } | null => {
		if (!legend || !ok || !grid) return null;
		const gray = lightMode ? '#cbd5e1' : '#596170';
		// Linear mode has no alt nodes to key.
		const altKey = grid.blocks.some((b) => !b.isBackbone) ? [{ color: strand.alt, text: 'alt nodes' }] : [];
		if (!walksOnly && readColor === 'strand')
			return {
				title: null,
				items: [
					{ color: strand.fwd, text: 'forward read' },
					{ color: strand.rev, text: 'reverse read' },
					...altKey
				]
			};
		if (!walksOnly && splitRows.length)
			return {
				title: 'Reads, by the selected walk each fits best',
				items: [
					...splitRows.map((r, i) => ({
						color: splitColor(i),
						text: r.isReference ? `fits ${refName}` : `fits the selected ${walksName(r.multiplicity)}`
					})),
					{ color: SPLIT_TIE, text: 'fits several equally' },
					{ color: strand.alt, text: 'an allele its own walk does not have' }
				]
			};
		return {
			title: null,
			items: [
				{ color: gray, text: 'reference' },
				...altKey
			]
		};
	});
	const legendH = $derived(legendKey ? 10 + (legendKey.title ? 15 : 0) + legendKey.items.length * 14 : 0);
	/** The columns of what is selected, for the spotlight. */
	const spotCols = $derived.by((): [number, number] | null => {
		if (!grid || !ok) return null;
		const band = activeCallKey ? callBands.find((b) => b.key === activeCallKey) : null;
		if (band) return [band.c0, Math.max(band.c1, band.c0 + 1)];
		if (spotRef) return refCols(spotRef);
		let lo = Infinity;
		let hi = -Infinity;
		for (const b of grid.blocks)
			if (selSet.has(b.segId)) {
				lo = Math.min(lo, b.colStart);
				hi = Math.max(hi, b.colStart + b.bpLen);
			}
		for (const f of folded?.folds.values() ?? [])
			if (selSet.has(f.segId)) {
				lo = Math.min(lo, f.c0);
				hi = Math.max(hi, f.c1, f.c0 + 1);
			}
		return lo === Infinity ? null : [lo, hi];
	});
	function fit() {
		userAdjusted = false;
		if (!grid || !ok) return;
		// Open on the selected call with room around it (zooming out shows the rest of
		// the window), else on the selected node, else on the whole window.
		const band = focus?.callKey ? callBands.find((b) => b.key === focus.callKey) : null;
		const want = new Set(focus?.segIds ?? []);
		const sel = grid.blocks.filter((b) => (want.size ? want.has(b.segId) : b.isSelected && !region));
		let c0 = 0;
		let c1 = totalBp;
		const refAt = !band && focus?.ref ? refCols(focus.ref) : null;
		if (band) [c0, c1] = [band.c0 - 50, band.c1 + 50];
		else if (refAt) [c0, c1] = [refAt[0] - 50, refAt[1] + 50];
		else if (sel.length && (want.size || !region))
			[c0, c1] = [
				Math.min(...sel.map((b) => b.colStart)) - 40,
				Math.max(...sel.map((b) => b.colStart + b.bpLen)) + 40
			];
		const d0 = dcol(Math.max(0, c0)) + Math.min(0, c0);
		const d1 = dend(Math.min(totalBp, c1)) + Math.max(0, c1 - totalBp);
		const span = Math.max(40, d1 - d0);
		pxPerBp = Math.min(26, Math.max(0.02, matrixW / span));
		panX = matrixW / 2 - ((d0 + d1) / 2) * pxPerBp;
		scrollY = 0;
		clamp();
	}
	function zoomBy(f: number, aboutPx?: number) {
		userAdjusted = true;
		const px = aboutPx ?? matrixW / 2;
		const bp = (px - panX) / pxPerBp;
		pxPerBp = Math.min(26, Math.max(Math.min(0.5, matrixW / Math.max(1, dispTotal)), pxPerBp * f));
		panX = px - bp * pxPerBp;
		clamp();
	}

	// Re-fit when the window or what it is centered on changes.
	let lastKey = '';
	let lastColumns = untrack(() => columns);
	let lastBlocks: MsaBlock[] = [];
	$effect(() => {
		const key = `${grid?.window?.start}:${grid?.window?.end}:${grid?.selectedSegId}:${totalBp}`;
		const mode = columns;
		const blocks = grid?.blocks ?? [];
		width;
		untrack(() => {
			if (mode !== lastColumns && userAdjusted && lastBlocks.length && blocks.length) {
				// Other columns for the same window: keep the place that was in the middle.
				const mid = ucol((matrixW / 2 - panX) / pxPerBp);
				const at = Math.max(0, lastBlocks.findIndex((b) => mid < b.colStart + b.bpLen));
				let off = Math.max(0, mid - lastBlocks[at].colStart);
				let now = blocks.find((b) => b.segId === lastBlocks[at].segId);
				if (!now) {
					const next = lastBlocks.slice(at).find((b) => b.isBackbone);
					now = next && blocks.find((b) => b.segId === next.segId);
					off = 0;
				}
				if (now) panX = matrixW / 2 - dcol(now.colStart + off) * pxPerBp;
				clamp();
				lastKey = key;
			} else if (key !== lastKey || !userAdjusted) {
				lastKey = key;
				fit();
			}
			lastColumns = mode;
			lastBlocks = blocks;
		});
	});

	/** Columns on screen. */
	const visibleCols = $derived([Math.max(0, ucol(-panX / pxPerBp)), Math.min(totalBp, ucol((matrixW - panX) / pxPerBp))] as const);
	// Tell the graph view what is on screen here, so it can say what a click would do.
	$effect(() => {
		if (!grid || !ok) return;
		const [v0, v1] = visibleCols;
		const segs = new Set<string>();
		const windowSegs = new Set<string>();
		for (const b of grid.blocks) {
			windowSegs.add(b.segId);
			if (b.colStart < v1 && b.colStart + b.bpLen > v0) segs.add(b.segId);
		}
		// A folded node is where the reference columns it replaces are.
		for (const f of folded?.folds.values() ?? []) {
			windowSegs.add(f.segId);
			if (f.c0 < v1 && Math.max(f.c1, f.c0 + 1) > v0) segs.add(f.segId);
		}
		const calls = new Set<string>();
		const windowCalls = new Set<string>();
		for (const b of callBands) {
			windowCalls.add(b.key);
			if (b.c0 < v1 && b.c1 > v0) calls.add(b.key);
		}
		// The reference on screen: the reference blocks' own positions, clipped to the view.
		let r0 = Infinity;
		let r1 = -Infinity;
		for (const b of grid.blocks) {
			if (!b.isBackbone || b.refStart == null) continue;
			const a = Math.max(v0, b.colStart);
			const z = Math.min(v1, b.colStart + b.bpLen);
			if (z <= a) continue;
			r0 = Math.min(r0, b.refStart + (a - b.colStart));
			r1 = Math.max(r1, b.refStart + (z - b.colStart));
		}
		const ref = r0 < r1 ? { start: Math.floor(r0), end: Math.ceil(r1) } : null;
		untrack(() => onVisible?.({ segs, calls, windowSegs, windowCalls, ref }));
	});
	// Asked to show a node or a call: pan to it when it is in the window and off
	// screen. On screen already, nothing moves.
	let focusSeen = -1;
	$effect(() => {
		const f = focus;
		if (!f || !grid || !ok) return;
		callBands;
		untrack(() => {
			if (f.nonce === focusSeen) return;
			let lo = Infinity;
			let hi = -Infinity;
			const band = f.callKey ? callBands.find((b) => b.key === f.callKey) : null;
			if (band) [lo, hi] = [band.c0, band.c1];
			const refAt = !band && f.ref ? refCols(f.ref) : null;
			if (refAt) [lo, hi] = refAt;
			const want = new Set(refAt ? [] : (f.segIds ?? []));
			if (!band)
				for (const b of grid.blocks)
					if (want.has(b.segId)) {
						lo = Math.min(lo, b.colStart);
						hi = Math.max(hi, b.colStart + b.bpLen);
					}
			if (!band)
				for (const f of folded?.folds.values() ?? [])
					if (want.has(f.segId)) {
						lo = Math.min(lo, f.c0);
						hi = Math.max(hi, f.c1, f.c0 + 1);
					}
			if (lo === Infinity) return;
			focusSeen = f.nonce;
			const [v0, v1] = visibleCols;
			if (!f.center && lo < v1 && hi > v0) return;
			userAdjusted = true;
			// Asked to center it: in the middle, zoomed out as far as it takes to show it whole.
			const span = dend(hi) - dcol(lo);
			if (f.center && span * pxPerBp > matrixW * 0.8) pxPerBp = Math.max(0.02, (matrixW * 0.8) / Math.max(1, span));
			panX = matrixW / 2 - ((dcol(lo) + dend(hi)) / 2) * pxPerBp;
			clamp();
		});
	});

	/** Blocks the pointer in the graph view is on, and the node under the pointer here. */
	const linkSet = $derived(new Set(hoverSegIds ?? []));
	let ownHover = $state<string | null>(null);
	/** The one node under the pointer on the node track (ownHover is the drawn node of the graph view that holds it). */
	let ownHoverSeg = $state<string | null>(null);
	let ownHoverCall = $state<string | null>(null);
	$effect(() => {
		const seg = ownHoverSeg;
		untrack(() => onHoverExact?.(seg));
	});
	function setOwnHover(seg: string | null, call: string | null) {
		if (seg !== ownHover) {
			ownHover = seg;
			onHoverNode?.(seg);
		}
		if (call !== ownHoverCall) {
			ownHoverCall = call;
			onHoverCall?.(call);
		}
	}
	/** Per block, which drawn node of the graph view it belongs to, as a count. */
	const groupIdx = $derived.by(() => {
		const out: number[] = [];
		let n = -1;
		let last: string | undefined;
		for (const b of grid?.blocks ?? []) {
			const g = b.group ?? b.segId;
			if (g !== last) n++;
			last = g;
			out.push(n);
		}
		return out;
	});

	$effect(() => {
		if (!wrapEl) return;
		const ro = new ResizeObserver(() => {
			if (!wrapEl) return;
			width = wrapEl.clientWidth;
			height = wrapEl.clientHeight;
		});
		ro.observe(wrapEl);
		return () => ro.disconnect();
	});

	// --- drawing ----------------------------------------------------------------
	let raf = 0;
	let drawnKey = $state('');
	const wantKey = $derived(`${pile?.reads.length}:${totalBp}:${width}:${height}`);
	$effect(() => {
		onSettled?.(!gfa ? !loadingFullGraph : !pile || drawnKey === wantKey);
	});
	$effect(() => {
		pile;
		grid;
		theme;
		selSet;
		spotlight;
		spotCols;
		legendKey;
		notes;
		diffs;
		callBands;
		setRows;
		genoBand;
		genoTracks;
		groupTops;
		groupIdx;
		folded;
		hapRows;
		rowHighlights;
		linkSet;
		ownHover;
		ownHoverSeg;
		pointCallKeys;
		ownHoverCall;
		hoverCallKey;
		splitRows;
		activeCallKey;
		pxPerBp;
		panX;
		scrollY;
		hapScroll;
		hapBand;
		width;
		height;
		selectedRead;
		rowH;
		readColor;
		onCompare;
		compareRow;
		slots;
		slotHover;
		badRef;
		minMapq;
		shadeMapq;
		shadeQual;
		showClips;
		readBases;
		// A timer, not an animation frame: frames stop in a hidden tab, and the page's
		// ready signal waits for this draw.
		if (raf) return;
		raf = window.setTimeout(() => {
			raf = 0;
			draw();
		}, 16);
	});

	/** Per column, whether it is the reference's. */
	const bbCols = $derived.by(() => {
		const m = new Uint8Array(grid && ok ? grid.totalBp : 0);
		if (grid && ok) for (const b of grid.blocks) if (b.isBackbone) m.fill(1, b.colStart, b.colStart + b.bpLen);
		return m;
	});
	const strand = $derived(
		lightMode
			? { fwd: '#9db4d6', rev: '#d3a9b8', line: '#94a3b8', del: '#0f172a', ins: '#7c3aed', clip: '#ea580c', alt: '#f59e0b', altText: '#422006' }
			: { fwd: '#5b7396', rev: '#8a5f70', line: '#64748b', del: '#ffffff', ins: '#c084fc', clip: '#fb923c', alt: '#fbbf24', altText: '#422006' }
	);
	/** A read where it matches the reference, when reads are colored by that. */
	const matchFill = $derived(lightMode ? '#c3c8d0' : '#596170');
	/** The haplotype row the reads are compared to. */
	const compareFill = $derived(lightMode ? '#6b7280' : '#b6bdc9');

	// Non-null only while the panel is drawn for a PNG, at this pixel ratio.
	let exportScale: number | null = null;
	/** The panel's view drawn at `scale` pixels per CSS pixel, on a canvas of its own. */
	function renderImage(scale: number): HTMLCanvasElement | null {
		if (!canvasEl) return null;
		exportScale = scale;
		draw();
		const out = document.createElement('canvas');
		out.width = canvasEl.width;
		out.height = canvasEl.height;
		out.getContext('2d')?.drawImage(canvasEl, 0, 0);
		exportScale = null;
		draw();
		return out;
	}
	$effect(() => {
		if (canvasEl) untrack(() => onReady?.({ renderImage }));
	});
	function draw() {
		if (!canvasEl) return;
		const ctx = canvasEl.getContext('2d');
		if (!ctx) return;
		const dpr = exportScale ?? (window.devicePixelRatio || 1);
		if (canvasEl.width !== Math.round(width * dpr) || canvasEl.height !== Math.round(height * dpr)) {
			canvasEl.width = Math.round(width * dpr);
			canvasEl.height = Math.round(height * dpr);
		}
		ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
		ctx.fillStyle = theme.background;
		ctx.fillRect(0, 0, width, height);
		if (!grid || !ok || !pile) return;

		const k = pxPerBp;
		const X = (col: number) => GUTTER + panX + dcol(col) * k;
		/** The right edge of a stretch ending before `col`. */
		const XE = (col: number) => GUTTER + panX + dend(col) * k;
		/**
		 * Columns a read or a call skips, from `a` to `b`: where they are on the
		 * compared row (`on`; null: all of them), a deletion, dark with a bright
		 * line; elsewhere (another allele's node it goes round), a faint hairline.
		 */
		const gapMarks = (
			a: number,
			b: number,
			y: number,
			h: number,
			on: Uint8Array | null,
			fill: string,
			alpha: number,
			shared: string | null = null
		) => {
			// 0: a deletion from the compared row; 1: a reference base the compared row
			// skips too (a deletion it shares, drawn in `shared`); 2: an allele's node
			// it goes round.
			const kind = (c: number) => (!on || on[c] ? 0 : shared && bbCols[c] ? 1 : 2);
			// A deletion's line is a quarter of the row at most, so a deleted stretch
			// never reads as a thin read.
			// It is whole device pixels on a device pixel, or a thin line between two
			// is smeared over both and reads as gray.
			const px = 1 / (window.devicePixelRatio || 1);
			const delH = Math.max(px, Math.min(2, Math.round(h / 4 / px) * px));
			const delY = Math.round((y + h / 2 - delH / 2) / px) * px;
			for (let c = a; c < b; ) {
				const kd = kind(c);
				let e = c + 1;
				while (e < b && kind(e) === kd) e++;
				const x0 = X(c);
				const w = XE(e) - x0;
				if (kd === 0) {
					ctx.fillStyle = theme.background;
					ctx.fillRect(x0, y, w, h);
					ctx.fillStyle = strand.del;
					ctx.fillRect(x0, delY, w, delH);
				} else if (kd === 1) {
					ctx.fillStyle = shared!;
					ctx.globalAlpha = alpha;
					ctx.fillRect(x0, delY, w, delH);
					ctx.globalAlpha = 1;
				} else {
					ctx.fillStyle = fill;
					ctx.globalAlpha = 0.3 * alpha;
					ctx.fillRect(x0, y + h / 2 - 0.5, w, 1);
					ctx.globalAlpha = 1;
				}
				c = e;
			}
		};
		/** Columns a to b in base colors (letters when there is room): the bases
		 * setting's "alt" and "all". */
		const paintBases = (a: number, b: number, y: number, h: number, withLetters: boolean) => {
			const lo = Math.max(a, c0);
			const hi = Math.min(b, c1 + 1);
			for (let c = lo; c < hi; c++) {
				const ch = colSeq[c] ?? 'N';
				ctx.fillStyle = baseFill(ch, theme);
				ctx.fillRect(X(c), y, Math.max(1, XE(c + 1) - X(c) - (withLetters ? 0.5 : 0)), h);
				if (withLetters) {
					ctx.fillStyle = theme.letter;
					ctx.fillText(ch, X(c) + k / 2, y + h / 2 + 0.5);
				}
			}
		};
		const showBases = k >= 1.5;
		const c0 = Math.max(0, Math.floor(ucol(-panX / k)));
		const c1 = Math.min(totalBp, Math.ceil(ucol((matrixW - panX) / k)));
		const letters = k >= LETTER_MIN_PX;
		const byRef = readColor === 'ref';
		const cmp = onCompare;

		ctx.save();
		ctx.beginPath();
		ctx.rect(GUTTER, 0, matrixW, height);
		ctx.clip();

		// Node bands, full height, and a rule where one drawn node of the graph view
		// ends and the next begins: the nodes a drawn node holds are one band.
		grid.blocks.forEach((b, i) => {
			if (b.colStart + b.bpLen < c0 || b.colStart > c1) return;
			const x0 = X(b.colStart);
			const x1 = XE(b.colStart + b.bpLen);
			const g = groupIdx[i] ?? i;
			// One shade for every node: the rules between drawn nodes tell them apart.
			ctx.fillStyle = theme.nodeBandEven;
			ctx.fillRect(x0, RULER_H, x1 - x0, height - RULER_H);
			if (i > 0 && groupIdx[i - 1] === g) return;
			ctx.strokeStyle = theme.nodeDivider;
			ctx.lineWidth = 1;
			ctx.beginPath();
			ctx.moveTo(Math.round(x0) + 0.5, RULER_H);
			ctx.lineTo(Math.round(x0) + 0.5, height);
			ctx.stroke();
		});
		// The node track: every node a pill of its own, the reference's gray and the
		// others gold. The node under the pointer (here or in the graph view) and the
		// selected one are marked on their pill only: nothing is tinted below.
		const linked = (b: (typeof grid.blocks)[number]) => (ownHoverSeg != null ? b.segId === ownHoverSeg : linkSet.has(b.segId));
		const lined = linkSet.size + selSet.size <= 6;
		const yNode = RULER_H - NODE_H;
		const hoverColor = lightMode ? '#0284c7' : '#7dd3fc';
		const selColor = lightMode ? '#0891b2' : '#67e8f9';
		ctx.font = '600 8.5px ui-sans-serif, system-ui, sans-serif';
		ctx.textBaseline = 'middle';
		ctx.textAlign = 'center';
		grid.blocks.forEach((b) => {
			if (b.colStart + b.bpLen < c0 || b.colStart > c1) return;
			const x0 = X(b.colStart);
			const w = XE(b.colStart + b.bpLen) - x0;
			const gap = w > 5 ? 1 : 0;
			const hov = linked(b);
			const sel = selSet.has(b.segId);
			ctx.fillStyle = hov
				? hoverColor
				: sel
					? selColor
					: b.isBackbone
						? lightMode ? '#94a3b8' : '#64748b'
						: lightMode ? '#f59e0b' : '#d9a21b';
			ctx.beginPath();
			ctx.roundRect(x0 + gap, yNode + 1 - (nodeGraph.level.get(b.segId) ?? 0) * LEVEL_H, Math.max(1, w - 2 * gap), NODE_H - 4, Math.min(3, w / 2));
			ctx.fill();
			if ((hov && (ownHoverSeg != null || lined)) || (sel && lined)) {
				// Its edges, as two hairlines down the view.
				ctx.strokeStyle = hov ? hoverColor : selColor;
				ctx.globalAlpha = 0.45;
				ctx.lineWidth = 1;
				ctx.beginPath();
				for (const x of [x0, x0 + w]) {
					ctx.moveTo(Math.round(x) + 0.5, RULER_H);
					ctx.lineTo(Math.round(x) + 0.5, height);
				}
				ctx.stroke();
				ctx.globalAlpha = 1;
			}
		});
		// The edges, over the pills in a light gray: from the end of one node to the start of the
		// next, except two nodes that touch on the same level.
		{
			const yMid = (l: number) => yNode + 1 + (NODE_H - 4) / 2 - l * LEVEL_H;
			ctx.save();
			ctx.beginPath();
			ctx.rect(GUTTER, 0, matrixW, RULER_H);
			ctx.clip();
			ctx.strokeStyle = lightMode ? '#334155' : '#cbd5e1';
			ctx.lineWidth = 1;
			const path = (a: number, b: number) => {
				const A = grid.blocks[a];
				const B = grid.blocks[b];
				if (Math.max(A.colStart + A.bpLen, B.colStart + B.bpLen) < c0 || Math.min(A.colStart, B.colStart) > c1) return;
				const la = nodeGraph.level.get(A.segId) ?? 0;
				const lb = nodeGraph.level.get(B.segId) ?? 0;
				const xa = XE(A.colStart + A.bpLen);
				const xb = X(B.colStart);
				if (la === lb && Math.abs(xb - xa) < 3) return;
				const ya = yMid(la);
				const yb = yMid(lb);
				// Up out of one node and over whatever lies between, down into the
				// other: an edge never runs under a node it does not touch.
				const yTop = Math.min(ya, yb) - (la === lb ? LEVEL_H / 2 : 0);
				ctx.moveTo(xa - 2, ya);
				ctx.bezierCurveTo(xa + 3, yTop, xb - 3, yTop, xb + 2, yb);
			};
			// Solid: a link of the graph. Dashed: through nodes not drawn here.
			for (const hidden of [false, true]) {
				ctx.setLineDash(hidden ? [3, 2] : []);
				ctx.beginPath();
				for (const [a, b, h] of nodeGraph.edges) if (h === hidden) path(a, b);
				ctx.stroke();
			}
			ctx.setLineDash([]);
			ctx.restore();
		}
		// A folded node, selected or under the pointer in the graph view: a bar under
		// the pills of the reference columns it replaces.
		for (const f of folded?.folds.values() ?? []) {
			const sel = selSet.has(f.segId);
			const link = linkSet.has(f.segId);
			if ((!sel && !link) || f.c1 < c0 || f.c0 > c1) continue;
			const x0 = f.c1 > f.c0 ? X(f.c0) : X(f.c0) - 1.5;
			const w = f.c1 > f.c0 ? Math.max(2, (XE(f.c1) - X(f.c0))) : 3;
			ctx.fillStyle = link ? hoverColor : selColor;
			ctx.fillRect(x0, RULER_H - 3, w, 3);
		}

		// Annotations: an amber arrow down onto the node track over each one's
		// columns, its words beside the arrow.
		const notePlaced: { x0: number; x1: number; y: number }[] = [];
		for (const n of notes ?? []) {
			let lo = Infinity;
			let hi = -Infinity;
			const band = n.callKeys ? callBands.find((b) => n.callKeys!.includes(b.key)) : null;
			if (band) [lo, hi] = [band.c0, Math.max(band.c1, band.c0 + 1)];
			else if (n.ref) {
				const rc = refCols(n.ref);
				if (rc) [lo, hi] = rc;
			} else if (n.segIds) {
				for (const b of grid.blocks)
					if (n.segIds.includes(b.segId)) {
						lo = Math.min(lo, b.colStart);
						hi = Math.max(hi, b.colStart + b.bpLen);
					}
				for (const f of folded?.folds.values() ?? [])
					if (n.segIds.includes(f.segId)) {
						lo = Math.min(lo, f.c0);
						hi = Math.max(hi, f.c1, f.c0 + 1);
					}
			}
			if (lo === Infinity) continue;
			const x = Math.round((X(lo) + XE(hi)) / 2);
			if (x < GUTTER || x > GUTTER + matrixW) continue;
			const tip = MARK_Y - 9;
			ctx.save();
			ctx.fillStyle = '#f59e0b';
			ctx.strokeStyle = '#f59e0b';
			ctx.lineWidth = 2.5;
			ctx.lineCap = 'round';
			ctx.beginPath();
			ctx.moveTo(x, 3);
			ctx.lineTo(x, tip - 7);
			ctx.stroke();
			ctx.beginPath();
			ctx.moveTo(x, tip);
			ctx.lineTo(x - 6, tip - 9);
			ctx.lineTo(x + 6, tip - 9);
			ctx.closePath();
			ctx.fill();
			if (n.text) {
				ctx.font = '600 11px ui-sans-serif, system-ui, sans-serif';
				ctx.textBaseline = 'middle';
				const tw = ctx.measureText(n.text).width;
				const left = x + 8 + tw + 6 > width;
				const tx = left ? x - 8 - tw : x + 8;
				// A label that would cover an earlier one steps down a line.
				let ty = 10;
				while (notePlaced.some((r) => Math.abs(r.y - ty) < 15 && tx - 3 < r.x1 && tx + tw + 3 > r.x0)) ty += 15;
				notePlaced.push({ x0: tx - 3, x1: tx + tw + 3, y: ty });
				ctx.globalAlpha = 0.9;
				ctx.fillStyle = lightMode ? '#ffffff' : '#12151c';
				ctx.fillRect(tx - 3, ty - 8, tw + 6, 15);
				ctx.globalAlpha = 1;
				ctx.fillStyle = lightMode ? '#92400e' : '#fcd34d';
				ctx.textAlign = 'left';
				ctx.fillText(n.text, tx, ty);
			}
			ctx.restore();
		}

		// The variant a link points at: an arrow down onto its marker, and a
		// hairline on through the callers' rows.
		if (pointCallKeys?.size) {
			// One arrow, on the coordinate the link names (every record there is
			// selected), not one per caller: their records may be drawn bases apart.
			const xs: number[] = [];
			for (const band of callBands) {
				if (!pointCallKeys.has(band.key)) continue;
				const pos = band.site.call.vcf?.pos;
				const blk = pos == null ? null : grid.blocks.find((b) => b.isBackbone && b.refStart != null && pos - 1 >= b.refStart && pos - 1 < b.refStart + b.bpLen);
				if (blk && pos != null) {
					const col = blk.colStart + (pos - 1 - blk.refStart!);
					xs.push(Math.round((X(col) + XE(col + 1)) / 2));
				} else {
					const hot = hotOf(band);
					const a = hot.length ? Math.min(...hot.map((h) => h[0])) : band.c0;
					const b = hot.length ? Math.max(...hot.map((h) => Math.max(h[1], h[0]))) : band.c1;
					xs.push(Math.round((X(a) + X(Math.max(b, a))) / 2));
				}
			}
			for (const x of xs.length ? [Math.min(...xs)] : []) {
				if (x < GUTTER || x > GUTTER + matrixW) continue;
				const tip = MARK_Y - 9;
				ctx.fillStyle = '#f59e0b';
				ctx.strokeStyle = '#f59e0b';
				ctx.lineWidth = 2.5;
				ctx.lineCap = 'round';
				ctx.beginPath();
				ctx.moveTo(x, 3);
				ctx.lineTo(x, tip - 7);
				ctx.stroke();
				ctx.beginPath();
				ctx.moveTo(x, tip);
				ctx.lineTo(x - 6, tip - 9);
				ctx.lineTo(x + 6, tip - 9);
				ctx.closePath();
				ctx.fill();
				ctx.lineWidth = 1;
				ctx.globalAlpha = 0.6;
				ctx.setLineDash([3, 3]);
				ctx.beginPath();
				ctx.moveTo(x + 0.5, RULER_H + REF_H);
				ctx.lineTo(x + 0.5, READS_TOP - 4);
				ctx.stroke();
				ctx.setLineDash([]);
				ctx.globalAlpha = 1;
			}
		}

		// Ruler: reference coordinates where there is room.
		ctx.font = '600 10px ui-sans-serif, system-ui, sans-serif';
		ctx.textBaseline = 'middle';
		let lastRight = -Infinity;
		for (const b of grid.blocks) {
			if (b.colStart + b.bpLen < c0 || b.colStart > c1) continue;
			const x0 = Math.max(GUTTER, X(b.colStart));
			const x1 = XE(b.colStart + b.bpLen);
			if (x1 - x0 < 16) continue;
			ctx.fillStyle = theme.rulerText;
			ctx.textAlign = 'left';
			if (x0 + 3 > lastRight) {
				const text = b.isBackbone && b.refStart != null && x1 - x0 > 70 ? (b.refStart + 1).toLocaleString() : '';
				if (!text) continue;
				ctx.fillText(text, x0 + 3, 11);
				lastRight = x0 + 3 + ctx.measureText(text).width + 6;
			}
		}

		// Reference row: the bases of every node's columns.
		const yRef = RULER_H;
		if (letters) {
			ctx.font = `${Math.min(11, Math.floor(k))}px ui-monospace, SFMono-Regular, Menlo, monospace`;
			ctx.textAlign = 'center';
		}
		grid.blocks.forEach((b, i) => {
			if (b.colStart + b.bpLen < c0 || b.colStart > c1) return;
			const seq = blockSeqs[i];
			const j0 = Math.max(0, c0 - b.colStart);
			const j1 = Math.min(b.bpLen, c1 - b.colStart + 1);
			if (k < 1.5 || !seq) {
				ctx.fillStyle = theme.gap;
				ctx.fillRect(X(b.colStart + j0), yRef + 2, XE(b.colStart + j1) - X(b.colStart + j0), REF_H - 4);
				return;
			}
			for (let j = j0; j < j1; j++) {
				const ch = seq[j] ?? 'N';
				ctx.fillStyle = baseFill(ch, theme);
				ctx.globalAlpha = letters ? 0.9 : 0.75;
				ctx.fillRect(X(b.colStart + j), yRef + 1, Math.max(0.5, k - (letters ? 1 : 0)), REF_H - 2);
				ctx.globalAlpha = 1;
				if (letters) {
					ctx.fillStyle = theme.letter;
					ctx.fillText(ch, X(b.colStart + j) + k / 2, yRef + REF_H / 2 + 0.5);
				}
			}
		});

		// The pangenome's haplotypes: which blocks each group passes through.
		const yHap = HAP_TOP - hapScroll;
		ctx.save();
		ctx.beginPath();
		ctx.rect(GUTTER, HAP_TOP - 2, matrixW, hapClipH);
		ctx.clip();
		if (walksOnly && letters) {
			ctx.font = `${Math.min(10, Math.floor(k))}px ui-monospace, SFMono-Regular, Menlo, monospace`;
			ctx.textAlign = 'center';
			ctx.textBaseline = 'middle';
		}
		hapRows.forEach((row, r) => {
			const y = yHap + hapY(r);
			if (y + HAP_H < HAP_TOP - 2 || y > height) return;
			grid.blocks.forEach((b, i) => {
				if (b.colStart + b.bpLen < c0 || b.colStart > c1) return;
				const x0 = X(b.colStart);
				const w = XE(b.colStart + b.bpLen) - x0;
				if (row.cells[i] == null) {
					if (b.isBackbone) {
						// It skips reference bases: a deletion, as in the reads.
						ctx.fillStyle = strand.del;
						ctx.globalAlpha = 0.85;
						ctx.fillRect(x0, y + HAP_H / 2 - 1, w, 2);
						ctx.globalAlpha = 1;
					} else {
						ctx.fillStyle = theme.gap;
						ctx.fillRect(x0, y + HAP_H / 2 - 0.5, w, 1);
					}
				} else {
					// Gold where a row leaves the reference; when reads are compared to a
					// row, that row is gray and gold is where another leaves it.
					const same = byRef ? cmp.byBlock[i] : b.isBackbone;
					// A row picked to split the reads by is in its group's color all the
					// way across, fainter where it runs along the reference.
					const pick = splitRows.indexOf(row);
					// With no reads there is nothing to split, but a selected row is still
					// in the color it is traced in up in the graph, all the way across.
					const traced = pick < 0 && walksOnly ? pickColors.get(row.key) : undefined;
					if (pick >= 0) {
						ctx.fillStyle = splitColor(pick);
						ctx.globalAlpha = b.isBackbone ? 0.5 : 1;
					} else if (traced) {
						ctx.fillStyle = traced;
						ctx.globalAlpha = b.isBackbone ? 0.5 : 1;
					} else
						ctx.fillStyle =
							byRef && row === compareRow ? compareFill : same ? (lightMode ? '#cbd5e1' : '#475569') : strand.alt;
					if (showBases && pick < 0 && (readBases === 'all' || (readBases === 'alt' && !b.isBackbone)))
						// The bases setting: the row's bases in their colors, as the reads'.
						paintBases(b.colStart, b.colStart + b.bpLen, y + 1, HAP_H - 2, walksOnly && letters);
					else ctx.fillRect(x0, y + 1, Math.max(1, w), HAP_H - 2);
					ctx.globalAlpha = 1;
				}
			});
			// Reference-centric: the small alleles the row carries, as marks.
			const mk = folded?.marks.get(row.key);
			if (!mk) return;
			for (const [a, b] of mk.dels) {
				if (b < c0 || a > c1) continue;
				ctx.fillStyle = theme.background;
				ctx.fillRect(X(a), y + 1, (XE(b) - X(a)), HAP_H - 2);
				ctx.fillStyle = strand.del;
				ctx.fillRect(X(a), y + HAP_H / 2 - 0.75, (XE(b) - X(a)), 1.5);
			}
			for (const q of mk.subs) {
				if (q.col < c0 || q.col > c1) continue;
				ctx.fillStyle = baseFill(q.base, theme);
				ctx.fillRect(X(q.col), y + 1, Math.max(1.5, k), HAP_H - 2);
				if (letters) {
					ctx.font = '8px ui-monospace, SFMono-Regular, Menlo, monospace';
					ctx.textAlign = 'center';
					ctx.fillStyle = theme.letter;
					ctx.fillText(q.base, X(q.col) + k / 2, y + HAP_H / 2 + 0.5);
				}
			}
			for (const q of mk.ins) {
				if (q.col < c0 - 1 || q.col > c1 + 1) continue;
				// An insertion: an I-beam between two columns, as IGV draws one.
				ctx.fillStyle = strand.ins;
				ctx.fillRect(X(q.col) - 1, y, 2, HAP_H);
				ctx.fillRect(X(q.col) - 3, y, 6, 1.5);
				ctx.fillRect(X(q.col) - 3, y + HAP_H - 1.5, 6, 1.5);
			}
		});
		if (hapBreak >= 0) {
			// The break between the most common paths and the ones the reads picked.
			ctx.fillStyle = theme.gap;
			const yb = yHap + hapBreak * HAP_H + HAP_BREAK / 2 - 0.5;
			for (let x = GUTTER + 2; x < width; x += 6) ctx.fillRect(x, yb, 2, 1);
		}
		ctx.restore();

		// Coverage: reads on each column, with the share that differs from the node
		// colored by base (and deletions dark), as in a genome browser.
		const yCov = RULER_H + REF_H + hapBand;
		const covMax = Math.max(1, pile.maxDepth);
		const step = Math.max(1, Math.floor(1 / k));
		for (let c = c0; c < c1; c += step) {
			let d = 0;
			let at = c;
			for (let j = c; j < Math.min(c1, c + step); j++)
				// Depth already counts the reads that delete a base there.
				if (pile.depth[j] > d) {
					d = pile.depth[j];
					at = j;
				}
			if (d === 0) continue;
			const x = X(c);
			const w = Math.max(1, k * step - (k > 3 ? 0.5 : 0));
			const h = (d / covMax) * (COV_H - 6);
			const base = yCov + COV_H - 2;
			ctx.fillStyle = lightMode ? '#cbd5e1' : '#3b4658';
			ctx.fillRect(x, base - h, w, h);
			const diff = pile.mismatch[0][at] + pile.mismatch[1][at] + pile.mismatch[2][at] + pile.mismatch[3][at] + pile.deleted[at];
			if (diff >= 2 && diff / d >= 0.15) {
				let y = base;
				const part = (n: number, color: string) => {
					if (!n) return;
					const ph = (n / covMax) * (COV_H - 6);
					ctx.fillStyle = color;
					ctx.fillRect(x, y - ph, w, ph);
					y -= ph;
				};
				part(pile.mismatch[0][at], theme.A);
				part(pile.mismatch[1][at], theme.C);
				part(pile.mismatch[2][at], theme.G);
				part(pile.mismatch[3][at], theme.T);
				part(pile.deleted[at], strand.del);
			}
			if (pile.inserted[at] >= 2 && pile.inserted[at] / d >= 0.15) {
				ctx.fillStyle = strand.ins;
				ctx.fillRect(x - 1, base - h - 3, 2, h + 3);
			}
		}

		// Where the reads agree on a difference from the node: a tick over the
		// coverage, brighter on a node off the reference.
		for (const d of diffs) {
			if (d.c1 < c0 || d.c0 > c1) continue;
			const x0 = X(d.c0);
			const w = Math.max(3, (XE(d.c1) - X(d.c0)));
			ctx.fillStyle = d.alt ? '#f43f5e' : lightMode ? '#fb7185' : '#9f1239';
			ctx.fillRect(x0 + (k * (d.c1 - d.c0)) / 2 - w / 2, yCov - 1, w, d.alt ? 5 : 3);
		}

		// The calls, one row per caller, drawn like reads on the columns their
		// alleles run through. The row has two halves, one per copy of the genome: a
		// call on one copy fills half the height, a call on both all of it, and a
		// copy called as the reference is left empty.
		const yGeno = yCov + COV_H + 5;
		if (showGeno) {
			const GH = GENO_H;
			if (letters) {
				ctx.font = `${Math.min(8, Math.floor(k))}px ui-monospace, SFMono-Regular, Menlo, monospace`;
				ctx.textAlign = 'center';
			}
			const outline = lightMode ? '#111827' : '#ffffff';
			setRows.forEach((cs, slot) => {
				// With several callers, each one's rows are filled with its color.
				const rowFill = callSets.length > 1 ? callSetColor(cs.index) : matchFill;
				const mine = genoTracks.filter((t) => callSets.length < 2 || setOf(t) === cs.index);
				for (let lane = 0; lane < setTops.lanes[slot]; lane++) {
					const inLane = mine.filter((t) => t.lane === lane).sort((a, b) => a.lo - b.lo);
					const yTop = genoY(yGeno, slot, lane, 0);
					ctx.fillStyle = theme.gap;
					ctx.fillRect(X(c0), yTop + GH - 0.5, (XE(c1) - X(c0)), 1);
					for (let row = 0; row < 2; row++) {
						const y = yTop + row * GH;
						// Phased records, one after another: each half is one haplotype, so
						// the calls on it are joined, through the records where that
						// haplotype is called as the reference.
						let prev: (typeof inLane)[number] | null = null;
						ctx.fillStyle = rowFill;
						ctx.globalAlpha = 0.7;
						for (const t of inLane) {
							if (!t.phased) continue;
							if (prev && prev.band.site.call.ps === t.band.site.call.ps && t.lo > prev.hi && t.lo >= c0 && prev.hi <= c1)
								ctx.fillRect(XE(prev.hi), y + GH / 2 - 0.75, X(t.lo) - XE(prev.hi), 1.5);
							if (t.isRef[t.order[row]]) ctx.fillRect(X(t.lo), y + GH / 2 - 0.75, (XE(t.hi) - X(t.lo)), 1.5);
							prev = t;
						}
						ctx.globalAlpha = 1;
						for (const t of inLane) {
							if (t.hi < c0 || t.lo > c1) continue;
							if (badRef.has(t.band.key)) {
								// REF is not the reference's sequence: invalid as written. A
								// dashed red box over its site, across both halves, and no bases.
								if (row === 0) {
									const bad = lightMode ? '#dc2626' : '#f87171';
									ctx.save();
									ctx.strokeStyle = bad;
									ctx.lineWidth = 1.5;
									ctx.setLineDash([3, 2]);
									ctx.strokeRect(X(t.lo) + 0.75, y + 0.75, Math.max(4, XE(t.hi) - X(t.lo)) - 1.5, 2 * GH - 1.5);
									ctx.setLineDash([]);
									ctx.font = '600 8px ui-sans-serif, system-ui, sans-serif';
									ctx.textAlign = 'left';
									ctx.fillStyle = bad;
									if (XE(t.hi) - X(t.lo) > 44) ctx.fillText('bad REF', X(t.lo) + 4, y + GH + 0.5);
									ctx.restore();
								}
								continue;
							}
							const copy = t.order[row];
							const p = t.copies[copy];
							if (t.isRef[copy]) continue;
							if (p.how === 'unplaced') {
								ctx.strokeStyle = rowFill;
								ctx.lineWidth = 1;
								ctx.setLineDash([2, 2]);
								for (const [a, b] of p.spans) ctx.strokeRect(X(a) + 0.5, y + 0.5, Math.max(2, (XE(b) - X(a))) - 1, GH - 1);
								ctx.setLineDash([]);
								continue;
							}
							// What the copy skips between its spans: a thin bar, like a read going round.
							for (let i = 0; i + 1 < p.spans.length; i++)
								gapMarks(p.spans[i][1], p.spans[i + 1][0], y, GH, cmp.byCol, rowFill, 1);
							for (const [a, b] of p.spans) {
								for (let c = a; c < b; ) {
									if (cmp.byCol[c]) {
										let e = c + 1;
										while (e < b && cmp.byCol[e]) e++;
										if (e - c > 2) {
											// A record that changes bases in several places (a caller that
											// writes neighboring variants as one): the bases it leaves as
											// they are, between its changes, are drawn faint, so the changes
											// stand out and the row is not one heavy block.
											ctx.fillStyle = rowFill;
											ctx.fillRect(X(c), y, Math.max(1, k), GH);
											ctx.fillRect(X(e - 1), y, Math.max(1, k), GH);
											ctx.globalAlpha = 0.32;
											ctx.fillRect(X(c + 1), y + 1, XE(e - 1) - X(c + 1), GH - 2);
											ctx.globalAlpha = 1;
										} else {
											ctx.fillStyle = rowFill;
											ctx.fillRect(X(c), y, Math.max(1, (XE(e) - X(c))), GH);
										}
										c = e;
									} else {
										// On a node off the compared row: the alt color, as in the
										// haplotype rows and the reads, with the base it carries.
										ctx.fillStyle = strand.alt;
										ctx.fillRect(X(c), y, Math.max(1.5, k), GH);
										if (letters) {
											ctx.fillStyle = strand.altText;
											ctx.fillText(colSeq[c] ?? '', X(c) + k / 2, y + GH / 2 + 0.5);
										}
										c++;
									}
								}
							}
							for (const [a, b] of p.dels) {
								ctx.fillStyle = theme.background;
								ctx.fillRect(X(a), y, (XE(b) - X(a)), GH);
								ctx.fillStyle = strand.del;
								ctx.fillRect(X(a), y + GH / 2 - 0.75, (XE(b) - X(a)), 1.5);
							}
							for (const sub of p.subs) {
								ctx.fillStyle = baseFill(sub.base, theme);
								ctx.fillRect(X(sub.col), y, Math.max(1.5, k), GH);
								if (letters) {
									ctx.fillStyle = theme.letter;
									ctx.fillText(sub.base, X(sub.col) + k / 2, y + GH / 2 + 0.5);
								}
							}
							for (const ins of p.ins) {
								if (slots.has(ins.col)) continue;
								ctx.fillStyle = strand.ins;
								ctx.fillRect(X(ins.col) - 1, y, 2, GH);
								ctx.fillRect(X(ins.col) - 3, y, 6, 1.5);
								// How many bases go in there: a tick alone hides an 89 bp insertion.
								if (ins.seq.length > 1) {
									ctx.save();
									ctx.font = '600 8px ui-sans-serif, system-ui, sans-serif';
									ctx.textAlign = 'left';
									ctx.fillText(`+${ins.seq.length}`, X(ins.col) + 4, y + GH / 2 + 0.5);
									ctx.restore();
								}
							}
						}
					}
					// The selected call, and the one under the pointer in either view.
					for (const t of inLane) {
						const active = t.band.key === activeCallKey;
						const hot = t.band.key === hoverCallKey || t.band.key === ownHoverCall;
						if ((!active && !hot) || t.hi < c0 || t.lo > c1) continue;
						const bx = X(t.lo) - 2;
						const bw = XE(t.hi) - X(t.lo) + 4;
						if (hot) {
							// Under the pointer here or in the graph: a glow, also on the selected one.
							const glow = lightMode ? '#0284c7' : '#7dd3fc';
							ctx.save();
							ctx.shadowColor = glow;
							ctx.shadowBlur = 10;
							ctx.strokeStyle = glow;
							ctx.lineWidth = 2.5;
							ctx.strokeRect(bx - 1, yTop - 2.5, bw + 2, 2 * GH + 5);
							ctx.fillStyle = glow;
							ctx.globalAlpha = 0.14;
							ctx.fillRect(bx - 1, yTop - 2.5, bw + 2, 2 * GH + 5);
							ctx.restore();
						}
						if (active) {
							ctx.strokeStyle = outline;
							ctx.lineWidth = 1;
							ctx.strokeRect(bx, yTop - 1.5, bw, 2 * GH + 3);
						}
					}
				}
			});
		}

		// Reads.
		ctx.save();
		ctx.beginPath();
		ctx.rect(GUTTER, READS_TOP, matrixW, height - READS_TOP);
		ctx.clip();
		// The gap between rows: thin, and thinner still when squished.
		const H = rowH - (squish ? (rowH > 4 ? 0.5 : 0) : rowH > 4 ? 1 : rowH > 2.5 ? 0.5 : 0);
		const readLetters = letters && H >= 7;
		// Thin rows: marks keep to their own row.
		const pad = H >= 3 ? 1 : 0;
		const baseStep = Math.max(1, Math.floor(1 / k));
		if (letters) {
			ctx.font = `${Math.min(8, Math.floor(k))}px ui-monospace, SFMono-Regular, Menlo, monospace`;
			ctx.textAlign = 'center';
		}
		// Split reads: a heading over each group, with how many reads fit that
		// haplotype best and their share of the reads here.
		if (splitRows.length) {
			ctx.textBaseline = 'middle';
			pile.groupReads.forEach((n, g) => {
				const y = READS_TOP + groupTops.tops[g] - GROUP_H - scrollY;
				if (y + GROUP_H < READS_TOP || y > height) return;
				const color = g < splitRows.length ? splitColor(g) : SPLIT_TIE;
				ctx.fillStyle = color;
				ctx.globalAlpha = 0.1;
				ctx.fillRect(GUTTER, y + 1, matrixW, GROUP_H - 3);
				ctx.globalAlpha = 1;
				ctx.fillRect(GUTTER, y + 1, matrixW, 1);
				const row = splitRows[g];
				if (!row) {
					ctx.font = '600 10px ui-sans-serif, system-ui, sans-serif';
					ctx.textAlign = 'left';
					ctx.fillStyle = lightMode ? '#111827' : '#f1f5f9';
					ctx.fillText('fit the picked haplotypes equally here', GUTTER + 8, y + GROUP_H / 2);
					return;
				}
				// The haplotype the group fits, in its color, as in its row above:
				// fainter along the reference, a deletion where it skips reference bases.
				const hy = y + 4;
				const hh = GROUP_H - 9;
				grid.blocks.forEach((blk, i) => {
					if (blk.colStart + blk.bpLen < c0 || blk.colStart > c1) return;
					const x0 = X(blk.colStart);
					const w = XE(blk.colStart + blk.bpLen) - x0;
					if (row.cells[i] != null) {
						ctx.fillStyle = color;
						ctx.globalAlpha = blk.isBackbone && !row.isReference ? 0.45 : 1;
						ctx.fillRect(x0, hy, Math.max(1, w), hh);
						ctx.globalAlpha = 1;
					} else if (blk.isBackbone) {
						ctx.fillStyle = strand.del;
						ctx.fillRect(x0, hy + hh / 2 - 1, w, 2);
					}
				});
			});
			if (letters) {
				ctx.font = `${Math.min(8, Math.floor(k))}px ui-monospace, SFMono-Regular, Menlo, monospace`;
				ctx.textAlign = 'center';
			}
		}
		for (const r of pile.reads) {
			if (r.maxCol < c0 || r.minCol > c1) continue;
			const y = READS_TOP + (groupTops.tops[r.group] ?? 0) + r.row * rowH - scrollY;
			// Split reads are compared to the haplotype of their own group: where they
			// follow it off the reference, its color; an allele it does not have,
			// gold; a deletion it shares, its color; one it does not, a deletion.
			// The reads that fit the picked rows equally are compared as before.
			const grp = readGroup && groupCmp && r.group < splitRows.length ? r.group : -1;
			const own = grp >= 0 ? groupCmp![grp] : cmp;
			const mask = own.byCol;
			const gFill = grp >= 0 && !splitRows[grp].isReference ? splitColor(grp) : null;
			if (y + rowH < READS_TOP || y > height) continue;
			const isSel = selectedRead?.read === r.read;
			const lowMq = shadeMapq && r.read.aln.mapq < 10;
			// What the read skips between its pieces: a deletion where it skips bases
			// of the compared row, and next to nothing where it only goes round
			// another allele's node.
			for (let i = 0; i + 1 < r.spans.length; i++)
				gapMarks(r.spans[i].c1, r.spans[i + 1].c0, y, H, mask, byRef ? matchFill : r.reverse ? strand.rev : strand.fwd, lowMq ? 0.35 : 1, gFill);
			ctx.fillStyle = r.reverse ? strand.rev : strand.fwd;
			ctx.globalAlpha = lowMq ? 0.35 : 1;
			for (const s of r.spans) {
				if (byRef) {
					// Gray along the compared haplotype; off it, not a match: every base
					// in its own color.
					const a = Math.max(s.c0, c0);
					const b = Math.min(s.c1, c1);
					for (let c = a; c < b; ) {
						if (mask[c]) {
							const offRef = !!gFill && !bbCols[c];
							let e = c + 1;
							while (e < b && mask[e] && (!!gFill && !bbCols[e]) === offRef) e++;
							if (showBases && (readBases === 'all' || (readBases === 'alt' && !bbCols[c] && !bbCols[e - 1]))) paintBases(c, e, y, H, readLetters);
							else {
								ctx.fillStyle = offRef ? gFill! : matchFill;
								ctx.fillRect(X(c), y, Math.max(1, (XE(e) - X(c))), H);
							}
							c = e;
						} else {
							// On a node off the compared row, agreeing with it: the alt
							// color. Only a base that differs from its column gets its own.
							let e = c + 1;
							while (e < b && !mask[e]) e++;
							if (showBases && readBases !== 'novel') paintBases(c, e, y, H, readLetters);
							else {
								ctx.fillStyle = strand.alt;
								ctx.fillRect(X(c), y, Math.max(1, XE(e) - X(c)), H);
							}
							c = e;
						}
					}
					continue;
				}
				// On an allele off the reference: gold, the color of those alleles in
				// the haplotype rows above. The read agrees with the graph here.
				if (showBases && (readBases === 'all' || (readBases === 'alt' && s.alt))) {
					paintBases(s.c0, s.c1, y, H, readLetters);
					ctx.globalAlpha = lowMq ? 0.35 : 1;
					continue;
				}
				ctx.fillStyle = s.alt ? strand.alt : r.reverse ? strand.rev : strand.fwd;
				ctx.fillRect(X(s.c0), y, Math.max(s.alt ? 2 : 1, (XE(s.c1) - X(s.c0))), H);
			}
			ctx.globalAlpha = 1;
			for (const d of r.dels) gapMarks(d.c0, d.c1, y, H, null, '', 1);
			for (const s of r.subs) {
				if (s.col < c0 || s.col > c1) continue;
				if (byRef && own.subs.get(s.col) === s.base) {
					// The base the compared haplotype has here: a match.
					ctx.fillStyle = gFill ?? matchFill;
					ctx.fillRect(X(s.col), y, Math.max(1, k), H);
					continue;
				}
				ctx.fillStyle = baseFill(s.base, theme);
				ctx.globalAlpha = shadeQual && s.q >= 0 && s.q < 20 ? 0.4 : 1;
				ctx.fillRect(X(s.col), y, Math.max(1.5, k), H);
				ctx.globalAlpha = 1;
				if (readLetters) {
					ctx.fillStyle = theme.letter;
					ctx.fillText(s.base, X(s.col) + k / 2, y + H / 2 + 0.5);
				}
			}
			for (const s of r.ins) {
				if (s.col < c0 - 1 || s.col > c1 + 1 || (!s.clip && slots.has(s.col)) || (s.clip && !showClips)) continue;
				ctx.fillStyle = s.clip ? strand.clip : strand.ins;
				ctx.fillRect(X(s.col) - 1, y - pad, 2, H + 2 * pad);
				if (!s.clip && H >= 4) {
					ctx.fillRect(X(s.col) - 3, y - 1, 6, 1.5);
					ctx.fillRect(X(s.col) - 3, y + H - 0.5, 6, 1.5);
				}
			}
			if (isSel) {
				ctx.strokeStyle = lightMode ? '#111827' : '#ffffff';
				ctx.lineWidth = 1.5;
				ctx.strokeRect(X(r.minCol) - 1, y - 1, (XE(r.maxCol) - X(r.minCol)) + 2, H + 2);
			}
		}
		ctx.restore();

		// Inserted columns: white, with the bases the calls and the reads put in
		// there. Rows that pass without bases there get a hairline across.
		if (slots.size) {
			// Light gray, near white but not paper white: columns the graph does not
			// have. Rows that cross without bases there get a dark hairline.
			const slotBg = lightMode ? '#e3e8ef' : '#a9b3c1';
			const slotEdge = 'rgba(15,23,42,0.4)';
			const drawBases = (x: number, w: number, y: number, h: number, seq: string, withLetters: boolean) => {
				if (seq.length * k > w + 0.5) {
					// Longer than its columns: a bar with its length.
					ctx.fillStyle = strand.ins;
					ctx.fillRect(x, y, w, h);
					if (h >= 6 && w >= 18) {
						ctx.save();
						ctx.font = '600 8px ui-sans-serif, system-ui, sans-serif';
						ctx.textAlign = 'center';
						ctx.fillStyle = '#ffffff';
						ctx.fillText(`+${seq.length}`, x + w / 2, y + h / 2 + 0.5);
						ctx.restore();
					}
					return;
				}
				for (let j = 0; j < seq.length; j++) {
					ctx.fillStyle = baseFill(seq[j], theme);
					ctx.fillRect(x + j * k, y, Math.max(1, k - (withLetters ? 0.5 : 0)), h);
					if (withLetters) {
						ctx.fillStyle = theme.letter;
						ctx.fillText(seq[j], x + j * k + k / 2, y + h / 2 + 0.5);
					}
				}
			};
			ctx.textAlign = 'center';
			ctx.textBaseline = 'middle';
			for (const [col, n] of slots) {
				if (col < c0 - 1 || col > c1 + 1) continue;
				const x = XE(col);
				const w = X(col) - x;
				if (x > GUTTER + matrixW || x + w < GUTTER) continue;
				ctx.fillStyle = slotBg;
				ctx.fillRect(x, RULER_H, w, height - RULER_H);
				// On the node track, a white pill like a node's: hover it for what it is.
				const pg = w > 5 ? 1 : 0;
				ctx.fillStyle = slotHover === col ? (lightMode ? '#0284c7' : '#7dd3fc') : lightMode ? '#cbd5e1' : '#f1f5f9';
				ctx.beginPath();
				ctx.roundRect(x + pg, RULER_H - NODE_H + 1, Math.max(1, w - 2 * pg), NODE_H - 4, Math.min(3, w / 2));
				ctx.fill();
				// Haplotype rows run across: none of them has these bases.
				ctx.fillStyle = slotEdge;
				hapRows.forEach((_, r) => ctx.fillRect(x, yHap + hapY(r) + HAP_H / 2 - 0.5, w, 1));
				// The calls.
				if (showGeno) {
					ctx.font = `${Math.min(8, Math.floor(k))}px ui-monospace, SFMono-Regular, Menlo, monospace`;
					setRows.forEach((cs, slot) => {
						for (const t of genoTracks) {
							if (callSets.length > 1 && setOf(t) !== cs.index) continue;
							if (badRef.has(t.band.key)) continue;
							for (let row = 0; row < 2; row++) {
								const copy = t.order[row];
								if (t.isRef[copy]) continue;
								const p = t.copies[copy];
								const y = genoY(yGeno, slot, t.lane, row);
								const q = p.ins.find((i) => i.col === col);
								if (q) drawBases(x, w, y, GENO_H, q.seq, letters);
								else if (p.spans.some(([a, b]) => a < col && b >= col)) {
									ctx.fillStyle = slotEdge;
									ctx.fillRect(x, y + GENO_H / 2 - 0.5, w, 1);
								}
							}
						}
					});
				}
				// The reads.
				ctx.save();
				ctx.beginPath();
				ctx.rect(GUTTER, READS_TOP, matrixW, height - READS_TOP);
				ctx.clip();
				ctx.font = `${Math.min(8, Math.floor(k))}px ui-monospace, SFMono-Regular, Menlo, monospace`;
				for (const r of pile.reads) {
					if (r.maxCol < col - 1 || r.minCol > col) continue;
					const y = READS_TOP + (groupTops.tops[r.group] ?? 0) + r.row * rowH - scrollY;
					if (y + rowH < READS_TOP || y > height) continue;
					const q = r.ins.find((i) => i.col === col && !i.clip);
					if (q) drawBases(x, w, y, H, q.seq, readLetters);
					else if (r.minCol < col && r.maxCol >= col) {
						ctx.fillStyle = slotEdge;
						ctx.fillRect(x, y + H / 2 - 0.5, w, 1);
					}
				}
				ctx.restore();
			}
		}
		ctx.restore();

		// The spotlight: a faint column through what is selected, over every track, so
		// the eye finds it after a pan.
		if (spotlight && spotCols) {
			const x0 = Math.max(GUTTER, X(spotCols[0]));
			const x1 = Math.min(width, Math.max(XE(spotCols[1]), X(spotCols[0]) + 3));
			if (x1 > x0) {
				ctx.save();
				ctx.fillStyle = lightMode ? 'rgba(2, 132, 199, 0.09)' : 'rgba(125, 211, 252, 0.13)';
				ctx.fillRect(x0, 0, x1 - x0, height);
				ctx.fillStyle = lightMode ? 'rgba(2, 132, 199, 0.45)' : 'rgba(125, 211, 252, 0.5)';
				ctx.fillRect(x0 - 1, 0, 1, height);
				ctx.fillRect(x1, 0, 1, height);
				ctx.restore();
			}
		}

		// Gutter labels.
		ctx.fillStyle = theme.gutter;
		ctx.fillRect(0, 0, GUTTER, height);
		ctx.fillStyle = theme.gutterText;
		ctx.font = '10px ui-sans-serif, system-ui, sans-serif';
		ctx.textAlign = 'right';
		ctx.textBaseline = 'middle';
		ctx.fillText(grid.contig ?? 'position', GUTTER - 6, 11);
		ctx.fillText('sequence', GUTTER - 6, yRef + REF_H / 2);
		ctx.fillText('nodes', GUTTER - 6, RULER_H - NODE_H + (NODE_H - 3) / 2 + 0.5);
		ctx.font = '8.5px ui-sans-serif, system-ui, sans-serif';
		ctx.save();
		ctx.beginPath();
		ctx.rect(0, HAP_TOP - 2, GUTTER, hapClipH);
		ctx.clip();
		hapRows.forEach((row, r) => {
			const pick = splitRows.indexOf(row);
			// In the MSA nothing is compared, so the reference row is not marked.
			const on = !walksOnly && byRef && (pick >= 0 || (!splitRows.length && row === compareRow));
			const lit = rowHighlights?.get(row.key) ?? (walksOnly ? pickColors.get(row.key) : undefined);
			ctx.font = `${on || lit ? '700 ' : ''}9px ui-sans-serif, system-ui, sans-serif`;
			ctx.fillStyle = lit ?? (on ? (lightMode ? '#111827' : '#ffffff') : theme.gutterText);
			const text = row.isReference ? refName.slice(0, 10) : walksName(row.multiplicity);
			const label = on && pick < 0 ? `▸ ${text}` : text;
			const y = yHap + hapY(r);
			if (y + HAP_H < HAP_TOP - 2 || y > height) return;
			ctx.fillText(label, GUTTER - 6, y + HAP_H / 2);
			if (lit) {
				// Traced in the graph in this color.
				ctx.fillStyle = lit;
				ctx.fillRect(GUTTER - 4, y + 1, 3, HAP_H - 2);
			}
			if (hapPick?.fit.has(row.key)) {
				// A path the reads here fit: a dot before its count.
				ctx.beginPath();
				ctx.arc(GUTTER - 6 - ctx.measureText(label).width - 6, y + HAP_H / 2, 2.2, 0, Math.PI * 2);
				ctx.fillStyle = lightMode ? '#0f172a' : '#f8fafc';
				ctx.fill();
			}
			if (pick >= 0) {
				ctx.fillStyle = splitColor(pick);
				ctx.fillRect(GUTTER - 4, y + 1, 3, HAP_H - 2);
				ctx.fillRect(17, y + 2, 6, HAP_H - 4);
			}
		});
		if (hapRows.length) {
			// What these rows are, down the side.
			const h = hapY(hapRows.length);
			ctx.fillStyle = theme.gap;
			ctx.fillRect(13, yHap + 1, 1, h - 2);
			ctx.save();
			ctx.translate(7, yHap + h / 2);
			ctx.rotate(-Math.PI / 2);
			ctx.textAlign = 'center';
			ctx.font = '9px ui-sans-serif, system-ui, sans-serif';
			ctx.fillStyle = theme.gutterText;
			ctx.fillText(h >= 34 ? 'walks' : '', 0, 0);
			ctx.restore();
			ctx.textAlign = 'right';
			if (hapBreak >= 0) {
				ctx.fillStyle = theme.gutterText;
				ctx.fillText('⋯', GUTTER - 6, yHap + hapBreak * HAP_H + HAP_BREAK / 2);
			}
		}
		ctx.restore();
		if (!walksOnly) {
		ctx.fillStyle = theme.gutterText;
		ctx.font = '10px ui-sans-serif, system-ui, sans-serif';
		ctx.fillText(`${pile.maxDepth}×`, GUTTER - 6, yCov + 8);
		ctx.fillText('depth', GUTTER - 6, yCov + COV_H - 8);
		if (showGeno) {
			setRows.forEach((cs, slot) => {
				const y = genoY(yGeno, slot, 0, 0);
				const h = setTops.lanes[slot] * LANE_H - 3;
				if (callSets.length > 1) {
					// The caller's name beside its rows, with its color.
					ctx.fillStyle = callSetColor(cs.index);
					ctx.fillRect(GUTTER - 4, y, 2, h);
					ctx.fillStyle = theme.gutterText;
					let name = cs.name;
					while (name.length > 1 && ctx.measureText(name).width > GUTTER - 12) name = name.slice(0, -1);
					ctx.fillText(name === cs.name ? name : `${name.slice(0, -1)}…`, GUTTER - 8, y + GENO_H);
				} else {
					ctx.fillText('calls', GUTTER - 6, y + GENO_H);
				}
			});
		}
		if (splitRows.length) {
			// Each group of split reads: its haplotype's color down the gutter.
			const allReads = Math.max(1, pile.groupReads.reduce((a, b) => a + b, 0));
			ctx.save();
			ctx.beginPath();
			ctx.rect(0, READS_TOP, GUTTER, height - READS_TOP);
			ctx.clip();
			pile.groupRows.forEach((n, g) => {
				const y = READS_TOP + groupTops.tops[g] - GROUP_H - scrollY;
				ctx.fillStyle = g < splitRows.length ? splitColor(g) : SPLIT_TIE;
				ctx.fillRect(GUTTER - 4, y + 1, 3, GROUP_H + n * rowH);
				// A group is named by its color, matching its haplotype row above: here,
				// how many reads fit it best, and their share as a small bar.
				const reads = pile.groupReads[g] ?? 0;
				ctx.fillStyle = theme.gutterText;
				ctx.font = '600 10px ui-sans-serif, system-ui, sans-serif';
				ctx.fillText(`${reads.toLocaleString()} read${reads === 1 ? '' : 's'}`, GUTTER - 8, y + GROUP_H / 2);
				const bw = 48;
				const bx = GUTTER - 8 - bw;
				ctx.fillStyle = lightMode ? 'rgba(0,0,0,0.12)' : 'rgba(255,255,255,0.14)';
				ctx.fillRect(bx, y + GROUP_H, bw, 4);
				ctx.fillStyle = g < splitRows.length ? splitColor(g) : SPLIT_TIE;
				ctx.fillRect(bx, y + GROUP_H, Math.max(reads ? 2 : 0, (reads / allReads) * bw), 4);
				if (g >= splitRows.length) {
					ctx.font = '10px ui-sans-serif, system-ui, sans-serif';
					ctx.fillStyle = theme.gutterText;
					ctx.fillText('either', GUTTER - 8, y + GROUP_H + 13);
				}
			});
			ctx.restore();
		} else ctx.fillText('reads', GUTTER - 6, READS_TOP + 8);
		}

		// The legend, in the bottom right corner, on a plate of the background.
		if (legendKey) {
			const lx = width - LEGEND_W - 8;
			const ly = height - legendH - 8;
			ctx.save();
			ctx.globalAlpha = 0.92;
			ctx.fillStyle = lightMode ? '#ffffff' : '#12151c';
			ctx.beginPath();
			ctx.roundRect(lx, ly, LEGEND_W, legendH, 6);
			ctx.fill();
			ctx.globalAlpha = 1;
			ctx.strokeStyle = lightMode ? '#d1d5db' : 'rgba(148, 163, 184, 0.4)';
			ctx.lineWidth = 1;
			ctx.stroke();
			ctx.textAlign = 'left';
			ctx.textBaseline = 'middle';
			let y = ly + 12;
			if (legendKey.title) {
				ctx.font = '600 10px ui-sans-serif, system-ui, sans-serif';
				ctx.fillStyle = lightMode ? '#111827' : '#f1f5f9';
				ctx.fillText(legendKey.title, lx + 8, y);
				y += 15;
			}
			ctx.font = '10px ui-sans-serif, system-ui, sans-serif';
			for (const it of legendKey.items) {
				ctx.fillStyle = it.color;
				ctx.fillRect(lx + 8, y - 4, 14, 8);
				ctx.fillStyle = lightMode ? '#374151' : '#cbd5e1';
				ctx.fillText(it.text, lx + 28, y + 0.5);
				y += 14;
			}
			ctx.restore();
		}
		drawnKey = wantKey;
	}

	// --- interaction --------------------------------------------------------------
	function readAt(px: number, py: number): PileRead | null {
		if (!pile || px < GUTTER || py < READS_TOP) return null;
		const yy = py - READS_TOP + scrollY;
		const tops = groupTops.tops;
		let g = tops.length - 1;
		while (g > 0 && yy < tops[g]) g--;
		const row = Math.floor((yy - tops[g]) / rowH);
		if (row < 0 || row >= (pile.groupRows[g] ?? 0)) return null;
		const col = ucol((px - GUTTER - panX) / pxPerBp);
		for (const r of pile.reads)
			if (r.group === g && r.row === row && col >= r.minCol - 0.5 && col <= r.maxCol + 0.5) return r;
		return null;
	}
	function hapRowAt(py: number) {
		if (py < HAP_TOP - 2 || py > HAP_TOP - 2 + hapClipH) return null;
		const yy = py - HAP_TOP + hapScroll;
		for (let r = 0; r < hapRows.length; r++) if (yy >= hapY(r) && yy < hapY(r) + HAP_H) return hapRows[r];
		return null;
	}
	function onContextMenu(e: MouseEvent) {
		const rect = canvasEl!.getBoundingClientRect();
		const row = hapRowAt(e.clientY - rect.top);
		if (!row || (walksOnly && row.isReference)) return;
		e.preventDefault();
		hover = null;
		menu = { x: e.clientX - rect.left, y: e.clientY - rect.top, row };
	}
	/** The call under the pointer: on its marker in the ruler, or on its two rows. */
	function callAt(px: number, py: number) {
		if (px < GUTTER) return null;
		const col = ucol((px - GUTTER - panX) / pxPerBp);
		const yGeno = RULER_H + REF_H + hapBand + COV_H + 5;
		if (pointCallKeys?.size && py >= MARK_Y - 9 && py < MARK_Y + 1) {
			const slack = 2 / pxPerBp;
			const band =
				callBands.find((c) => hotOf(c).some(([a, b]) => col >= a - slack && col < Math.max(b, a) + slack)) ??
				callBands.find((c) => c.runs.some(([a, b]) => col >= a && col < b));
			return band ? { band, copy: null as number | null } : null;
		}
		if (showGeno && py >= yGeno - 1 && py < yGeno + genoBand - 8) {
			let slot = setRows.length - 1;
			while (slot > 0 && py < yGeno + setTops.tops[slot]) slot--;
			const inSet = py - yGeno - setTops.tops[slot];
			const lane = Math.min(setTops.lanes[slot] - 1, Math.max(0, Math.floor(inSet / LANE_H)));
			const row = Math.min(1, Math.max(0, Math.floor((inSet - lane * LANE_H) / GENO_H)));
			const mine = genoTracks.filter(
				(g) => col >= g.lo && col < g.hi && (callSets.length < 2 || setOf(g) === setRows[slot].index)
			);
			const t = mine.find((g) => g.lane === lane) ?? mine[0];
			// Half a row with nothing in it (that copy is the reference): the call as a whole.
			return t ? { band: t.band, copy: (t.isRef[t.order[row]] ? null : t.order[row]) as number | null } : null;
		}
		return null;
	}
	/** A call's tooltip: who, what, where. The drawing explains itself (half the
	 * row is one copy, an outline is a reference-only record), so it is not
	 * spelled out again here. */
	function callLines(hit: NonNullable<ReturnType<typeof callAt>>): string[] {
		const site = hit.band.site;
		const v = site.call.vcf;
		const caller = callSets.length > 1 ? callSets.find((c) => c.index === (site.call.set ?? 0))?.name : null;
		const lines = [caller ? `${caller} · ${site.label}` : site.label];
		const t = genoTracks.find((g) => g.band === hit.band);
		const tags: string[] = [];
		if (v) tags.push(`${v.contig}:${v.pos.toLocaleString()}`);
		if (site.call.phased) tags.push('phased');
		const added = t ? Math.max(...t.copies.map((c, i) => (t.isRef[i] ? 0 : c.ins.reduce((n, q) => n + q.seq.length, 0)))) : 0;
		if (added) tags.push(`${added} base${added === 1 ? '' : 's'} not in the graph`);
		if (t?.sameAsPath) tags.push('a path of the graph spells the same sequence');
		if (t?.copies.some((c) => c.how === 'unplaced')) tags.push('could not be placed');
		if (tags.length) lines.push(tags.join(' · '));
		const genome = badRef.get(site.call.key);
		if (genome != null && v)
			lines.push(`Invalid record: its REF ${v.recRef} is not ${refName}'s sequence here (${genome}), so it is not drawn.`);
		return lines;
	}
	/** The inserted columns under the pointer: the column they go in before. */
	function slotAt(px: number): number | null {
		const d = (px - GUTTER - panX) / pxPerBp;
		const { cols, cum } = slotIdx;
		for (let i = 0; i < cols.length; i++) {
			const start = cols[i] + cum[i];
			if (d >= start && d < start + (slots.get(cols[i]) ?? 0)) return cols[i];
		}
		return null;
	}
	let slotHover = $state<number | null>(null);
	/** What goes in at inserted columns: the calls and reads that put bases there. */
	function slotLines(col: number): string[] {
		const n = slots.get(col) ?? 0;
		const out = [`${n} column${n === 1 ? '' : 's'} of sequence not in the graph`];
		const from: string[] = [];
		for (const t of genoTracks) {
			if (badRef.has(t.band.key)) continue;
			t.copies.forEach((p, i) => {
				const q = !t.isRef[i] && p.how !== 'unplaced' ? p.ins.find((x) => x.col === col) : null;
				if (!q) return;
				const who = callSets.length > 1 ? (callSets.find((c) => c.index === setOf(t))?.name ?? 'a call') : 'the call';
				const line = `${who}: +${q.seq.length} bp ${q.seq.length <= 12 ? q.seq : q.seq.slice(0, 12) + '…'}`;
				if (!from.includes(line)) from.push(line);
			});
		}
		let reads = 0;
		const lens = new Set<number>();
		if (pile)
			for (const r of pile.reads)
				for (const q of r.ins)
					if (!q.clip && q.col === col) {
						reads++;
						lens.add(q.seq.length);
					}
		if (reads) from.push(`${reads} read${reads === 1 ? '' : 's'}: +${[...lens].sort((a, b) => a - b).join(', +')} bp`);
		out.push(...from);
		out.push('Put in here by these calls or reads; no node of the graph has it.');
		return out;
	}
	function blockAt(px: number) {
		if (!grid || slotAt(px) != null) return null;
		const col = ucol((px - GUTTER - panX) / pxPerBp);
		return grid.blocks.find((b) => col >= b.colStart && col < b.colStart + b.bpLen) ?? null;
	}
	function onWheel(e: WheelEvent) {
		e.preventDefault();
		userAdjusted = true;
		const rect = canvasEl!.getBoundingClientRect();
		if (e.ctrlKey || e.metaKey) zoomBy(2 ** (-e.deltaY * 0.01), e.clientX - rect.left - GUTTER);
		else {
			panX -= e.deltaX;
			// Over the walk band, when it has more rows than it shows: scroll it alone.
			const py = e.clientY - rect.top;
			if (maxHapScroll > 0 && py >= HAP_TOP - 2 && py < HAP_TOP - 2 + hapClipH)
				hapScrollY = Math.min(maxHapScroll, Math.max(0, hapScroll + e.deltaY));
			else scrollY += e.deltaY;
			clamp();
		}
	}
	let drag: { x: number; y: number; moved: number } | null = null;
	// Two fingers down: pinch to zoom about the point between them, and pan with it.
	const touches = new Map<number, { x: number; y: number }>();
	let pinch: { dist: number; midX: number } | null = null;
	const pinchNow = () => {
		const [a, b] = [...touches.values()];
		return { dist: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), midX: (a.x + b.x) / 2 };
	};
	function onDown(e: PointerEvent) {
		if (e.pointerType === 'touch') {
			touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
			if (touches.size === 2) {
				pinch = pinchNow();
				// Not a drag any more, and not a tap when the fingers lift.
				drag = null;
				hover = null;
				canvasEl?.setPointerCapture(e.pointerId);
				return;
			}
			if (touches.size > 2) return;
		}
		if (e.button !== 0) return;
		drag = { x: e.clientX, y: e.clientY, moved: 0 };
		canvasEl?.setPointerCapture(e.pointerId);
	}
	function onTouchEnd(e: PointerEvent) {
		touches.delete(e.pointerId);
		if (touches.size < 2) pinch = null;
	}
	let lastHoverWalk: string | null = null;
	function onMove(e: PointerEvent) {
		const rect = canvasEl!.getBoundingClientRect();
		const px = e.clientX - rect.left;
		const py = e.clientY - rect.top;
		if (touches.has(e.pointerId)) touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
		if (pinch && touches.size >= 2) {
			const now = pinchNow();
			panX += now.midX - pinch.midX;
			zoomBy(now.dist / pinch.dist, now.midX - rect.left - GUTTER);
			pinch = now;
			return;
		}
		if (drag) {
			const dx = e.clientX - drag.x;
			const dy = e.clientY - drag.y;
			drag.moved += Math.abs(dx) + Math.abs(dy);
			drag.x = e.clientX;
			drag.y = e.clientY;
			if (drag.moved > 4) {
				userAdjusted = true;
				panX += dx;
				scrollY -= dy;
				clamp();
				hover = null;
			}
			return;
		}
		const r = readAt(px, py);
		const b = blockAt(px);
		const lines: string[] = [];
		const hap = hapRowAt(py);
		const call = callAt(px, py);
		// A node is hovered on its own track only (its pill and its bases), and the
		// depth on the depth track: the pointer over an empty part of the view does nothing.
		const onNodes = py >= RULER_H - NODE_H - GRAPH_H && py < RULER_H + REF_H;
		const yCov0 = RULER_H + REF_H + hapBand;
		const onDepth = py >= yCov0 && py < yCov0 + COV_H;
		if (call) {
			lines.push(...callLines(call));
		} else if (hap) {
			lines.push(
				hap.isReference
					? `${refName}, the reference`
					: hap.multiplicity === 1
							? `${hap.label}: one pangenome walk`
						: `${hap.multiplicity.toLocaleString()} of ${hapTotal.toLocaleString()} pangenome walks take this path`
			);
			if (!hap.isReference || !walksOnly) lines.push(isPicked(hap) ? 'Selected. Click to take it out.' : 'Click to select it.');
		} else if (r) {
			const a = r.read.aln;
			lines.push(a.name);
			lines.push(
				`${r.reverse ? 'reverse' : 'forward'} strand · MAPQ ${a.mapq} · ${a.len} bp${a.edits ? ` · ${a.edits} base${a.edits === 1 ? '' : 's'} differ from the graph` : ' · matches the graph exactly'}`
			);
			if (r.offRef) lines.push('follows an allele that is not on the reference');
			if (a.clipStart || a.clipEnd) lines.push(`soft-clipped: ${a.clipStart + a.clipEnd} bp`);
		} else if (b && px >= GUTTER && (onNodes || onDepth)) {
			const col = Math.floor(ucol((px - GUTTER - panX) / pxPerBp));
			const j = col - b.colStart;
			const where =
				b.isBackbone && b.refStart != null && grid?.contig
					? ` · ${grid.contig}:${(b.refStart + j + 1).toLocaleString()}`
					: b.isBackbone
						? ''
						: ' · not on the reference';
			lines.push(onNodes ? `node ${b.segId}${where}` : where ? where.slice(3) : `node ${b.segId}`);
			if (onNodes) lines.push(`${b.bpLen.toLocaleString()} bp · click to show it in the graph`);
			if (onDepth && pile && col >= 0 && col < totalBp) {
				const parts = [`${pile.depth[col]} reads`];
				(['A', 'C', 'G', 'T'] as const).forEach((ch, i) => {
					if (pile.mismatch[i][col]) parts.push(`${pile.mismatch[i][col]} ${ch}`);
				});
				if (pile.deleted[col]) parts.push(`${pile.deleted[col]} deleted`);
				lines.push(parts.join(' · '));
				for (const d of diffs) if (col >= d.c0 && col < d.c1) lines.push(diffLabel(d));
			}
		}
		const overSlot = !call && !r && !hap && px >= GUTTER && (onNodes || onDepth) ? slotAt(px) : null;
		if (overSlot != null) lines.push(...slotLines(overSlot));
		slotHover = overSlot != null && onNodes ? overSlot : null;
		hover = lines.length ? { x: px, y: py, lines } : null;
		const hoverWalk = hap && !hap.isReference ? hap.key : null;
		if (hoverWalk !== lastHoverWalk) {
			lastHoverWalk = hoverWalk;
			onHoverWalk?.(hoverWalk);
		}
		const overNode = px >= GUTTER && b && !call && onNodes ? b : null;
		ownHoverSeg = overNode?.segId ?? null;
		setOwnHover(overNode ? (overNode.group ?? overNode.segId) : null, call ? call.band.key : null);
		canvasEl!.style.cursor = r || call || hap || (onNodes && b) ? 'pointer' : 'default';
	}
	function onUp(e: PointerEvent) {
		const pinched = !!pinch;
		onTouchEnd(e);
		const d = pinched ? null : drag;
		drag = null;
		if (!d || d.moved > 4) return;
		const rect = canvasEl!.getBoundingClientRect();
		const px = e.clientX - rect.left;
		const py = e.clientY - rect.top;
		const call = callAt(px, py);
		if (call) {
			onCallSelect?.(call.band.key);
			return;
		}
		const hap = hapRowAt(py);
		if (hap) {
			// A click selects the walk, or takes it out.
			selectWalk(hap);
			return;
		}
		if (py >= RULER_H - NODE_H - GRAPH_H && py < RULER_H + REF_H) {
			const b = blockAt(px);
			if (b) onNodeFlash?.(b.segId);
			return;
		}
		const r = readAt(px, py);
		selectedRead = r && selectedRead?.read !== r.read ? r : null;
		onReadSelect?.(selectedRead?.read ?? null);
	}
	$effect(() => {
		// A new window drops the selected read.
		grid;
		untrack(() => {
			if (selectedRead) {
				selectedRead = null;
				onReadSelect?.(null);
			}
		});
	});
	$effect(() => {
		return () => onReadSelect?.(null);
	});

	const offRefReads = $derived(pile ? pile.reads.filter((r) => r.offRef).length : 0);
	/** Why nothing is drawn, when nothing is. */
	const emptyMessage = $derived.by(() => {
		if (ok && grid && (walksOnly || pile)) return null;
		if (!usable)
			return fullGraphBlocked
				? 'The full graph is too heavy to load on this device.'
				: loadingFullGraph
					? 'Loading the full graph…'
					: 'The pileup needs the full graph.';
		if (grid?.note) return grid.note;
		return walksOnly
			? `The pileup shows the walks base by base on up to ${limits.maxMsaColumns.toLocaleString()} bp: zoom the graph in that far, or select a node.`
			: `The pileup shows reads base by base on up to ${limits.maxMsaColumns.toLocaleString()} bp: zoom the graph in that far, or select a call or a node.`;
	});
	const status = $derived.by((): PileupStatus => {
		if (emptyMessage || !grid) return { message: emptyMessage ?? '', idle: !!emptyMessage && usable && !grid?.note };
		const region =
			grid.contig && grid.window
				? `${grid.contig}:${(Math.round(grid.window.start) + 1).toLocaleString()}–${Math.round(grid.window.end).toLocaleString()}`
				: undefined;
		const notes: string[] = [];
		if (grid.truncatedRows && walksOnly) notes.push(`${grid.truncatedRows.toLocaleString()} more walks not shown`);
		if (grid.truncatedWindow && walksOnly) notes.push(`clipped to ${limits.maxMsaColumns.toLocaleString()} bp`);
		if (!grid.hasSequence && walksOnly) notes.push('this graph has no sequences, so no bases');
		const letters = pxPerBp >= LETTER_MIN_PX;
		if (walksOnly) return { region, letters, walks: hapTotal, distinct: hapRows.length - (refRow ? 1 : 0), notes };
		return {
			region,
			letters,
			regionNote: regionNote || undefined,
			reads: pile?.reads.length ?? 0,
			readsLoading: readsLoading && (pile?.reads.length ?? 0) === 0,
			offRef: offRefReads,
			hidden: pile?.hidden ?? 0,
			walks: hapTotal,
			notes
		};
	});
	$effect(() => {
		onStatus?.(status);
	});
	$effect(() => () => onStatus?.(null));
</script>

<section class="pile" class:light={lightMode}>
	<!-- The panel's buttons: a column of their own left of the drawing, as the graph view's. -->
	<div class="pile-tools" role="toolbar" aria-label="Pileup tools" use:tips={'.pt-btn'}>
		<button
			class="pt-btn"
			class:active={columns === 'reference'}
			aria-pressed={columns === 'reference'}
			aria-label="Linear mode"
			onclick={() => (columns = columns === 'reference' ? 'graph' : 'reference')}
			title="Linear mode: Reference coordinates only like in a linear genome browser"
			><Icon name="columns" /></button
		>
		{#if canFollow}
			<button
				class="pt-btn"
				class:active={graphFollows}
				aria-pressed={graphFollows}
				aria-label="Graph follows the pileup"
				onclick={() => (graphFollows = !graphFollows)}
				title="Graph follows the pileup"><Icon name="followUp" /></button
			>
		{/if}
		{#if picked.length || rowHighlights?.size}
			<button
				class="pt-btn"
				onclick={() => {
					picked = [];
					onClearWalks?.();
				}}
				aria-label="Clear the selected walks"
				title={walksOnly ? 'Clear the selected walks' : 'Clear the selected walks: the reads are compared to the reference again, in one group'}
				><Icon name="clear" /></button
			>
		{/if}
			<div class="gear-wrap" bind:this={gearWrap}>
				<button
					class="pt-btn"
					class:active={settingsOpen}
					title="Pileup settings"
					aria-label="Pileup settings"
					aria-expanded={settingsOpen}
					onclick={() => (settingsOpen = !settingsOpen)}><Icon name="gear" /></button
				>
				{#if settingsOpen && settingsPos}
					<div class="settings-pop" style="top:{settingsPos.top}px; left:{settingsPos.left}px">
						<SettingsMenu title="Pileup settings" wide={walksOnly ? true : 3} style="max-height:{settingsPos.maxH}px">
							<div class="sm-col">
							{#if !walksOnly}
								<SettingsSection title="Read rows">
									<SettingsChoice
										label="Read rows"
										bind:value={squish}
										onchange={(v) => v && (scrollY = 0)}
										options={[
											{ value: false, label: 'Stacked', sub: 'Rows of a readable height; scroll for the rest.' },
											{ value: true, label: 'Squished', sub: 'Rows shrink until every read is in view.' }
										]}
									/>
								</SettingsSection>
								<SettingsSection title="Walk rows">
									<SettingsChoice
										label="Walk rows"
										bind:value={walkRows}
										onchange={() => (hapScrollY = 0)}
										options={[
											{ value: 'relevant', label: 'Relevant', sub: 'The most common walks and the ones the reads fit best.' },
											{ value: 'all', label: 'All', sub: 'Every distinct walk, most common first; scroll over them.' }
										]}
									/>
								</SettingsSection>
							{/if}
							<SettingsSection title="Columns">
								<SettingsChoice
									label="Columns"
									bind:value={columns}
									options={[
										{ value: 'graph', label: 'Graph nodes', sub: 'Every node has columns, so the alleles of a site sit side by side.' },
										{ value: 'reference', label: 'Linear mode', sub: 'Reference coordinates only like in a linear genome browser.' }
									]}
								/>
							</SettingsSection>
							<SettingsSection title="Marks and buttons">
								<SettingsSwitch label="Legend" sub="The key to the colors, in the corner; it is in the PNG too." bind:checked={legend} />
								<SettingsSwitch label="Spotlight on the selection" sub="A faint column through the selected call, node or deletion." bind:checked={spotlight} />
								<SettingsSwitch label="Zoom buttons" sub="Pinch or ⌘/ctrl + scroll zooms without them." bind:checked={zoomButtons} />
							</SettingsSection>
							</div>
							<div class="sm-col">
							<SettingsSection title={walksOnly ? 'Bases on the walk rows' : 'Bases on reads and walks'}>
								<SettingsChoice
									label="Bases shown"
									value={readBases}
									onchange={(v) => (readBasesChoice = v)}
									options={walksOnly
										? [
												{ value: 'alt', label: 'Off the reference', sub: "Every base on a node off the reference; the reference's gray." },
												{ value: 'all', label: 'All', sub: "Every base, the reference's too." },
												{ value: 'novel', label: 'None', sub: 'Gray on the reference, gold off it.' }
											]
										: [
												{ value: 'novel', label: 'Differences', sub: 'Where a read differs from the graph.' },
												{ value: 'alt', label: 'Alts', sub: 'Also every base on a node off the reference.' },
												{ value: 'all', label: 'All', sub: "Every base, the reference's too." }
											]}
								/>
							</SettingsSection>
							{#if !walksOnly}
								<SettingsSection title="Read color">
									<SettingsChoice
										label="Read color"
										bind:value={readColor}
										options={[
											{ value: 'ref', label: 'By haplotype', sub: `Gray where a read matches ${compareLabel}; click a walk row to group by it.` },
											{ value: 'strand', label: 'By strand', sub: 'Blue forward, pink reverse, gold on a pangenome allele.' }
										]}
									/>
								</SettingsSection>
								<SettingsSection title="Calls">
									<SettingsChoice
										label="Calls"
										bind:value={callDraw}
										options={[
											{ value: 'graph', label: 'Fitted to the graph', sub: "Moved onto the graph's node for the same change, when there is one." },
											{ value: 'record', label: 'As recorded', sub: "Every base as written, at the record's own place." }
										]}
									/>
									<SettingsSwitch
										label="Inserted bases in columns"
										sub={columns === 'reference' ? 'Needs graph-node columns.' : 'Bases the graph does not have, in shaded columns.'}
										bind:checked={expandIns}
										disabled={columns === 'reference'}
									/>
								</SettingsSection>
							{/if}
							</div>
							{#if !walksOnly}
							<div class="sm-col">
								<SettingsSection title="Reads">
									<label class="sm-row">
										<span>Hide reads below MAPQ</span>
										<select bind:value={minMapq}>
											{#each [0, 1, 5, 10, 20, 30, 60] as q (q)}<option value={q}>{q}</option>{/each}
										</select>
									</label>
									<SettingsSwitch label="Faint below MAPQ 10" sub="Reads that may belong elsewhere in the genome." bind:checked={shadeMapq} />
									<SettingsSwitch label="Faint bases below quality 20" sub="A differing base the sequencer was unsure of." bind:checked={shadeQual} />
									<SettingsSwitch label="Soft-clip marks" sub="Orange ticks where a read's ends were not aligned." bind:checked={showClips} />
								</SettingsSection>
								{#if simplifyOff}
									<SettingsSection title="Graph">
										<SettingsSwitch
											label="Show detailed graph where the reads are"
											sub={simplifyOff.on ? `${simplifyOff.count.toLocaleString()} nodes in full` : ''}
											checked={simplifyOff.on}
											onchange={(on) => simplifyOff?.set(on)}
										/>
										{#if simplifyOff.canForce}
											<button class="sm-btn" onclick={simplifyOff.force}>Show every node ({simplifyOff.count.toLocaleString()})</button>
										{/if}
									</SettingsSection>
								{/if}
							</div>
							{/if}
						</SettingsMenu>
					</div>
				{/if}
			</div>
		{#if zoomButtons && ok}
			<button class="pt-btn" onclick={() => zoomBy(1.6)} title="Zoom in" aria-label="Zoom in"><Icon name="plus" /></button>
			<button class="pt-btn" onclick={fit} title="Fit the window" aria-label="Fit"><Icon name="fit" /></button>
			<button class="pt-btn" onclick={() => zoomBy(1 / 1.6)} title="Zoom out" aria-label="Zoom out"><Icon name="minus" /></button>
		{/if}
	</div>
	<!-- What the panel shows, in words: for screen readers, and for tests. The bar
	     above the panel shows the same counts. -->
	<span class="pile-status" role="status">
		{#if !walksOnly}{sampleLabel}{/if}
		{#if status.message}{status.message}{:else}
			{status.region ?? ''}{#if status.regionNote} ({status.regionNote}){/if}
			{#if status.reads != null}· {status.readsLoading ? 'reads loading…' : `${status.reads.toLocaleString()} reads`}{#if status.offRef}, {status.offRef.toLocaleString()} on alleles off the reference{/if}{#if status.hidden}
					· {status.hidden.toLocaleString()} more not shown{/if}{/if}
			{#if status.walks}· {status.walks.toLocaleString()} walks{#if status.distinct != null}, {status.distinct.toLocaleString()} distinct{/if}{/if}
			{#each status.notes ?? [] as n (n)}· {n}{/each}
		{/if}
	</span>
	<div class="canvas-wrap" bind:this={wrapEl}>
		<canvas
			bind:this={canvasEl}
			onwheel={onWheel}
			onpointerdown={onDown}
			onpointermove={onMove}
			onpointerup={onUp}
			onpointercancel={(e) => {
				onTouchEnd(e);
				drag = null;
			}}
			onpointerleave={() => {
				hover = null;
				if (lastHoverWalk !== null) {
					lastHoverWalk = null;
					onHoverWalk?.(null);
				}
				ownHoverSeg = null;
				slotHover = null;
				setOwnHover(null, null);
			}}
			oncontextmenu={onContextMenu}
		></canvas>
		{#if menu}
			<div
				class="menu"
				role="menu"
				bind:this={menuEl}
				style="left:{Math.min(width - 250, menu.x)}px; top:{menu.y + 4}px"
			>
				{#if !(walksOnly && menu.row.isReference)}
					<button role="menuitem" onclick={() => menu && selectWalk(menu.row)}>
						{isPicked(menu.row)
							? 'Take this walk out of the selection'
							: walksOnly
								? 'Select this walk: trace it in the graph'
								: menu.row.isReference
									? 'Group the reads that fit the reference'
									: 'Select this walk: group its reads, trace it in the graph'}
					</button>
				{/if}
				{#if !menu.row.isReference}
					{#if onWalkStraighten}
						<button
							role="menuitem"
							onclick={() => {
								if (menu) onWalkStraighten?.(menu.row.key);
								menu = null;
							}}><Icon name="straighten" size={14} />{straightenKey === menu.row.key ? 'Stop straightening this walk' : 'Straighten this walk in the graph'}</button
						>
					{/if}
				{/if}
			</div>
		{/if}
		{#if emptyMessage}
			<div class="empty" role="status">{emptyMessage}</div>
		{/if}
		{#if legendKey}
			<!-- The legend is drawn on the canvas (a PNG has it); its close button is not. -->
			<button
				class="legend-x"
				style="right:11px; bottom:{legendH - 9}px"
				onclick={() => (legend = false)}
				aria-label="Hide the legend"
				title="Hide the legend (back on in the pileup's settings)"><Icon name="close" size={9} /></button
			>
		{/if}
		{#if readsLoading && ok}
			<div class="loading" style="top:{READS_TOP + 10}px" role="status">Reads loading…</div>
		{/if}
		{#if hover}
			<div
				class="tip"
				style="left:{Math.min(width - 330, hover.x + 14)}px; top:{hover.y > height - 90 ? hover.y - 16 - hover.lines.length * 16 : hover.y + 16}px"
			>
				{#each hover.lines as line, i (i)}<div class:first={i === 0}>{line}</div>{/each}
			</div>
		{/if}
	</div>
</section>

<style>
	.pile {
		display: flex;
		flex-direction: row;
		position: relative;
		height: 100%;
		min-height: 0;
		background: #0b0d12;
		color: #e5e7eb;
		font-size: 0.78rem;
	}
	.pile.light {
		background: #fff;
		color: #1f2937;
	}
	/* The panel's buttons, in a column left of the drawing (the graph view's look). */
	.pile-tools {
		flex: 0 0 36px;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 4px;
		padding: 6px 0;
		background: #12151c;
		border-right: 1px solid rgba(140, 155, 180, 0.25);
		position: relative;
		z-index: 6;
	}
	.pile.light .pile-tools {
		background: #f3f4f6;
		border-right-color: #e5e7eb;
	}
	.pile-tools .pt-btn {
		width: 28px;
		height: 26px;
		justify-content: center;
		padding: 0;
		cursor: pointer;
		background: rgba(18, 21, 28, 0.85);
		color: #e6ebf5;
		border: 1px solid rgba(140, 155, 180, 0.35);
		border-radius: 6px;
	}
	.pile.light .pile-tools .pt-btn {
		background: #fff;
		color: #1f2937;
		border-color: #d1d5db;
	}
	.pile-tools .pt-btn:hover,
	.pile-tools .pt-btn.active {
		background: rgba(56, 189, 248, 0.25);
		border-color: rgba(56, 189, 248, 0.7);
	}
	.pile.light .pile-tools .pt-btn:hover,
	.pile.light .pile-tools .pt-btn.active {
		background: #e0f2fe;
		border-color: #38bdf8;
	}
	.pile-status {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
		white-space: nowrap;
	}
	.canvas-wrap .legend-x {
		position: absolute;
		width: 14px;
		height: 14px;
		padding: 0;
		justify-content: center;
		border-radius: 4px;
		background: transparent;
		border: 0;
		opacity: 0.6;
		cursor: pointer;
		z-index: 3;
	}
	.canvas-wrap .legend-x:hover {
		opacity: 1;
		background: rgba(148, 163, 184, 0.3);
	}
	/* Why the panel shows nothing, where the drawing would be. */
	.empty {
		position: absolute;
		inset: 0;
		display: flex;
		align-items: center;
		justify-content: center;
		text-align: center;
		padding: 0 2rem;
		font-size: 0.82rem;
		opacity: 0.75;
		pointer-events: none;
	}
	button {
		display: inline-flex;
		align-items: center;
		gap: 0.3rem;
		font: inherit;
		font-size: 0.72rem;
		color: inherit;
		background: rgba(148, 163, 184, 0.16);
		border: 1px solid rgba(148, 163, 184, 0.3);
		border-radius: 4px;
		padding: 0.08rem 0.45rem;
		cursor: pointer;
	}
	button:hover {
		background: rgba(148, 163, 184, 0.3);
	}
	.menu {
		position: absolute;
		z-index: 5;
		background: #12151c;
		border: 1px solid rgba(140, 155, 180, 0.35);
		border-radius: 7px;
		padding: 0.25rem;
		box-shadow: 0 8px 26px rgba(0, 0, 0, 0.4);
	}
	.light .menu {
		background: #fff;
	}
	.menu button {
		display: flex;
		width: 100%;
		text-align: left;
		font-size: 0.78rem;
		background: transparent;
		border: 0;
		padding: 0.3rem 0.6rem;
		white-space: nowrap;
	}
	.menu button:hover {
		background: rgba(148, 163, 184, 0.25);
	}
	.gear-wrap {
		display: flex;
	}
	/* The settings open beside the rail, over the drawing's left edge. */
	.settings-pop {
		position: fixed;
		z-index: 40;
		display: flex;
	}
	.loading {
		position: absolute;
		left: 50%;
		transform: translateX(-50%);
		font-size: 0.8rem;
		font-weight: 600;
		padding: 0.3rem 0.8rem;
		border-radius: 999px;
		background: rgba(15, 23, 42, 0.85);
		color: #e2e8f0;
		border: 1px solid rgba(148, 163, 184, 0.4);
		pointer-events: none;
		animation: pulse 1.2s ease-in-out infinite;
	}
	.light .loading {
		background: rgba(255, 255, 255, 0.9);
		color: #0f172a;
	}
	@keyframes pulse {
		50% {
			opacity: 0.55;
		}
	}
	.canvas-wrap {
		position: relative;
		flex: 1 1 auto;
		min-width: 0;
		min-height: 0;
		overflow: hidden;
	}
	canvas {
		width: 100%;
		height: 100%;
		display: block;
		touch-action: none;
	}
	.tip {
		position: absolute;
		pointer-events: none;
		max-width: 320px;
		background: rgba(15, 23, 42, 0.95);
		color: #e5e7eb;
		border: 1px solid rgba(148, 163, 184, 0.35);
		border-radius: 5px;
		padding: 0.3rem 0.5rem;
		font-size: 0.7rem;
		line-height: 1.35;
		z-index: 3;
	}
	.tip .first {
		font-weight: 600;
		overflow-wrap: break-word;
	}
</style>
