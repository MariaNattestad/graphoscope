<script lang="ts">
	// The read pileup panel: a sample's reads laid out base by base on the graph's
	// own nodes, under the reference and the haplotypes of the pangenome (pileup.ts
	// places them; the node columns are the alignment view's, from graph/msa.ts).
	// The window is the stretch of reference the graph is zoomed in on, or one
	// centred on the selected node or call.
	import { untrack } from 'svelte';
	import type { Gfa } from '../gfa';
	import { buildMsaGrid, type MsaBlock, type MsaGrid } from '../graph/msa';
	import { baseThemeDark, baseThemeLight, baseFill } from '../graph/colors';
	import { limits } from '../limits.svelte';
	import { findDifferences, buildPileup, assignReads, relevantRows, type PileRead } from './pileup';
	import { foldSmallAlleles, foldPlacement, foldCol, foldRun, spellOnColumns } from './fold';
	import type { PlacedRead } from './model';
	import type { SiteCall } from './calls';
	import { callSetColor } from './sample';
	import { blockEdges, placeAllele, type AllelePlacement, type TrackBlock } from './genotypeTrack';
	import { revcomp } from './model';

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
		onClose,
		onNodeFlash,
		onReadSelect,
		onCallSelect,
		onSettled,
		onNodeWindow,
		onHoverNode,
		onHoverCall,
		onVisible,
		onMatchGraph
	}: {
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
		 * window and off screen. A new `nonce` asks again. */
		focus?: { segIds?: readonly string[]; callKey?: string; nonce: number } | null;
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
		/** How reads are coloured. `ref`: grey where a read matches the haplotype it
		 * is compared to (the reference, until another row is picked), base colours
		 * where it does not. `strand`: by strand, with gold on alleles off the reference. */
		readColor?: 'strand' | 'ref';
		/** What gets columns. `graph`: every node of the graph, so each allele has
		 * its own. `reference`: reference-centric, small alleles are folded onto the
		 * reference columns they replace and drawn as marks (fold.ts). */
		columns?: 'graph' | 'reference';
		onClose?: () => void;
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
		onHoverCall?: (key: string | null) => void;
		/** What is on screen, and what the window holds off screen. */
		onVisible?: (v: { segs: Set<string>; calls: Set<string>; windowSegs: Set<string>; windowCalls: Set<string> }) => void;
		/** Move the window to what the graph view shows. */
		onMatchGraph?: () => void;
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
					windowBp: 400,
					maxColumns: limits.maxMsaColumns,
					maxRows: 300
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
	// Reference-centric columns: alleles this short, replacing this little of the
	// reference, are marks on the reference columns. Longer ones keep their columns.
	const FOLD_MAX_BP = 10;
	const folded = $derived(
		columns === 'reference' && fullGrid && fullOk && gfa
			? foldSmallAlleles(fullGrid, fullSeqs, gfa.links, { maxBp: FOLD_MAX_BP, reversed: fullReversed })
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
	let gearWrap = $state<HTMLElement>();
	$effect(() => {
		if (!settingsOpen) return;
		const onDoc = (e: PointerEvent) => {
			if (gearWrap && !gearWrap.contains(e.target as Node)) settingsOpen = false;
		};
		window.addEventListener('pointerdown', onDoc);
		return () => window.removeEventListener('pointerdown', onDoc);
	});

	const selSet = $derived(new Set(selectedSegIds ?? []));
	// The pangenome's haplotypes over this window, most carried first: which of the
	// blocks each group of haplotypes passes through.
	const HAP_ROWS = 8;
	const REST_KEY = '#rest';
	const refRow = $derived(grid && ok ? (grid.rows.find((r) => r.isReference) ?? null) : null);
	// The reads on the graph's own columns, whatever columns are shown: which
	// haplotype a read fits is a matter of the nodes it lies on.
	const basePile = $derived(fullGrid && fullOk ? buildPileup(fullGrid.blocks, fullReversed, placed, 4000) : null);
	/** Which haplotype groups get a row: the paths the reads fit best, and the
	 * most common ones (relevantRows). Keys of rows. */
	const hapPick = $derived.by(() => {
		if (!fullGrid || !fullOk) return null;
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
		if (!grid || !ok || !hapPick) return [];
		const byKey = new Map(grid.rows.map((r) => [r.key, r]));
		const haps = [...hapPick.common, ...hapPick.best].map((k) => byKey.get(k)).filter((r) => r != null);
		const shown = new Set(haps.map((r) => r.key));
		const rest = grid.rows.filter((r) => !r.isReference && !shown.has(r.key));
		if (rest.length) {
			// The haplotypes past the row cap, as one row: every node any of them
			// visits, so no column is left without a haplotype over it.
			haps.push({
				...rest[0],
				key: REST_KEY,
				label: 'other haplotypes',
				multiplicity: rest.reduce((n, r) => n + r.multiplicity, 0),
				cells: grid.blocks.map((_, i) => (rest.some((r) => r.cells[i] != null) ? '' : null))
			});
		}
		return refRow ? [refRow, ...haps] : haps;
	});
	/** The first row after the break between the most common paths and the ones
	 * the reads picked, or -1. */
	const hapBreak = $derived(hapPick?.best.length ? (refRow ? 1 : 0) + hapPick.common.length : -1);
	const refName = $derived(referenceSample || 'reference');
	// The row the reads are compared to: the reference, until another is picked
	// (right-click a row). A window without the picked row falls back to it.
	// Shift-click picks several: the reads are then split between the picked rows,
	// each read with the one it fits best.
	let picked = $state<string[]>([]);
	const pickedRows = $derived(hapRows.filter((r) => picked.includes(r.key)));
	const compareRow = $derived(pickedRows.length === 1 ? pickedRows[0] : refRow);
	const splitRows = $derived(pickedRows.length >= 2 ? pickedRows : []);
	const SPLIT_COLORS = ['#22d3ee', '#e879f9', '#facc15', '#4ade80'];
	const SPLIT_TIE = '#94a3b8';
	const rowName = (r: (typeof hapRows)[number]) => (r.isReference ? refName : `×${r.multiplicity}`);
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
					placed,
					squish ? 4000 : 400,
					readGroup
						? { groups: splitRows.length + 1, of: (r) => readGroup.get(r.read) ?? splitRows.length }
						: undefined,
					folded?.folds
				)
			: null
	);
	function togglePick(row: (typeof hapRows)[number]) {
		if (row.key === REST_KEY) return;
		// The first pick joins the row the reads are already compared to.
		const base = picked.length ? picked : compareRow ? [compareRow.key] : [];
		picked = base.includes(row.key) ? base.filter((k) => k !== row.key) : [...base, row.key].slice(-SPLIT_COLORS.length);
		readColor = 'ref';
		scrollY = 0;
	}
	const comparesRef = $derived(!compareRow || compareRow.isReference);
	const compareLabel = $derived(
		splitRows.length
			? 'the haplotype it fits best'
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
		picked = row.isReference || row.key === REST_KEY ? [] : [row.key];
		readColor = 'ref';
		menu = null;
	}
	/** Places the reads agree on a difference from the node under them. */
	const diffs = $derived(grid && ok && pile ? findDifferences(pile, grid.blocks) : []);
	const altDiffs = $derived(diffs.filter((d) => d.alt).length);
	let altOnly = $state(false);
	let diffAt = $state<number | null>(null);
	const steppable = $derived(altOnly && altDiffs ? diffs.filter((d) => d.alt) : diffs);
	/** Bring the next (or previous) difference to the middle, at base level. */
	function stepDiff(dir: 1 | -1) {
		if (!steppable.length) return;
		const mid = (matrixW / 2 - panX) / pxPerBp;
		const at = diffAt != null ? steppable.findIndex((d) => d.c0 === diffAt) : -1;
		let i: number;
		if (at >= 0) i = (at + dir + steppable.length) % steppable.length;
		else if (dir > 0) i = Math.max(0, steppable.findIndex((d) => d.c0 >= mid));
		else {
			i = steppable.length - 1;
			for (let j = steppable.length - 1; j >= 0; j--)
				if (steppable[j].c0 < mid) {
					i = j;
					break;
				}
		}
		const d = steppable[i];
		diffAt = d.c0;
		userAdjusted = true;
		pxPerBp = Math.max(pxPerBp, 10);
		panX = matrixW / 2 - ((d.c0 + d.c1) / 2) * pxPerBp;
		clamp();
	}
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
		const edges = blockEdges(tb, gfa.links);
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
			foldedTb = { tb: ftb, edges: blockEdges(ftb, gfa.links) };
		}
		const fullColSeq = tb.map((b) => b.seq).join('');
		const bb = new Uint8Array(grid.totalBp);
		for (const b of grid.blocks) if (b.isBackbone) bb.fill(1, b.colStart, b.colStart + b.bpLen);
		const tracks = callBands.map((band, at) => {
			const turn = (q: string) => (band.flip ? revcomp(q) : q);
			const full = fullBands[at];
			const site = { c0: full.c0, c1: full.c1 - 1, refSeq: turn(band.site.refSeq) };
			const placed2 = band.site.alleles.map((a) => {
				const p = placeAllele(tb, edges, site, turn(a.seq));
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
					const r = placeAllele(foldedTb.tb, foldedTb.edges, { c0: fc0, c1: fc1, refSeq: site.refSeq }, turn(a.seq));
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
			return { band, copies, lo, hi, hot, hotLo, hotHi, order, isRef, phased, lane: 0 };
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

	// --- geometry ---------------------------------------------------------------
	const GUTTER = 76;
	// The ruler holds, top to bottom: coordinates, the calls' markers, the node track.
	const RULER_H = 48;
	/** The node track: one pill per node, just above its bases. Nodes are hovered here only. */
	const NODE_H = 13;
	/** Bottom of the calls' markers. */
	const MARK_Y = RULER_H - NODE_H - 2;
	const REF_H = 16;
	const HAP_H = 10;
	const COV_H = 46;
	const HAP_BREAK = 8;
	const hapY = (r: number) => r * HAP_H + (hapBreak >= 0 && r >= hapBreak ? HAP_BREAK : 0);
	const hapBand = $derived(hapRows.length ? hapY(hapRows.length) + 8 : 0);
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
	const SHARE_H = 20;
	const READS_TOP = $derived(RULER_H + REF_H + hapBand + COV_H + genoBand + 6 + (splitRows.length ? SHARE_H : 0));
	const LETTER_MIN_PX = 7.5;

	let canvasEl: HTMLCanvasElement | undefined = $state();
	let wrapEl: HTMLDivElement | undefined = $state();
	let width = $state(800);
	let height = $state(300);
	let pxPerBp = $state(4);
	let panX = $state(0);
	let scrollY = $state(0);
	let userAdjusted = false;
	let selectedRead = $state<PileRead | null>(null);
	let hover = $state<{ x: number; y: number; lines: string[] } | null>(null);

	const matrixW = $derived(Math.max(10, width - GUTTER));
	const stackRowH = $derived(pxPerBp >= LETTER_MIN_PX ? 13 : pxPerBp >= 2 ? 8 : 5);
	/** Squished: the row height at which the last row ends at the bottom edge,
	 * and never taller than a stacked row. */
	// Split reads: a heading over each group of rows.
	const GROUP_H = 18;
	const GROUP_GAP = 6;
	const groupHeads = $derived(splitRows.length ? (splitRows.length + 1) * (GROUP_H + GROUP_GAP) : 0);
	const rowH = $derived(
		squish && pile?.rows
			? Math.min(stackRowH, Math.max(0.2, (height - READS_TOP - 8 - groupHeads) / pile.rows))
			: stackRowH
	);
	const totalBp = $derived(grid?.totalBp ?? 0);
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
	const maxScrollY = $derived(Math.max(0, Math.ceil(groupTops.total - (height - READS_TOP) + 8)));

	function clamp() {
		const minPan = matrixW - totalBp * pxPerBp - 30;
		panX = Math.min(30, Math.max(Math.min(30, minPan), panX));
		scrollY = Math.min(maxScrollY, Math.max(0, scrollY));
	}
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
		if (band) [c0, c1] = [band.c0 - 50, band.c1 + 50];
		else if (sel.length && (want.size || !region))
			[c0, c1] = [
				Math.min(...sel.map((b) => b.colStart)) - 40,
				Math.max(...sel.map((b) => b.colStart + b.bpLen)) + 40
			];
		const span = Math.max(40, c1 - c0);
		pxPerBp = Math.min(26, Math.max(0.02, matrixW / span));
		panX = matrixW / 2 - ((c0 + c1) / 2) * pxPerBp;
		scrollY = 0;
		clamp();
	}
	function zoomBy(f: number, aboutPx?: number) {
		userAdjusted = true;
		const px = aboutPx ?? matrixW / 2;
		const bp = (px - panX) / pxPerBp;
		pxPerBp = Math.min(26, Math.max(Math.min(0.5, matrixW / Math.max(1, totalBp)), pxPerBp * f));
		panX = px - bp * pxPerBp;
		clamp();
	}

	// Re-fit when the window or what it is centred on changes.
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
				const mid = (matrixW / 2 - panX) / pxPerBp;
				const at = Math.max(0, lastBlocks.findIndex((b) => mid < b.colStart + b.bpLen));
				let off = Math.max(0, mid - lastBlocks[at].colStart);
				let now = blocks.find((b) => b.segId === lastBlocks[at].segId);
				if (!now) {
					const next = lastBlocks.slice(at).find((b) => b.isBackbone);
					now = next && blocks.find((b) => b.segId === next.segId);
					off = 0;
				}
				if (now) panX = matrixW / 2 - (now.colStart + off) * pxPerBp;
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
	const visibleCols = $derived([Math.max(0, -panX / pxPerBp), Math.min(totalBp, (matrixW - panX) / pxPerBp)] as const);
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
		untrack(() => onVisible?.({ segs, calls, windowSegs, windowCalls }));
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
			const want = new Set(f.segIds ?? []);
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
			if (lo < v1 && hi > v0) return;
			userAdjusted = true;
			panX = matrixW / 2 - ((lo + hi) / 2) * pxPerBp;
			clamp();
		});
	});

	let fullscreen = $state(false);
	$effect(() => {
		if (!fullscreen) return;
		const onKey = (e: KeyboardEvent) => {
			if (e.key === 'Escape') fullscreen = false;
		};
		window.addEventListener('keydown', onKey);
		return () => window.removeEventListener('keydown', onKey);
	});

	/** Blocks the pointer in the graph view is on, and the node under the pointer here. */
	const linkSet = $derived(new Set(hoverSegIds ?? []));
	let ownHover = $state<string | null>(null);
	/** The one node under the pointer on the node track (ownHover is the drawn node of the graph view that holds it). */
	let ownHoverSeg = $state<string | null>(null);
	let ownHoverCall = $state<string | null>(null);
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
		diffs;
		diffAt;
		callBands;
		setRows;
		genoBand;
		genoTracks;
		groupTops;
		groupIdx;
		folded;
		hapRows;
		linkSet;
		ownHover;
		ownHoverSeg;
		ownHoverCall;
		hoverCallKey;
		splitRows;
		activeCallKey;
		pxPerBp;
		panX;
		scrollY;
		width;
		height;
		selectedRead;
		rowH;
		readColor;
		onCompare;
		compareRow;
		// A timer, not an animation frame: frames stop in a hidden tab, and the page's
		// ready signal waits for this draw.
		if (raf) return;
		raf = window.setTimeout(() => {
			raf = 0;
			draw();
		}, 16);
	});

	const strand = $derived(
		lightMode
			? { fwd: '#9db4d6', rev: '#d3a9b8', line: '#94a3b8', del: '#0f172a', ins: '#7c3aed', clip: '#ea580c', alt: '#f59e0b', altText: '#422006' }
			: { fwd: '#5b7396', rev: '#8a5f70', line: '#64748b', del: '#e2e8f0', ins: '#c084fc', clip: '#fb923c', alt: '#fbbf24', altText: '#422006' }
	);
	/** A read where it matches the reference, when reads are coloured by that. */
	const matchFill = $derived(lightMode ? '#c3c8d0' : '#596170');
	/** The haplotype row the reads are compared to. */
	const compareFill = $derived(lightMode ? '#6b7280' : '#b6bdc9');

	function draw() {
		if (!canvasEl) return;
		const ctx = canvasEl.getContext('2d');
		if (!ctx) return;
		const dpr = window.devicePixelRatio || 1;
		if (canvasEl.width !== Math.round(width * dpr) || canvasEl.height !== Math.round(height * dpr)) {
			canvasEl.width = Math.round(width * dpr);
			canvasEl.height = Math.round(height * dpr);
		}
		ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
		ctx.fillStyle = theme.background;
		ctx.fillRect(0, 0, width, height);
		if (!grid || !ok || !pile) return;

		const k = pxPerBp;
		const X = (col: number) => GUTTER + panX + col * k;
		const c0 = Math.max(0, Math.floor(-panX / k));
		const c1 = Math.min(totalBp, Math.ceil((matrixW - panX) / k));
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
			const x1 = X(b.colStart + b.bpLen);
			const g = groupIdx[i] ?? i;
			ctx.fillStyle = g % 2 ? theme.nodeBandOdd : theme.nodeBandEven;
			ctx.fillRect(x0, RULER_H, x1 - x0, height - RULER_H);
			if (i > 0 && groupIdx[i - 1] === g) return;
			ctx.strokeStyle = theme.nodeDivider;
			ctx.lineWidth = 1;
			ctx.beginPath();
			ctx.moveTo(Math.round(x0) + 0.5, RULER_H);
			ctx.lineTo(Math.round(x0) + 0.5, height);
			ctx.stroke();
		});
		// The node track: every node a pill of its own, the reference's grey and the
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
			const w = b.bpLen * k;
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
			ctx.roundRect(x0 + gap, yNode + 1, Math.max(1, w - 2 * gap), NODE_H - 4, Math.min(3, w / 2));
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
			if (w > 30 && b.simpleName) {
				ctx.fillStyle = hov || sel ? '#0f172a' : b.isBackbone ? (lightMode ? '#0f172a' : '#f1f5f9') : '#422006';
				const tx = Math.min(Math.max(x0 + w / 2, GUTTER + 14), GUTTER + matrixW - 14);
				if (tx > x0 + 12 && tx < x0 + w - 12) ctx.fillText(b.simpleName, tx, yNode + (NODE_H - 3) / 2 + 0.5);
			}
		});
		// A folded node, selected or under the pointer in the graph view: a bar under
		// the pills of the reference columns it replaces.
		for (const f of folded?.folds.values() ?? []) {
			const sel = selSet.has(f.segId);
			const link = linkSet.has(f.segId);
			if ((!sel && !link) || f.c1 < c0 || f.c0 > c1) continue;
			const x0 = f.c1 > f.c0 ? X(f.c0) : X(f.c0) - 1.5;
			const w = f.c1 > f.c0 ? Math.max(2, (f.c1 - f.c0) * k) : 3;
			ctx.fillStyle = link ? hoverColor : selColor;
			ctx.fillRect(x0, RULER_H - 3, w, 3);
		}

		// Called sites: a strip in the ruler, just above the bases. Nothing is drawn
		// over the rows below.
		for (const band of callBands) {
			if (band.c1 < c0 || band.c0 > c1) continue;
			const novel = band.site.novel;
			const color = novel === true ? '244,114,182' : novel === false ? '163,230,53' : '163,163,163';
			const active = band.key === activeCallKey;
			// The whole site as a thin line; the bases the call changes, as a bar.
			const hot = hotOf(band);
			const whole = hot.length === 0;
			const tall = active ? 8 : 6;
			for (const [a, b] of band.runs) {
				const x0 = X(a);
				const w = Math.max(2, X(b) - x0);
				ctx.fillStyle = `rgba(${color},${whole ? (active ? 1 : 0.8) : 0.4})`;
				ctx.fillRect(x0, MARK_Y - (whole ? tall : 2), w, whole ? tall : 2);
			}
			for (const [a, b] of hot) {
				const x0 = b > a ? X(a) : X(a) - 1.5;
				const w = b > a ? Math.max(2, X(b) - x0) : 3;
				ctx.fillStyle = `rgba(${color},${active ? 1 : 0.8})`;
				ctx.fillRect(x0, MARK_Y - tall, w, tall);
			}
		}

		// Ruler: reference coordinates where there is room.
		ctx.font = '600 10px ui-sans-serif, system-ui, sans-serif';
		ctx.textBaseline = 'middle';
		let lastRight = -Infinity;
		for (const b of grid.blocks) {
			if (b.colStart + b.bpLen < c0 || b.colStart > c1) continue;
			const x0 = Math.max(GUTTER, X(b.colStart));
			const x1 = X(b.colStart + b.bpLen);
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
				ctx.fillRect(X(b.colStart + j0), yRef + 2, (j1 - j0) * k, REF_H - 4);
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
		const yHap = RULER_H + REF_H + 4;
		hapRows.forEach((row, r) => {
			const y = yHap + hapY(r);
			grid.blocks.forEach((b, i) => {
				if (b.colStart + b.bpLen < c0 || b.colStart > c1) return;
				const x0 = X(b.colStart);
				const w = b.bpLen * k;
				if (row.cells[i] == null) {
					ctx.fillStyle = theme.gap;
					ctx.fillRect(x0, y + HAP_H / 2 - 0.5, w, 1);
				} else {
					// Gold where a row leaves the reference; when reads are compared to a
					// row, that row is grey and gold is where another leaves it.
					const same = byRef ? cmp.byBlock[i] : b.isBackbone;
					ctx.fillStyle =
						byRef && row === compareRow ? compareFill : same ? (lightMode ? '#cbd5e1' : '#475569') : strand.alt;
					ctx.fillRect(x0, y + 1, Math.max(1, w), HAP_H - 2);
				}
			});
			// Reference-centric: the small alleles the row carries, as marks.
			const mk = folded?.marks.get(row.key);
			if (!mk) return;
			for (const [a, b] of mk.dels) {
				if (b < c0 || a > c1) continue;
				ctx.fillStyle = theme.background;
				ctx.fillRect(X(a), y + 1, (b - a) * k, HAP_H - 2);
				ctx.fillStyle = strand.del;
				ctx.fillRect(X(a), y + HAP_H / 2 - 0.75, (b - a) * k, 1.5);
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
				ctx.fillStyle = strand.ins;
				ctx.fillRect(X(q.col) - 1, y, 2, HAP_H);
			}
		});
		if (hapBreak >= 0) {
			// The break between the most common paths and the ones the reads picked.
			ctx.fillStyle = theme.gap;
			const yb = yHap + hapBreak * HAP_H + HAP_BREAK / 2 - 0.5;
			for (let x = GUTTER + 2; x < width; x += 6) ctx.fillRect(x, yb, 2, 1);
		}

		// Coverage: reads on each column, with the share that differs from the node
		// coloured by base (and deletions dark), as in a genome browser.
		const yCov = RULER_H + REF_H + hapBand;
		const covMax = Math.max(1, pile.maxDepth);
		const step = Math.max(1, Math.floor(1 / k));
		for (let c = c0; c < c1; c += step) {
			let d = 0;
			let at = c;
			for (let j = c; j < Math.min(c1, c + step); j++)
				if (pile.depth[j] + pile.deleted[j] > d) {
					d = pile.depth[j] + pile.deleted[j];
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
			const w = Math.max(3, (d.c1 - d.c0) * k);
			ctx.fillStyle = d.alt ? '#f43f5e' : lightMode ? '#fb7185' : '#9f1239';
			ctx.fillRect(x0 + (k * (d.c1 - d.c0)) / 2 - w / 2, yCov - 1, w, d.alt ? 5 : 3);
			if (d.c0 === diffAt) {
				ctx.strokeStyle = lightMode ? '#111827' : '#ffffff';
				ctx.lineWidth = 1;
				ctx.strokeRect(x0 - 1.5, yCov - 2.5, Math.max(3, (d.c1 - d.c0) * k) + 3, COV_H + 2);
			}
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
				// With several callers, each one's rows are filled with its colour.
				const rowFill = callSets.length > 1 ? callSetColor(cs.index) : matchFill;
				const mine = genoTracks.filter((t) => callSets.length < 2 || setOf(t) === cs.index);
				for (let lane = 0; lane < setTops.lanes[slot]; lane++) {
					const inLane = mine.filter((t) => t.lane === lane).sort((a, b) => a.lo - b.lo);
					const yTop = genoY(yGeno, slot, lane, 0);
					ctx.fillStyle = theme.gap;
					ctx.fillRect(X(c0), yTop + GH - 0.5, (c1 - c0) * k, 1);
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
								ctx.fillRect(X(prev.hi), y + GH / 2 - 0.75, X(t.lo) - X(prev.hi), 1.5);
							if (t.isRef[t.order[row]]) ctx.fillRect(X(t.lo), y + GH / 2 - 0.75, (t.hi - t.lo) * k, 1.5);
							prev = t;
						}
						ctx.globalAlpha = 1;
						for (const t of inLane) {
							if (t.hi < c0 || t.lo > c1) continue;
							const copy = t.order[row];
							const p = t.copies[copy];
							if (t.isRef[copy]) continue;
							if (p.how === 'unplaced') {
								ctx.strokeStyle = rowFill;
								ctx.lineWidth = 1;
								ctx.setLineDash([2, 2]);
								for (const [a, b] of p.spans) ctx.strokeRect(X(a) + 0.5, y + 0.5, Math.max(2, (b - a) * k) - 1, GH - 1);
								ctx.setLineDash([]);
								continue;
							}
							const hollow = !!t.band.site.call.vcf?.byPosition;
							// What the copy skips between its spans: a thin bar, like a read going round.
							if (p.spans.length > 1) {
								ctx.fillStyle = rowFill;
								const xa = X(p.spans[0][1]);
								ctx.fillRect(xa, y + GH / 2 - 1, X(p.spans[p.spans.length - 1][0]) - xa, 2);
							}
							for (const [a, b] of p.spans) {
								for (let c = a; c < b; ) {
									if (cmp.byCol[c]) {
										let e = c + 1;
										while (e < b && cmp.byCol[e]) e++;
										if (hollow) {
											// A record with a reference position only: an outline.
											ctx.strokeStyle = rowFill;
											ctx.lineWidth = 1;
											ctx.strokeRect(X(c) + 0.5, y + 0.5, Math.max(1, (e - c) * k) - 1, GH - 1);
										} else if (e - c > 2) {
											// A record that changes bases in several places (a caller that
											// writes neighbouring variants as one): the bases it leaves as
											// they are, between its changes, are drawn faint, so the changes
											// stand out and the row is not one heavy block.
											ctx.fillStyle = rowFill;
											ctx.fillRect(X(c), y, Math.max(1, k), GH);
											ctx.fillRect(X(e - 1), y, Math.max(1, k), GH);
											ctx.globalAlpha = 0.32;
											ctx.fillRect(X(c + 1), y + 1, (e - c - 2) * k, GH - 2);
											ctx.globalAlpha = 1;
										} else {
											ctx.fillStyle = rowFill;
											ctx.fillRect(X(c), y, Math.max(1, (e - c) * k), GH);
										}
										c = e;
									} else {
										ctx.fillStyle = baseFill(colSeq[c] ?? 'N', theme);
										ctx.fillRect(X(c), y, Math.max(1.5, k), GH);
										if (letters) {
											ctx.fillStyle = theme.letter;
											ctx.fillText(colSeq[c] ?? '', X(c) + k / 2, y + GH / 2 + 0.5);
										}
										c++;
									}
								}
							}
							for (const [a, b] of p.dels) {
								ctx.fillStyle = theme.background;
								ctx.fillRect(X(a), y, (b - a) * k, GH);
								ctx.fillStyle = strand.del;
								ctx.fillRect(X(a), y + GH / 2 - 0.75, (b - a) * k, 1.5);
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
								ctx.fillStyle = strand.ins;
								ctx.fillRect(X(ins.col) - 1, y, 2, GH);
								ctx.fillRect(X(ins.col) - 3, y, 6, 1.5);
							}
						}
					}
					// The selected call, and the one under the pointer in either view.
					for (const t of inLane) {
						const active = t.band.key === activeCallKey;
						const hot = t.band.key === hoverCallKey || t.band.key === ownHoverCall;
						if ((!active && !hot) || t.hi < c0 || t.lo > c1) continue;
						ctx.strokeStyle = active ? outline : lightMode ? '#0284c7' : '#7dd3fc';
						ctx.lineWidth = active ? 1 : 1.5;
						ctx.strokeRect(X(t.lo) - 2, yTop - 1.5, (t.hi - t.lo) * k + 4, 2 * GH + 3);
					}
				}
			});
		}

		// Reads.
		ctx.save();
		ctx.beginPath();
		ctx.rect(GUTTER, READS_TOP, matrixW, height - READS_TOP);
		ctx.clip();
		const H = rowH - (rowH > 6 ? 2 : rowH > 3 ? 1 : 0);
		const readLetters = letters && H >= 9;
		// Thin rows: marks keep to their own row.
		const pad = H >= 3 ? 1 : 0;
		const baseStep = Math.max(1, Math.floor(1 / k));
		if (letters) {
			ctx.font = `${Math.min(10, Math.floor(k))}px ui-monospace, SFMono-Regular, Menlo, monospace`;
			ctx.textAlign = 'center';
		}
		// Split reads: a heading over each group, with how many reads fit that
		// haplotype best and their share of the reads here.
		if (splitRows.length) {
			const all = Math.max(1, pile.groupReads.reduce((a, b) => a + b, 0));
			ctx.textBaseline = 'middle';
			pile.groupReads.forEach((n, g) => {
				const y = READS_TOP + groupTops.tops[g] - GROUP_H - scrollY;
				if (y + GROUP_H < READS_TOP || y > height) return;
				const color = g < splitRows.length ? SPLIT_COLORS[g] : SPLIT_TIE;
				ctx.fillStyle = color;
				ctx.globalAlpha = 0.16;
				ctx.fillRect(GUTTER, y + 1, matrixW, GROUP_H - 3);
				ctx.globalAlpha = 1;
				ctx.fillRect(GUTTER, y + 1, matrixW, 1.5);
				// The share, as a bar.
				const barW = 110;
				const bx = GUTTER + 8;
				ctx.fillStyle = lightMode ? 'rgba(0,0,0,0.12)' : 'rgba(255,255,255,0.14)';
				ctx.fillRect(bx, y + 6, barW, 6);
				ctx.fillStyle = color;
				ctx.fillRect(bx, y + 6, Math.max(n ? 2 : 0, (n / all) * barW), 6);
				ctx.font = '600 10px ui-sans-serif, system-ui, sans-serif';
				ctx.textAlign = 'left';
				ctx.fillStyle = lightMode ? '#111827' : '#f1f5f9';
				const share = `${Math.round((n / all) * 100)}%`;
				const text =
					g < splitRows.length
						? `${n.toLocaleString()} read${n === 1 ? '' : 's'} (${share}) fit ${rowName(splitRows[g])} best`
						: `${n.toLocaleString()} read${n === 1 ? '' : 's'} (${share}) fit the picked haplotypes equally: they do not reach a place where those part`;
				ctx.fillText(text, bx + barW + 8, y + GROUP_H / 2);
			});
			if (letters) {
				ctx.font = `${Math.min(10, Math.floor(k))}px ui-monospace, SFMono-Regular, Menlo, monospace`;
				ctx.textAlign = 'center';
			}
		}
		for (const r of pile.reads) {
			if (r.maxCol < c0 || r.minCol > c1) continue;
			const y = READS_TOP + (groupTops.tops[r.group] ?? 0) + r.row * rowH - scrollY;
			// Split reads are compared to the haplotype of their own group.
			const own = groupCmp ? (groupCmp[r.group] ?? cmp) : cmp;
			const mask = own.byCol;
			if (y + rowH < READS_TOP || y > height) continue;
			const isSel = selectedRead?.read === r.read;
			const lowMq = r.read.aln.mapq < 10;
			// Connector across what the read skips: other alleles' columns, or a deletion edge.
			// In the read's own colour, so it reads as one read going round the node.
			if (r.spans.length > 1) {
				ctx.fillStyle = byRef ? matchFill : r.reverse ? strand.rev : strand.fwd;
				ctx.globalAlpha = lowMq ? 0.35 : 1;
				const t = Math.max(1.5, Math.round(H * 0.4));
				const xa = X(r.spans[0].c1);
				ctx.fillRect(xa, y + (H - t) / 2, X(r.spans[r.spans.length - 1].c0) - xa, t);
				ctx.globalAlpha = 1;
			}
			ctx.fillStyle = r.reverse ? strand.rev : strand.fwd;
			ctx.globalAlpha = lowMq ? 0.35 : 1;
			for (const s of r.spans) {
				if (byRef) {
					// Grey along the compared haplotype; off it, not a match: every base
					// in its own colour.
					const a = Math.max(s.c0, c0);
					const b = Math.min(s.c1, c1);
					for (let c = a; c < b; ) {
						if (mask[c]) {
							let e = c + 1;
							while (e < b && mask[e]) e++;
							ctx.fillStyle = matchFill;
							ctx.fillRect(X(c), y, Math.max(1, (e - c) * k), H);
							c = e;
						} else {
							ctx.fillStyle = baseFill(colSeq[c] ?? 'N', theme);
							ctx.fillRect(X(c), y, Math.max(1, Math.min(b - c, baseStep) * k), H);
							c += baseStep;
						}
					}
					continue;
				}
				// On an allele off the reference: gold, the colour of those alleles in
				// the haplotype rows above. The read agrees with the graph here.
				ctx.fillStyle = s.alt ? strand.alt : r.reverse ? strand.rev : strand.fwd;
				ctx.fillRect(X(s.c0), y, Math.max(s.alt ? 2 : 1, (s.c1 - s.c0) * k), H);
			}
			ctx.globalAlpha = 1;
			if (readLetters) {
				ctx.fillStyle = byRef ? theme.letter : strand.altText;
				for (const s of r.spans) {
					if (!byRef && !s.alt) continue;
					for (let c = Math.max(s.c0, c0); c < Math.min(s.c1, c1); c++)
						if (!byRef || !mask[c]) ctx.fillText(colSeq[c] ?? '', X(c) + k / 2, y + H / 2 + 0.5);
				}
			}
			for (const d of r.dels) {
				ctx.fillStyle = theme.background;
				ctx.fillRect(X(d.c0), y, (d.c1 - d.c0) * k, H);
				ctx.fillStyle = strand.del;
				ctx.fillRect(X(d.c0), y + H / 2 - 0.75, (d.c1 - d.c0) * k, 1.5);
			}
			for (const s of r.subs) {
				if (s.col < c0 || s.col > c1) continue;
				if (byRef && own.subs.get(s.col) === s.base) {
					// The base the compared haplotype has here: a match.
					ctx.fillStyle = matchFill;
					ctx.fillRect(X(s.col), y, Math.max(1, k), H);
					continue;
				}
				ctx.fillStyle = baseFill(s.base, theme);
				ctx.globalAlpha = s.q >= 0 && s.q < 20 ? 0.4 : 1;
				ctx.fillRect(X(s.col), y, Math.max(1.5, k), H);
				ctx.globalAlpha = 1;
				if (readLetters) {
					ctx.fillStyle = theme.letter;
					ctx.fillText(s.base, X(s.col) + k / 2, y + H / 2 + 0.5);
				}
			}
			for (const s of r.ins) {
				if (s.col < c0 - 1 || s.col > c1 + 1) continue;
				ctx.fillStyle = s.clip ? strand.clip : strand.ins;
				ctx.fillRect(X(s.col) - 1, y - pad, 2, H + 2 * pad);
				if (!s.clip && k >= 4 && H >= 4) {
					ctx.fillRect(X(s.col) - 3, y - 1, 6, 1.5);
					ctx.fillRect(X(s.col) - 3, y + H - 0.5, 6, 1.5);
				}
			}
			if (isSel) {
				ctx.strokeStyle = lightMode ? '#111827' : '#ffffff';
				ctx.lineWidth = 1.5;
				ctx.strokeRect(X(r.minCol) - 1, y - 1, (r.maxCol - r.minCol) * k + 2, H + 2);
			}
		}
		ctx.restore();
		ctx.restore();

		// Split reads: every group's share of the reads, side by side. It stays in
		// place while the reads scroll; a click on a part scrolls to its group.
		if (splitRows.length) {
			const all = Math.max(1, pile.groupReads.reduce((a, b) => a + b, 0));
			const y = READS_TOP - SHARE_H + 2;
			let x = GUTTER + 6;
			const w = matrixW - 12;
			ctx.font = '600 10px ui-sans-serif, system-ui, sans-serif';
			ctx.textBaseline = 'middle';
			ctx.textAlign = 'left';
			pile.groupReads.forEach((n, g) => {
				const part = (n / all) * w;
				ctx.fillStyle = g < splitRows.length ? SPLIT_COLORS[g] : SPLIT_TIE;
				ctx.fillRect(x, y, Math.max(0, part - 2), SHARE_H - 6);
				const text = `${g < splitRows.length ? rowName(splitRows[g]) : 'either'} · ${n.toLocaleString()}`;
				if (ctx.measureText(text).width < part - 10) {
					ctx.fillStyle = '#0b0d12';
					ctx.fillText(text, x + 5, y + (SHARE_H - 6) / 2 + 0.5);
				}
				x += part;
			});
		}

		// Gutter labels.
		ctx.fillStyle = theme.gutter;
		ctx.fillRect(0, 0, GUTTER, height);
		ctx.fillStyle = theme.gutterText;
		ctx.font = '10px ui-sans-serif, system-ui, sans-serif';
		ctx.textAlign = 'right';
		ctx.textBaseline = 'middle';
		ctx.fillText(grid.contig ?? 'position', GUTTER - 6, 11);
		if (callBands.length) ctx.fillText('calls', GUTTER - 6, MARK_Y - 3);
		ctx.fillText('sequence', GUTTER - 6, yRef + REF_H / 2);
		ctx.fillText('nodes', GUTTER - 6, RULER_H - NODE_H + (NODE_H - 3) / 2 + 0.5);
		ctx.font = '9px ui-sans-serif, system-ui, sans-serif';
		hapRows.forEach((row, r) => {
			const pick = splitRows.indexOf(row);
			const on = byRef && (pick >= 0 || (!splitRows.length && row === compareRow));
			ctx.font = `${on ? '700 ' : ''}9px ui-sans-serif, system-ui, sans-serif`;
			ctx.fillStyle = on ? (lightMode ? '#111827' : '#ffffff') : theme.gutterText;
			const text = row.isReference ? refName.slice(0, 10) : row.key === REST_KEY ? `+${row.multiplicity}` : `×${row.multiplicity}`;
			const label = on && pick < 0 ? `▸ ${text}` : text;
			const y = yHap + hapY(r);
			ctx.fillText(label, GUTTER - 6, y + HAP_H / 2);
			if (hapPick?.fit.has(row.key)) {
				// A path the reads here fit: a dot before its count.
				ctx.beginPath();
				ctx.arc(GUTTER - 6 - ctx.measureText(label).width - 6, y + HAP_H / 2, 2.2, 0, Math.PI * 2);
				ctx.fillStyle = lightMode ? '#0f172a' : '#f8fafc';
				ctx.fill();
			}
			if (pick >= 0) {
				ctx.fillStyle = SPLIT_COLORS[pick];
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
			ctx.fillText(h >= 54 ? 'haplotypes' : h >= 28 ? 'haps' : '', 0, 0);
			ctx.restore();
			ctx.textAlign = 'right';
			if (hapBreak >= 0) {
				ctx.fillStyle = theme.gutterText;
				ctx.fillText('⋯', GUTTER - 6, yHap + hapBreak * HAP_H + HAP_BREAK / 2);
			}
		}
		ctx.fillStyle = theme.gutterText;
		ctx.font = '10px ui-sans-serif, system-ui, sans-serif';
		ctx.fillText(`${pile.maxDepth}×`, GUTTER - 6, yCov + 8);
		ctx.fillText('depth', GUTTER - 6, yCov + COV_H - 8);
		if (showGeno) {
			setRows.forEach((cs, slot) => {
				const y = genoY(yGeno, slot, 0, 0);
				const h = setTops.lanes[slot] * LANE_H - 3;
				if (callSets.length > 1) {
					// The caller's name beside its rows, with its colour.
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
			// Each group of split reads: its haplotype's colour down the gutter.
			ctx.save();
			ctx.beginPath();
			ctx.rect(0, READS_TOP, GUTTER, height - READS_TOP);
			ctx.clip();
			pile.groupRows.forEach((n, g) => {
				const y = READS_TOP + groupTops.tops[g] - GROUP_H - scrollY;
				ctx.fillStyle = g < splitRows.length ? SPLIT_COLORS[g] : SPLIT_TIE;
				ctx.fillRect(GUTTER - 4, y + 1, 3, GROUP_H + n * rowH);
				ctx.fillStyle = theme.gutterText;
				ctx.fillText(g < splitRows.length ? rowName(splitRows[g]).slice(0, 9) : 'either', GUTTER - 8, y + GROUP_H / 2);
			});
			ctx.restore();
		} else 		ctx.fillText('reads', GUTTER - 6, READS_TOP + 8);
		if (splitRows.length) {
			ctx.fillStyle = theme.gutterText;
			ctx.fillText('reads fit', GUTTER - 6, READS_TOP - SHARE_H / 2 - 1);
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
		const col = (px - GUTTER - panX) / pxPerBp;
		for (const r of pile.reads)
			if (r.group === g && r.row === row && col >= r.minCol - 0.5 && col <= r.maxCol + 0.5) return r;
		return null;
	}
	function hapRowAt(py: number) {
		const yy = py - (RULER_H + REF_H + 4);
		for (let r = 0; r < hapRows.length; r++) if (yy >= hapY(r) && yy < hapY(r) + HAP_H) return hapRows[r];
		return null;
	}
	function onContextMenu(e: MouseEvent) {
		const rect = canvasEl!.getBoundingClientRect();
		const row = hapRowAt(e.clientY - rect.top);
		if (!row) return;
		e.preventDefault();
		hover = null;
		menu = { x: e.clientX - rect.left, y: e.clientY - rect.top, row };
	}
	/** The call under the pointer: on its marker in the ruler, or on its two rows. */
	function callAt(px: number, py: number) {
		if (px < GUTTER) return null;
		const col = (px - GUTTER - panX) / pxPerBp;
		const yGeno = RULER_H + REF_H + hapBand + COV_H + 5;
		if (py >= MARK_Y - 9 && py < MARK_Y + 1) {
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
	const HOW: Record<AllelePlacement['how'], string> = {
		ref: 'the reference allele',
		graph: 'drawn on the graph’s own nodes for this allele',
		record: 'the graph has no path for this allele: drawn on the reference as the record states it',
		unplaced: 'could not be placed on these columns'
	};
	function callLines(hit: NonNullable<ReturnType<typeof callAt>>): string[] {
		const site = hit.band.site;
		const v = site.call.vcf;
		const caller = callSets.length > 1 ? callSets.find((c) => c.index === (site.call.set ?? 0))?.name : null;
		const lines = caller ? [caller, site.label] : [site.label];
		if (v) lines.push(`VCF record ${v.contig}:${v.pos.toLocaleString()}`);
		const t = genoTracks.find((g) => g.band === hit.band);
		site.alleles.forEach((a, i) => {
			if (hit.copy != null && hit.copy !== i) return;
			lines.push(`call ${i + 1}: ${a.change.label}${t ? ` · ${HOW[t.copies[i].how]}` : ''}`);
		});
		if (t && t.isRef.every(Boolean)) lines.push('Both copies are called as the reference: nothing is drawn in the row.');
		else if (t && t.isRef.some(Boolean)) lines.push('Half the row’s height: one copy carries it, the other is called as the reference.');
		else if (site.hom) lines.push('The full height of the row: both copies carry it.');
		if (site.call.vcf?.byPosition)
			lines.push(`Outlined: ${caller ?? 'this caller'} reports a ${grid?.contig ? refName : 'reference'} position only, not graph nodes. It is drawn on the graph path that spells the allele.`);
		if (site.call.phased) lines.push('Phased: the top half is the record’s first haplotype, the bottom half its second.');
		else if (!site.hom) lines.push('Not phased: drawn in the top half. Which copy carries it is not known.');
		return lines;
	}
	function blockAt(px: number) {
		if (!grid) return null;
		const col = (px - GUTTER - panX) / pxPerBp;
		return grid.blocks.find((b) => col >= b.colStart && col < b.colStart + b.bpLen) ?? null;
	}
	function onWheel(e: WheelEvent) {
		e.preventDefault();
		userAdjusted = true;
		const rect = canvasEl!.getBoundingClientRect();
		if (e.ctrlKey || e.metaKey) zoomBy(2 ** (-e.deltaY * 0.01), e.clientX - rect.left - GUTTER);
		else {
			panX -= e.deltaX;
			scrollY += e.deltaY;
			clamp();
		}
	}
	let drag: { x: number; y: number; moved: number } | null = null;
	function onDown(e: PointerEvent) {
		if (e.button !== 0) return;
		drag = { x: e.clientX, y: e.clientY, moved: 0 };
		canvasEl?.setPointerCapture(e.pointerId);
	}
	function onMove(e: PointerEvent) {
		const rect = canvasEl!.getBoundingClientRect();
		const px = e.clientX - rect.left;
		const py = e.clientY - rect.top;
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
		const onNodes = py >= RULER_H - NODE_H && py < RULER_H + REF_H;
		const yCov0 = RULER_H + REF_H + hapBand;
		const onDepth = py >= yCov0 && py < yCov0 + COV_H;
		if (call) {
			lines.push(...callLines(call));
		} else if (hap) {
			lines.push(
				hap.isReference
					? `${refName}, the reference`
					: hap.key === REST_KEY
						? `${hap.multiplicity.toLocaleString()} more pangenome haplotypes, on paths too rare for a row of their own: every node any of them visits`
						: hap.multiplicity === 1
							? `${hap.label}: one pangenome haplotype`
						: `${hap.multiplicity.toLocaleString()} of ${hapTotal.toLocaleString()} pangenome haplotypes take this path`
			);
			if (hapPick?.fit.has(hap.key))
				lines.push(
					hapPick.best.includes(hap.key)
						? '● Shown because the reads here fit this path, though few haplotypes take it.'
						: '● One of the paths the reads here fit best.'
				);
			if (hap.key !== REST_KEY)
				lines.push(
					splitRows.includes(hap)
						? 'The reads that fit it best are grouped below. Shift-click to take it out.'
						: readColor === 'ref' && hap === compareRow
							? 'The reads are compared to it. Shift-click another row to split the reads between the two.'
							: 'Right-click to compare the reads to it. Shift-click to split the reads between it and the row they are compared to.'
				);
		} else if (r) {
			const a = r.read.aln;
			lines.push(a.name);
			lines.push(
				`${r.reverse ? 'reverse' : 'forward'} strand · MAPQ ${a.mapq} · ${a.len} bp${a.edits ? ` · ${a.edits} base${a.edits === 1 ? '' : 's'} differ from the graph` : ' · matches the graph exactly'}`
			);
			if (r.offRef) lines.push('follows an allele that is not on the reference');
			if (a.clipStart || a.clipEnd) lines.push(`soft-clipped: ${a.clipStart + a.clipEnd} bp`);
		} else if (b && px >= GUTTER && (onNodes || onDepth)) {
			const col = Math.floor((px - GUTTER - panX) / pxPerBp);
			const j = col - b.colStart;
			const where =
				b.isBackbone && b.refStart != null && grid?.contig
					? ` · ${grid.contig}:${(b.refStart + j + 1).toLocaleString()}`
					: b.isBackbone
						? ''
						: ' · not on the reference';
			lines.push(onNodes ? `node ${b.segId}${b.simpleName ? ` (${b.simpleName})` : ''}${where}` : where ? where.slice(3) : `node ${b.segId}`);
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
		hover = lines.length ? { x: px, y: py, lines } : null;
		const overNode = px >= GUTTER && b && !call && onNodes ? b : null;
		ownHoverSeg = overNode?.segId ?? null;
		setOwnHover(overNode ? (overNode.group ?? overNode.segId) : null, call ? call.band.key : null);
		canvasEl!.style.cursor = r || call || hap || (onNodes && b) ? 'pointer' : 'default';
	}
	function onUp(e: PointerEvent) {
		const d = drag;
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
			if (e.shiftKey) togglePick(hap);
			return;
		}
		if (splitRows.length && pile && py >= READS_TOP - SHARE_H && py < READS_TOP && px >= GUTTER) {
			// The share strip: scroll to the group clicked.
			const all = Math.max(1, pile.groupReads.reduce((a, b) => a + b, 0));
			let x = GUTTER + 6;
			for (let g = 0; g < pile.groupReads.length; g++) {
				x += (pile.groupReads[g] / all) * (matrixW - 12);
				if (px < x || g === pile.groupReads.length - 1) {
					scrollY = Math.max(0, groupTops.tops[g] - GROUP_H);
					clamp();
					break;
				}
			}
			return;
		}
		if (py >= RULER_H - NODE_H && py < RULER_H + REF_H) {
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
</script>

<section class="pile" class:light={lightMode} class:fullscreen>
	<header>
		<div class="title">
			<span class="badge">Reads</span>
			<span class="who">{sampleLabel}</span>
			{#if ok && grid && pile}
				<span class="dim">
					{#if grid.contig && grid.window}{grid.contig}:{(Math.round(grid.window.start) + 1).toLocaleString()}–{Math.round(
							grid.window.end
						).toLocaleString()}{#if regionNote}
							<span class="note">({regionNote})</span>{/if} ·{/if}
					{#if readsLoading && pile.reads.length === 0}reads loading…{:else}{pile.reads.length.toLocaleString()} reads{/if}{#if offRefReads}, <b>{offRefReads.toLocaleString()}</b> on alleles off the
						reference{/if}{#if pile.hidden}
						· {pile.hidden.toLocaleString()} more not shown{/if}
					{#if hapTotal}· above them, {hapTotal.toLocaleString()} pangenome haplotypes{/if}
				</span>
			{:else if !usable}
				<span class="dim">
					{#if fullGraphBlocked}the full graph is too heavy to load on this device{:else if loadingFullGraph}loading
						the full graph…{:else}needs the full graph{/if}
				</span>
			{:else if grid?.note}
				<span class="dim">{grid.note}</span>
			{:else}
				<span class="dim"
					>The pileup shows reads base by base on up to {limits.maxMsaColumns.toLocaleString()} bp: zoom the graph in
					that far, or select a call or a node.</span
				>
			{/if}
		</div>
		<div class="controls">
			{#if ok}
				{#if readColor === 'ref'}
					<span class="key"><i style="background:{matchFill}"></i>matches {compareLabel}</span>
					<span class="key"
						>{#each ['A', 'C', 'G', 'T'] as const as ch (ch)}<i class="base" style="background:{theme[ch]}">{ch}</i
							>{/each}differs from it</span
					>
				{:else}
					<span class="key"><i style="background:{strand.fwd}"></i>forward</span>
					<span class="key"><i style="background:{strand.rev}"></i>reverse</span>
					<span class="key"><i style="background:{strand.alt}"></i>on a pangenome allele</span>
					<span class="key"><i style="background:{theme.T}"></i>differs from the graph</span>
				{/if}
				<span class="key"><i style="background:{strand.ins}"></i>insertion</span>
				{#if diffs.length}
					<span class="diffs" title="Places where at least 4 reads, and a quarter of the reads there, carry the same difference from the node they lie on">
						<button onclick={() => stepDiff(-1)} title="Previous difference" aria-label="Previous difference">‹</button>
						<span
							>{diffs.length.toLocaleString()} difference{diffs.length === 1 ? '' : 's'}{#if altDiffs}, <b
									>{altDiffs.toLocaleString()}</b
								> off the reference{/if}</span
						>
						<button onclick={() => stepDiff(1)} title="Next difference" aria-label="Next difference">›</button>
						{#if altDiffs && altDiffs < diffs.length}
							<label title="Step only through differences on nodes that are not on the reference"
								><input type="checkbox" bind:checked={altOnly} />off-reference only</label
							>
						{/if}
					</span>
				{/if}
				<button onclick={() => zoomBy(1 / 1.6)} title="Zoom out" aria-label="Zoom out">−</button>
				<button onclick={() => zoomBy(1.6)} title="Zoom in" aria-label="Zoom in">+</button>
				<button onclick={fit} title="Fit">Fit</button>
				<button
					class:active={columns === 'reference'}
					aria-pressed={columns === 'reference'}
					onclick={() => (columns = columns === 'reference' ? 'graph' : 'reference')}
					title="Reference-centric view: alleles of up to {FOLD_MAX_BP} bp are drawn as marks on the reference columns (a coloured base, a deletion line, an insertion tick), as in a genome browser. Longer alleles keep columns of their own."
					>Reference-centric</button
				>
				{#if splitRows.length || !comparesRef}
					<button onclick={() => (picked = [])} title="Compare the reads to the reference again, in one group">Clear haplotype picks</button>
				{/if}
				{#if onMatchGraph && !fullscreen}
					<button onclick={onMatchGraph} title="Move the reads to the stretch the graph view shows. The reads stay put when the graph is panned or zoomed.">⌖ Graph view</button>
				{/if}
			{/if}
			<button
				onclick={() => (fullscreen = !fullscreen)}
				title={fullscreen ? 'Leave full screen (Esc)' : 'Full screen'}
				aria-label={fullscreen ? 'Leave full screen' : 'Full screen'}>{fullscreen ? '⤡' : '⤢'}</button
			>
			<div class="gear-wrap" bind:this={gearWrap}>
				<button
					class="gear"
					class:active={settingsOpen}
					title="Pileup settings"
					aria-label="Pileup settings"
					aria-expanded={settingsOpen}
					onclick={() => (settingsOpen = !settingsOpen)}>⚙</button
				>
				{#if settingsOpen}
					<div class="settings-pop">
						<div class="settings-title">Pileup settings</div>
						<div class="set-group">Read rows</div>
						<label class="set-row">
							<input type="radio" name="pile-rows" checked={!squish} onchange={() => (squish = false)} />
							<span>Stacked<span class="set-sub">Rows of a readable height. Scroll down for the rest.</span></span>
						</label>
						<label class="set-row">
							<input type="radio" name="pile-rows" checked={squish} onchange={() => ((squish = true), (scrollY = 0))} />
							<span>Squished<span class="set-sub">Rows shrink until every read is in view.</span></span>
						</label>
						<div class="set-group">Columns</div>
						<label class="set-row">
							<input type="radio" name="pile-cols" checked={columns === 'graph'} onchange={() => (columns = 'graph')} />
							<span>Graph nodes<span class="set-sub">Every node has columns of its own, so each allele of a site sits beside the others.</span></span>
						</label>
						<label class="set-row">
							<input type="radio" name="pile-cols" checked={columns === 'reference'} onchange={() => (columns = 'reference')} />
							<span
								>Reference-centric<span class="set-sub"
									>Alleles of up to {FOLD_MAX_BP} bp are marks on the reference columns: a coloured base, a deletion
									line, an insertion tick. Longer alleles keep their columns.</span
								></span
							>
						</label>
						<div class="set-group">Read colour</div>
						<label class="set-row">
							<input type="radio" name="pile-color" checked={readColor === 'ref'} onchange={() => (readColor = 'ref')} />
							<span
								>Compared to a haplotype<span class="set-sub"
									>Grey where a read matches {compareLabel}, base colours where it does not. Right-click a row
									of the haplotypes above the reads to compare to that one. Shift-click two or more rows to
									split the reads between them: each read goes with the haplotype it fits best.</span
								></span
							>
						</label>
						<label class="set-row">
							<input type="radio" name="pile-color" checked={readColor === 'strand'} onchange={() => (readColor = 'strand')} />
							<span
								>Strand<span class="set-sub"
									>Blue forward, pink reverse, gold on a pangenome allele. A base is coloured where it differs from
									the graph.</span
								></span
							>
						</label>
					</div>
				{/if}
			</div>
			{#if onClose}<button class="close" title="Close the reads panel" onclick={onClose}>✕</button>{/if}
		</div>
	</header>
	<div class="canvas-wrap" bind:this={wrapEl}>
		<canvas
			bind:this={canvasEl}
			onwheel={onWheel}
			onpointerdown={onDown}
			onpointermove={onMove}
			onpointerup={onUp}
			onpointerleave={() => {
				hover = null;
				ownHoverSeg = null;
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
				<button role="menuitem" onclick={() => menu && compareTo(menu.row)}>
					Compare reads to this {menu.row.isReference ? 'reference' : 'haplotype'}
				</button>
			</div>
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
		flex-direction: column;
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
	.pile.fullscreen {
		position: fixed;
		inset: 0;
		z-index: 1000;
		height: 100vh;
	}
	header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.75rem;
		padding: 0.3rem 0.6rem;
		border-bottom: 1px solid rgba(148, 163, 184, 0.25);
		flex: 0 0 auto;
	}
	.title {
		display: flex;
		align-items: baseline;
		gap: 0.5rem;
		min-width: 0;
		overflow: hidden;
		white-space: nowrap;
	}
	.badge {
		background: #0e7490;
		color: #fff;
		font-weight: 700;
		font-size: 0.68rem;
		padding: 0.1rem 0.4rem;
		border-radius: 4px;
		letter-spacing: 0.03em;
	}
	.who {
		font-weight: 600;
	}
	.note {
		color: #fbbf24;
	}
	.dim {
		opacity: 0.72;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.controls {
		display: flex;
		align-items: center;
		gap: 0.45rem;
		flex: 0 0 auto;
	}
	.key {
		display: inline-flex;
		align-items: center;
		gap: 0.25rem;
		font-size: 0.68rem;
		opacity: 0.8;
		white-space: nowrap;
	}
	.diffs {
		display: inline-flex;
		align-items: center;
		gap: 0.3rem;
		font-size: 0.7rem;
		white-space: nowrap;
		padding: 0 0.3rem;
		border-left: 1px solid rgba(148, 163, 184, 0.3);
		border-right: 1px solid rgba(148, 163, 184, 0.3);
	}
	.diffs b {
		color: #fb7185;
	}
	.diffs label {
		display: inline-flex;
		align-items: center;
		gap: 0.2rem;
		opacity: 0.85;
	}
	.diffs input {
		margin: 0;
	}
	.key i {
		width: 9px;
		height: 9px;
		border-radius: 2px;
		display: inline-block;
	}
	button {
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
		display: block;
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
	.key i.base {
		width: 11px;
		height: 11px;
		border-radius: 0;
		font-style: normal;
		font-size: 0.56rem;
		font-weight: 700;
		line-height: 11px;
		text-align: center;
		color: #0b0d12;
		margin-right: 1px;
	}
	.gear-wrap {
		position: relative;
	}
	.gear {
		padding: 0.08rem 0.35rem;
	}
	.gear.active {
		background: rgba(148, 163, 184, 0.3);
	}
	.controls > button.active {
		background: rgba(56, 189, 248, 0.25);
		border-color: rgba(56, 189, 248, 0.7);
	}
	.settings-pop {
		position: absolute;
		top: calc(100% + 6px);
		right: 0;
		z-index: 20;
		width: 280px;
		background: #12151c;
		color: #e6ebf5;
		border: 1px solid rgba(140, 155, 180, 0.28);
		border-radius: 9px;
		padding: 0.7rem 0.8rem;
		box-shadow: 0 8px 26px rgba(0, 0, 0, 0.4);
	}
	.light .settings-pop {
		background: #ffffff;
		color: #1e293b;
		border-color: rgba(100, 116, 139, 0.3);
	}
	.settings-title {
		font-size: 0.72rem;
		font-weight: 700;
		letter-spacing: 0.04em;
		text-transform: uppercase;
		opacity: 0.6;
		margin-bottom: 0.4rem;
	}
	.set-group {
		font-size: 0.74rem;
		font-weight: 700;
		margin: 0.55rem 0 0.1rem;
	}
	.set-row {
		display: flex;
		gap: 0.5rem;
		align-items: flex-start;
		font-size: 0.82rem;
		padding: 0.25rem 0;
		cursor: pointer;
	}
	.set-row input {
		margin-top: 2px;
	}
	.set-sub {
		display: block;
		font-size: 0.72rem;
		opacity: 0.6;
		margin-top: 2px;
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
		word-break: break-all;
	}
	@media (max-width: 900px) {
		.key {
			display: none;
		}
	}
</style>
