<script lang="ts">
	import { zoom, zoomIdentity, zoomTransform, type ZoomTransform } from 'd3-zoom';
	import { select } from 'd3-selection';
	import { untrack } from 'svelte';
	import type { LayoutResult } from './forceLayout';
	import { findExitEnds } from './exitCues';
	import {
		heatmapModeColor,
		discreteColor,
		BACKBONE_COLOR,
		colorForSegment,
		darkTheme,
		lightTheme,
		baseThemeDark,
		baseThemeLight,
		baseFill,
		type ColorMode
	} from './colors';
	import type { Transcript } from '../geneTrack';
	import { trackEvent } from '../analytics';
	import { pngWithText } from '../pngText';
	import type { Mark, GenomicRange } from '../urlState';
	import { vcfPassed, type VcfVariant } from '../reads/vcf';

	interface RefCoord {
		contig: string;
		start: number;
		end: number;
	}

	interface DiscoStep {
		id: string;
		orient: '+' | '-';
	}

	// A deletion-only ("skip") bubble: a reference→reference jump with no alternate
	// node, so it has nothing to highlight in the graph except the structural link
	// that draws it. Passed in so that link can be hit-tested and inspected like a
	// node bubble. Matched to the drawn link by its `from`/`to` segment ids.
	export interface CanvasSkip {
		key: string;
		from: string;
		to: string;
		refSpan: number;
		coverage: number;
		contig: string;
		gStart: number;
		gEnd: number;
	}

	// Part 6 of the assembly-graph view, each piece switchable (see GraphLayoutView).
	export interface AssemblyStyle {
		/** Flat-ended strands smoothed with a centripetal Catmull-Rom spline, and
		 * links drawn as curves leaving/arriving along their nodes' direction. */
		shape: boolean;
		/** Reference colored by position (a rainbow along it), the rest gray. */
		rainbow: boolean;
		/** Strand width follows carriage (haplotypes through the node). */
		carriage: boolean;
	}

	/** A variant call drawn on the node it sits on. */
	export interface CanvasCall {
		key: string;
		/** Displayed segment and how far along it (0–1) the call starts. */
		seg: string;
		frac: number;
		/** Where the site ends, when it is more than a base or two long. */
		end?: { seg: string; frac: number };
		/** Both chromosomes carry a non-reference allele. */
		hom: boolean;
		label: string;
		/** With several call sets side by side: the set's row above the node
		 * (0 on it). `tint` is the call set's color, the dot's fill. */
		lane?: number;
		tint?: string;
	}

	// A clicked gene-track feature (an exon), surfaced to the inspector.
	/** What the canvas hands its parent once mounted. */
	export interface CanvasApi {
		/** Download the current view as a PNG, with `meta` embedded as text chunks. */
		exportImage: (filename: string, meta?: Record<string, string>) => void;
		/** The current view drawn at `scale` pixels per CSS pixel, on a canvas of its own. */
		renderImage: (scale: number) => HTMLCanvasElement | null;
		colorForSegment: (segId: string) => string;
		/** Zoom so this stretch of reference fills the width. False when it can't
		 * (no reference axis, or the range isn't on it). */
		zoomToRange: (range: GenomicRange) => boolean;
		/** True when nothing is animating or waiting to re-fit, so what's on the
		 * canvas is what will stay there. */
		isSettled: () => boolean;
		/** Zoom back out to the fitted locus. */
		resetView: () => void;
	}

	export interface SelectedFeature {
		symbol: string;
		name: string;
		exonNum: number;
		nExons: number;
		contig: string;
		start: number;
		end: number;
	}

	// A clicked off-locus exit cue (a dashed strand leaving the subgraph), surfaced
	// to the inspector so we can explain it and offer more context.
	export interface SelectedExit {
		segId: string;
	}

	let {
		layout,
		refCoords,
		genes = [],
		showGenes = true,
		strokeWidth = 3,
		onSelectSegment,
		onSelectFeature,
		onSelectExit,
		discoPath = null,
		discoColor = '#ff3ce0',
		discoPaths = null,
		discoActive = false,
		highlightSegments = null,
		onHoverSegment,
		skipBubbles = [],
		activeSkipKey = null,
		markSkipKey = null,
		onHoverSkip,
		onSelectSkip,
		exitHighlightSegments = null,
		onExitSegments,
		lightMode = false,
		assemblyStyle = null,
		lengthLabelMinBp = null,
		showExits = true,
		colorMode = 'coverage',
		bubbleIdBySeg = null,
		bubbleLongestBySeg = null,
		maxBubbleLongest = 0,
		nodeLabels = null,
		nodeBases = null,
		flashSegment = null,
		flashNonce = 0,
		glowSegments = null,
		glowGreenSegments = null,
		selectedSegments = null,
		marks = [],
		sampleDepth = null,
		sampleLinks = null,
		sampleBaseline = 0,
		sampleLinkCounts = false,
		legend = null,
		onLegendClose,
		notes = null,
		calls = [],
		activeCallKey = null,
		dimCallKeys = null,
		hoverCallKey = null,
		onHoverCall,
		callHint,
		onSelectCall,
		refVariants = null,
		refVariantRows = null,
		pointCallKeys = null,
		refVariantsLabel = 'VCF',
		refVariantsColor = null,
		refVariantColorOf = null,
		activeRefVariantKey = null,
		onSelectRefVariant,
		onReady,
		onViewRange,
		onVisibleSegs,
		showResetButton = true,
		onViewMoved,
		nodeTooltip
	}: {
		layout: LayoutResult;
		refCoords?: Map<string, RefCoord>;
		genes?: Transcript[];
		/** Draw the gene track. */
		showGenes?: boolean;
		strokeWidth?: number;
		onSelectSegment?: (segId: string | null) => void;
		/** A gene-track exon was clicked (or cleared); shown in the inspector. */
		onSelectFeature?: (feature: SelectedFeature | null) => void;
		/** An off-locus exit cue was clicked (or cleared); shown in the inspector. */
		onSelectExit?: (exit: SelectedExit | null) => void;
		/** Builds the hover-tooltip text for a segment (fields chosen by the parent).
		 * Falls back to a default line when not supplied. */
		nodeTooltip?: (segId: string) => string;
		/** Steps of the walk currently being spotlit by disco-walks, or null. */
		discoPath?: DiscoStep[] | null;
		/** Cycling glow color for the current disco walk. */
		discoColor?: string;
		/** Multiple walks to spotlight at once, each in its own color (haplotype
		 * comparison). When set, it supersedes the single `discoPath`/`discoColor`. */
		discoPaths?: { path: DiscoStep[]; color: string }[] | null;
		/** When true, dim the base graph so the spotlit walk pops. */
		discoActive?: boolean;
		/** Segment ids to spotlight in the base graph itself (bubble mode): when this
		 * set is non-empty, its members are drawn emphasised and every other strand is
		 * dimmed, so a whole bubble reads as one unit on node-hover. */
		highlightSegments?: Set<string> | null;
		/** The strand under the pointer changed (a segment id, or null off any strand).
		 * Drives the parent's hover-driven modes (bubble/walk highlighting). */
		onHoverSegment?: (segId: string | null) => void;
		/** Deletion-only (skip) bubbles to make hoverable/clickable on their structural
		 * link, so they can be inspected like node bubbles. */
		skipBubbles?: CanvasSkip[];
		/** The skip bubble to draw emphasised (its key), or null. Everything else dims,
		 * mirroring the node-bubble spotlight. */
		activeSkipKey?: string | null;
		/** The deletion arc under the pointer or selected: drawn bold, nothing else dimmed. */
		markSkipKey?: string | null;
		/** The skip bubble under the pointer changed (its key, or null). */
		onHoverSkip?: (key: string | null) => void;
		/** A skip bubble was clicked (or cleared); shown in the inspector. */
		onSelectSkip?: (skip: CanvasSkip | null) => void;
		/** Displayed segment ids whose off-locus exit cue should be emphasised — the
		 * chopped strands of the active bubble/walk, so a leaving haplotype is visible. */
		exitHighlightSegments?: Set<string> | null;
		/** Reports which displayed segments have an off-locus exit cue (loose ends),
		 * so the parent can note in the inspector when a bubble/walk leaves the locus. */
		onExitSegments?: (segIds: string[]) => void;
		/** Render on a light (figure-friendly) theme instead of the dark screen one. */
		lightMode?: boolean;
		/** Assembly-mode drawing options, or null for the standard look. */
		assemblyStyle?: AssemblyStyle | null;
		/** Label every node on screen at least this many bp long with its length (and,
		 * in the assembly view, merged runs and deletion arcs with what they span or
		 * skip). Null draws no length labels. */
		lengthLabelMinBp?: number | null;
		/** Draw a fading cue from each chopped-off strand toward the frame edge. */
		showExits?: boolean;
		/** What each node's fill encodes: walk coverage (default), the size of the
		 * bubble it belongs to, a discrete per-bubble color, or its own length. */
		colorMode?: ColorMode;
		/** segId → its bubble's index, for the discrete `bubble` color mode. Supplied
		 * by the parent from the bubble model; null when no bubble mode is active. */
		bubbleIdBySeg?: Map<string, number> | null;
		/** segId → the longest bp path through its bubble, for the `bubbleSize` heatmap. */
		bubbleLongestBySeg?: Map<string, number> | null;
		/** The largest bubble longest-path bp, to normalize the `bubbleSize` heatmap. */
		maxBubbleLongest?: number;
		/** Displayed segment id → short label (R1/A1/…) to draw on the node, mirroring
		 * the MSA window's simplified names. Null draws no such labels. */
		nodeLabels?: Map<string, string> | null;
		/** Displayed segment id → its bases, read left to right, for nodes short
		 * enough to spell out above the strand. Null draws none. */
		nodeBases?: Map<string, string> | null;
		/** A displayed segment id to flash (a fading white glow), or null. */
		flashSegment?: string | null;
		/** Bumps on every flash request so re-flashing the same node re-triggers. */
		flashNonce?: number;
		/** Displayed segment ids to draw a persistent glow halo behind — nodes newly
		 * pulled in by a context increase. The halo sits under the strand so the node
		 * keeps its own color. Null/empty draws none. */
		glowSegments?: Set<string> | null;
		/** Like {@link glowSegments} but a green halo — nodes that were shown as alt
		 * before and now appear on the reference walk. */
		glowGreenSegments?: Set<string> | null;
		/** Displayed segment ids that are selected: a cyan halo that stays until the
		 * selection changes (the same cyan the pileup marks its selected node with). */
		selectedSegments?: Set<string> | null;
		/** Hands the parent a small API (PNG export + the live node-fill color, so the
		 * MSA color track can mirror exactly what the graph draws) once mounted. */
		/** The stretch of reference in view (reference-based layouts only), reported
		 * as the user pans and zooms; null when there's no reference axis. */
		onViewRange?: (range: { contig: string; start: number; end: number } | null) => void;
		/** The nodes with a point on screen, when the view changes; null when there are more than 200. */
		onVisibleSegs?: (ids: string[] | null) => void;
		/** Stretches of reference to highlight with a labelled band (`mark=` links). */
		/** `quiet`: a plain dashed frame with a small label, no fill and no bar on
		 * the axis (the stretch drawn unsimplified), not a mark the link asked for. */
		marks?: (Mark & { quiet?: boolean })[];
		/** Read depth of a sample along each displayed segment (equal bins along its
		 * forward strand), drawn as a ribbon under the strand whose thickness follows
		 * the depth. Null draws none.
		 * `lowBins` is the part of that depth from reads with a low mapping quality,
		 * drawn as a core of another color inside the ribbon. */
		sampleDepth?: Map<string, { bins: Float32Array; low?: number; lowBins?: Float32Array }> | null;
		/** `${from}>${to}` → reads that cross that link, drawn as the link's thickness. */
		sampleLinks?: Map<string, number> | null;
		/** The depth one full-thickness ribbon stands for (the sample's typical depth). */
		sampleBaseline?: number;
		/** Write the number of reads on each link that is a choice between alleles (a
		 * deletion arc, a link onto or off the reference). Off: the ribbons alone. */
		sampleLinkCounts?: boolean;
		/** The key to the drawing, in its top right corner (so a PNG has it): what
		 * node color says, the reference line, and the depth ribbons when there are any. */
		legend?: { color: { caption: string; stops: string[] | null } | null; backbone: boolean; backboneLabel?: string; side?: 'left' | 'right'; depth: { typical: number; lowMapq: number } | null } | null;
		/** Annotations: an arrow down onto a node, a deletion arc (by its skip key) or a
		 * call (any of `keys`: call dots and band marks), with a few words over it.
		 * `approx`: the node itself is not drawn, the arrow is on the nearest one that is (dashed). */
		notes?: { kind: 'node' | 'del' | 'call'; seg?: string; skip?: string; keys?: string[]; text: string; approx?: boolean }[] | null;
		/** A legend box's close button was pressed. */
		onLegendClose?: (which: 'color' | 'depth') => void;
		/** Variant calls to mark on their nodes. */
		calls?: CanvasCall[];
		activeCallKey?: string | null;
		/** Calls and band variants (by key) a filter leaves out: drawn faint, still clickable. */
		dimCallKeys?: ReadonlySet<string> | null;
		/** A call to mark as under the pointer in another view. */
		hoverCallKey?: string | null;
		/** The call under the pointer here. */
		onHoverCall?: (key: string | null) => void;
		/** More to say in a call's tooltip. */
		callHint?: (key: string) => string;
		onSelectCall?: (key: string | null) => void;
		/** Variants from a VCF, in reference coordinates: drawn in a band of their own
		 * between the reference axis and the gene track. Null draws no band; empty
		 * draws the band with nothing in it. */
		refVariants?: VcfVariant[] | null;
		/** The band's rows, top to bottom: one per call set (`set` null: every
		 * variant in one row), each with its label and color. */
		refVariantRows?: { set: number | null; label: string; color: string | null }[] | null;
		/** Named at the band's left edge. */
		/** Calls a link points at: each gets an arrow above its dot. */
		pointCallKeys?: ReadonlySet<string> | null;
		refVariantsLabel?: string;
		/** The band's color: the call set's own, where callers are told apart by color. */
		refVariantsColor?: string | null;
		/** Each record's color, when the band holds several call sets. */
		refVariantColorOf?: ((v: VcfVariant) => string) | null;
		activeRefVariantKey?: string | null;
		onSelectRefVariant?: (key: string | null) => void;
		onReady?: (api: CanvasApi) => void;
		/** Draw the reset-view button over the canvas's corner. Off when the parent
		 * puts its own outside the canvas, so screenshots of the canvas stay clean. */
		showResetButton?: boolean;
		/** Whether the view has been panned or zoomed away from the fitted locus. */
		onViewMoved?: (moved: boolean) => void;
	} = $props();

	const theme = $derived(lightMode ? lightTheme : darkTheme);

	// segId -> its chain, for tracing a walk's polyline through the layout.
	const chainBySeg = $derived(new Map(layout.chains.map((c) => [c.segId, c])));

	// --- Assembly-mode drawing (Part 6) ------------------------------------------
	const asm = $derived(layout.assembly && assemblyStyle ? assemblyStyle : null);
	// Mean carriage over the drawn nodes, for width-by-carriage.
	const meanCarriage = $derived.by(() => {
		let sum = 0;
		let n = 0;
		for (const c of layout.chains) {
			sum += carriageOf(c.segId);
			n++;
		}
		return n ? Math.max(1, sum / n) : 1;
	});
	function carriageOf(segId: string): number {
		return (layout.pathCoverage.get(segId) ?? 0) + (layout.backboneSegIds.has(segId) ? 1 : 0);
	}
	function asmWidth(segId: string): number {
		if (!asm?.carriage) return strokeWidth;
		const w = strokeWidth * ((Math.sqrt(carriageOf(segId) / meanCarriage) - 1) * 0.5 + 1);
		return Math.min(strokeWidth * 3, Math.max(strokeWidth * 0.35, w));
	}
	const rainbowAt = (f: number) => `hsl(${Math.round(Math.min(1, Math.max(0, f)) * 280)}, 85%, ${lightMode ? 45 : 58}%)`;
	function asmStroke(segId: string, pts: { x: number; y: number }[]): string | CanvasGradient {
		const frac = layout.assembly?.refFrac.get(segId);
		if (!frac) return lightMode ? '#3f3f46' : '#8b8f98';
		const a = pts[0];
		const b = pts[pts.length - 1];
		if (pts.length < 2 || (a.x === b.x && a.y === b.y)) return rainbowAt((frac[0] + frac[1]) / 2);
		const ctx = canvasEl?.getContext('2d');
		if (!ctx) return rainbowAt(frac[0]);
		const grad = ctx.createLinearGradient(a.x, a.y, b.x, b.y);
		for (let i = 0; i <= 4; i++) grad.addColorStop(i / 4, rainbowAt(frac[0] + ((frac[1] - frac[0]) * i) / 4));
		return grad;
	}
	/** Outward direction at a chain end node (away from the rest of its chain). */
	function endDir(nodeId: string): { x: number; y: number } {
		const n = layout.nodesById.get(nodeId);
		const chain = n ? chainBySeg.get(n.segId) : undefined;
		if (!n || !chain || chain.nodeIds.length < 2) return { x: 0, y: 0 };
		const nb = layout.nodesById.get(n.posIndex === 0 ? chain.nodeIds[1] : chain.nodeIds[chain.nodeIds.length - 2])!;
		const dx = toScreenX(n.x) - toScreenX(nb.x);
		const dy = toScreenY(n.y) - toScreenY(nb.y);
		const m = Math.hypot(dx, dy) || 1;
		return { x: dx / m, y: dy / m };
	}
	function fmtBp(bp: number): string {
		if (bp < 1000) return `${bp} bp`;
		if (bp < 1e6) return `${(bp / 1000).toFixed(bp < 10000 ? 1 : 0).replace(/\.0$/, '')} kb`;
		return `${(bp / 1e6).toFixed(1).replace(/\.0$/, '')} Mb`;
	}

	// `${from}>${to}` (both orientations) -> the skip bubble that link carries, so the
	// structural-link draw can recognise a deletion-only bubble and make it inspectable.
	const skipByLink = $derived.by(() => {
		const m = new Map<string, CanvasSkip>();
		for (const s of skipBubbles) {
			m.set(`${s.from}>${s.to}`, s);
			m.set(`${s.to}>${s.from}`, s);
		}
		return m;
	});

	// Loose strand ends (a non-backbone chain end that no link attaches to — a
	// haplotype chopped at the subgraph boundary), which drawExitCues() marks as
	// leaving the locus. Depends only on the layout, so it's computed once.
	const exitEnds = $derived(findExitEnds(layout));

	// Displayed segments with an off-locus exit, reported to the parent (which uses
	// it to note in the inspector when a bubble/walk leaves the locus).
	const exitSegIds = $derived(new Set(exitEnds.map((e) => e.segId)));
	$effect(() => {
		// When exit cues are hidden (a whole uploaded GFA has no "off-locus" concept)
		// report none, so the inspector's "leaves the locus" notes stay quiet too.
		onExitSegments?.(showExits ? [...exitSegIds] : []);
	});

	// Reserved bottom bands, in screen (CSS) px, stacked under the backbone: the
	// coordinate axis directly under it, then the gene track at the very bottom —
	// each only reserved when it has something to draw. fitToView fits the graph into
	// the height above all of them, so the backbone never overlaps them. (This uses
	// the space the one-sided layout keeps clear.)
	const AXIS_BAND = 22;
	// Kept thin: the graph needs the height more than the bands under it do.
	const GENE_BAND = 38;
	const GENE_ROW = 13;
	const GENE_MAX_ROWS = 2;
	const geneBand = $derived(showGenes && genes.length > 0 ? GENE_BAND : 0);
	// A VCF's variants, just above the gene track: on the same reference axis.
	const VCF_BAND = 17;
	const vcfRows = $derived(refVariantRows?.length ? refVariantRows : [{ set: null, label: refVariantsLabel, color: refVariantsColor }]);
	const vcfBand = $derived(refVariants && refCoords && refCoords.size > 0 ? VCF_BAND * vcfRows.length : 0);

	let canvasEl: HTMLCanvasElement | undefined = $state();
	let containerEl: HTMLDivElement | undefined = $state();
	let transform: ZoomTransform = zoomIdentity;
	let zoomBehavior = zoom<HTMLCanvasElement, unknown>().scaleExtent([0.02, 40]);
	// Non-null only during a PNG export, when draw() renders at this pixel ratio.
	let exportScale: number | null = null;

	// Flash animation: 1 → 0 over ~1s after a node is flashed from the MSA.
	let flashAlpha = $state(0);
	let flashRaf = 0;

	// Render the current view to a PNG at a higher pixel ratio (for figures), then
	// restore the on-screen render. Both draws are synchronous, so the user never
	// sees the high-res frame — the browser only paints the restored one.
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
	function exportImage(filename: string, meta: Record<string, string> = {}) {
		const img = renderImage(4);
		if (!img) return;
		const dataUrl = img.toDataURL('image/png');
		// The PNG carries the link that reproduces it (see pngText.ts).
		const bin = atob(dataUrl.slice(dataUrl.indexOf(',') + 1));
		const png = pngWithText(Uint8Array.from(bin, (c) => c.charCodeAt(0)), meta);
		const url = URL.createObjectURL(new Blob([png as BlobPart], { type: 'image/png' }));
		const a = document.createElement('a');
		a.href = url;
		a.download = filename;
		a.click();
		setTimeout(() => URL.revokeObjectURL(url), 1000);
		trackEvent('widget_interact', { widget: 'graph_layout', action: 'export_png' });
	}

	function zoomToRange(range: GenomicRange): boolean {
		if (!canvasEl || uniformZoom) return false;
		const anchors = buildRefAnchors();
		if (anchors.length === 0 || anchors[0].coord.contig !== range.contig) return false;
		const first = anchors[0].coord.start;
		const last = anchors[anchors.length - 1].coord.end;
		const start = Math.max(first, range.start);
		const end = Math.min(last, range.end);
		if (!(end > start)) return false;
		// Screen x under the current transform → world x, then the transform that
		// puts [start, end] across the full width.
		const toWorld = (sx: number) => (sx - transform.x) / transform.k;
		const w0 = toWorld(genomicToScreenX(start, anchors));
		const w1 = toWorld(genomicToScreenX(end, anchors));
		const width = canvasEl.clientWidth || 1;
		const k = Math.min(40, Math.max(0.02, width / Math.max(1e-9, w1 - w0)));
		const next = zoomIdentity.translate(width / 2 - ((w0 + w1) / 2) * k, 0).scale(k);
		prevK = k;
		prevY = 0;
		select(canvasEl).call(zoomBehavior.transform, next);
		fitVerticalToWindow(false);
		return true;
	}

	function isSettled(): boolean {
		// Polled by the page's ready check, on a timer: catch a height change that no
		// resize event has reported.
		if (canvasEl && !uniformZoom && !yManual && fitHeight > 0 && Math.abs(canvasEl.clientHeight - fitHeight) > 2) {
			draw();
			return false;
		}
		return !yFitTimer && !refitPending && flashRaf === 0 && performance.now() >= yAnimEnd;
	}

	// EXPERIMENT: zoom is horizontal-only. A pangenome bubble is wide and thin —
	// the interesting structure is variation *along* the reference, while the
	// vertical axis is just stacking room for alternate paths. Zooming both axes
	// together means pulling two crowded strands apart horizontally also grows
	// the pile vertically until it leaves the viewport. So x scales with the
	// zoom and y stays pinned at whatever fits the graph in the canvas.
	//
	// Consequences, both deliberate:
	//  - the two axes fit independently, so the layout fills the vertical space
	//    instead of being letterboxed by the (much larger) horizontal extent;
	//  - d3-zoom's own transform.y is ignored. It assumes uniform scaling, so
	//    its y drifts while zooming toward a point. We track vertical panning
	//    ourselves in `panY` and only move it when k *didn't* change.
	let baseScaleY = 1;
	let panY = 0;
	let prevK = 1;
	let prevY = 0;

	// The vertical fit follows the horizontal view: shortly after a zoom or pan
	// along x settles, y is re-fitted to the content inside the visible x-range, so
	// zooming into a stretch of short bubbles next to a tall stack elsewhere lets
	// them grow to fill the frame (a genome browser's "autoscale to view"). A
	// vertical-only pan leaves the fit alone. Alt + pinch (or Alt + ctrl/⌘ +
	// scroll) zooms y by hand instead, which switches the auto-fit off until the
	// view is reset.
	let yManual = false;
	/** World x-range the vertical fit was last computed for. */
	let fittedWindow: [number, number] = [0, 0];
	/** Canvas height the current vertical fit was made for. */
	let fitHeight = 0;
	let yFitTimer: ReturnType<typeof setTimeout> | null = null;
	let yAnim = 0;
	/** When the running vertical ease finishes (performance.now() time), for isSettled. */
	let yAnimEnd = 0;
	/** A resize re-fit is waiting on its debounce. */
	let refitPending = false;
	/** Tallest a single lane row may be drawn by the auto-fit, in CSS px, so a lone
	 * low bubble doesn't swell into a giant bar. */
	const MAX_ROW_PX = 120;
	/** Smallest non-zero height of a node above its baseline in this layout (the
	 * first lane row, in a lanes layout); the auto-fit's scale cap is set from it. */
	const minRowHeight = $derived.by(() => {
		let min = Infinity;
		for (const n of layout.nodesById.values()) {
			const h = Math.abs(n.y - n.componentBaselineY);
			if (h > 1e-6 && h < min) min = h;
		}
		return min;
	});

	// The anisotropic (x-only) zoom above is a genome-browser convenience: it only
	// makes sense when x *is* a genomic axis. Reference-free layouts have no such
	// axis (no refCoords) and read as ordinary 2-D graphs, where the expected
	// gesture is a uniform zoom of both axes together. In that mode y rides the same
	// transform as x, and d3-zoom's transform.y is used directly.
	const uniformZoom = $derived(!refCoords || refCoords.size === 0);

	// World -> screen (CSS px). x always rides the zoom; y rides the zoom too in
	// uniform mode, or the fixed vertical fit in the anisotropic (reference) mode.
	const toScreenX = (wx: number) => transform.x + wx * transform.k;
	const toScreenY = (wy: number) =>
		uniformZoom ? transform.y + wy * transform.k : panY + wy * baseScaleY;

	// True once a pan or zoom has moved the view off the fitted framing. Only drives
	// how loudly the reset button presents itself — it's always there and always
	// works, but it stays near-invisible while there's nothing to go back to.
	let viewMoved = $state(false);

	let hoveredSegment: string | null = $state(null);
	let hoverPos: { x: number; y: number } = $state({ x: 0, y: 0 });
	let hoverLabel: string | null = $state(null);

	// Exon hit regions in screen space, rebuilt each draw so a pointer move can
	// resolve which exon it's over without re-deriving geometry.
	interface ExonHit {
		x0: number;
		x1: number;
		yTop: number;
		yBot: number;
		label: string;
		feature: SelectedFeature;
	}
	let exonHits: ExonHit[] = [];


	// Screen-space hit regions for the off-locus exit cues (the dashed lines), so a
	// click near one can resolve which chopped strand it belongs to. Rebuilt each
	// draw by drawExitCues, alongside the geometry it strokes.
	interface ExitHit {
		x0: number;
		x1: number;
		yTop: number;
		yBot: number;
		exit: SelectedExit;
	}
	let exitHits: ExitHit[] = [];
	// Screen-space geometry of each drawn skip-bubble link (a sampled polyline of its
	// bowed curve), rebuilt each draw so the pointer can resolve which one it's over.
	interface SkipHit {
		pts: { x: number; y: number }[];
		skip: CanvasSkip;
	}
	let skipHits: SkipHit[] = [];
	// Screen-space rects of the short-name (R1/A1…) pills, rebuilt each draw, so hovering
	// a pill can explain what it is — the pills themselves aren't otherwise interactive.
	interface MsaLabelHit {
		x0: number;
		y0: number;
		x1: number;
		y1: number;
	}
	let msaLabelHits: MsaLabelHit[] = [];
	// Flip the tooltip above the cursor near the bottom of the stage (the gene
	// track and the call rows live there, and a tooltip below would clip against
	// the frame), and to the left of it near the right edge. The stage can be
	// short (the pileup takes most of the height), so this goes by its own size.
	const tooltipAbove = $derived(hoverPos.y > Math.min(360, (canvasEl?.clientHeight ?? 400) - 44));
	const tooltipLeft = $derived(hoverPos.x > (canvasEl?.clientWidth ?? 800) - 340);

	function setHovered(segId: string | null) {
		if (segId !== hoveredSegment) onHoverSegment?.(segId);
		hoveredSegment = segId;
		if (!segId) {
			hoverLabel = null;
			return;
		}
		if (nodeTooltip) {
			hoverLabel = nodeTooltip(segId);
			return;
		}
		const length = layout.segmentLengths.get(segId);
		const coord = refCoords?.get(segId);
		const coordStr = coord
			? ` · ${coord.contig}:${(coord.start + 1).toLocaleString()}–${coord.end.toLocaleString()}`
			: '';
		hoverLabel = `${segId} — ${(length ?? 0).toLocaleString()} bp${coordStr}`;
	}

	// Largest non-backbone node length, so the `length` heatmap normalizes against
	// the variant nodes rather than the (typically much longer) reference segments.
	const maxSegmentLength = $derived.by(() => {
		let max = 0;
		for (const [segId, len] of layout.segmentLengths) {
			if (layout.backboneSegIds.has(segId) || layout.referenceSegIds?.has(segId)) continue;
			if (len > max) max = len;
		}
		return max;
	});

	// A gentle log-scaled ratio so a handful of huge nodes/bubbles don't crush
	// everything else to the low end of a linear ramp.
	function logRatio(value: number, max: number): number {
		if (max <= 0 || value <= 0) return 0;
		return Math.log1p(value) / Math.log1p(max);
	}

	function colorForChain(segId: string): string {
		if (layout.backboneSegIds.has(segId) || layout.referenceSegIds?.has(segId)) return theme.backbone;
		const heat = (mode: ColorMode, ratio: number) => heatmapModeColor(mode, ratio, lightMode, theme);
		switch (colorMode) {
			case 'bubble': {
				const id = bubbleIdBySeg?.get(segId);
				// A node outside any catalogued bubble (shouldn't happen for non-backbone
				// nodes) falls back to the reference tone rather than a misleading hue.
				return id === undefined ? theme.backbone : discreteColor(id, lightMode ? 45 : 58);
			}
			case 'node':
				// One stable hue per node id — no metric, just distinguishing adjacent
				// nodes. Theme-tuned lightness keeps it legible on dark and light alike.
				return colorForSegment(segId, lightMode ? 42 : 55);
			case 'bubbleSize':
				return heat('bubbleSize', logRatio(bubbleLongestBySeg?.get(segId) ?? 0, maxBubbleLongest));
			case 'length':
				return heat('length', logRatio(layout.segmentLengths.get(segId) ?? 0, maxSegmentLength));
			case 'coverage':
			default: {
				const coverage = layout.pathCoverage.get(segId) ?? 0;
				return heat('coverage', layout.maxPathCoverage > 0 ? coverage / layout.maxPathCoverage : 0);
			}
		}
	}

	function fitToView(retriesLeft = 5) {
		if (!canvasEl) return;

		// The canvas may not have been sized by the browser's layout pass yet
		// (e.g. right after initial mount) — retry on the next frame rather
		// than fitting against a bogus 0x0/1x1 viewport.
		if ((canvasEl.clientWidth < 2 || canvasEl.clientHeight < 2) && retriesLeft > 0) {
			requestAnimationFrame(() => fitToView(retriesLeft - 1));
			return;
		}

		let minX = Infinity,
			minY = Infinity,
			maxX = -Infinity,
			maxY = -Infinity;
		for (const node of layout.nodesById.values()) {
			if (node.x < minX) minX = node.x;
			if (node.x > maxX) maxX = node.x;
			if (node.y < minY) minY = node.y;
			if (node.y > maxY) maxY = node.y;
		}
		if (!Number.isFinite(minX)) return;

		const width = canvasEl.clientWidth || 1;
		const height = canvasEl.clientHeight || 1;
		const graphWidth = Math.max(1, maxX - minX);
		const graphHeight = Math.max(1, maxY - minY);
		const padding = 0.9;
		const cx = (minX + maxX) / 2;
		const cy = (minY + maxY) / 2;

		// Fit the graph into the height above the reserved bottom bands, so the
		// backbone and its coordinate axis clear the gene track. The axis band is
		// only reserved when there are reference coordinates to draw (the
		// playground graphs have none), and the gene band only when there are genes.
		const axisBand = refCoords && refCoords.size > 0 ? AXIS_BAND : 0;
		const fitH = Math.max(1, height - axisBand - geneBand - vcfBand);

		// Reference-free: one scale fits both axes, and the whole transform (x, y, k)
		// comes straight from d3-zoom — no separate vertical fit to track.
		if (uniformZoom) {
			const k = Math.min((width / graphWidth) * padding, (fitH / graphHeight) * padding, 8);
			const next = zoomIdentity.translate(width / 2 - cx * k, fitH / 2 - cy * k).scale(k);
			prevK = k;
			prevY = next.y;
			select(canvasEl).call(zoomBehavior.transform, next);
			// After the call: applying the transform runs the zoom handler, which sets
			// the flag.
			viewMoved = false;
			return;
		}

		const scaleX = Math.min((width / graphWidth) * padding, 8);
		yManual = false;
		cancelAnimationFrame(yAnim);
		baseScaleY = Math.min((fitH / graphHeight) * padding, 8);
		panY = fitH / 2 - cy * baseScaleY;

		// Horizontal centering is baked directly into the transform (not added
		// separately in draw()) so it matches exactly what d3-zoom assumes when
		// it keeps the point under the cursor fixed during wheel/dblclick zoom.
		const next = zoomIdentity.translate(width / 2 - cx * scaleX, 0).scale(scaleX);
		prevK = scaleX;
		prevY = 0;
		select(canvasEl).call(zoomBehavior.transform, next);
		// The whole locus is in view, so the vertical fit just made is the one for
		// this window — and it caps a lone low bubble's row height like any other.
		fitVerticalToWindow(false);
		viewMoved = false;
	}

	/** The world x-range currently on screen. */
	function visibleWindow(): [number, number] {
		const w = canvasEl?.clientWidth || 1;
		return [-transform.x / transform.k, (w - transform.x) / transform.k];
	}

	/** Scale and offset that fit the content inside the visible x-range into the
	 * graph's share of the canvas height, or null when nothing is in view. */
	function verticalFitForWindow(): { scale: number; pan: number } | null {
		if (!canvasEl) return null;
		const [x0, x1] = visibleWindow();
		let minY = Infinity,
			maxY = -Infinity;
		for (const node of layout.nodesById.values()) {
			if (node.x < x0 || node.x > x1) continue;
			// The axis a node hangs from counts too: a long reference segment can
			// have no point inside the window, and the axis must stay in frame.
			const base = node.componentBaselineY ?? node.y;
			minY = Math.min(minY, node.y, base);
			maxY = Math.max(maxY, node.y, base);
		}
		if (!Number.isFinite(minY)) {
			// Zoomed in between the points of a long strand: fit the strands that pass
			// through the window, so the axis doesn't keep a fit made for another height.
			for (const chain of layout.chains) {
				let lo = Infinity,
					hi = -Infinity;
				for (const id of chain.nodeIds) {
					const n = layout.nodesById.get(id);
					if (!n) continue;
					lo = Math.min(lo, n.x);
					hi = Math.max(hi, n.x);
				}
				if (hi < x0 || lo > x1) continue;
				for (const id of chain.nodeIds) {
					const n = layout.nodesById.get(id);
					if (!n) continue;
					const base = n.componentBaselineY ?? n.y;
					minY = Math.min(minY, n.y, base);
					maxY = Math.max(maxY, n.y, base);
				}
			}
		}
		if (!Number.isFinite(minY)) return null;
		const height = canvasEl.clientHeight || 1;
		const axisBand = refCoords && refCoords.size > 0 ? AXIS_BAND : 0;
		const fitH = Math.max(1, height - axisBand - geneBand - vcfBand);
		const cap = Math.min(8, Number.isFinite(minRowHeight) ? MAX_ROW_PX / minRowHeight : 8);
		// Room above the topmost node for what is drawn around it (a thick depth
		// ribbon, base tiles, a length label): a share of the height is too little
		// in a short view, where the top of a tall stack was cut off.
		const topPad = Math.max(fitH * 0.05, Math.min(26, fitH * 0.2));
		const fill = (fitH * 0.95 - topPad) / Math.max(1e-6, maxY - minY);
		const scale = Math.min(fill, cap);
		// Same framing as the full fit: centered when the content fills the frame.
		// When the row cap leaves it short, it keeps the full fit's bottom margin
		// instead of floating up to the middle, so the axis stays where it was.
		const pan = scale < fill ? fitH * 0.95 - maxY * scale : topPad - minY * scale;
		return { scale, pan };
	}

	/** Re-fit y to the visible x-range, easing into it (animate) or at once. */
	function fitVerticalToWindow(animate: boolean) {
		const target = verticalFitForWindow();
		fitHeight = canvasEl?.clientHeight ?? 0;
		fittedWindow = visibleWindow();
		if (!target) return;
		cancelAnimationFrame(yAnim);
		if (!animate) {
			baseScaleY = target.scale;
			panY = target.pan;
			draw();
			return;
		}
		const from = { scale: baseScaleY, pan: panY };
		const start = performance.now();
		yAnimEnd = start + 240;
		const step = (now: number) => {
			const t = Math.min(1, (now - start) / 220);
			const e = 1 - (1 - t) ** 3;
			baseScaleY = from.scale + (target.scale - from.scale) * e;
			panY = from.pan + (target.pan - from.pan) * e;
			draw();
			if (t < 1) yAnim = requestAnimationFrame(step);
		};
		yAnim = requestAnimationFrame(step);
	}

	/** After a gesture settles, re-fit y if the visible x-range has really moved. */
	function scheduleVerticalFit() {
		if (uniformZoom || yManual) return;
		if (yFitTimer) clearTimeout(yFitTimer);
		yFitTimer = setTimeout(() => {
			yFitTimer = null;
			const [a0, a1] = fittedWindow;
			const [b0, b1] = visibleWindow();
			const span = Math.max(1e-9, b1 - b0);
			if (Math.abs(b0 - a0) / span < 0.01 && Math.abs(b1 - a1) / span < 0.01) return;
			fitVerticalToWindow(true);
		}, 150);
	}

	/** Alt + pinch / Alt + ctrl-scroll: zoom y only, about the pointer. */
	function zoomVertical(e: WheelEvent) {
		if (!canvasEl) return;
		cancelAnimationFrame(yAnim);
		if (yFitTimer) clearTimeout(yFitTimer);
		// d3-zoom's own wheel rate, so the gesture feels the same as the x zoom.
		const rate = e.deltaMode === 1 ? 0.05 : e.deltaMode ? 1 : 0.002;
		const factor = 2 ** (-e.deltaY * rate * (e.ctrlKey ? 10 : 1));
		const py = e.clientY - canvasEl.getBoundingClientRect().top;
		const next = Math.min(400, Math.max(1e-4, baseScaleY * factor));
		panY = py - ((py - panY) * next) / baseScaleY;
		baseScaleY = next;
		yManual = true;
		viewMoved = true;
		draw();
	}

	// Re-fit only the vertical axis to a new height, preserving the horizontal
	// (genomic) zoom/pan. Used when just the height changes — e.g. the MSA panel
	// opening below the graph — so that doesn't throw away the user's zoom the way a
	// full fitToView would. No-op in uniform mode, where one scale drives both axes.
	function refitVertical() {
		if (!canvasEl || uniformZoom) return;
		// A y zoom set by hand stays as it is; otherwise fit what's in view.
		if (yManual) draw();
		else fitVerticalToWindow(false);
	}

	function draw() {
		if (!canvasEl) return;
		const ctx = canvasEl.getContext('2d');
		if (!ctx) return;

		// During a PNG export we temporarily render the canvas backing store at a
		// higher pixel ratio, so the exported image is crisp at figure resolution
		// while the on-screen size (fixed by CSS) is unchanged.
		const dpr = exportScale ?? (window.devicePixelRatio || 1);
		const width = canvasEl.clientWidth;
		const height = canvasEl.clientHeight;
		if (canvasEl.width !== width * dpr || canvasEl.height !== height * dpr) {
			canvasEl.width = width * dpr;
			canvasEl.height = height * dpr;
		}

		// The vertical fit belongs to one canvas height. A panel opening under the
		// graph changes it, and the ResizeObserver that normally re-fits only runs
		// when the page is being rendered, which a background tab or a hidden pane
		// isn't. So a draw at a new height re-fits here.
		if (!uniformZoom && !yManual && fitHeight > 0 && Math.abs(height - fitHeight) > 2 && height > 1) {
			const target = verticalFitForWindow();
			if (target) {
				baseScaleY = target.scale;
				panY = target.pan;
				fittedWindow = visibleWindow();
			}
			fitHeight = height;
		}
		ctx.save();
		ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
		ctx.clearRect(0, 0, width, height);
		ctx.fillStyle = theme.background;
		ctx.fillRect(0, 0, width, height);
		const markAnchors = marks.length > 0 && !uniformZoom ? buildRefAnchors() : [];
		drawMarkBands(ctx, markAnchors, width, height);

		// Points are projected to screen coordinates individually rather than by
		// setting a canvas transform, because the transform is now anisotropic:
		// ctx.scale(kx, ky) would stretch every stroke into an ellipse, making
		// line width depend on a segment's direction. Projecting by hand keeps
		// stroke widths honest screen pixels and drops the old `/transform.k`
		// compensation everywhere.

		// structural links first, underneath strands. A link between two backbone
		// nodes with no node between them is a *deletion skip edge* — the alt allele
		// that drops a stretch of reference. Both its endpoints are pinned to the
		// backbone, so the simulated bend node gets pulled flat onto the line and the
		// edge vanishes against it. Those we bow explicitly at draw time — upward,
		// onto the bubble side and clear of the axis labels below, so a deletion reads
		// as an alternate path like the bubbles — with an amplitude that grows with the
		// on-screen span. Every other structural link (a bubble's attachment to the
		// reference) still curves through its bend node.
		// A node bubble is spotlit (highlightSegments) or a skip bubble is (activeSkipKey):
		// either way, everything not part of it dims. Computed once so strands, skip
		// arcs, and exit cues all dim consistently.
		const hl = highlightSegments && highlightSegments.size > 0 ? highlightSegments : null;
		const anyHighlight = hl != null || activeSkipKey != null;
		skipHits = [];
		const linkCountLabels: { x: number; y: number; n: number }[] = [];
		const ribbonColor = lightMode ? '#0891b2' : '#22d3ee';
		ctx.strokeStyle = theme.structuralLink;
		for (const link of layout.structuralLinkPaths) {
			const a = layout.nodesById.get(link.fromNode);
			const b = layout.nodesById.get(link.toNode);
			if (!a || !b) continue;
			const onBackbone =
				!layout.assembly && layout.backboneSegIds.has(link.from) && layout.backboneSegIds.has(link.to);
			// The reference's own link between two neighboring reference nodes runs
			// along the axis (straight across the small gap between them), not as a bow.
			const alongAxis = onBackbone && (layout.axisLinks?.has(`${link.from}>${link.to}`) ?? false);
			const isDeletionSkip = onBackbone && !alongAxis;
			const skip = isDeletionSkip ? skipByLink.get(`${link.from}>${link.to}`) : undefined;
			const skipActive = skip != null && skip.key === activeSkipKey;
			// An edge belonging to the spotlit bubble — either internal to it, or the
			// link that attaches it to a reference node (only one end is a member). We
			// don't dim these, so the whole bubble reads as one connected unit; they keep
			// their normal link color (not the node highlight) so it stays understated.
			const inBubble = hl != null && (hl.has(link.from) || hl.has(link.to));
			const ax = toScreenX(a.x);
			const ay = toScreenY(a.y);
			const bx = toScreenX(b.x);
			const by = toScreenY(b.y);
			ctx.save();
			ctx.beginPath();
			ctx.moveTo(ax, ay);
			if (alongAxis) {
				ctx.lineTo(bx, by);
				ctx.lineWidth = 1;
				if (anyHighlight && !inBubble) ctx.globalAlpha = 0.15;
			} else if (isDeletionSkip) {
				const { dir, peakY, run, x1, x2 } = traceSkipBow(ctx, ax, ay, bx, by);
				const skipMarked = skip != null && skip.key === markSkipKey;
				ctx.lineWidth = skipActive || skipMarked ? 3 : 1.5;
				if (skipActive || skipMarked) ctx.strokeStyle = theme.bubbleHighlight;
				else if (anyHighlight) ctx.globalAlpha = 0.15;
				// Record a sampled polyline of the bow so the pointer can hit-test it:
				// both shoulders sampled, the flat top left as one long segment (the hit
				// test measures distance to each segment, not to the samples).
				if (skip) {
					const pts: { x: number; y: number }[] = [];
					const arc = (
						px0: number,
						py0: number,
						cxp: number,
						cyp: number,
						px1: number,
						py1: number
					) => {
						for (let t = 0; t <= 1.0001; t += 1 / 8) {
							const u = 1 - t;
							pts.push({
								x: u * u * px0 + 2 * u * t * cxp + t * t * px1,
								y: u * u * py0 + 2 * u * t * cyp + t * t * py1
							});
						}
					};
					arc(ax, ay, ax + dir * run, peakY, x1, peakY);
					arc(x2, peakY, bx - dir * run, peakY, bx, by);
					skipHits.push({ pts, skip });
				}
			} else if (asm?.shape) {
				// Leave along the source node's last segment, arrive along the target's
				// first, control points about one edge-length out (at most half the gap).
				const da = endDir(link.fromNode);
				const db = endDir(link.toNode);
				const c = Math.min(Math.max(5 * transform.k, 4), Math.hypot(bx - ax, by - ay) / 2);
				ctx.bezierCurveTo(ax + da.x * c, ay + da.y * c, bx + db.x * c, by + db.y * c, bx, by);
				ctx.lineWidth = 1;
				if (anyHighlight && !inBubble) ctx.globalAlpha = 0.15;
			} else {
				const m = layout.nodesById.get(link.bendNode);
				if (m) ctx.quadraticCurveTo(toScreenX(m.x), toScreenY(m.y), bx, by);
				else ctx.lineTo(bx, by);
				ctx.lineWidth = 1;
				// Dim only the links that aren't part of the spotlit bubble; the bubble's
				// own links stay at their normal (undimmed) brightness.
				if (anyHighlight && !inBubble) ctx.globalAlpha = 0.15;
			}
			ctx.stroke();
			// Reads of the sample that cross this link: the same curve again, as thick
			// as that many reads. A link no read crosses stays the hairline it was.
			const crossing = sampleLinks?.get(`${link.from}>${link.to}`) ?? 0;
			// (Not the link between two neighboring reference nodes: their own ribbons
			// already meet there.)
			const adjacent = isDeletionSkip && Math.abs(bx - ax) <= 14;
			if (crossing > 0 && sampleBaseline > 0 && !adjacent) {
				ctx.globalAlpha = anyHighlight && !inBubble && !skipActive ? 0.12 : RIBBON_ALPHA * 0.8;
				ctx.strokeStyle = ribbonColor;
				ctx.lineWidth = Math.max(1.5, ribbonWidth(crossing));
				ctx.lineCap = 'butt';
				ctx.setLineDash([]);
				ctx.stroke();
				// Count labels, when asked for, only where a link is a choice between
				// alleles: a deletion arc, or a link onto or off the reference.
				if (sampleLinkCounts && (isDeletionSkip || !layout.backboneSegIds.has(link.from) || !layout.backboneSegIds.has(link.to))) {
					const m = layout.nodesById.get(link.bendNode);
					const mx = isDeletionSkip || !m ? (ax + bx) / 2 : 0.25 * ax + 0.5 * toScreenX(m.x) + 0.25 * bx;
					const my = isDeletionSkip
						? Math.min(ay, by) - skipBowHeight(ax, bx)
						: !m
							? (ay + by) / 2
							: 0.25 * ay + 0.5 * toScreenY(m.y) + 0.25 * by;
					linkCountLabels.push({ x: mx, y: my, n: crossing });
				}
			}
			ctx.restore();
		}

		// Deletions laid out through a hidden route node: a dashed arc along it.
		const asmLabels: { x: number; y: number; text: string; bp: number }[] = [];
		if (layout.assembly) {
			ctx.save();
			ctx.setLineDash([5, 4]);
			ctx.lineWidth = 1.5;
			ctx.strokeStyle = theme.structuralLink;
			if (anyHighlight) ctx.globalAlpha = 0.15;
			for (const r of layout.assembly.routes) {
				const pts = [r.fromNode, ...r.nodeIds, r.toNode]
					.map((id) => layout.nodesById.get(id))
					.filter((n) => n != null)
					.map((n) => ({ x: toScreenX(n!.x), y: toScreenY(n!.y) }));
				if (pts.length < 2) continue;
				ctx.beginPath();
				if (asm?.shape) traceCatmull(ctx, pts);
				else traceSmooth(ctx, pts);
				ctx.stroke();
				if (lengthLabelMinBp != null) {
					const mid = pts[pts.length >> 1];
					asmLabels.push({ x: mid.x, y: mid.y, text: `−${fmtBp(r.skipBp)}`, bp: r.skipBp });
				}
			}
			ctx.restore();
		}

		// Glow halos for nodes newly pulled in by a context increase. Drawn UNDER the
		// strands (before the strand loop) so the halo surrounds each node while its own
		// color still reads on top. Green = a node that was alt before and is now on the
		// reference walk; neutral = any other newly-fetched node.
		if ((glowSegments && glowSegments.size) || (glowGreenSegments && glowGreenSegments.size) || (selectedSegments && selectedSegments.size)) {
			ctx.save();
			ctx.lineJoin = 'round';
			ctx.lineCap = 'round';
			ctx.globalAlpha = 1;
			const halo = (set: Set<string> | null, color: string, extra = 6) => {
				if (!set) return;
				ctx.shadowColor = color;
				ctx.shadowBlur = 18;
				ctx.strokeStyle = color;
				ctx.lineWidth = strokeWidth + extra;
				for (const segId of set) {
					const chain = chainBySeg.get(segId);
					if (!chain) continue;
					const pts: { x: number; y: number }[] = [];
					for (const id of chain.nodeIds) {
						const n = layout.nodesById.get(id);
						if (n) pts.push({ x: toScreenX(n.x), y: toScreenY(n.y) });
					}
					if (pts.length === 0) continue;
					ctx.beginPath();
					traceSmooth(ctx, pts.length > 1 ? pts : [pts[0], { x: pts[0].x + 0.1, y: pts[0].y }]);
					ctx.stroke();
				}
			};
			// Two passes each, so the halo builds up to a stronger glow than one stroke.
			halo(glowGreenSegments, 'rgba(74, 222, 128, 0.9)');
			halo(glowGreenSegments, 'rgba(74, 222, 128, 0.9)');
			halo(glowSegments, 'rgba(226, 235, 255, 0.85)');
			halo(glowSegments, 'rgba(226, 235, 255, 0.85)');
			const selHalo = lightMode ? 'rgba(8, 145, 178, 0.95)' : 'rgba(103, 232, 249, 0.95)';
			halo(selectedSegments, selHalo, 8);
			halo(selectedSegments, selHalo, 8);
			ctx.restore();
		}

		// The sample's read depth: a ribbon under each strand, as thick as the depth
		// there, so the reads show as a flow through the graph and a node no read
		// touches has none.
		if (sampleDepth && sampleDepth.size > 0 && sampleBaseline > 0) {
			ctx.save();
			ctx.fillStyle = ribbonColor;
			for (const chain of layout.chains) {
				const d = sampleDepth.get(chain.segId);
				if (!d) continue;
				const pts = chainScreenPts(chain.segId);
				if (!pts) continue;
				const inHl = hl ? hl.has(chain.segId) : activeSkipKey == null;
				ctx.globalAlpha = inHl ? RIBBON_ALPHA : 0.1;
				drawDepthRibbon(ctx, pts, d.bins);
				// Reads the aligner could not place with confidence: a core inside the
				// ribbon, so a stretch held up only by guesses looks different from one
				// with real support.
				if (d.lowBins && (d.low ?? 0) > 0.02 * sampleBaseline) {
					ctx.fillStyle = LOW_MAPQ_COLOR;
					ctx.globalAlpha = inHl ? 0.6 : 0.12;
					drawDepthRibbon(ctx, pts, d.lowBins);
					ctx.fillStyle = ribbonColor;
				}
			}
			ctx.restore();
		}

		// strands
		ctx.lineJoin = 'round';
		ctx.lineCap = asm?.shape ? 'butt' : 'round';
		// Bubble-mode spotlight: when a highlight set is active, its members draw at
		// full brightness and every other strand is dimmed, so the hovered bubble
		// stands out as one connected unit. A skip bubble has no member strands, so all
		// strands dim under it. No highlight → every strand at full brightness.
		for (const chain of layout.chains) {
			const pts = chain.nodeIds.map((id) => {
				const n = layout.nodesById.get(id)!;
				return { x: toScreenX(n.x), y: toScreenY(n.y) };
			});
			if (pts.length === 0) continue;
			const inHl = hl ? hl.has(chain.segId) : true;
			const dim = (hl && !inHl) || (activeSkipKey != null && hl == null);
			ctx.beginPath();
			if (asm?.shape) traceCatmull(ctx, pts);
			else traceSmooth(ctx, pts);
			ctx.globalAlpha = dim ? 0.15 : 1;
			ctx.strokeStyle =
				hl && inHl
					? theme.bubbleHighlight
					: asm?.rainbow
						? asmStroke(chain.segId, pts)
						: colorForChain(chain.segId);
			const w = asm ? asmWidth(chain.segId) : strokeWidth;
			ctx.lineWidth = chain.segId === hoveredSegment || (hl && inHl) ? w * 1.6 : w;
			ctx.stroke();
		}
		ctx.globalAlpha = 1;
		ctx.lineCap = 'round';
		if (lengthLabelMinBp != null) drawLengthLabels(ctx, asmLabels, width, height, lengthLabelMinBp);

		// Cues for haplotypes chopped at the subgraph boundary (drawn over strands).
		drawExitCues(ctx);

		// Spotlight overlay: the current disco walk, traced through its segments'
		// chains and stroked as a glowing line over the full-brightness base graph.
		drawDiscoWalk(ctx);

		ctx.restore();

		// Reference-coordinate labels along the backbone, drawn in SCREEN space so
		// the font stays a constant size regardless of zoom. Each reference node
		// gets its start coordinate; the last also gets its end. Labels are skipped
		// when they'd collide with the previous one, but the first and last are
		// always kept. ctx.restore() above dropped back to the identity transform
		// (physical device pixels), but toScreenX/Y below compute CSS-pixel
		// coordinates — reapply the DPR scale so they still land in the right spot.
		ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
		drawRefCoordLabels(ctx, width, height);
		drawMarkLabels(ctx, markAnchors, width);
		reportViewRange(width);
		reportVisibleSegs(width, height);
		drawGeneTrack(ctx, width, height);
		drawRefVariants(ctx, width, height);
		drawFlash(ctx);
		drawMsaLabels(ctx);
		drawNodeBases(ctx, width, height);
		drawLinkCounts(ctx, linkCountLabels, width, height);
		drawCalls(ctx);
		drawNotes(ctx, width);
		drawLegend(ctx, width);
	}

	// Annotations: an amber arrow onto each thing, its words over the arrow's tail.
	function drawNotes(ctx: CanvasRenderingContext2D, width: number) {
		if (!notes?.length) return;
		ctx.save();
		// Labels already placed: a later one steps down a line rather than cover one.
		const placed: { x0: number; x1: number; y: number }[] = [];
		for (const n of notes) {
			let at: { x: number; y: number } | null = null;
			if (n.kind === 'node' && n.seg) {
				const pts = chainScreenPts(n.seg);
				if (pts?.length) {
					const p = alongPts(pts, 0.5);
					at = { x: p.x, y: p.y - 7 };
				}
			} else if (n.kind === 'del' && n.skip) {
				const hit = skipHits.find((h) => h.skip.key === n.skip);
				if (hit) {
					const top = hit.pts.reduce((a, b) => (b.y < a.y ? b : a));
					const xs = hit.pts.map((p) => p.x);
					at = { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: top.y - 4 };
				}
			} else if (n.kind === 'call' && n.keys) {
				const dot = callHits.find((h) => n.keys!.includes(h.key));
				const band = dot ? null : refVariantHits.find((h) => n.keys!.includes(h.key));
				if (dot) at = { x: dot.x, y: dot.y - 8 };
				else if (band) at = { x: (band.x0 + band.x1) / 2, y: band.y0 - 2 };
			}
			if (!at || at.x < 0 || at.x > width) continue;
			const tail = Math.max(4, at.y - 24);
			ctx.strokeStyle = '#f59e0b';
			ctx.fillStyle = '#f59e0b';
			ctx.lineWidth = 2.5;
			ctx.lineCap = 'round';
			ctx.setLineDash(n.approx ? [3, 4] : []);
			ctx.beginPath();
			ctx.moveTo(at.x, tail);
			ctx.lineTo(at.x, at.y - 7);
			ctx.stroke();
			ctx.setLineDash([]);
			ctx.beginPath();
			ctx.moveTo(at.x, at.y);
			ctx.lineTo(at.x - 6, at.y - 9);
			ctx.lineTo(at.x + 6, at.y - 9);
			ctx.closePath();
			ctx.fill();
			if (n.text) {
				ctx.font = '600 11px ui-sans-serif, system-ui, sans-serif';
				ctx.textBaseline = 'middle';
				const tw = ctx.measureText(n.text).width;
				// Beside the arrow's tail, flipped to its left near the right edge.
				const left = at.x + 8 + tw + 6 > width;
				const tx = left ? at.x - 8 - tw : at.x + 8;
				let ty = tail + 7;
				while (placed.some((r) => Math.abs(r.y - ty) < 16 && tx - 3 < r.x1 && tx + tw + 3 > r.x0)) ty += 16;
				placed.push({ x0: tx - 3, x1: tx + tw + 3, y: ty });
				ctx.globalAlpha = 0.9;
				ctx.fillStyle = lightMode ? '#ffffff' : '#12151c';
				ctx.fillRect(tx - 3, ty - 8, tw + 6, 16);
				ctx.globalAlpha = 1;
				ctx.fillStyle = lightMode ? '#92400e' : '#fcd34d';
				ctx.textAlign = 'left';
				ctx.fillText(n.text, tx, ty + 0.5);
			}
		}
		ctx.restore();
	}

	// The legends, each in a box of its own in the top right corner: what node color
	// says (with the reference line), and under it the read depth ribbons. Their
	// sizes are known ahead, for placing each one's close button over the canvas.
	const LEGEND_W = 204;
	const colorLegendH = $derived(legend?.color ? 10 + (1 + (legend.backbone ? 1 : 0)) * 15 : 0);
	const depthLegendH = $derived(legend?.depth ? 10 + 3 * 15 : 0);
	const depthLegendY = $derived(8 + (colorLegendH ? colorLegendH + 6 : 0));
	function drawLegend(ctx: CanvasRenderingContext2D, width: number) {
		if (!legend) return;
		const lx = legend.side === 'left' ? 8 : width - LEGEND_W - 8;
		const ink = lightMode ? '#374151' : '#cbd5e1';
		const sx = lx + 8;
		const sw = 34;
		let y = 0;
		const box = (top: number, h: number) => {
			ctx.globalAlpha = 0.9;
			ctx.fillStyle = lightMode ? '#ffffff' : '#12151c';
			ctx.beginPath();
			ctx.roundRect(lx, top, LEGEND_W, h, 6);
			ctx.fill();
			ctx.globalAlpha = 1;
			ctx.strokeStyle = lightMode ? '#d1d5db' : 'rgba(148, 163, 184, 0.4)';
			ctx.lineWidth = 1;
			ctx.stroke();
			y = top + 13;
		};
		const label = (text: string) => {
			ctx.fillStyle = ink;
			ctx.fillText(text, sx + sw + 8, y + 0.5);
			y += 15;
		};
		ctx.save();
		ctx.font = '10px ui-sans-serif, system-ui, sans-serif';
		ctx.textAlign = 'left';
		ctx.textBaseline = 'middle';
		if (legend.color) {
			box(8, colorLegendH);
			// Node color: the ramp of a heatmap mode, or a few hues for a per-item mode.
			const stops = legend.color.stops ?? [0, 1, 2, 3, 4].map((i) => discreteColor(i));
			stops.forEach((c, i) => {
				ctx.fillStyle = c;
				ctx.fillRect(sx + (i * sw) / stops.length, y - 3, sw / stops.length + 0.5, 6);
			});
			label(legend.color.caption + (legend.color.stops ? ' →' : ''));
			if (legend.backbone) {
				ctx.fillStyle = lightMode ? '#111827' : BACKBONE_COLOR;
				ctx.fillRect(sx, y - 1.5, sw, 3);
				label(legend.backboneLabel ?? 'reference');
			}
		}
		if (legend.depth) {
			box(depthLegendY, depthLegendH);
			const ribbon = (h: number, low: number) => {
				ctx.globalAlpha = RIBBON_ALPHA;
				ctx.fillStyle = lightMode ? '#0891b2' : '#22d3ee';
				ctx.fillRect(sx, y - h / 2, sw, h);
				ctx.globalAlpha = 0.8;
				if (low > 0) {
					ctx.fillStyle = LOW_MAPQ_COLOR;
					ctx.fillRect(sx, y - low / 2, sw, low);
				}
				ctx.globalAlpha = 1;
				ctx.fillStyle = '#6b7280';
				ctx.fillRect(sx, y - 1, sw, 2);
			};
			ribbon(11, 0);
			label(`${Math.round(legend.depth.typical).toLocaleString()}× read depth (typical)`);
			ribbon(5.5, 0);
			label('half of it');
			ribbon(11, 6);
			label(`reads below MAPQ ${legend.depth.lowMapq}`);
		}
		ctx.restore();
	}

	// ---- a sample's reads and calls, drawn on the graph --------------------------
	const RIBBON_ALPHA = 0.42;
	/** Depth from reads below the low mapping-quality cut-off. */
	const LOW_MAPQ_COLOR = '#fb923c';
	/** Ribbon thickness in px at the sample's typical depth. */
	const RIBBON_FULL_PX = 20;
	/** Depth (or reads across a link) → ribbon thickness, capped at 3× typical. */
	function ribbonWidth(depth: number): number {
		if (sampleBaseline <= 0 || depth <= 0) return 0;
		return RIBBON_FULL_PX * Math.min(3, depth / sampleBaseline);
	}
	/** How high traceSkipBow lifts a deletion arc of this screen span. */
	function skipBowHeight(ax: number, bx: number): number {
		return Math.min(64, Math.max(16, Math.abs(bx - ax) * 0.22));
	}

	/** Point and unit tangent a fraction of the way along a polyline (by vertex
	 * index: a strand's vertices are evenly spaced along its sequence). */
	function alongPts(pts: { x: number; y: number }[], frac: number): { x: number; y: number; tx: number; ty: number } {
		if (pts.length === 1) return { x: pts[0].x, y: pts[0].y, tx: 1, ty: 0 };
		const f = Math.min(1, Math.max(0, frac)) * (pts.length - 1);
		const i = Math.min(pts.length - 2, Math.floor(f));
		const a = pts[i];
		const b = pts[i + 1];
		const t = f - i;
		const dx = b.x - a.x;
		const dy = b.y - a.y;
		const m = Math.hypot(dx, dy) || 1;
		return { x: a.x + dx * t, y: a.y + dy * t, tx: dx / m, ty: dy / m };
	}

	/** The curve `traceSmooth` draws through a strand's vertices, as a polyline
	 * with the same number of points per vertex, so a fraction along it by index
	 * is still a fraction along the sequence. */
	function smoothPts(pts: { x: number; y: number }[], per = 8): { x: number; y: number }[] {
		const n = pts.length;
		if (n < 3) return pts;
		const mid = (a: { x: number; y: number }, b: { x: number; y: number }) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
		const out = [pts[0]];
		for (let i = 1; i <= n - 2; i++) {
			const a = i === 1 ? pts[0] : mid(pts[i - 1], pts[i]);
			const c = pts[i];
			const b = i === n - 2 ? pts[n - 1] : mid(pts[i], pts[i + 1]);
			for (let k = 1; k <= per; k++) {
				const t = k / per;
				const u = 1 - t;
				out.push({ x: u * u * a.x + 2 * u * t * c.x + t * t * b.x, y: u * u * a.y + 2 * u * t * c.y + t * t * b.y });
			}
		}
		return out;
	}

	function drawDepthRibbon(ctx: CanvasRenderingContext2D, rawPts: { x: number; y: number }[], bins: Float32Array) {
		const n = bins.length;
		// Along the curve the strand itself is drawn on, not its straight-sided
		// skeleton: round a bend the ribbon stays centered on the strand.
		const pts = asm?.shape ? rawPts : smoothPts(rawPts);
		if (pts.length === 1) {
			const r = ribbonWidth(bins[0]) / 2;
			if (r <= 0) return;
			ctx.beginPath();
			ctx.arc(pts[0].x, pts[0].y, Math.max(r, strokeWidth / 2 + 1), 0, Math.PI * 2);
			ctx.fill();
			return;
		}
		// Sample finely enough to follow both the depth bins and the strand's bends,
		// but no finer than a couple of pixels.
		let lenPx = 0;
		for (let i = 1; i < pts.length; i++) lenPx += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
		const samples = Math.max(2, Math.min(Math.max(n, pts.length) * 2, Math.ceil(lenPx / 2) + 1, 4000));
		const left: { x: number; y: number }[] = [];
		const right: { x: number; y: number }[] = [];
		let any = false;
		for (let k = 0; k < samples; k++) {
			const f = k / (samples - 1);
			// Mean depth over the bins this sample stands for (several, when zoomed out).
			const b0 = Math.min(n - 1, Math.floor((Math.max(0, k - 0.5) / (samples - 1)) * n));
			const b1 = Math.min(n - 1, Math.floor((Math.min(samples - 1, k + 0.5) / (samples - 1)) * n));
			let sum = 0;
			for (let b = b0; b <= b1; b++) sum += bins[b];
			const w = ribbonWidth(sum / (b1 - b0 + 1));
			if (w > 0) any = true;
			const p = alongPts(pts, f);
			const half = w / 2;
			left.push({ x: p.x - p.ty * half, y: p.y + p.tx * half });
			right.push({ x: p.x + p.ty * half, y: p.y - p.tx * half });
		}
		if (!any) return;
		ctx.beginPath();
		ctx.moveTo(left[0].x, left[0].y);
		for (let k = 1; k < left.length; k++) ctx.lineTo(left[k].x, left[k].y);
		for (let k = right.length - 1; k >= 0; k--) ctx.lineTo(right[k].x, right[k].y);
		ctx.closePath();
		ctx.fill();
	}

	function drawLinkCounts(
		ctx: CanvasRenderingContext2D,
		labels: { x: number; y: number; n: number }[],
		width: number,
		height: number
	) {
		const shown = labels.filter((l) => l.x > 0 && l.x < width && l.y > 0 && l.y < height);
		// A crowd of counts says nothing; they appear once few enough are in view.
		if (shown.length === 0 || shown.length > 60) return;
		ctx.save();
		ctx.font = '600 10px ui-sans-serif, system-ui, sans-serif';
		ctx.textAlign = 'center';
		ctx.textBaseline = 'middle';
		const boxes: { x0: number; x1: number; y: number }[] = [];
		for (const l of shown.sort((a, b) => b.n - a.n)) {
			const text = String(l.n);
			const w = ctx.measureText(text).width + 8;
			if (boxes.some((b) => Math.abs(b.y - l.y) < 13 && l.x - w / 2 < b.x1 && l.x + w / 2 > b.x0)) continue;
			boxes.push({ x0: l.x - w / 2, x1: l.x + w / 2, y: l.y });
			ctx.fillStyle = lightMode ? '#0e7490' : '#083344';
			ctx.beginPath();
			ctx.roundRect(l.x - w / 2, l.y - 7, w, 14, 7);
			ctx.fill();
			ctx.fillStyle = lightMode ? '#ffffff' : '#a5f3fc';
			ctx.fillText(text, l.x, l.y + 0.5);
		}
		ctx.restore();
	}

	interface CallHit {
		x: number;
		y: number;
		key: string;
		label: string;
	}
	let callHits: CallHit[] = [];
	/** A call with no call set color (a calls table): plain gray. */
	const CALL_PLAIN = '#a3a3a3';

	// Each call is a dot on the node it was called on, at its offset: filled when
	// both chromosomes carry it, half-filled when one does. Calls closer than a
	// dot's width merge into a pill with their count.
	function drawCalls(ctx: CanvasRenderingContext2D) {
		callHits = [];
		if (calls.length === 0) return;
		const R = 4.5;
		const placed: { x: number; y: number; c: CanvasCall }[] = [];
		ctx.save();
		ctx.lineCap = 'round';
		for (const c of calls) {
			// Along the curve the strand is drawn on, not the straight lines between
			// its vertices: on a bend, and more so with the height zoomed, those lie
			// off the strand and the dot would float beside it.
			const onCurve = (q: { x: number; y: number }[]) => (asm?.shape ? q : smoothPts(q));
			const raw = chainScreenPts(c.seg);
			if (!raw) continue;
			const pts = onCurve(raw);
			const p = alongPts(pts, c.frac);
			// Over a node's base tags, not on them (under, at the top of the view).
			let y = p.y - (c.lane ?? 0) * (R * 2 + 3);
			for (const b of baseTagBoxes)
				if (p.x > b.x0 - R && p.x < b.x1 + R && y > b.y0 - R - 1 && y < b.y1 + R) y = b.y0 - R - 2 >= R + 1 ? b.y0 - R - 2 : b.y1 + R + 2;
			placed.push({ x: p.x, y, c });
			// The stretch of reference the site covers: a bracket under it, from the
			// dot at its start. The alleles differ somewhere in there, not at the dot.
			const endRaw = c.end ? chainScreenPts(c.end.seg) : null;
			const endPts = endRaw ? onCurve(endRaw) : null;
			if (!c.end || !endPts) continue;
			const q = alongPts(endPts, c.end.frac);
			if (Math.hypot(q.x - p.x, q.y - p.y) < R * 2) continue;
			const isActive = c.key === activeCallKey;
			const drop = 11;
			ctx.strokeStyle = c.tint ?? CALL_PLAIN;
			ctx.globalAlpha = (isActive ? 1 : 0.75) * (dimCallKeys?.has(c.key) ? 0.3 : 1);
			ctx.lineWidth = isActive ? 3 : 2;
			ctx.beginPath();
			ctx.moveTo(p.x, p.y + R);
			ctx.lineTo(p.x, p.y + drop);
			ctx.lineTo(q.x, q.y + drop);
			ctx.lineTo(q.x, q.y + R);
			ctx.stroke();
		}
		ctx.restore();
		placed.sort((a, b) => a.x - b.x);
		ctx.save();
		ctx.lineWidth = 1.5;
		let i = 0;
		while (i < placed.length) {
			let j = i + 1;
			const active = () => placed.slice(i, j).find((p) => p.c.key === activeCallKey);
			while (
				j < placed.length &&
				Math.hypot(placed[j].x - placed[j - 1].x, placed[j].y - placed[j - 1].y) < R * 2 + 1 &&
				placed[j].c.key !== activeCallKey &&
				!active()
			)
				j++;
			const group = placed.slice(i, j);
			const x = (group[0].x + group[group.length - 1].x) / 2;
			const y = group.reduce((s, g) => s + g.y, 0) / group.length;
			// The call set's color; a pill of calls from several sets is gray.
			const tints = new Set(group.map((g) => g.c.tint ?? CALL_PLAIN));
			const color = tints.size === 1 ? [...tints][0] : CALL_PLAIN;
			const ring = lightMode ? '#0b0d12' : '#0b0d12';
			if (group.length === 1) {
				const c = group[0].c;
				const isActive = c.key === activeCallKey;
				const isHot = c.key === hoverCallKey;
				const r = isActive || isHot ? R + 2 : R;
				if (isHot) {
					// Under the pointer (here or in the pileup): a glow, plain even on the selected call.
					ctx.save();
					ctx.shadowColor = '#7dd3fc';
					ctx.shadowBlur = 12;
					ctx.beginPath();
					ctx.arc(x, y, r + 4, 0, Math.PI * 2);
					ctx.strokeStyle = '#7dd3fc';
					ctx.lineWidth = 3;
					ctx.stroke();
					ctx.restore();
					ctx.lineWidth = 1.5;
				}
				ctx.globalAlpha = dimCallKeys?.has(c.key) && !isActive ? 0.3 : 1;
				ctx.beginPath();
				ctx.arc(x, y, r, 0, Math.PI * 2);
				ctx.fillStyle = lightMode ? '#ffffff' : '#0b0d12';
				ctx.fill();
				ctx.beginPath();
				// Hom: the whole disc. Het: the left half.
				if (c.hom) ctx.arc(x, y, r, 0, Math.PI * 2);
				else {
					ctx.arc(x, y, r, Math.PI / 2, (Math.PI * 3) / 2);
					ctx.closePath();
				}
				ctx.fillStyle = color;
				ctx.fill();
				ctx.beginPath();
				ctx.arc(x, y, r, 0, Math.PI * 2);
				ctx.strokeStyle = isActive ? (lightMode ? '#111827' : '#ffffff') : color;
				ctx.lineWidth = isActive ? 2.5 : 1.5;
				ctx.stroke();
				ctx.globalAlpha = 1;
				callHits.push({ x, y, key: c.key, label: c.label });
			} else {
				const text = String(group.length);
				ctx.font = '700 9px ui-sans-serif, system-ui, sans-serif';
				const w = Math.max(R * 2 + 2, ctx.measureText(text).width + 8);
				ctx.beginPath();
				ctx.roundRect(x - w / 2, y - R - 1, w, R * 2 + 2, R + 1);
				ctx.fillStyle = color;
				ctx.fill();
				ctx.strokeStyle = ring;
				ctx.lineWidth = 1;
				ctx.stroke();
				ctx.fillStyle = '#0b0d12';
				ctx.textAlign = 'center';
				ctx.textBaseline = 'middle';
				ctx.fillText(text, x, y + 0.5);
				// A click on a pill picks its first call; zooming in separates them.
				callHits.push({
					x,
					y,
					key: group[0].c.key,
					label: `${group.length} calls · zoom in to separate them`
				});
			}
			if (pointCallKeys?.size && group.some((g) => pointCallKeys.has(g.c.key))) {
				// The variant a link points at: an arrow down onto it.
				const tip = y - R - 5;
				ctx.save();
				ctx.strokeStyle = '#f59e0b';
				ctx.fillStyle = '#f59e0b';
				ctx.lineWidth = 2.5;
				ctx.lineCap = 'round';
				ctx.beginPath();
				ctx.moveTo(x, tip - 26);
				ctx.lineTo(x, tip - 7);
				ctx.stroke();
				ctx.beginPath();
				ctx.moveTo(x, tip);
				ctx.lineTo(x - 6, tip - 9);
				ctx.lineTo(x + 6, tip - 9);
				ctx.closePath();
				ctx.fill();
				ctx.restore();
			}
			i = j;
		}
		ctx.restore();
	}

	function findCallAt(px: number, py: number): CallHit | null {
		let best: CallHit | null = null;
		let bestD = 9;
		for (const h of callHits) {
			const d = Math.hypot(h.x - px, h.y - py);
			if (d < bestD) {
				bestD = d;
				best = h;
			}
		}
		return best;
	}

	// Screen-space polyline of a segment's chain (its drawn strand), or null.
	function chainScreenPts(segId: string): { x: number; y: number }[] | null {
		const chain = chainBySeg.get(segId);
		if (!chain) return null;
		const pts: { x: number; y: number }[] = [];
		for (const id of chain.nodeIds) {
			const n = layout.nodesById.get(id);
			if (n) pts.push({ x: toScreenX(n.x), y: toScreenY(n.y) });
		}
		return pts.length > 0 ? pts : null;
	}

	// Short R1/A1 labels on the nodes that the open MSA window covers, so the same
	// node reads the same in the graph and the MSA view. Drawn on a small pill at
	// each node's midpoint, in screen space so they stay a constant size.
	function drawMsaLabels(ctx: CanvasRenderingContext2D) {
		msaLabelHits = [];
		if (!nodeLabels || nodeLabels.size === 0) return;
		ctx.save();
		ctx.font = '600 10px ui-sans-serif, system-ui, sans-serif';
		ctx.textAlign = 'center';
		ctx.textBaseline = 'middle';
		for (const [segId, label] of nodeLabels) {
			const pts = chainScreenPts(segId);
			if (!pts) continue;
			const mid = pts[Math.floor(pts.length / 2)];
			const w = ctx.measureText(label).width;
			msaLabelHits.push({ x0: mid.x - w / 2 - 3, y0: mid.y - 15, x1: mid.x + w / 2 + 3, y1: mid.y - 2 });
			// The flashed node's name flashes white alongside its strand (a node clicked
			// in the MSA), so the eye lands on the same label in both views.
			const flashing = segId === flashSegment && flashAlpha > 0;
			ctx.fillStyle = theme.coordPill;
			ctx.fillRect(mid.x - w / 2 - 3, mid.y - 15, w + 6, 13);
			if (flashing) {
				ctx.save();
				ctx.globalAlpha = Math.max(0, Math.min(1, flashAlpha));
				ctx.fillStyle = 'rgba(255,255,255,0.9)';
				ctx.fillRect(mid.x - w / 2 - 3, mid.y - 15, w + 6, 13);
				ctx.restore();
			}
			ctx.fillStyle = flashing ? '#0b0d12' : theme.coordText;
			ctx.fillText(label, mid.x, mid.y - 8.5);
		}
		ctx.restore();
	}

	// A short node's bases, one IGV-colored tag each, on the middle of its
	// strand, once the view is zoomed in to fewer than 20 nodes. Tags that would overlap ones already placed
	// are left out; zooming in makes room for them.
	/** Where drawNodeBases put its tags, so a call's dot can sit over them. */
	let baseTagBoxes: { x0: number; y0: number; x1: number; y1: number }[] = [];
	function drawNodeBases(ctx: CanvasRenderingContext2D, width: number, height: number) {
		baseTagBoxes = [];
		if (!nodeBases || nodeBases.size === 0) return;
		const bt = lightMode ? baseThemeLight : baseThemeDark;
		const W = 14;
		const H = 15;
		const placed: { x0: number; y0: number; x1: number; y1: number }[] = [];
		ctx.save();
		ctx.font = '700 11px ui-monospace, SFMono-Regular, Menlo, monospace';
		ctx.textAlign = 'center';
		ctx.textBaseline = 'middle';
		// Only zoomed right in: none are drawn until fewer than 20 nodes of any
		// length are left in view, so the tiles never bury the graph.
		const MAX_IN_VIEW = 19;
		let onScreen = 0;
		for (const segId of chainBySeg.keys()) {
			const pts = chainScreenPts(segId);
			if (!pts) continue;
			if (pts.some((m) => m.x >= 0 && m.x <= width && m.y >= 0 && m.y <= height) && ++onScreen > MAX_IN_VIEW) {
				ctx.restore();
				return;
			}
		}
		for (const [segId, seq] of nodeBases) {
			const pts = chainScreenPts(segId);
			if (!pts || pts.length === 0 || !seq) continue;
			// The middle of the strand, halfway along its length.
			let total = 0;
			for (let i = 1; i < pts.length; i++) total += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
			let mid = pts[0];
			let run = 0;
			for (let i = 1; i < pts.length; i++) {
				const d = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
				if (run + d >= total / 2 && d > 0) {
					const f = (total / 2 - run) / d;
					mid = { x: pts[i - 1].x + f * (pts[i].x - pts[i - 1].x), y: pts[i - 1].y + f * (pts[i].y - pts[i - 1].y) };
					break;
				}
				run += d;
			}
			const x0 = mid.x - (seq.length * W) / 2;
			const y0 = mid.y - H / 2;
			const box = { x0: x0 - 1, y0: y0 - 1, x1: x0 + seq.length * W + 1, y1: y0 + H + 1 };
			if (box.x1 < 0 || box.x0 > width || box.y1 < 0 || box.y0 > height) continue;
			if (placed.some((b) => box.x0 < b.x1 && box.x1 > b.x0 && box.y0 < b.y1 && box.y1 > b.y0)) continue;
			placed.push(box);
			baseTagBoxes.push(box);
			for (let i = 0; i < seq.length; i++) {
				ctx.fillStyle = baseFill(seq[i], bt);
				ctx.beginPath();
				ctx.roundRect(x0 + i * W + 0.5, y0, W - 1, H, 3);
				ctx.fill();
				ctx.fillStyle = bt.letter;
				ctx.fillText(seq[i], x0 + i * W + W / 2, y0 + H / 2 + 0.5);
			}
		}
		ctx.restore();
	}

	// A fading white glow on the flashed node (clicked in the MSA), disco-style, so
	// the eye can jump straight to it. `flashAlpha` is animated by the effect below.
	function drawFlash(ctx: CanvasRenderingContext2D) {
		if (!flashSegment || flashAlpha <= 0) return;
		const pts = chainScreenPts(flashSegment);
		if (!pts) return;
		const path = new Path2D();
		traceSmooth(path, pts.length > 1 ? pts : [pts[0], { x: pts[0].x + 0.1, y: pts[0].y }]);
		ctx.save();
		ctx.lineJoin = 'round';
		ctx.lineCap = 'round';
		ctx.globalAlpha = Math.max(0, Math.min(1, flashAlpha));
		ctx.shadowColor = 'rgba(255,255,255,0.95)';
		ctx.shadowBlur = 22;
		ctx.strokeStyle = 'rgba(255,255,255,0.95)';
		ctx.lineWidth = strokeWidth + 3;
		ctx.stroke(path);
		ctx.restore();
	}

	// Bounds (world) of each reference segment's chain, so we can anchor genomic
	// coordinates to on-screen positions — used by both the coordinate axis and
	// the gene track. Sorted by minX, which (since the backbone is monotonic) is
	// also sorted by genomic start.
	interface RefAnchor {
		segId: string;
		minX: number;
		maxX: number;
		y: number;
		coord: RefCoord;
	}
	function buildRefAnchors(): RefAnchor[] {
		if (!refCoords || refCoords.size === 0) return [];
		const anchors: RefAnchor[] = [];
		for (const chain of layout.chains) {
			const coord = refCoords.get(chain.segId);
			if (!coord) continue;
			let minX = Infinity,
				maxX = -Infinity,
				y = 0;
			for (const id of chain.nodeIds) {
				const n = layout.nodesById.get(id);
				if (!n) continue;
				if (n.x < minX) minX = n.x;
				if (n.x > maxX) maxX = n.x;
				y = n.y;
			}
			if (!Number.isFinite(minX)) continue;
			anchors.push({ segId: chain.segId, minX, maxX, y, coord });
		}
		anchors.sort((a, b) => a.minX - b.minX);
		return anchors;
	}

	// Screen x -> genomic position, the inverse of genomicToScreenX inside the
	// reference; a point in the gap between two reference nodes snaps to the next
	// one's start, and points past either end clamp to the reference's ends.
	function screenToGenomic(x: number, anchors: RefAnchor[]): number {
		for (const a of anchors) {
			const x0 = toScreenX(a.minX);
			const x1 = toScreenX(a.maxX);
			if (x < x0) return a.coord.start;
			if (x <= x1) return a.coord.start + ((x - x0) / Math.max(1e-9, x1 - x0)) * (a.coord.end - a.coord.start);
		}
		return anchors[anchors.length - 1].coord.end;
	}

	// Tell the parent which nodes are on screen, when that changes (Simplify's auto
	// mode opens the stretch in view once few enough are).
	let lastVisibleKey = '';
	function reportVisibleSegs(width: number, height: number) {
		if (!onVisibleSegs) return;
		const ids: string[] = [];
		for (const segId of chainBySeg.keys()) {
			const pts = chainScreenPts(segId);
			if (!pts || !pts.some((m) => m.x >= 0 && m.x <= width && m.y >= 0 && m.y <= height)) continue;
			if (ids.push(segId) > 200) break;
		}
		const key = ids.length > 200 ? '*' : ids.join(',');
		if (key === lastVisibleKey) return;
		lastVisibleKey = key;
		onVisibleSegs(ids.length > 200 ? null : ids);
	}

	// Tell the parent which stretch of reference is on screen, when it changes.
	let lastViewRange = '';
	function reportViewRange(width: number) {
		if (!onViewRange) return;
		const anchors = !uniformZoom && refCoords && refCoords.size > 0 ? buildRefAnchors() : [];
		if (anchors.length === 0) {
			if (lastViewRange !== '') {
				lastViewRange = '';
				onViewRange(null);
			}
			return;
		}
		const start = Math.round(screenToGenomic(0, anchors));
		const end = Math.round(screenToGenomic(width, anchors));
		const key = `${anchors[0].coord.contig}:${start}-${end}`;
		if (key === lastViewRange) return;
		lastViewRange = key;
		onViewRange({ contig: anchors[0].coord.contig, start, end });
	}

	// A genomic position -> screen x, piecewise-linear through the reference
	// anchors (so it respects each segment's own on-screen length), with linear
	// extrapolation past the first/last segment for genes that overrun the window.
	function genomicToScreenX(bp: number, anchors: RefAnchor[]): number {
		const first = anchors[0];
		if (bp <= first.coord.start) {
			const span = Math.max(1, first.coord.end - first.coord.start);
			const scale = (toScreenX(first.maxX) - toScreenX(first.minX)) / span;
			return toScreenX(first.minX) + (bp - first.coord.start) * scale;
		}
		for (const a of anchors) {
			if (bp <= a.coord.end) {
				const f = (bp - a.coord.start) / Math.max(1, a.coord.end - a.coord.start);
				return toScreenX(a.minX) + f * (toScreenX(a.maxX) - toScreenX(a.minX));
			}
		}
		const last = anchors[anchors.length - 1];
		const span = Math.max(1, last.coord.end - last.coord.start);
		const scale = (toScreenX(last.maxX) - toScreenX(last.minX)) / span;
		return toScreenX(last.maxX) + (bp - last.coord.end) * scale;
	}

	// Guards for the two assumptions the coordinate mapping makes. Neither should
	// ever fire for a normal reference path — they exist to catch it loudly (and
	// in telemetry) if a locus ever violates them, since it would silently corrupt
	// the axis and gene-track positions rather than crash.
	function checkRefInvariants() {
		// Reference-free layout modes don't draw a coordinate axis (no backbone), and
		// deliberately don't place segments in genomic order — so the monotonicity /
		// coverage invariants below don't apply and would just spam the console.
		if (layout.backboneSegIds.size === 0) return;
		const anchors = buildRefAnchors();
		if (anchors.length === 0) return;

		// Anchors are sorted by on-screen position (minX). Genomic starts must
		// ascend in that same order, or "left-to-right = increasing bp" — which the
		// axis and the gene track both rely on — is false.
		//
		// A tolerance guards against false positives: the force layout can nudge a very
		// short reference segment a pixel past its neighbor, flipping their draw order
		// by a bp or two (seen on graphs with 1 bp reference nodes, e.g. minigraph rGFA).
		// That's cosmetically invisible on the axis, so only a backward jump larger than
		// a small fraction of the whole reference span — the signature of a genuine
		// mis-ordering, like a reverse-strand segment placed far from its neighbors —
		// is worth flagging.
		const refSpan = Math.max(
			1,
			anchors[anchors.length - 1].coord.end - anchors[0].coord.start
		);
		const tol = Math.max(4, refSpan * 0.005);
		for (let i = 1; i < anchors.length; i++) {
			if (anchors[i - 1].coord.start - anchors[i].coord.start > tol) {
				console.error(
					`GraphCanvas: reference is not monotonically increasing — segment ${anchors[i].segId} ` +
						`is drawn right of ${anchors[i - 1].segId} but has a smaller genomic start ` +
						`(${anchors[i].coord.start} < ${anchors[i - 1].coord.start}). The coordinate axis and ` +
						`gene-track bp→x mapping are unreliable for this locus.`
				);
				trackEvent('ref_invariant_violation', {
					kind: 'non_monotonic',
					seg: anchors[i].segId,
					contig: anchors[i].coord.contig
				});
				break;
			}
		}

		// A reference segment drawn right-to-left (its chain's last node sits left of
		// its first). The mapping treats each segment's left edge as its genomic
		// start, so bp within a reversed segment would be mirrored on the axis and
		// gene track.
		const reversed: string[] = [];
		for (const chain of layout.chains) {
			if (!refCoords?.has(chain.segId) || chain.nodeIds.length < 2) continue;
			const first = layout.nodesById.get(chain.nodeIds[0]);
			const last = layout.nodesById.get(chain.nodeIds[chain.nodeIds.length - 1]);
			if (first && last && last.x < first.x) reversed.push(chain.segId);
		}
		if (reversed.length > 0) {
			console.warn(
				`GraphCanvas: ${reversed.length} reference segment(s) drawn in reverse orientation ` +
					`(${reversed.slice(0, 6).join(', ')}${reversed.length > 6 ? '…' : ''}). Coordinates within ` +
					`these segments may be mirrored on the axis and gene track.`
			);
			trackEvent('ref_invariant_violation', {
				kind: 'reverse_orientation',
				count: reversed.length
			});
		}
	}

	// ---- Marks: labelled stretches of reference (`mark=` in the URL) -------------
	// A translucent band through the whole graph height behind the strands (so the
	// bubbles over that stretch read as inside it), and on top, a solid bar on the
	// axis plus a label pill. A mark off screen gets an arrow at that edge instead,
	// so it never silently vanishes. Amber in both themes: distinct from every node
	// ramp and from the white disco/flash highlights.
	const MARK_FILL = 'rgba(245, 158, 11, 0.16)';
	const MARK_EDGE = 'rgba(245, 158, 11, 0.75)';
	const MARK_SOLID = '#f59e0b';
	const MARK_TEXT = '#3b2503';
	const QUIET_EDGE = 'rgba(125, 211, 252, 0.6)';

	/** Screen extent of each mark on this contig (at least 3 px wide). */
	function markSpans(anchors: RefAnchor[]): { mark: Mark & { quiet?: boolean }; x0: number; x1: number }[] {
		if (anchors.length === 0) return [];
		const contig = anchors[0].coord.contig;
		return marks
			.filter((m) => m.contig === contig)
			.map((mark) => {
				let x0 = genomicToScreenX(mark.start, anchors);
				let x1 = genomicToScreenX(mark.end, anchors);
				if (x1 - x0 < 3) {
					const c = (x0 + x1) / 2;
					x0 = c - 1.5;
					x1 = c + 1.5;
				}
				return { mark, x0, x1 };
			});
	}

	function drawMarkBands(ctx: CanvasRenderingContext2D, anchors: RefAnchor[], width: number, height: number) {
		const bottom = height - geneBand - vcfBand;
		ctx.save();
		for (const { mark, x0, x1 } of markSpans(anchors)) {
			if (x1 < 0 || x0 > width) continue;
			if (!mark.quiet) {
				ctx.fillStyle = MARK_FILL;
				ctx.fillRect(x0, 0, x1 - x0, bottom);
			}
			ctx.strokeStyle = mark.quiet ? QUIET_EDGE : MARK_EDGE;
			ctx.lineWidth = 1;
			ctx.setLineDash([4, 4]);
			ctx.beginPath();
			ctx.moveTo(x0, 0);
			ctx.lineTo(x0, bottom);
			ctx.moveTo(x1, 0);
			ctx.lineTo(x1, bottom);
			ctx.stroke();
		}
		ctx.restore();
	}

	function drawMarkLabels(ctx: CanvasRenderingContext2D, anchors: RefAnchor[], width: number) {
		const spans = markSpans(anchors);
		if (spans.length === 0) return;
		ctx.save();
		ctx.font = '600 11px ui-sans-serif, system-ui, sans-serif';
		ctx.textBaseline = 'middle';
		// Label pills stack into rows from the top so neighboring marks don't overlap.
		const rowsRight: number[] = [];
		const ROW_H = 20;
		const TOP = 8;
		for (const { mark, x0, x1 } of spans) {
			if (mark.quiet) {
				// Small text along the frame's top edge, where the frame is on screen.
				if (x1 < 0 || x0 > width) continue;
				ctx.save();
				ctx.font = '10px ui-sans-serif, system-ui, sans-serif';
				ctx.fillStyle = lightMode ? '#0369a1' : '#7dd3fc';
				ctx.textAlign = 'left';
				const tw = ctx.measureText(mark.label).width;
				ctx.fillText(mark.label, Math.max(4, Math.min(width - tw - 4, x0 + 4)), 9);
				ctx.restore();
				continue;
			}
			const off = x1 < 0 ? 'left' : x0 > width ? 'right' : null;
			const text = off === 'left' ? `◀ ${mark.label}` : off === 'right' ? `${mark.label} ▶` : mark.label;
			const w = ctx.measureText(text).width + 12;
			const cx = off === 'left' ? 6 + w / 2 : off === 'right' ? width - 6 - w / 2 : (x0 + x1) / 2;
			const left = Math.max(4, Math.min(width - 4 - w, cx - w / 2));
			let row = rowsRight.findIndex((r) => r + 6 <= left);
			if (row < 0) row = rowsRight.length;
			rowsRight[row] = left + w;
			const y = TOP + row * ROW_H;
			ctx.fillStyle = MARK_SOLID;
			ctx.beginPath();
			ctx.roundRect(left, y, w, 16, 4);
			ctx.fill();
			ctx.fillStyle = MARK_TEXT;
			ctx.textAlign = 'left';
			ctx.fillText(text, left + 6, y + 8.5);
			if (off) continue;
			// The bar on the axis: on the reference line under the mark's start.
			const a = anchors.find((an) => an.coord.end >= mark.start) ?? anchors[anchors.length - 1];
			const ay = toScreenY(a.y);
			ctx.fillStyle = MARK_SOLID;
			ctx.fillRect(Math.max(0, x0), ay - 3, Math.min(width, x1) - Math.max(0, x0), 6);
		}
		ctx.restore();
	}

	function drawRefCoordLabels(ctx: CanvasRenderingContext2D, width: number, height: number) {
		const anchors = buildRefAnchors();
		if (anchors.length === 0) return;

		ctx.save();
		ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
		ctx.textBaseline = 'top';
		const MIN_GAP = 64; // px between labels
		const fmt = (n: number) => n.toLocaleString();

		let lastLabelRight = -Infinity;
		const drawTick = (sx: number, sy: number, text: string, align: CanvasTextAlign) => {
			ctx.strokeStyle = theme.tick;
			ctx.lineWidth = 1;
			ctx.beginPath();
			ctx.moveTo(sx, sy);
			ctx.lineTo(sx, sy + 6);
			ctx.stroke();
			ctx.textAlign = align;
			// text background pill for legibility over strands
			const w = ctx.measureText(text).width;
			const tx = align === 'center' ? sx - w / 2 : align === 'right' ? sx - w : sx;
			ctx.fillStyle = theme.coordPill;
			ctx.fillRect(tx - 2, sy + 7, w + 4, 13);
			ctx.fillStyle = theme.coordText;
			ctx.fillText(text, sx, sy + 8);
		};

		// The end coordinate of the last anchor, pinned to the far right — always
		// shown since it bounds the view. Reserve its left edge so no start label to
		// its left is allowed to run into it (the source of the right-side overlap:
		// the last segment's start tick used to be force-drawn regardless of gap).
		const last = anchors[anchors.length - 1];
		const endX = toScreenX(last.maxX);
		const endText = fmt(last.coord.end);
		const endLeft = endX - ctx.measureText(endText).width;
		const endVisible = endX >= -40 && endX <= width + 40;

		for (let i = 0; i < anchors.length; i++) {
			const a = anchors[i];
			const sx = toScreenX(a.minX);
			const sy = toScreenY(a.y);
			if (sx < -40 || sx > width + 40) continue; // off-screen
			const isFirst = i === 0;
			const textW = ctx.measureText(fmt(a.coord.start)).width;
			// A centered start label spans [sx - w/2, sx + w/2].
			const clearsPrev = isFirst || sx - lastLabelRight >= MIN_GAP;
			const clearsEnd = !endVisible || sx + textW / 2 < endLeft - 8;
			if (clearsPrev && clearsEnd) {
				drawTick(sx, sy, fmt(a.coord.start + 1), 'center');
				lastLabelRight = sx + textW / 2;
			}
		}
		if (endVisible) drawTick(endX, toScreenY(last.y), endText, 'right');
		// Zoomed inside one long reference node, no node boundary is on screen and the
		// axis would carry no coordinates at all: label the view's two edges instead.
		if (lastLabelRight === -Infinity && !endVisible) {
			const ay = toScreenY(anchors[0].y);
			drawTick(4, ay, fmt(Math.round(screenToGenomic(0, anchors)) + 1), 'left');
			drawTick(width - 4, ay, fmt(Math.round(screenToGenomic(width, anchors))), 'right');
		}
		// Contig label, once, at the far left.
		ctx.textAlign = 'left';
		ctx.fillStyle = theme.contigLabel;
		ctx.font = '11px ui-monospace, SFMono-Regular, Menlo, monospace';
		{
			// On a plate of the background: in a narrow view the first length label
			// is under it, and the two read as one smear.
			const name = anchors[0].coord.contig;
			const cy = Math.max(4, toScreenY(anchors[0].y) - 18);
			const m = ctx.measureText(name);
			const ink = ctx.fillStyle;
			ctx.fillStyle = theme.background;
			ctx.fillRect(4, cy - (m.actualBoundingBoxAscent || 9) - 2, m.width + 8, (m.actualBoundingBoxAscent || 9) + (m.actualBoundingBoxDescent || 2) + 4);
			ctx.fillStyle = ink;
			ctx.fillText(name, 8, cy);
		}
		ctx.restore();
	}

	// Gene models drawn in the reserved bottom band: intron line + strand arrows,
	// exon boxes (taller where coding), one representative transcript per gene,
	// packed into rows. Positioned by genomic coordinate through the same anchors
	// as the axis, so it tracks the backbone under pan/zoom. Exons are clickable
	// (surfaced to the inspector); everything else in the band is display-only.
	function drawGeneTrack(ctx: CanvasRenderingContext2D, width: number, height: number) {
		exonHits = [];
		if (!showGenes || genes.length === 0) return;
		const anchors = buildRefAnchors();
		if (anchors.length === 0) return;
		const gx = (bp: number) => genomicToScreenX(bp, anchors);
		const contig = anchors[0].coord.contig;

		const bandTop = height - GENE_BAND;
		ctx.save();
		// clip to the band so nothing bleeds up into the graph
		ctx.beginPath();
		ctx.rect(0, bandTop, width, GENE_BAND);
		ctx.clip();
		ctx.strokeStyle = theme.geneBandLine;
		ctx.lineWidth = 1;
		ctx.beginPath();
		ctx.moveTo(0, bandTop + 0.5);
		ctx.lineTo(width, bandTop + 0.5);
		ctx.stroke();

		ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
		ctx.textBaseline = 'middle';

		interface Placed {
			g: Transcript;
			x1: number;
			x2: number;
			labelEnd: number;
		}
		const rows: Placed[][] = [];
		const sorted = [...genes].sort((a, b) => a.start - b.start);
		for (const g of sorted) {
			const x1 = gx(g.start);
			const x2 = gx(g.end);
			if (Math.max(x1, x2) < -20 || Math.min(x1, x2) > width + 20) continue; // off-screen
			const labelEnd = Math.max(x1, x2) + 6 + ctx.measureText(g.symbol).width;
			const p: Placed = { g, x1, x2, labelEnd };
			const row = rows.find((r) => r.length === 0 || r[r.length - 1].labelEnd + 6 < x1);
			if (row) row.push(p);
			else if (rows.length < GENE_MAX_ROWS) rows.push([p]);
		}

		for (let ri = 0; ri < rows.length; ri++) {
			const y = bandTop + 10 + ri * GENE_ROW;
			for (const { g } of rows[ri]) {
				const lo = Math.max(-2, Math.min(gx(g.start), gx(g.end)));
				const hi = Math.min(width + 2, Math.max(gx(g.start), gx(g.end)));

				// intron line
				ctx.strokeStyle = theme.geneIntron;
				ctx.lineWidth = 1;
				ctx.beginPath();
				ctx.moveTo(lo, y);
				ctx.lineTo(hi, y);
				ctx.stroke();

				// strand direction chevrons
				const dir = g.strand === '-' ? -1 : 1;
				ctx.strokeStyle = theme.geneChevron;
				for (let ax = lo + 10; ax < hi - 3; ax += 24) {
					ctx.beginPath();
					ctx.moveTo(ax - dir * 3, y - 3);
					ctx.lineTo(ax, y);
					ctx.lineTo(ax - dir * 3, y + 3);
					ctx.stroke();
				}

				// exons: coding boxes taller than UTR. Exon numbering follows the
				// transcript's direction, so exon 1 is the first one transcribed.
				const nExons = g.exons.length;
				for (let ei = 0; ei < nExons; ei++) {
					const ex = g.exons[ei];
					const exNum = g.strand === '-' ? nExons - ei : ei + 1;
					const cs = Math.max(ex.start, g.cdsStart);
					const ce = Math.min(ex.end, g.cdsEnd);
					const segs: [number, number, boolean][] = [];
					if (cs < ce) {
						if (ex.start < cs) segs.push([ex.start, cs, false]);
						segs.push([cs, ce, true]);
						if (ce < ex.end) segs.push([ce, ex.end, false]);
					} else {
						segs.push([ex.start, ex.end, false]);
					}
					for (const [a, b, coding] of segs) {
						const bx = Math.max(0, Math.min(gx(a), gx(b)));
						const bw = Math.min(width, Math.max(gx(a), gx(b))) - bx;
						if (bw <= 0) continue;
						const h = coding ? 7 : 4;
						ctx.fillStyle = coding ? theme.geneExonCoding : theme.geneExonUtr;
						ctx.fillRect(bx, y - h / 2, Math.max(0.8, bw), h);
					}
					// one hover region per exon, spanning its whole extent
					const ex0 = Math.max(0, Math.min(gx(ex.start), gx(ex.end)));
					const ex1 = Math.min(width, Math.max(gx(ex.start), gx(ex.end)));
					if (ex1 > ex0) {
						exonHits.push({
							x0: ex0,
							x1: ex1,
							yTop: y - 6,
							yBot: y + 6,
							label:
								`${g.symbol} · exon ${exNum}/${nExons} · ` +
								`${contig}:${(ex.start + 1).toLocaleString()}–${ex.end.toLocaleString()} · ` +
								`${(ex.end - ex.start).toLocaleString()} bp · ${g.name}`,
							feature: {
								symbol: g.symbol,
								name: g.name,
								exonNum: exNum,
								nExons,
								contig,
								start: ex.start,
								end: ex.end
							}
						});
					}
				}

				// label just past the gene, clamped into view
				const tw = ctx.measureText(g.symbol).width;
				const labelX = Math.min(hi + 5, width - tw - 2);
				ctx.fillStyle = theme.geneLabel;
				ctx.textAlign = 'left';
				ctx.fillText(g.symbol, Math.max(2, labelX), y);
			}
		}
		ctx.restore();
	}

	// ---- Variants from a VCF, on the reference axis ------------------------------
	// A band between the reference axis and the gene track, positioned through the
	// same anchors as both, so a variant sits under the reference bases it changes.
	// A deletion wide enough to see is a bar over the bases it removes; anything
	// narrower is a disc (a triangle for an insertion, which sits between two
	// bases). Full when both chromosomes carry it, half when one does, like the
	// graph's own calls. Filtered records (not PASS) are faint.
	const VCF_COLOR = $derived(refVariantsColor ?? '#38bdf8');
	interface RefVariantHit {
		x0: number;
		x1: number;
		y0: number;
		y1: number;
		key: string;
		label: string;
	}
	let refVariantHits: RefVariantHit[] = [];

	function drawRefVariants(ctx: CanvasRenderingContext2D, width: number, height: number) {
		refVariantHits = [];
		const colorOf = (v: VcfVariant) => refVariantColorOf?.(v) ?? VCF_COLOR;
		if (!refVariants || !vcfBand) return;
		const anchors = buildRefAnchors();
		if (anchors.length === 0) return;
		const gx = (bp: number) => genomicToScreenX(bp, anchors);
		const contig = anchors[0].coord.contig;
		const R = 4.5;
		const bg = lightMode ? '#ffffff' : '#0b0d12';
		vcfRows.forEach((row, ri) => {
		const rowVariants = row.set == null ? refVariants! : refVariants!.filter((v) => (v.set ?? 0) === row.set);
		const top = height - geneBand - vcfBand + ri * VCF_BAND;
		// One thin line per row: its caller's variants along it, its name over its left end.
		const y = top + VCF_BAND / 2 + 0.5;
		ctx.save();
		ctx.beginPath();
		ctx.rect(0, top, width, VCF_BAND);
		ctx.clip();
		ctx.strokeStyle = theme.geneBandLine;
		ctx.lineWidth = 1;
		ctx.beginPath();
		ctx.moveTo(0, top + 0.5);
		ctx.lineTo(width, top + 0.5);
		ctx.stroke();

		const hom = (v: VcfVariant) => v.zygosity === 'hom' || v.zygosity === 'hemi';
		const where = (v: VcfVariant) =>
			`${contig}:${v.pos.toLocaleString()}`;
		const points: { x: number; v: VcfVariant }[] = [];
		// A variant a filter leaves out is faint; so is one that did not PASS.
		const alphaOf = (v: VcfVariant, active: boolean) =>
			(vcfPassed(v) ? 1 : 0.4) * (dimCallKeys?.has(v.key) && !active ? 0.3 : 1);
		// The selected variant names itself beside its mark.
		let activeLabel: { x: number; text: string } | null = null;
		const nameOf = (v: VcfVariant) =>
			`${v.alleles.map((a) => a.label).join(' / ')}${v.zygosity === 'het' ? ' · het' : hom(v) ? ' · hom' : ''}`;
		for (const v of rowVariants) {
			const VCF_COLOR = colorOf(v);
			const s = Math.min(...v.alleles.map((a) => a.start));
			const e = Math.max(...v.alleles.map((a) => a.end));
			const x0 = gx(s);
			const x1 = gx(e);
			if (x1 < -R || x0 > width + R) continue;
			if (e > s && x1 - x0 >= R * 2) {
				const active = v.key === activeRefVariantKey;
				ctx.globalAlpha = alphaOf(v, active);
				if (active) activeLabel = { x: x1 + 5, text: nameOf(v) };
				const h = active ? 8 : 6;
				ctx.fillStyle = VCF_COLOR;
				if (hom(v)) ctx.fillRect(x0, y - h / 2, x1 - x0, h);
				else {
					ctx.fillRect(x0, y - h / 2, x1 - x0, h / 2);
					ctx.strokeStyle = VCF_COLOR;
					ctx.lineWidth = 1;
					ctx.strokeRect(x0 + 0.5, y - h / 2 + 0.5, x1 - x0 - 1, h - 1);
				}
				if (active) {
					ctx.strokeStyle = lightMode ? '#111827' : '#ffffff';
					ctx.lineWidth = 1.5;
					ctx.strokeRect(x0 - 1, y - h / 2 - 1, x1 - x0 + 2, h + 2);
				}
				refVariantHits.push({ x0, x1, y0: y - 6, y1: y + 6, key: v.key, label: `${where(v)} · ${v.label}` });
			} else points.push({ x: (x0 + x1) / 2, v });
		}
		ctx.globalAlpha = 1;

		points.sort((a, b) => a.x - b.x);
		let i = 0;
		while (i < points.length) {
			let j = i + 1;
			while (
				j < points.length &&
				points[j].x - points[j - 1].x < R * 2 + 1 &&
				points[j].v.key !== activeRefVariantKey &&
				points[i].v.key !== activeRefVariantKey
			)
				j++;
			const group = points.slice(i, j);
			const x = (group[0].x + group[group.length - 1].x) / 2;
			if (group.length === 1) {
				const v = group[0].v;
				const VCF_COLOR = colorOf(v);
				const active = v.key === activeRefVariantKey;
				const r = active ? R + 1.5 : R;
				const ins = v.alleles.every((a) => a.end === a.start);
				ctx.globalAlpha = alphaOf(v, active);
				if (active) activeLabel = { x: x + r + 5, text: nameOf(v) };
				const shape = () => {
					ctx.beginPath();
					if (ins) {
						ctx.moveTo(x - r, y - r);
						ctx.lineTo(x + r, y - r);
						ctx.lineTo(x, y + r);
						ctx.closePath();
					} else ctx.arc(x, y, r, 0, Math.PI * 2);
				};
				shape();
				ctx.fillStyle = bg;
				ctx.fill();
				ctx.save();
				shape();
				ctx.clip();
				ctx.fillStyle = VCF_COLOR;
				// Hom: the whole shape. Het: its left half.
				ctx.fillRect(x - r - 1, y - r - 1, hom(v) ? 2 * r + 2 : r + 1, 2 * r + 2);
				ctx.restore();
				shape();
				ctx.strokeStyle = active ? (lightMode ? '#111827' : '#ffffff') : VCF_COLOR;
				ctx.lineWidth = active ? 2 : 1.5;
				ctx.stroke();
				ctx.globalAlpha = 1;
				refVariantHits.push({ x0: x - r - 2, x1: x + r + 2, y0: y - r - 2, y1: y + r + 2, key: v.key, label: `${where(v)} · ${v.label}` });
			} else {
				const text = String(group.length);
				ctx.font = '700 9px ui-sans-serif, system-ui, sans-serif';
				const w = Math.max(R * 2 + 2, ctx.measureText(text).width + 8);
				ctx.beginPath();
				ctx.roundRect(x - w / 2, y - R - 1, w, R * 2 + 2, R + 1);
				ctx.fillStyle = colorOf(group[0].v);
				ctx.fill();
				ctx.fillStyle = '#0b0d12';
				ctx.textAlign = 'center';
				ctx.textBaseline = 'middle';
				ctx.fillText(text, x, y + 0.5);
				refVariantHits.push({
					x0: x - w / 2,
					x1: x + w / 2,
					y0: y - R - 1,
					y1: y + R + 1,
					key: group[0].v.key,
					label: `${group.length} variants · zoom in to separate them`
				});
			}
			i = j;
		}

		if (activeLabel) {
			// On a plate of the background, so it reads over the marks beside it.
			const { x: lx, text } = activeLabel as { x: number; text: string };
			ctx.font = '600 10px ui-sans-serif, system-ui, sans-serif';
			ctx.textAlign = 'left';
			ctx.textBaseline = 'middle';
			const tw = ctx.measureText(text).width;
			ctx.fillStyle = bg;
			ctx.globalAlpha = 0.85;
			ctx.fillRect(lx - 2, top + 1, tw + 5, VCF_BAND - 2);
			ctx.globalAlpha = 1;
			ctx.fillStyle = lightMode ? '#111827' : '#f8fafc';
			ctx.fillText(text, lx, y + 0.5);
		}

		// The band's name, at its left edge.
		const name = rowVariants.length === 0 ? `${row.label} · no variants here` : row.label;
		ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
		ctx.textBaseline = 'middle';
		ctx.textAlign = 'left';
		const nameW = ctx.measureText(name).width;
		// Opaque: a mark half seen through the name reads as a smudge on it.
		ctx.fillStyle = bg;
		ctx.fillRect(0, top + 1, nameW + 12, VCF_BAND - 1);
		ctx.fillStyle = row.color ?? theme.geneLabel;
		ctx.fillText(name, 6, y);
		ctx.restore();
		});
	}

	function findRefVariantAt(px: number, py: number): RefVariantHit | null {
		// Discs (pushed after bars) win over a bar they sit on.
		for (let i = refVariantHits.length - 1; i >= 0; i--) {
			const h = refVariantHits[i];
			if (px >= h.x0 && px <= h.x1 && py >= h.y0 && py <= h.y1) return h;
		}
		return null;
	}

	// Trace the current disco walk as a single polyline through the layout: for each
	// step, append its chain's nodes (reversed when the walk traverses the segment
	// backwards). Its two kinds of segment are drawn at the base graph's own
	// widths, just with a colored glow added: each segment's node-strand at full
	// strand thickness (with a bright white core), and the link connectors between
	// consecutive segments as thin as a normal link.
	// The bow a deletion skip edge is drawn as, from (ax, ay) to (bx, by), appended to
	// a path whose current point is already (ax, ay). Shared by the structural-link
	// draw and walk tracing, so a traced walk that takes a deletion follows its arc.
	// Bow amplitude ∝ horizontal span (screen px), clamped so a tiny gap still bows
	// visibly and a whole-locus deletion doesn't balloon. The bow is two steep
	// shoulders joined by a flat top, not one arc across the whole span: a single arc
	// meets the backbone almost horizontally once the span is wide, so zoomed in on a
	// big deletion the line crawls away from its node at a hair's angle and you can no
	// longer tell which node it leaves. Fixed shoulders in *screen* px keep the
	// take-off angle steep however far you zoom in. Each shoulder's control point sits
	// where the take-off tangent meets the flat top, so the curve leaves the node at a
	// set angle and arrives at the plateau horizontally (no kink at the join). When the
	// span is short the shoulders meet in the middle and it degenerates back into the
	// familiar rounded bow. Symmetric, so drawing it b→a gives the same curve.
	function traceSkipBow(
		p: CanvasRenderingContext2D | Path2D,
		ax: number,
		ay: number,
		bx: number,
		by: number
	) {
		const span = Math.abs(bx - ax);
		const amp = Math.min(64, Math.max(16, span * 0.22));
		const dir = Math.sign(bx - ax) || 1;
		const peakY = Math.min(ay, by) - amp;
		const shoulder = Math.min(span * 0.42, 90);
		const run = Math.min(amp * 0.577, shoulder * 0.6); // 0.577 = 1/tan(60°)
		const x1 = ax + dir * shoulder;
		const x2 = bx - dir * shoulder;
		p.quadraticCurveTo(ax + dir * run, peakY, x1, peakY);
		p.lineTo(x2, peakY);
		p.quadraticCurveTo(bx - dir * run, peakY, bx, by);
		return { dir, peakY, run, x1, x2 };
	}

	function drawDiscoWalk(ctx: CanvasRenderingContext2D) {
		if (!discoActive) return;
		// One walk (cycling / single trace) or several (haplotype comparison). A
		// non-empty `discoPaths` supersedes the single `discoPath`.
		const toDraw =
			discoPaths && discoPaths.length > 0
				? discoPaths
				: discoPath && discoPath.length > 0
					? [{ path: discoPath, color: discoColor }]
					: [];
		for (const { path, color } of toDraw) drawOnePath(ctx, path, color);
	}

	function drawOnePath(ctx: CanvasRenderingContext2D, discoPath: DiscoStep[], discoColor: string) {
		if (discoPath.length === 0) return;

		// Split the walk into per-segment node-strands and the link connectors that
		// join them, so the two can be stroked at different widths (a single merged
		// polyline can't tell "inside a node" from "hopping between nodes").
		const strands: { x: number; y: number }[][] = [];
		const links: [{ x: number; y: number }, { x: number; y: number }, boolean][] = [];
		let prevEnd: { x: number; y: number } | null = null;
		let prevSeg: string | null = null;
		for (const step of discoPath) {
			const chain = chainBySeg.get(step.id);
			if (!chain) continue;
			const ids = step.orient === '-' ? [...chain.nodeIds].reverse() : chain.nodeIds;
			const pts: { x: number; y: number }[] = [];
			for (const id of ids) {
				const n = layout.nodesById.get(id);
				if (n) pts.push({ x: toScreenX(n.x), y: toScreenY(n.y) });
			}
			if (pts.length === 0) continue;
			// A hop straight between two backbone segments over a deletion skip edge is
			// drawn along that edge's bow, not as a straight line along the backbone.
			if (prevEnd) {
				const viaSkip =
					prevSeg != null &&
					layout.backboneSegIds.has(prevSeg) &&
					layout.backboneSegIds.has(step.id) &&
					skipByLink.has(`${prevSeg}>${step.id}`);
				links.push([prevEnd, pts[0], viaSkip]);
			}
			strands.push(pts);
			prevEnd = pts[pts.length - 1];
			prevSeg = step.id;
		}
		if (strands.length === 0) return;

		// Collect all the links into one path and all the strands into another (each
		// polyline is its own subpath, so they still render separately), then stroke
		// each path in a single call. This keeps the walk to a fixed 3 strokes no
		// matter how many segments it spans — which matters because the glow uses
		// shadowBlur, and shadowBlur is very expensive *per stroke*: a long walk (the
		// reference path spans the whole backbone) stroked segment-by-segment was
		// hundreds of shadowed strokes every frame, 10× a second.
		const linkPath = new Path2D();
		for (const [a, b, viaSkip] of links) {
			linkPath.moveTo(a.x, a.y);
			if (viaSkip) traceSkipBow(linkPath, a.x, a.y, b.x, b.y);
			else linkPath.lineTo(b.x, b.y);
		}
		const strandPath = new Path2D();
		for (const pts of strands) traceSmooth(strandPath, pts);

		ctx.save();
		ctx.lineJoin = 'round';
		ctx.lineCap = 'round';
		ctx.shadowColor = discoColor;
		ctx.shadowBlur = 18;
		ctx.strokeStyle = discoColor;
		ctx.globalAlpha = 0.9;

		// link connectors: thin, matching the base graph's 1px links, glow only
		ctx.lineWidth = 1;
		ctx.stroke(linkPath);

		// node strands: full strand thickness, glow
		ctx.lineWidth = strokeWidth;
		ctx.stroke(strandPath);

		// bright core down the node strands only, no glow
		ctx.shadowBlur = 0;
		ctx.strokeStyle = theme.discoCore;
		ctx.lineWidth = Math.max(1, strokeWidth * 0.5);
		ctx.globalAlpha = 0.95;
		ctx.stroke(strandPath);
		ctx.restore();
	}

	// A haplotype that continues past the queried locus is chopped at the subgraph
	// boundary, leaving a strand that just stops mid-air — reading as a random
	// dangle. For each such loose end (a non-backbone chain end no link attaches to)
	// draw a short fading dashed line straight up toward the top of the frame, purely
	// so the cue has somewhere to trail off to. We can't know *which* node it
	// reconnects to (it's outside the subgraph), so every cue points the same way — it
	// carries no real direction.
	function drawExitCues(ctx: CanvasRenderingContext2D) {
		exitHits = [];
		if (!showExits) return;
		ctx.save();
		// The dashed line style is set on the shared 2D context, so it has to come back
		// off it no matter how this function leaves — a throw in here (createLinearGradient
		// rejects a non-finite coordinate, for one) would otherwise skip the reset below
		// and leave *every* strand drawn dashed from the next frame on.
		try {
			ctx.setLineDash([4, 4]);
			ctx.lineWidth = 1.5;
			ctx.lineCap = 'butt';
			// Clickable band around each dashed line: a few px wide, and only the near
			// stretch (the cue fades out well before the frame edge anyway).
			const HIT_TOL = 5;
			const HIT_LEN = 90;
			for (const end of exitEnds) {
				const emph = exitHighlightSegments?.has(end.segId) ?? false;
				const n = layout.nodesById.get(end.nodeId);
				if (!n) continue;
				const ex = toScreenX(n.x);
				const ey = toScreenY(n.y);
				const edgeY = 0;
				if (emph) {
					// This strand belongs to the active bubble/walk: draw its cue bright and
					// solid-cored so the leaving haplotype is unmistakable.
					const grad = ctx.createLinearGradient(ex, ey, ex, edgeY);
					grad.addColorStop(0, theme.bubbleHighlight);
					grad.addColorStop(1, theme.exitCueFade);
					ctx.strokeStyle = grad;
					ctx.lineWidth = 2.5;
				} else {
					const grad = ctx.createLinearGradient(ex, ey, ex, edgeY);
					grad.addColorStop(0, theme.exitCue);
					grad.addColorStop(1, theme.exitCueFade);
					ctx.strokeStyle = grad;
					ctx.lineWidth = 1.5;
				}
				ctx.beginPath();
				ctx.moveTo(ex, ey);
				ctx.lineTo(ex, edgeY);
				ctx.stroke();
				exitHits.push({
					x0: ex - HIT_TOL,
					x1: ex + HIT_TOL,
					yTop: Math.max(edgeY, ey - HIT_LEN),
					yBot: ey,
					exit: { segId: end.segId }
				});
			}
		} finally {
			ctx.setLineDash([]);
			ctx.restore();
		}
	}

	function findSegmentAt(px: number, py: number): string | null {
		if (!canvasEl) return null;
		// Hit-testing happens in screen space: with x and y on different scales
		// there is no single world-space tolerance that means "6 pixels away".
		const tolerance = 6;

		let best: { segId: string; dist: number } | null = null;
		for (const chain of layout.chains) {
			const pts = chain.nodeIds.map((id) => layout.nodesById.get(id)!);
			for (let i = 0; i < pts.length - 1; i++) {
				const dist = distToSegment(
					px,
					py,
					toScreenX(pts[i].x),
					toScreenY(pts[i].y),
					toScreenX(pts[i + 1].x),
					toScreenY(pts[i + 1].y)
				);
				if (dist < tolerance && (!best || dist < best.dist)) {
					best = { segId: chain.segId, dist };
				}
			}
		}
		return best?.segId ?? null;
	}

	// Trace a polyline as a smooth curve into a Path2D / canvas context, using each
	// interior point as a quadratic control and the midpoints between them as the
	// on-curve anchors (the classic cheap midpoint smoothing). First and last points
	// stay exact, so a strand still meets its links precisely; the few bend points in
	// between round off instead of reading as sharp corners. Under 3 points there's
	// nothing to smooth, so fall back to straight lines.
	// Length labels: every node (and the assembly view's merged runs) at least minBp
	// long, at its midpoint, plus any deletion arcs collected above. Biggest first,
	// only what is on screen, skipping any that would overlap a label already placed,
	// so zooming in makes room to label the shorter ones.
	function drawLengthLabels(
		ctx: CanvasRenderingContext2D,
		extra: { x: number; y: number; text: string; bp: number }[],
		width: number,
		height: number,
		minBp: number
	) {
		const cands = extra.filter((c) => c.bp >= minBp);
		const midOf = (segIds: string[]) => {
			const chain = chainBySeg.get(segIds[segIds.length >> 1]);
			if (!chain) return null;
			const n = layout.nodesById.get(chain.nodeIds[chain.nodeIds.length >> 1]);
			return n ? { x: toScreenX(n.x), y: toScreenY(n.y) } : null;
		};
		const inRun = new Set<string>();
		for (const r of layout.assembly?.runs ?? []) {
			for (const m of r.members) inRun.add(m);
			if (r.bp < minBp) continue;
			const p = midOf(r.members);
			if (p) cands.push({ ...p, text: fmtBp(r.bp), bp: r.bp });
		}
		for (const c of layout.chains) {
			if (inRun.has(c.segId)) continue;
			const bp = layout.segmentLengths.get(c.segId) ?? 0;
			if (bp < minBp) continue;
			const p = midOf([c.segId]);
			if (p) cands.push({ ...p, text: fmtBp(bp), bp });
		}
		cands.sort((a, b) => b.bp - a.bp);
		ctx.save();
		ctx.font = '11px ui-sans-serif, system-ui, sans-serif';
		ctx.textAlign = 'center';
		ctx.textBaseline = 'bottom';
		const placed: { x0: number; y0: number; x1: number; y1: number }[] = [];
		// The contig's name at the far left of the axis is placed first: a length
		// label that would sit on it is left out.
		if (!uniformZoom && refCoords && refCoords.size > 0) {
			const anchors = buildRefAnchors();
			if (anchors.length > 0) {
				const cy = Math.max(4, toScreenY(anchors[0].y) - 18);
				placed.push({ x0: 0, y0: cy - 12, x1: 14 + anchors[0].coord.contig.length * 7, y1: cy + 5 });
			}
		}
		for (const c of cands) {
			if (c.x < 0 || c.x > width || c.y < 20 || c.y > height) continue;
			const w = ctx.measureText(c.text).width + 6;
			const box = { x0: c.x - w / 2, y0: c.y - 20, x1: c.x + w / 2, y1: c.y - 5 };
			if (placed.some((b) => box.x0 < b.x1 && box.x1 > b.x0 && box.y0 < b.y1 && box.y1 > b.y0)) continue;
			placed.push(box);
			ctx.fillStyle = lightMode ? 'rgba(255,255,255,0.8)' : 'rgba(11,13,18,0.75)';
			ctx.fillRect(box.x0, box.y0, w, box.y1 - box.y0);
			ctx.fillStyle = lightMode ? '#1f2937' : '#e5e7eb';
			ctx.fillText(c.text, c.x, c.y - 7);
		}
		ctx.restore();
	}

	// Centripetal Catmull-Rom through `pts`, with points added only where it bends
	// (about one per 7.5° of turn); straight stretches stay single line segments.
	// Centripetal parameterisation avoids cusps and loops when points are unevenly
	// spaced.
	function traceCatmull(p: CanvasRenderingContext2D | Path2D, pts: { x: number; y: number }[]) {
		const n = pts.length;
		if (n === 0) return;
		p.moveTo(pts[0].x, pts[0].y);
		if (n < 3) {
			for (let i = 1; i < n; i++) p.lineTo(pts[i].x, pts[i].y);
			return;
		}
		const STEP_RAD = (7.5 * Math.PI) / 180;
		const turn = (a: { x: number; y: number }, b: { x: number; y: number }, c: { x: number; y: number }) => {
			const a1 = Math.atan2(b.y - a.y, b.x - a.x);
			const a2 = Math.atan2(c.y - b.y, c.x - b.x);
			if ((a.x === b.x && a.y === b.y) || (b.x === c.x && b.y === c.y)) return 0;
			let d = Math.abs(a2 - a1);
			if (d > Math.PI) d = 2 * Math.PI - d;
			return d;
		};
		for (let i = 0; i < n - 1; i++) {
			const p0 = pts[Math.max(0, i - 1)];
			const p1 = pts[i];
			const p2 = pts[i + 1];
			const p3 = pts[Math.min(n - 1, i + 2)];
			const bend = (turn(p0, p1, p2) + turn(p1, p2, p3)) / 2;
			const k = Math.ceil(bend / STEP_RAD);
			if (k <= 0) {
				p.lineTo(p2.x, p2.y);
				continue;
			}
			const td = (a: { x: number; y: number }, b: { x: number; y: number }) =>
				Math.max(1e-4, Math.sqrt(Math.hypot(b.x - a.x, b.y - a.y)));
			const t0 = 0;
			const t1 = t0 + td(p0, p1);
			const t2 = t1 + td(p1, p2);
			const t3 = t2 + td(p2, p3);
			const lerp = (a: { x: number; y: number }, b: { x: number; y: number }, ta: number, tb: number, t: number) => {
				const u = (t - ta) / (tb - ta);
				return { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u };
			};
			for (let j = 1; j <= k; j++) {
				const t = t1 + ((t2 - t1) * j) / k;
				const A1 = lerp(p0, p1, t0, t1, t);
				const A2 = lerp(p1, p2, t1, t2, t);
				const A3 = lerp(p2, p3, t2, t3, t);
				const B1 = lerp(A1, A2, t0, t2, t);
				const B2 = lerp(A2, A3, t1, t3, t);
				const C = lerp(B1, B2, t1, t2, t);
				p.lineTo(C.x, C.y);
			}
		}
	}

	function traceSmooth(p: CanvasRenderingContext2D | Path2D, pts: { x: number; y: number }[]) {
		const n = pts.length;
		if (n === 0) return;
		p.moveTo(pts[0].x, pts[0].y);
		if (n < 3) {
			for (let i = 1; i < n; i++) p.lineTo(pts[i].x, pts[i].y);
			return;
		}
		let i;
		for (i = 1; i < n - 2; i++) {
			const xc = (pts[i].x + pts[i + 1].x) / 2;
			const yc = (pts[i].y + pts[i + 1].y) / 2;
			p.quadraticCurveTo(pts[i].x, pts[i].y, xc, yc);
		}
		// Final curve runs through the last two points.
		p.quadraticCurveTo(pts[i].x, pts[i].y, pts[i + 1].x, pts[i + 1].y);
	}

	function distToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
		const dx = bx - ax;
		const dy = by - ay;
		const lenSq = dx * dx + dy * dy;
		let t = lenSq === 0 ? 0 : ((px - ax) * dx + (py - ay) * dy) / lenSq;
		t = Math.max(0, Math.min(1, t));
		const cx = ax + t * dx;
		const cy = ay + t * dy;
		return Math.hypot(px - cx, py - cy);
	}

	function findExonAt(px: number, py: number): string | null {
		for (const h of exonHits) {
			if (px >= h.x0 && px <= h.x1 && py >= h.yTop && py <= h.yBot) return h.label;
		}
		return null;
	}

	function findFeatureAt(px: number, py: number): SelectedFeature | null {
		for (const h of exonHits) {
			if (px >= h.x0 && px <= h.x1 && py >= h.yTop && py <= h.yBot) return h.feature;
		}
		return null;
	}

	function findExitAt(px: number, py: number): SelectedExit | null {
		for (const h of exitHits) {
			if (px >= h.x0 && px <= h.x1 && py >= h.yTop && py <= h.yBot) return h.exit;
		}
		return null;
	}

	// The skip-bubble arc under the pointer: within a few pixels of any span of the
	// sampled bow. Measured against the segments *between* samples, not the samples
	// themselves — a wide arc's samples sit hundreds of px apart, so point-matching
	// would leave most of its length unhoverable. Reverse order so a later-drawn arc
	// wins where they overlap.
	function findSkipAt(px: number, py: number): CanvasSkip | null {
		const TOL = 6;
		for (let i = skipHits.length - 1; i >= 0; i--) {
			const { pts, skip } = skipHits[i];
			for (let j = 1; j < pts.length; j++) {
				const a = pts[j - 1];
				const b = pts[j];
				if (distToSegment(px, py, a.x, a.y, b.x, b.y) <= TOL) return skip;
			}
		}
		return null;
	}

	$effect(() => {
		// re-fit and re-draw whenever a new layout is loaded — untrack the body so
		// that reads of hoveredSegment/transform inside draw()/fitToView() don't
		// turn every hover/pan into an implicit dependency of this effect (which
		// was resetting the zoom back to the fitted view on every hover change).
		const l = layout;
		// The gene band or the variant band appearing or going (a track loading,
		// emptying, or switched off) changes the room the graph has, not the graph:
		// only the height is fitted again, and the zoom and place stay as they are.
		geneBand;
		vcfBand;
		untrack(() => {
			if (l !== fittedLayout) {
				fittedLayout = l;
				setHovered(null);
				fitToView();
			} else refitVertical();
			draw();
		});
	});
	let fittedLayout: typeof layout | null = null;

	$effect(() => {
		// Redraw whenever the disco-walks spotlight or the bubble-mode highlight
		// changes, or the theme flips. Untracked so draw()'s internal reads don't make
		// this effect depend on hover/transform state.
		discoPaths;
		marks;
		discoActive;
		highlightSegments;
		skipBubbles;
		assemblyStyle?.shape;
		assemblyStyle?.rainbow;
		assemblyStyle?.carriage;
		lengthLabelMinBp;
		activeSkipKey;
		markSkipKey;
		exitHighlightSegments;
		theme;
		showExits;
		colorMode;
		bubbleIdBySeg;
		bubbleLongestBySeg;
		maxBubbleLongest;
		nodeLabels;
		nodeBases;
		glowSegments;
		glowGreenSegments;
		selectedSegments;
		sampleDepth;
		sampleLinks;
		sampleLinkCounts;
		legend;
		notes;
		sampleBaseline;
		calls;
		activeCallKey;
		dimCallKeys;
		hoverCallKey;
		refVariants;
		refVariantRows;
		pointCallKeys;
		activeRefVariantKey;
		untrack(() => draw());
	});

	$effect(() => {
		// Animate the flash: a new flashNonce restarts a ~1s fade on flashSegment.
		flashNonce;
		const seg = flashSegment;
		untrack(() => {
			if (!seg) return;
			if (flashRaf) cancelAnimationFrame(flashRaf);
			const start = performance.now();
			const HOLD = 220; // full brightness, so the flash is easy to catch
			const FADE = 900;
			const tick = (t: number) => {
				const e = t - start;
				flashAlpha = e < HOLD ? 1 : Math.max(0, 1 - (e - HOLD) / FADE);
				draw();
				if (e < HOLD + FADE) flashRaf = requestAnimationFrame(tick);
				else {
					flashRaf = 0;
					flashAlpha = 0;
					draw();
				}
			};
			flashRaf = requestAnimationFrame(tick);
		});
	});

	$effect(() => {
		onViewMoved?.(viewMoved);
	});

	$effect(() => {
		// Hand the parent the export API once the canvas exists.
		if (canvasEl) onReady?.({ exportImage, renderImage, colorForSegment: colorForChain, zoomToRange, isSettled, resetView });
	});

	$effect(() => {
		onViewMoved?.(viewMoved);
	});

	function resetView() {
		fitToView();
		trackEvent('widget_interact', { widget: 'graph_layout', action: 'reset_view' });
	}

	$effect(() => {
		// Verify the reference-coordinate assumptions once per layout/coords change,
		// outside the hot draw path.
		layout;
		refCoords;
		untrack(() => checkRefInvariants());
	});

	$effect(() => {
		if (!canvasEl) return;
		const sel = select(canvasEl);
		zoomBehavior.on('zoom', (event) => {
			const t = event.transform;
			// Uniform mode uses d3's transform (x, y, k) verbatim. In the anisotropic
			// reference mode, a gesture that changed k is a zoom, and zoom must not move
			// the graph vertically; anything else is a pan, and d3's y delta there is
			// already in screen pixels, so it carries over to panY as-is.
			if (!uniformZoom && t.k === prevK) panY += t.y - prevY;
			prevK = t.k;
			prevY = t.y;
			transform = t;
			viewMoved = true;
			draw();
			scheduleVerticalFit();
		});
		// Plain two-finger trackpad scrolling and mouse-wheel scrolling both show
		// up as identical "wheel" events, indistinguishable from each other, and
		// browsers keep sending residual "momentum" wheel events for a second or
		// two after the gesture ends. If those all drive zoom (the default),
		// residual momentum can visibly drift the zoom level back down on its
		// own. So: plain wheel pans instead, and only a pinch gesture (which
		// browsers report as wheel+ctrlKey) or ctrl/cmd+wheel zooms.
		zoomBehavior.filter((event) => {
			// Alt + pinch is the vertical zoom (onWheelPan), not d3's.
			if (event.type === 'wheel') return (event.ctrlKey || event.metaKey) && !(event.altKey && !uniformZoom);
			return !event.button;
		});
		sel.call(zoomBehavior);
		// fitToView() synchronously triggers d3-zoom's 'zoom' callback above, which
		// calls draw() — and draw() reads hoveredSegment. Left untracked, that read
		// would make this whole mount-time effect implicitly depend on
		// hoveredSegment, causing it to re-run (and re-fit/reset zoom) on every
		// hover change. untrack() keeps this effect's only real dependency explicit
		// (canvasEl, checked above).
		untrack(() => fitToView());

		function onWheelPan(e: WheelEvent) {
			if (e.altKey && (e.ctrlKey || e.metaKey) && !uniformZoom) {
				e.preventDefault();
				zoomVertical(e);
				return;
			}
			if (e.ctrlKey || e.metaKey) return; // let zoomBehavior handle pinch/ctrl+wheel
			e.preventDefault();
			const current = zoomTransform(canvasEl!);
			const next = current.translate(-e.deltaX / current.k, -e.deltaY / current.k);
			sel.call(zoomBehavior.transform, next);
		}

		let clickStart: { x: number; y: number } | null = null;
		// Last skip key reported to the parent, so onHoverSkip fires only on a change.
		let lastSkipKey: string | null = null;
		function onPointerDown(e: PointerEvent) {
			clickStart = { x: e.clientX, y: e.clientY };
		}
		function onPointerUp(e: PointerEvent) {
			if (!clickStart) return;
			const moved = Math.hypot(e.clientX - clickStart.x, e.clientY - clickStart.y);
			clickStart = null;
			if (moved > 4) return;
			const rect = canvasEl!.getBoundingClientRect();
			const px = e.clientX - rect.left;
			const py = e.clientY - rect.top;
			// Priority among the bottom-band features and the graph: a gene-track exon,
			// then a strand, then a skip-bubble arc, then an off-locus exit cue. All are
			// emitted — with null for the misses — so selecting one clears the rest.
			const variant = findRefVariantAt(px, py);
			onSelectRefVariant?.(variant ? variant.key : null);
			if (variant) {
				onSelectCall?.(null);
				onSelectFeature?.(null);
				onSelectSegment?.(null);
				onSelectSkip?.(null);
				onSelectExit?.(null);
				return;
			}
			const call = findCallAt(px, py);
			onSelectCall?.(call ? call.key : null);
			if (call) {
				onSelectFeature?.(null);
				onSelectSkip?.(null);
				onSelectExit?.(null);
				return;
			}
			const feature = findFeatureAt(px, py);
			const segId = feature ? null : findSegmentAt(px, py);
			const skip = feature || segId ? null : findSkipAt(px, py);
			const exit = feature || segId || skip ? null : findExitAt(px, py);
			onSelectFeature?.(feature);
			onSelectSegment?.(segId);
			onSelectSkip?.(skip);
			onSelectExit?.(exit);
		}
		let hoveredCall: string | null = null;
		function onPointerMove(e: PointerEvent) {
			const rect = canvasEl!.getBoundingClientRect();
			const px = e.clientX - rect.left;
			const py = e.clientY - rect.top;
			hoverPos = { x: px, y: py };

			// While actually panning (button held and moved), show the grabbing hand and
			// skip hover work. Otherwise the cursor is a plain arrow — a fine tip for
			// pinpointing nodes — turning into a pointer only over something clickable.
			if (clickStart && Math.hypot(e.clientX - clickStart.x, e.clientY - clickStart.y) > 4) {
				canvasEl!.style.cursor = 'grabbing';
				return;
			}

			// A short-name (R1/A1…) pill sits just above its node. Hovering it explains
			// what the pill is — the pills aren't otherwise interactive — rather than
			// crowding the node's own tooltip with it.
			const pill = msaLabelHits.find((h) => px >= h.x0 && px <= h.x1 && py >= h.y0 && py <= h.y1);
			if (pill) {
				if (hoveredSegment !== null) {
					setHovered(null);
					draw();
				}
				hoverLabel = 'Short node ID · see MSA panel settings';
				canvasEl!.style.cursor = 'help';
				return;
			}

			// A call's dot sits on its strand, so it is probed before the strand.
			const callHit = findCallAt(px, py);
			if ((callHit?.key ?? null) !== hoveredCall) {
				hoveredCall = callHit?.key ?? null;
				onHoverCall?.(hoveredCall);
			}
			if (callHit) {
				if (hoveredSegment !== null) {
					setHovered(null);
					draw();
				}
				hoverLabel = callHit.label + (callHint?.(callHit.key) ?? '');
				canvasEl!.style.cursor = 'pointer';
				return;
			}

			const variantHit = findRefVariantAt(px, py);
			if (variantHit) {
				if (hoveredSegment !== null) {
					setHovered(null);
					draw();
				}
				hoverLabel = variantHit.label;
				canvasEl!.style.cursor = 'pointer';
				return;
			}

			// Exons win: they live in the bottom band, clear of the strands.
			const exon = findExonAt(px, py);
			if (exon) {
				if (hoveredSegment !== null) {
					setHovered(null);
					draw();
				}
				hoverLabel = exon;
				canvasEl!.style.cursor = 'default';
				return;
			}

			const segId = findSegmentAt(px, py);
			if (segId !== hoveredSegment) {
				setHovered(segId);
				draw();
			}
			if (segId) {
				canvasEl!.style.cursor = 'pointer';
				if (lastSkipKey !== null) {
					lastSkipKey = null;
					onHoverSkip?.(null);
				}
			} else {
				// A skip-bubble arc bows through the otherwise-empty bubble space, so
				// probe it before falling back to empty space / the exit-cue tail.
				const skip = findSkipAt(px, py);
				if (skip) {
					hoverLabel = `deletion · ${skip.refSpan.toLocaleString()} bp reference`;
					canvasEl!.style.cursor = 'pointer';
					if (lastSkipKey !== skip.key) {
						lastSkipKey = skip.key;
						onHoverSkip?.(skip.key);
					}
				} else {
					if (hoverLabel !== null) hoverLabel = null;
					canvasEl!.style.cursor = findExitAt(px, py) ? 'pointer' : 'default';
					if (lastSkipKey !== null) {
						lastSkipKey = null;
						onHoverSkip?.(null);
					}
				}
			}
		}
		function onPointerLeave() {
			if (hoveredCall !== null) {
				hoveredCall = null;
				onHoverCall?.(null);
			}
			const wasEmph = hoveredSegment !== null;
			setHovered(null); // also clears hoverLabel
			if (lastSkipKey !== null) {
				lastSkipKey = null;
				onHoverSkip?.(null);
			}
			canvasEl!.style.cursor = 'default';
			if (wasEmph) draw();
		}
		canvasEl.addEventListener('wheel', onWheelPan, { passive: false });
		canvasEl.addEventListener('pointerdown', onPointerDown);
		canvasEl.addEventListener('pointerup', onPointerUp);
		canvasEl.addEventListener('pointermove', onPointerMove);
		canvasEl.addEventListener('pointerleave', onPointerLeave);

		// Redraw on any container resize, and re-fit when the viewport shape really
		// changes — a phone rotating (which, in the stacked mobile layout, swings the
		// canvas width from ~375 to ~812) or a big window resize. Without the re-fit
		// the graph stays scaled to the old dimensions and lands off-screen or tiny.
		// A minor nudge (the mobile URL bar showing/hiding shifts only the height a
		// little) just redraws at the current zoom, so it doesn't reset the user's pan.
		let lastW = 0;
		let lastH = 0;
		let refitTimer: ReturnType<typeof setTimeout> | null = null;
		const ro = new ResizeObserver(() => {
			if (!canvasEl) return;
			const w = canvasEl.clientWidth;
			const h = canvasEl.clientHeight;
			const hadSize = lastW > 1 && lastH > 1;
			const wChanged = hadSize && Math.abs(w - lastW) > lastW * 0.2;
			const hChanged = hadSize && Math.abs(h - lastH) > lastH * 0.2;
			lastW = w;
			lastH = h;
			draw(); // resize the backing store to the new dimensions right away
			if (wChanged || hChanged) {
				// Debounce: a rotation can arrive as a couple of intermediate sizes, so
				// settle before fitting to the final one. A width change (rotation, window
				// resize) does a full fit; a height-only change (the MSA panel opening
				// below the graph) re-fits just the vertical axis, so the genomic X-zoom
				// the user set is preserved rather than reset to fit-all.
				if (refitTimer) clearTimeout(refitTimer);
				const widthChanged = wChanged;
				refitPending = true;
				refitTimer = setTimeout(() => {
					refitTimer = null;
					refitPending = false;
					if (widthChanged) fitToView();
					else refitVertical();
				}, 150);
			}
		});
		if (containerEl) ro.observe(containerEl);

		return () => {
			sel.on('.zoom', null);
			canvasEl?.removeEventListener('wheel', onWheelPan);
			canvasEl?.removeEventListener('pointerdown', onPointerDown);
			canvasEl?.removeEventListener('pointerup', onPointerUp);
			canvasEl?.removeEventListener('pointermove', onPointerMove);
			canvasEl?.removeEventListener('pointerleave', onPointerLeave);
			if (refitTimer) clearTimeout(refitTimer);
			if (yFitTimer) clearTimeout(yFitTimer);
			cancelAnimationFrame(yAnim);
			ro.disconnect();
		};
	});
