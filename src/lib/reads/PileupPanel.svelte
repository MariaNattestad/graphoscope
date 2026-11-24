<script lang="ts">
	// The read pileup panel: a sample's reads laid out base by base on the graph's
	// own nodes, under the reference and the haplotypes of the pangenome (pileup.ts
	// places them; the node columns are the alignment view's, from graph/msa.ts).
	// The window is the stretch of reference the graph is zoomed in on, or one
	// centred on the selected node or call.
	import { untrack } from 'svelte';
	import type { Gfa } from '../gfa';
	import { buildMsaGrid } from '../graph/msa';
	import { baseThemeDark, baseThemeLight, baseFill } from '../graph/colors';
	import { limits } from '../limits.svelte';
	import { findDifferences, buildPileup, type PileRead } from './pileup';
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
		selectedSegId = null,
		selectedSegIds = null,
		region = null,
		regionNote = '',
		readsLoading = false,
		sampleLabel = 'sample',
		lightMode = false,
		loadingFullGraph = false,
		fullGraphBlocked = false,
		squish = $bindable(false),
		readColor = $bindable('ref'),
		onClose,
		onNodeFlash,
		onReadSelect,
		onCallSelect,
		onSettled,
		onNodeWindow
	}: {
		/** The full graph (every node and haplotype walk), or null while it loads. */
		gfa: Gfa | null;
		referenceSample?: string;
		placed: readonly PlacedRead[];
		calls?: SiteCall[];
		/** Call sets shown side by side (two or more): each gets its own pair of
		 * rows, in this order. `index` is the `set` of its calls. */
		callSets?: { index: number; name: string }[];
		activeCallKey?: string | null;
		/** Node (an id in `gfa`) to centre on when there is no `region`. */
		selectedSegId?: string | null;
		/** Every node of `gfa` the selection on screen stands for (a merged or
		 * folded node holds several): all are marked, and the view opens on all. */
		selectedSegIds?: readonly string[] | null;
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
	} = $props();

	const theme = $derived(lightMode ? baseThemeLight : baseThemeDark);
	const hasTarget = $derived(!!region || !!selectedSegId);
	const usable = $derived(!!gfa && gfa.reduced === undefined);

	/** Nodes the reads lie on: an allele with reads is shown even where a site
	 * has more alleles than the layout otherwise keeps. */
	const readSegs = $derived.by(() => {
		const set = new Set<string>();
		for (const r of placed) for (const p of r.pieces) set.add(p.id);
		for (const id of selectedSegIds ?? []) set.add(id);
		return set;
	});
	const grid = $derived(
		gfa && usable && hasTarget
			? buildMsaGrid(gfa, {
					keepSegs: readSegs,
					referenceSample,
					selectedSegId,
					window: region ?? undefined,
					windowBp: 400,
					maxColumns: limits.maxMsaColumns,
					maxRows: 300
				})
			: null
	);
	const ok = $derived(!!grid && !grid.note && grid.blocks.length > 0);
	$effect(() => {
		if (region) return;
		const w = ok && selectedSegId ? grid?.window : null;
		const seg = selectedSegId;
		untrack(() => onNodeWindow?.(w && seg ? { seg, start: w.start, end: w.end } : null));
	});

	/** Blocks whose reference row reads the node's reverse strand. */
	const reversed = $derived.by(() => {
		const set = new Set<string>();
		if (!grid || !gfa || !ok) return set;
		const ref = grid.rows[0];
		grid.blocks.forEach((b, i) => {
			const cell = ref?.cells[i];
			const seq = gfa.segments.get(b.segId)?.seq;
			if (cell && seq && cell !== seq.toUpperCase()) set.add(b.segId);
		});
		return set;
	});
	/** The bases each block's columns hold. */
	const blockSeqs = $derived.by(() => {
		if (!grid || !gfa || !ok) return [] as string[];
		return grid.blocks.map((b, i) => {
			const refCell = grid.rows[0]?.cells[i];
			if (refCell) return refCell;
			return (gfa.segments.get(b.segId)?.seq ?? '').toUpperCase();
		});
	});
	/** The base in every column, the blocks' sequences end to end. */
	const colSeq = $derived(blockSeqs.map((q, i) => q.padEnd(grid?.blocks[i].bpLen ?? 0, 'N')).join(''));
	// Squished rows are thin enough to show every read, so the row cap is lifted.
	const pile = $derived(grid && ok ? buildPileup(grid.blocks, reversed, placed, squish ? 4000 : 400) : null);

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

	const selSet = $derived(new Set(selectedSegIds ?? (selectedSegId ? [selectedSegId] : [])));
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

	// The pangenome's haplotypes over this window, most carried first: which of the
	// blocks each group of haplotypes passes through.
	const HAP_ROWS = 8;
	const refRow = $derived(grid && ok ? (grid.rows.find((r) => r.isReference) ?? null) : null);
	/** The reference first, then the haplotype groups. */
	const hapRows = $derived.by(() => {
		if (!grid || !ok) return [];
		const haps = grid.rows
			.filter((r) => !r.isReference)
			.sort((a, b) => b.multiplicity - a.multiplicity)
			.slice(0, HAP_ROWS);
		return refRow ? [refRow, ...haps] : haps;
	});
	const refName = $derived(referenceSample || 'reference');
	// The row the reads are compared to: the reference, until another is picked
	// (right-click a row). A window without the picked row falls back to it.
	let compareKey = $state<string | null>(null);
	const compareRow = $derived(hapRows.find((r) => r.key === compareKey) ?? refRow);
	const comparesRef = $derived(!compareRow || compareRow.isReference);
	const compareLabel = $derived(
		comparesRef ? refName : `the haplotype group ×${compareRow?.multiplicity}`
	);
	/** Per block, and per column: whether the compared row passes through it. */
	const onCompare = $derived.by(() => {
		const blocks = grid && ok ? grid.blocks : [];
		const byBlock = blocks.map((b, i) => (compareRow ? compareRow.cells[i] != null : b.isBackbone));
		const byCol = new Uint8Array(grid && ok ? grid.totalBp : 0);
		blocks.forEach((b, i) => {
			if (byBlock[i]) byCol.fill(1, b.colStart, b.colStart + b.bpLen);
		});
		return { byBlock, byCol };
	});
	function compareTo(row: (typeof hapRows)[number]) {
		compareKey = row.isReference ? null : row.key;
		readColor = 'ref';
		menu = null;
	}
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

	/** Column range of each call that lies in the window. */
	const callBands = $derived.by(() => {
		if (!grid || !ok) return [];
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

	/**
	 * The sample's two copies at every called site, each placed on the columns its
	 * allele runs through: from the call and the graph alone (genotypeTrack.ts).
	 */
	const genoTracks = $derived.by(() => {
		if (!grid || !ok || !gfa || callBands.length === 0) return [];
		const tb: TrackBlock[] = grid.blocks.map((b, i) => ({
			segId: b.segId,
			colStart: b.colStart,
			bpLen: b.bpLen,
			isBackbone: b.isBackbone,
			seq: (blockSeqs[i] ?? '').padEnd(b.bpLen, 'N')
		}));
		const edges = blockEdges(tb, gfa.links);
		return callBands.map((band) => {
			const turn = (q: string) => (band.flip ? revcomp(q) : q);
			const site = { c0: band.c0, c1: band.c1 - 1, refSeq: turn(band.site.refSeq) };
			const copies = band.site.alleles.map((a) => placeAllele(tb, edges, site, turn(a.seq))) as [
				AllelePlacement,
				AllelePlacement
			];
			const lo = Math.min(...copies.flatMap((p) => p.spans.map((q) => q[0])), band.c0);
			const hi = Math.max(...copies.flatMap((p) => p.spans.map((q) => q[1])), band.c1);
			return { band, copies, lo, hi };
		});
	});

	/**
	 * What each call's marker covers: the columns where a called copy leaves the
	 * reference. Its own nodes, the reference bases it goes round, and for an
	 * allele the graph lacks the bases the record changes.
	 */
	const hotByKey = $derived.by(() => {
		const out = new Map<string, [number, number][]>();
		if (!grid) return out;
		const bb = new Uint8Array(grid.totalBp);
		for (const b of grid.blocks) if (b.isBackbone) bb.fill(1, b.colStart, b.colStart + b.bpLen);
		for (const t of genoTracks) {
			const cols = new Set<number>();
			const ticks: [number, number][] = [];
			for (const p of t.copies) {
				if (p.how !== 'graph' && p.how !== 'record') continue;
				for (const [a, b] of p.spans) for (let c = a; c < b; c++) if (!bb[c]) cols.add(c);
				for (let i = 0; i + 1 < p.spans.length; i++)
					for (let c = p.spans[i][1]; c < p.spans[i + 1][0]; c++) if (bb[c]) cols.add(c);
				for (const q of p.subs) cols.add(q.col);
				for (const [a, b] of p.dels) for (let c = a; c < b; c++) cols.add(c);
				for (const q of p.ins) ticks.push([q.col, q.col]);
			}
			const hot: [number, number][] = [];
			for (const c of [...cols].sort((x, y) => x - y)) {
				const last = hot[hot.length - 1];
				if (last && last[1] === c) last[1] = c + 1;
				else hot.push([c, c + 1]);
			}
			hot.push(...ticks);
			if (hot.length) out.set(t.band.key, hot);
		}
		return out;
	});
	const hotOf = (band: (typeof callBands)[number]) => hotByKey.get(band.key) ?? band.hot;

	// --- geometry ---------------------------------------------------------------
	const GUTTER = 62;
	const RULER_H = 34;
	const REF_H = 16;
	const HAP_H = 10;
	const COV_H = 46;
	const hapBand = $derived(hapRows.length ? hapRows.length * HAP_H + 8 : 0);
	const GENO_H = 11;
	// One pair of rows per call set: one caller, or several laid side by side.
	const SET_GAP = 4;
	const setRows = $derived(callSets.length > 1 ? callSets : [{ index: 0, name: '' }]);
	const showGeno = $derived(genoTracks.length > 0 || callSets.length > 1);
	const genoBand = $derived(showGeno ? setRows.length * (2 * GENO_H + SET_GAP) - SET_GAP + 8 : 0);
	/** Top of a call row: `slot` is the set's place among those shown. */
	const genoY = (yGeno: number, slot: number, copy: number) => yGeno + slot * (2 * GENO_H + SET_GAP) + copy * GENO_H;
	const setOf = (t: { band: { site: SiteCall } }) => t.band.site.call.set ?? 0;
	const READS_TOP = $derived(RULER_H + REF_H + hapBand + COV_H + genoBand + 6);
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
	const rowH = $derived(
		squish && pile?.rows ? Math.min(stackRowH, Math.max(0.2, (height - READS_TOP - 8) / pile.rows)) : stackRowH
	);
	const totalBp = $derived(grid?.totalBp ?? 0);
	const maxScrollY = $derived(Math.max(0, Math.ceil((pile?.rows ?? 0) * rowH - (height - READS_TOP) + 8)));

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
		const band = callBands.find((b) => b.key === activeCallKey);
		const sel = grid.blocks.filter((b) => b.isSelected || selSet.has(b.segId));
		let c0 = 0;
		let c1 = totalBp;
		if (band) [c0, c1] = [band.c0 - 50, band.c1 + 50];
		else if (sel.length && !region)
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
	$effect(() => {
		const key = `${grid?.window?.start}:${grid?.window?.end}:${grid?.selectedSegId}:${activeCallKey}:${totalBp}`;
		width;
		untrack(() => {
			if (key !== lastKey || !userAdjusted) {
				lastKey = key;
				fit();
			}
		});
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

		// Node bands and dividers, full height.
		grid.blocks.forEach((b, i) => {
			if (b.colStart + b.bpLen < c0 || b.colStart > c1) return;
			const x0 = X(b.colStart);
			const x1 = X(b.colStart + b.bpLen);
			ctx.fillStyle = b.isSelected || selSet.has(b.segId) ? theme.selectedBand : i % 2 ? theme.nodeBandOdd : theme.nodeBandEven;
			ctx.fillRect(x0, RULER_H, x1 - x0, height - RULER_H);
			ctx.strokeStyle = theme.nodeDivider;
			ctx.lineWidth = 1;
			ctx.beginPath();
			ctx.moveTo(Math.round(x0) + 0.5, RULER_H - 6);
			ctx.lineTo(Math.round(x0) + 0.5, height);
			ctx.stroke();
		});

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
				ctx.fillRect(x0, RULER_H - (whole ? tall : 2), w, whole ? tall : 2);
			}
			for (const [a, b] of hot) {
				const x0 = b > a ? X(a) : X(a) - 1.5;
				const w = b > a ? Math.max(2, X(b) - x0) : 3;
				ctx.fillStyle = `rgba(${color},${active ? 1 : 0.8})`;
				ctx.fillRect(x0, RULER_H - tall, w, tall);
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
			const y = yHap + r * HAP_H;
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
		});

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

		// The calls, as two rows drawn like reads: the sample's two copies at each
		// site, on the columns their alleles run through.
		const yGeno = yCov + COV_H + 5;
		if (showGeno) {
			const GH = GENO_H - 2;
			if (letters) {
				ctx.font = `${Math.min(10, Math.floor(k))}px ui-monospace, SFMono-Regular, Menlo, monospace`;
				ctx.textAlign = 'center';
			}
			for (let row = 0; row < setRows.length * 2; row++) {
				const slot = row >> 1;
				const copy = row & 1;
				const y = genoY(yGeno, slot, copy);
				ctx.fillStyle = theme.gap;
				ctx.fillRect(X(c0), y + GH / 2 - 0.5, (c1 - c0) * k, 1);
				for (const t of genoTracks) {
					if (t.hi < c0 || t.lo > c1) continue;
					if (callSets.length > 1 && setOf(t) !== setRows[slot].index) continue;
					const p = t.copies[copy];
					const active = t.band.key === activeCallKey;
					if (p.how === 'unplaced') {
						ctx.strokeStyle = matchFill;
						ctx.lineWidth = 1;
						for (const [a, b] of p.spans) ctx.strokeRect(X(a) + 0.5, y + 0.5, Math.max(2, (b - a) * k) - 1, GH - 1);
						continue;
					}
					// What the copy skips between its spans: a thin bar, like a read going round.
					if (p.spans.length > 1) {
						ctx.fillStyle = matchFill;
						const xa = X(p.spans[0][1]);
						ctx.fillRect(xa, y + GH / 2 - 1.5, X(p.spans[p.spans.length - 1][0]) - xa, 3);
					}
					for (const [a, b] of p.spans) {
						for (let c = a; c < b; ) {
							if (cmp.byCol[c]) {
								let e = c + 1;
								while (e < b && cmp.byCol[e]) e++;
								ctx.fillStyle = matchFill;
								ctx.fillRect(X(c), y, Math.max(1, (e - c) * k), GH);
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
						ctx.fillRect(X(ins.col) - 1, y - 1, 2, GH + 2);
						ctx.fillRect(X(ins.col) - 3, y - 1, 6, 1.5);
						ctx.fillRect(X(ins.col) - 3, y + GH - 0.5, 6, 1.5);
					}
					if (active) {
						ctx.strokeStyle = lightMode ? '#111827' : '#ffffff';
						ctx.lineWidth = 1;
						ctx.strokeRect(X(t.lo) - 1.5, y - 1.5, (t.hi - t.lo) * k + 3, GH + 3);
					}
				}
			}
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
		for (const r of pile.reads) {
			if (r.maxCol < c0 || r.minCol > c1) continue;
			const y = READS_TOP + r.row * rowH - scrollY;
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
						if (cmp.byCol[c]) {
							let e = c + 1;
							while (e < b && cmp.byCol[e]) e++;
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
						if (!byRef || !cmp.byCol[c]) ctx.fillText(colSeq[c] ?? '', X(c) + k / 2, y + H / 2 + 0.5);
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

		// Gutter labels.
		ctx.fillStyle = theme.gutter;
		ctx.fillRect(0, 0, GUTTER, height);
		ctx.fillStyle = theme.gutterText;
		ctx.font = '10px ui-sans-serif, system-ui, sans-serif';
		ctx.textAlign = 'right';
		ctx.textBaseline = 'middle';
		ctx.fillText('node', GUTTER - 6, 11);
		ctx.fillText('sequence', GUTTER - 6, yRef + REF_H / 2);
		ctx.font = '9px ui-sans-serif, system-ui, sans-serif';
		hapRows.forEach((row, r) => {
			const on = byRef && row === compareRow;
			ctx.font = `${on ? '700 ' : ''}9px ui-sans-serif, system-ui, sans-serif`;
			ctx.fillStyle = on ? (lightMode ? '#111827' : '#ffffff') : theme.gutterText;
			const text = row.isReference ? refName.slice(0, 10) : `×${row.multiplicity}`;
			ctx.fillText(on ? `▸ ${text}` : text, GUTTER - 6, yHap + r * HAP_H + HAP_H / 2);
		});
		ctx.fillStyle = theme.gutterText;
		ctx.font = '10px ui-sans-serif, system-ui, sans-serif';
		ctx.fillText(`${pile.maxDepth}×`, GUTTER - 6, yCov + 8);
		ctx.fillText('depth', GUTTER - 6, yCov + COV_H - 8);
		if (showGeno) {
			setRows.forEach((cs, slot) => {
				if (callSets.length > 1) {
					// The caller's name over its two rows, with its colour.
					const y = genoY(yGeno, slot, 0);
					ctx.fillStyle = callSetColor(cs.index);
					ctx.fillRect(GUTTER - 4, y, 2, 2 * GENO_H - 2);
					ctx.fillStyle = theme.gutterText;
					let name = cs.name;
					while (name.length > 1 && ctx.measureText(name).width > GUTTER - 12) name = name.slice(0, -1);
					ctx.fillText(name === cs.name ? name : `${name.slice(0, -1)}…`, GUTTER - 8, y + GENO_H - 1);
				} else {
					ctx.fillText('call 1', GUTTER - 6, genoY(yGeno, 0, 0) + GENO_H / 2 - 1);
					ctx.fillText('call 2', GUTTER - 6, genoY(yGeno, 0, 1) + GENO_H / 2 - 1);
				}
			});
		}
		ctx.fillText('reads', GUTTER - 6, READS_TOP + 8);
		drawnKey = wantKey;
	}

	// --- interaction --------------------------------------------------------------
	function readAt(px: number, py: number): PileRead | null {
		if (!pile || px < GUTTER || py < READS_TOP) return null;
		const row = Math.floor((py - READS_TOP + scrollY) / rowH);
		const col = (px - GUTTER - panX) / pxPerBp;
		for (const r of pile.reads) if (r.row === row && col >= r.minCol - 0.5 && col <= r.maxCol + 0.5) return r;
		return null;
	}
	function hapRowAt(py: number) {
		const r = Math.floor((py - (RULER_H + REF_H + 4)) / HAP_H);
		return r >= 0 && r < hapRows.length ? hapRows[r] : null;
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
		if (py >= RULER_H - 9 && py < RULER_H) {
			const slack = 2 / pxPerBp;
			const band =
				callBands.find((c) => hotOf(c).some(([a, b]) => col >= a - slack && col < Math.max(b, a) + slack)) ??
				callBands.find((c) => c.runs.some(([a, b]) => col >= a && col < b));
			return band ? { band, copy: null as number | null } : null;
		}
		if (showGeno && py >= yGeno - 1 && py < yGeno + genoBand - 8) {
			const pitch = 2 * GENO_H + SET_GAP;
			const slot = Math.min(setRows.length - 1, Math.max(0, Math.floor((py - yGeno) / pitch)));
			const copy = Math.min(1, Math.max(0, Math.floor((py - yGeno - slot * pitch) / GENO_H)));
			const t = genoTracks.find(
				(g) => col >= g.lo && col < g.hi && (callSets.length < 2 || setOf(g) === setRows[slot].index)
			);
			return t ? { band: t.band, copy } : null;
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
		if (hit.copy != null && !site.hom) lines.push('Which copy is row 1 and which row 2 is not known unless the record is phased.');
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
		if (call) {
			lines.push(...callLines(call));
		} else if (hap) {
			lines.push(
				hap.isReference
					? `${refName}, the reference`
					: hap.multiplicity === 1
						? `${hap.label}: one pangenome haplotype`
						: `${hap.multiplicity.toLocaleString()} of ${hapTotal.toLocaleString()} pangenome haplotypes take this path`
			);
			lines.push(
				readColor === 'ref' && hap === compareRow
					? 'The reads are compared to it: grey where they match, base colours where they do not.'
					: 'Right-click to compare the reads to it.'
			);
		} else if (r) {
			const a = r.read.aln;
			lines.push(a.name);
			lines.push(
				`${r.reverse ? 'reverse' : 'forward'} strand · MAPQ ${a.mapq} · ${a.len} bp${a.edits ? ` · ${a.edits} base${a.edits === 1 ? '' : 's'} differ from the graph` : ' · matches the graph exactly'}`
			);
			if (r.offRef) lines.push('follows an allele that is not on the reference');
			if (a.clipStart || a.clipEnd) lines.push(`soft-clipped: ${a.clipStart + a.clipEnd} bp`);
		} else if (b && px >= GUTTER) {
			const col = Math.floor((px - GUTTER - panX) / pxPerBp);
			const j = col - b.colStart;
			const where =
				b.isBackbone && b.refStart != null && grid?.contig
					? ` · ${grid.contig}:${(b.refStart + j + 1).toLocaleString()}`
					: b.isBackbone
						? ''
						: ' · not on the reference';
			lines.push(`node ${b.segId}${where}`);
			if (pile && col >= 0 && col < totalBp) {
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
		canvasEl!.style.cursor = r || call || (py < RULER_H && b) ? 'pointer' : 'default';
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
		if (py < RULER_H + REF_H) {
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

<section class="pile" class:light={lightMode}>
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
			{/if}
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
						<div class="set-group">Read colour</div>
						<label class="set-row">
							<input type="radio" name="pile-color" checked={readColor === 'ref'} onchange={() => (readColor = 'ref')} />
							<span
								>Compared to a haplotype<span class="set-sub"
									>Grey where a read matches {compareLabel}, base colours where it does not. Right-click a row
									of the haplotypes above the reads to compare to that one.</span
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
			onpointerleave={() => (hover = null)}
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