</script>

<div class="canvas-container" bind:this={containerEl}>
	<canvas bind:this={canvasEl}></canvas>
	<!-- Reset to the whole locus: the one gesture back when panning and zooming have
	     left the view somewhere unhelpful. Kept faint until the view has been moved. -->
	{#if showResetButton}
	<button
		class="reset-view"
		class:light={lightMode}
		class:armed={viewMoved}
		onclick={resetView}
		title="Reset the view to the whole locus"
		aria-label="Reset the view to the whole locus"
	>
		<svg viewBox="0 0 16 16" aria-hidden="true">
			<path
				d="M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10"
				fill="none"
				stroke="currentColor"
				stroke-width="1.5"
				stroke-linecap="round"
				stroke-linejoin="round"
			/>
		</svg>
	</button>
	{/if}
	<!-- The legends are drawn on the canvas (a PNG has them); their close buttons are not. -->
	{#if legend?.color && onLegendClose}
		<button class="legend-x" style="top:11px; {legend.side === 'left' ? `left:${LEGEND_W - 9}px; right:auto` : ''}" onclick={() => onLegendClose?.('color')} aria-label="Hide the node color legend" title="Hide this legend (back on in the graph view's settings)"><svg viewBox="0 0 10 10" width="8" height="8" aria-hidden="true"><path d="M1.5 1.5 8.5 8.5M8.5 1.5 1.5 8.5" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" fill="none" /></svg></button>
	{/if}
	{#if legend?.depth && onLegendClose}
		<button class="legend-x" style="top:{depthLegendY + 3}px; {legend.side === 'left' ? `left:${LEGEND_W - 9}px; right:auto` : ''}" onclick={() => onLegendClose?.('depth')} aria-label="Hide the read depth legend" title="Hide this legend (back on in the graph view's settings)"><svg viewBox="0 0 10 10" width="8" height="8" aria-hidden="true"><path d="M1.5 1.5 8.5 8.5M8.5 1.5 1.5 8.5" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" fill="none" /></svg></button>
	{/if}
	{#if hoverLabel}
		<div
			class="tooltip"
			class:above={tooltipAbove}
			class:left={tooltipLeft}
			style="left: {tooltipLeft ? hoverPos.x - 14 : hoverPos.x + 14}px; top: {tooltipAbove ? hoverPos.y - 10 : hoverPos.y + 14}px"
		>
			{hoverLabel}
		</div>
	{/if}
</div>

<style>
	.canvas-container {
		width: 100%;
		height: 100%;
		position: relative;
	}
	canvas {
		width: 100%;
		height: 100%;
		display: block;
		/* Arrow by default (a fine tip for pinpointing nodes); the pointermove handler
		   swaps in a pointer over clickable features and a grabbing hand while panning. */
		cursor: default;
	}
	canvas:active {
		cursor: grabbing;
	}
	/* Corner-brackets "fit to frame" button, floated over the top-right of the
	   graph. Deliberately quiet: a thin outline with no fill until hovered, so it
	   reads as chrome rather than as part of the graph. */
	.reset-view {
		position: absolute;
		top: 8px;
		right: 8px;
		/* Over the trace badges (z-index 6) that share this corner. */
		z-index: 8;
		display: flex;
		align-items: center;
		justify-content: center;
		width: 26px;
		height: 26px;
		padding: 0;
		border-radius: 6px;
		border: 1px solid rgba(154, 163, 178, 0.22);
		background: rgba(11, 13, 18, 0.55);
		color: rgba(214, 224, 245, 0.55);
		opacity: 0.5;
		cursor: pointer;
		transition:
			opacity 0.15s ease,
			color 0.15s ease,
			border-color 0.15s ease;
	}
	.reset-view.light {
		border-color: rgba(71, 85, 105, 0.22);
		background: rgba(255, 255, 255, 0.7);
		color: rgba(30, 41, 59, 0.55);
	}
	/* Once the view has been moved there is somewhere to go back to, so the button
	   steps forward — still quiet, just no longer ignorable. */
	.reset-view.armed {
		opacity: 0.85;
	}
	.reset-view:hover {
		opacity: 1;
		color: #e6e8ee;
		border-color: rgba(154, 163, 178, 0.5);
	}
	.reset-view.light:hover {
		color: #0f172a;
		border-color: rgba(71, 85, 105, 0.5);
	}
	.reset-view svg {
		width: 14px;
		height: 14px;
		display: block;
		flex: 0 0 auto;
	}
	.tooltip {
		position: absolute;
		pointer-events: none;
		background: rgba(18, 21, 28, 0.92);
		border: 1px solid #2a3140;
		color: #e6e8ee;
		font-size: 0.75rem;
		padding: 0.25rem 0.5rem;
		border-radius: 4px;
		white-space: nowrap;
		z-index: 10;
	}
	/* A legend's close button: a small x inside its box's top right corner, plain
	   until the pointer is on it. */
	.legend-x {
		position: absolute;
		right: 11px;
		width: 14px;
		height: 14px;
		padding: 0;
		display: flex;
		align-items: center;
		justify-content: center;
		border: 0;
		border-radius: 4px;
		background: transparent;
		color: inherit;
		opacity: 0.6;
		cursor: pointer;
		z-index: 3;
	}
	.legend-x:hover {
		opacity: 1;
		background: rgba(148, 163, 184, 0.3);
	}
	.tooltip.above {
		transform: translateY(-100%);
	}
	.tooltip.left {
		transform: translateX(-100%);
	}
	.tooltip.above.left {
		transform: translate(-100%, -100%);
	}
</style>
