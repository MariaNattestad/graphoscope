<script lang="ts">
	// Reference-anchored "stringy" graph layout (ported from mini-web-viz-for-gfa).
	// Each segment is drawn as a strand whose length ∝ its sequence length; the
	// reference/backbone path is pinned to a straight horizontal line and variant
	// bubbles are laid out above it (in lanes, or force-relaxed, depending on the
	// mode). The layout runs in a Web Worker so a
	// dense subgraph never freezes the tab. Graph simplification happens upstream,
	// so this component just lays out and draws whatever graph it's given.
	import { onDestroy, untrack } from 'svelte';
	import { pngWithText } from '../pngText';
	import { setAgentCalls } from '../agentStatus';
	import { gfaStats, type Gfa } from '../gfa';
	import { SITES_DEFAULT, SITES_STEPS } from '../gbzClient';
	import { limits } from '../limits.svelte';
	import { expandGfa } from './expandGfa';
	import { gfaToGraph } from './gfaToGraph';
	import type { GfaGraph } from './types';
	import type { LayoutResult, SimNode, SegmentChain } from './forceLayout';
	import type { LayoutRequest, LayoutResponse } from './layout.worker';
	import {
		LAYOUT_MODES,
		DEFAULT_LAYOUT_MODE,
		getModeConfig,
		type LayoutMode,
		type LayoutFamily
	} from './layoutModes';
	import GraphCanvas, { type CanvasSkip, type CanvasApi } from './GraphCanvas.svelte';
	import LayoutModePicker from './LayoutModePicker.svelte';
	import MsaPanel from './MsaPanel.svelte';
	import PileupPanel from '../reads/PileupPanel.svelte';
	import SampleBox from '../reads/SampleBox.svelte';
	import { base } from '$app/paths';
	import CallCard from '../reads/CallCard.svelte';
	import VcfVariantCard from '../reads/VcfVariantCard.svelte';
	import { buildNodePlaces, buildReadTrack, complement, LOW_MAPQ, revcomp, type PlacedRead } from '../reads/model';
	import { placeCalls, vcfExactCall, vcfGraphCall, vcfPositionCall, type GraphCall, type RefBase } from '../reads/calls';
	import {
		addGrefWalks,
		addVcfRecord,
		emptyGref,
		fillGrefGaps,
		fmtGref,
		grefPosition,
		grefSpan,
		isAltContig,
		isGrefSample,
		linkSuccessors,
		type GrefIndex
	} from '../gref';
	import type { Walk } from '../gfa';
	import { callSetColor, type SampleData } from '../reads/sample';
	import { buildCoverageTrack } from '../reads/tracks';
	import type { CanvasCall } from './GraphCanvas.svelte';
	import QueryReport from './QueryReport.svelte';
	import { computeBubbles } from './bubbles';
	import { looseEnds } from './exitCues';
	import { DEFAULT_ASSEMBLY, LENGTH_MAPS, type AssemblyOptions } from './assemblyLayout';
	import type { AssemblyStyle } from './GraphCanvas.svelte';
	import {
		buildOrigToDisplayed,
		buildWalkIndex,
		countDistinctTraces,
		countWalks,
		projectWalk as projectWalkOnto,
		type DiscoStep
	} from './walkIndex';
	import { COLOR_MODES, legendGradientCss, darkTheme, lightTheme, BACKBONE_COLOR, type ColorMode } from './colors';
	import { trackEvent } from '../analytics';
	import { transcriptsInRange, representativeTranscripts, type Transcript } from '../geneTrack';
	import type { RefKey } from '../genes';
	import {
		LENGTH_LABEL_DEFAULT,
		LENGTH_LABEL_STEPS,
		formatLengthLabels,
		formatRange,
		type GraphViewParams,
		type ParamPatch
	} from '../urlState';

	let {
		gfa: inputGfa,
		referenceSample = $bindable(),
		refKey,
		discoAvailable = false,
		discoLoading = false,
		onRequestDiscoGraph,
		discoWalksGfa = null,
		bare = false,
		sitesThreshold = SITES_DEFAULT,
		sitesLoading = false,
		onSitesThreshold,
		showingAllNodes = false,
		allNodesCount = 0,
		allNodesTooMany = false,
		onToggleSimplify,
		onRequestMoreContext,
		context,
		locusLabel = '',
		fetchInfo = null,
		querying = false,
		fetchingRegion = null,
		showHaplotypes = false,
		initialLayoutMode,
		walkNoun = 'haplotype walks',
		backboneOptions = [],
		backboneNote = null,
		hasTraversals = true,
		windowedSubgraph = false,
		initialView = { marks: [] },
		hiddenSets = $bindable(new Set<number>()),
		onShowRawData,
		sample = null,
		grefWalks = [],
		onAddSample,
		samplePageHref,
		onPileupReads,
		askedRange = null,
		onParams,
		onRenderState,
		onWarnings
	}: {
		gfa: Gfa;
		referenceSample: string;
		refKey?: RefKey;
		/** Selectable backbone/reference names. When more than one is given, the
		 * Reference-based layout options show a picker bound to `referenceSample`
		 * (the /gfa page, where the backbone is user-choosable). Empty on the hosted
		 * locus browser, whose reference is fixed — so no picker appears there. */
		backboneOptions?: string[];
		/** A one-line note shown in place of the picker when the backbone isn't a
		 * chosen reference — e.g. "computed longest path" or an rGFA reference. */
		backboneNote?: string | null;
		/** Whether the graph has real haplotype walks / paths to trace. False for a
		 * reference-less GFA whose only "walk" is the computed backbone: walk-tracing
		 * and walk-coverage colouring are meaningless there, so the walk hover mode
		 * shows a note and the default colouring avoids coverage. Defaults to true (the
		 * hosted locus browser, whose walks load on demand). */
		hasTraversals?: boolean;
		/** Layout mode to open on (before the user touches the control). The /gfa page
		 * uses this to start a no-reference graph in a reference-free mode. Omitted →
		 * the default anchored mode. */
		initialLayoutMode?: LayoutMode;
		/** What to call the traversals in the report — "haplotype walks" for the hosted
		 * locus browser's W-lines, "paths" for a P-line graph. `null` hides the count
		 * entirely (a computed-backbone graph has no real traversals to report). */
		walkNoun?: string | null;
		/** Show a panel listing the graph's named haplotype walks, where clicking one
		 * pins the disco spotlight onto that single haplotype's path (a paused disco
		 * trace). Off by default — the hosted locus browser's walks carry no sample names, so
		 * this is only meaningful for a general GFA with real per-haplotype W-lines
		 * (the /gfa page). */
		showHaplotypes?: boolean;
		/** Label for the query report at the top of the options panel: the gene
		 * symbol the user searched, or the coordinate string. */
		locusLabel?: string;
		/** Fetch stats from the query round-trip, shown in the report. */
		fetchInfo?: {
			requestCount: number;
			bytesFetched: number;
			dbSize: number;
			elapsedMs: number;
		} | null;
		/** A query round-trip is in flight (report shows the fetching phase). */
		querying?: boolean;
		/** A different region is being fetched: the graph on screen is the old one,
		 * so it is covered, with this region's name, until the new one lands. */
		fetchingRegion?: string | null;
		/** Whether the parent can supply the full (unsimplified) graph — the one that
		 * still carries every haplotype walk — so disco-walks has anything to trace. */
		discoAvailable?: boolean;
		/** Parent is currently fetching that full graph. */
		discoLoading?: boolean;
		/** Ask the parent to load the full-walk graph (for disco-walks). */
		onRequestDiscoGraph?: () => void;
		/** The unsimplified graph, once loaded — the source of the walks disco traces.
		 * disco animates over the *displayed* graph, mapping these walks onto it, so
		 * this never has to be the graph on screen. */
		discoWalksGfa?: Gfa | null;
		/** Just the graph canvas: no options panel and no legend footer. */
		bare?: boolean;
		/** Simplify's allele threshold, and whether the parent is re-querying at a new one. */
		sitesThreshold?: number;
		sitesLoading?: boolean;
		/** Ask the parent for Simplify at another threshold (it re-runs the query). */
		onSitesThreshold?: (t: number) => void;
		/** Whether the full (unsimplified) graph is the one currently displayed. */
		showingAllNodes?: boolean;
		/** Node count the unsimplified graph would have (for the Simplify switch label). */
		allNodesCount?: number;
		/** The unsimplified graph is past the render ceiling — offer it as info, not a control. */
		allNodesTooMany?: boolean;
		/** Toggle between the simplified and full graph (parent owns the fetch/swap). */
		onToggleSimplify?: () => void;
		/** Raise the query context and re-run — offered when an off-locus exit is
		 * selected, to follow chopped haplotypes further past the locus. */
		onRequestMoreContext?: () => void;
		/** Whether the graph is a window cut from a larger graph (the hosted locus
		 * browser), where a chopped strand really is a haplotype leaving the fetched
		 * region. False for a whole uploaded GFA (the /gfa page), where a loose end is
		 * just a genuine graph terminus — so the "off-locus exit" cues, which only
		 * make sense against a wider graph, are suppressed there. */
		windowedSubgraph?: boolean;
		/** Current subgraph context radius (bp). When a re-query of the same locus comes
		 * back with a larger value, the newly-pulled-in nodes are glowed until dismissed. */
		context?: number;
		/** View settings from the URL. The plain switches seed this view's own state
		 * at mount; range/select/pin/msa are applied once, after the first layout of a
		 * settled graph. `marks` are drawn for as long as they're passed. */
		initialView?: GraphViewParams;
		/** Call sets (by index) switched off, when several callers' VCFs are side by side. */
		hiddenSets?: ReadonlySet<number>;
		/** Show the graph as raw GFA text and tables instead of the layout. */
		onShowRawData?: () => void;
		/** A sequenced sample to lay over the graph: its reads on this window and
		 * its variant calls. Null on a graph with no sample. */
		sample?: SampleData | null;
		/** The graph's gRef paths (`gref_` sample), kept out of `gfa`'s walks: they
		 * give a node inside an insertion its gRef coordinate (gref.ts). */
		grefWalks?: Walk[];
		/** Where a sample is loaded (the locus browser's query menu): shows the
		 * Sample tab even before there is one, with a button that opens the menu. */
		onAddSample?: () => void;
		/** Where samples are loaded when it is another page (`/` points to
		 * /experimental): the Sample tab then only links there. Called on click, for
		 * the address bar's current view settings. */
		samplePageHref?: () => string;
		/** With a coverage track, reads are fetched only for the stretch the pileup
		 * shows: called with that stretch when it opens or moves, null when it closes. */
		onPileupReads?: (region: { start: number; end: number } | null) => void;
		/** The stretch of reference the query asked for. The graph may show more (a
		 * window is widened to whole variant sites), and the pileup starts here when
		 * the graph in view is too wide for it. */
		askedRange?: { start: number; end: number } | null;
		/** This view's settings changed: the URL parameters to set or remove, so the
		 * address bar keeps reproducing what's on screen. */
		onParams?: (patch: ParamPatch) => void;
		/** Where the render is: still querying, laying out, drawing (genes, MSA,
		 * pending re-fits), or done and safe to screenshot. */
		onRenderState?: (stage: 'querying' | 'layout' | 'drawing' | 'done', info: { layoutMs: number }) => void;
		/** Problems applying `initialView` (a mark off the window, a node that doesn't
		 * exist), for the page to show next to its own URL warnings. */
		onWarnings?: (warnings: string[]) => void;
	} = $props();

	// --- Assembly graph mode: each part of it on its own switch ----------------
	// Parts 2–5 change the layout (so they re-run it); Part 6 is drawing only.
	let assemblyParts = $state<AssemblyOptions>({ ...DEFAULT_ASSEMBLY });
	let assemblyStyle = $state<AssemblyStyle>({ shape: true, rainbow: true, carriage: true });

	// --- Simplification: sites / off -------------------------------------------
	// "On" is the graph the wasm query already simplified (see
	// crates/reduce/src/alleles.rs); "Off" is the full graph the parent swaps in.
	// A plain GFA (the /gfa page, the playground) is shown as loaded.
	/** The graph this view lays out and inspects. */
	// The graph drawn: the one given, or, while the read pileup is open over a
	// simplified graph, that graph with the pileup's stretch opened up again node
	// for node (expandGfa.ts). Everything below works on it as on any graph.
	/** Unsimplified nodes to draw as themselves, and whether to at all. */
	let openSegs = $state.raw<string[]>([]);
	let openOff = $state(false);
	const opened = $derived(
		!openOff && openSegs.length > 0 && inputGfa.reduced && discoWalksGfa
			? expandGfa(inputGfa, discoWalksGfa, new Set(openSegs), referenceSample)
			: null
	);
	const gfa = $derived(opened && opened.raw.size > 0 ? opened.gfa : inputGfa);
	const hasSitesMode = $derived(!!inputGfa.reduced || showingAllNodes);
	const simplifyMode = $derived(hasSitesMode && !showingAllNodes ? 'sites' : 'off');
	// Strands that still leave the window after the query fetched what bubbles it
	// could whole: the ones the exit cues mark.
	const openEnds = $derived(inputGfa.reduced?.window ? looseEnds(inputGfa, referenceSample).length : 0);

	function setSimplify(mode: 'sites' | 'off') {
		if (mode === simplifyMode) return;
		trackEvent('widget_interact', { widget: 'graph_layout', action: `simplify_${mode}` });
		onToggleSimplify?.();
	}

	// --- context-increase glow -------------------------------------------------
	// When the user re-queries the SAME locus with a larger context (from the query
	// pop-up, the "Increase context & re-query" button, or any other path — they all
	// funnel through the `context` prop and a new `gfa`), the graph gains nodes that
	// were outside the previous window. Glow those new nodes until the info message is
	// dismissed, and glow GREEN the ones that used to show as alt but now sit on the
	// reference walk. "Don't change the colour scheme" — the glow is a halo behind the
	// node (see GraphCanvas), not a recolour.
	let glowSegments = $state<Set<string>>(new Set());
	let glowGreenSegments = $state<Set<string>>(new Set());
	let contextGlowMsg = $state(false);
	function dismissContextGlow() {
		contextGlowMsg = false;
		glowSegments = new Set();
		glowGreenSegments = new Set();
	}
	// Non-reactive memory of the previous query, to diff the next one against. Node ids
	// are expanded to the original ids they stand for, so the diff survives unchop
	// renaming the u-chains between queries.
	let prevOrigIds: Set<string> | null = null;
	let prevAltOrigIds: Set<string> | null = null;
	let prevContext = -Infinity;
	// Keyed on `gfa` ALONE: the context prop updates the instant the user asks for more
	// (before the re-query returns), so keying on it too would consume the "increased"
	// signal against the still-current graph. We read context untracked when the new
	// graph actually arrives, comparing it to the context of the previous graph.
	$effect(() => {
		gfa;
		untrack(() => {
			const ctx = context;
			const origOf = (seg: { id: string; members?: string[] }) =>
				seg.members && seg.members.length ? seg.members : [seg.id];
			const curOrig = new Set<string>();
			const curAltOrig = new Set<string>();
			for (const seg of gfa.segments.values()) {
				const isRef = refCoords.has(seg.id);
				for (const id of origOf(seg)) {
					curOrig.add(id);
					if (!isRef) curAltOrig.add(id);
				}
			}
			// Same locus? Measure how much of the previous graph is still here. A context
			// increase keeps ~every previous node (the window only grows), so overlap is
			// near-total; a different locus shares almost none. This is robust to the
			// query label flipping between a gene name and coordinates.
			let shared = 0;
			if (prevOrigIds) for (const id of prevOrigIds) if (curOrig.has(id)) shared++;
			const overlap = prevOrigIds && prevOrigIds.size ? shared / prevOrigIds.size : 0;
			const increased = ctx != null && prevOrigIds !== null && ctx > prevContext && overlap > 0.5;
			if (increased) {
				const gNew = new Set<string>();
				const gGreen = new Set<string>();
				for (const seg of gfa.segments.values()) {
					const ids = origOf(seg);
					const existed = ids.some((id) => prevOrigIds!.has(id));
					if (!existed) gNew.add(seg.id);
					else if (refCoords.has(seg.id) && ids.some((id) => prevAltOrigIds!.has(id)))
						gGreen.add(seg.id);
				}
				glowSegments = gNew;
				glowGreenSegments = gGreen;
				contextGlowMsg = gNew.size > 0 || gGreen.size > 0;
			} else {
				if (glowSegments.size) glowSegments = new Set();
				if (glowGreenSegments.size) glowGreenSegments = new Set();
				contextGlowMsg = false;
			}
			prevOrigIds = curOrig;
			prevAltOrigIds = curAltOrig;
			prevContext = ctx ?? prevContext;
		});
	});

	// The primary layout control: a named mode that picks a whole recipe (family +
	// all the per-mode force tuning, resolved in the worker). Persists across graphs
	// so the user can keep comparing the same view. See layoutModes.ts.
	// Seeded once from the prop (untracked — later prop changes shouldn't yank the
	// user's chosen mode out from under them); the control owns it from then on.
	const defaultLayoutMode = untrack(() => initialLayoutMode) ?? DEFAULT_LAYOUT_MODE;
	let layoutMode = $state<LayoutMode>(untrack(() => initialView.layout) ?? defaultLayoutMode);
	const modeCfg = $derived(getModeConfig(layoutMode));
	// Reference-free modes have no backbone, so they show no coordinate axis and no
	// gene track (see the GraphCanvas props below).
	const referenceFree = $derived(modeCfg.family === 'free');

	// Whether this graph's traversals are P-line paths (vs W-line haplotypes), taken
	// from the report noun the parent passed. Drives the Haplotypes/Paths panel
	// wording so a GFA-1.0 path graph doesn't get mislabelled "haplotypes".
	const traversalsArePaths = $derived(walkNoun === 'paths');
	const panelHeader = $derived(traversalsArePaths ? 'Paths' : 'Haplotypes');
	const panelNoun = $derived(traversalsArePaths ? 'paths' : 'walks');

	// Switch layout family from the segmented control, landing on that family's
	// first mode (so "Reference-free" always has a sensible default selected).
	function selectFamily(fam: LayoutFamily) {
		if (modeCfg.family === fam) return;
		const first = LAYOUT_MODES.find((m) => m.family === fam);
		if (first) layoutMode = first.id;
	}

	// Mark strands chopped at the subgraph boundary with a fading cue toward the
	// frame edge, so a haplotype leaving the fetched window doesn't read as a random
	// dangle. Off for a clean figure — and only meaningful for a windowed subgraph:
	// on a whole uploaded GFA a loose end is a real graph terminus, not an exit, so
	// the cue (and its checkbox) are hidden there entirely.
	let showExits = $state(untrack(() => initialView.exits ?? windowedSubgraph));
	/** Base tiles on short nodes (`bases=0` turns them off). */
	let showNodeBases = $state(untrack(() => initialView.bases ?? true));

	// The gene track drawn in a band under the backbone, inside the graph canvas. On
	// by default; switched off from the side panel.
	let showGeneTrack = $state(untrack(() => initialView.genes) ?? true);

	// What hovering a node does, on top of the always-on tooltip:
	//   'info'   — nothing extra (just the tooltip / click-to-inspect).
	//   'bubble' — light up every node of the bubble the hovered node belongs to,
	//              and show that bubble's shortest/longest path in the inspector.
	//   'walk'   — trace (disco-style) every haplotype walk that passes through the
	//              hovered node, each in its own colour.
	// Info by default so nothing extra is computed until asked — the two richer modes
	// build an index over the graph (and walk mode may load the full-walk graph), so
	// on a large locus they carry a slow-down warning (see hoverModeHeavy). This is
	// Graphoscope's general rule: show context by default unless it slows the app, and
	// then keep it one switch away with a warning.
	let hoverMode = $state<'none' | 'info' | 'bubble' | 'walk'>('info');
	// The strand currently under the pointer (reported by the canvas), which drives
	// the two hover modes. Independent of `selected` (a click), so highlighting
	// follows the pointer without pinning an inspector open.
	let hoveredNode = $state<string | null>(null);
	// Set once per graph when the user first asks for walk mode on a reduced graph, so
	// we request the full-walk graph exactly once rather than on every hover.
	let walkLoadRequested = $state(false);
	// A clicked skip-edge (deletion-only) bubble, reported by the canvas; it has no
	// drawn nodes, so it's tracked here rather than through `selected`.
	let selectedSkip = $state<CanvasSkip | null>(null);
	// The skip-edge bubble under the pointer (reported by the canvas).
	let hoveredSkip = $state<string | null>(null);

	// The sidebar's two top-level tabs: Inspect (Simplify, the node inspector,
	// haplotypes) and Settings (layout and view options). Settings sits beside the
	// graph rather than over it, so a change can be watched as it lands.
	let sideTab = $state<'inspect' | 'walks' | 'sample' | 'settings'>('inspect');
	// The graph view's own settings (its ⚙ menu): what applies to the graph view only.
	let graphSettingsOpen = $state(false);
	let graphGearBtn = $state<HTMLElement>();
	let graphSettingsPop = $state<HTMLElement>();
	const graphSettingsPos = $derived.by(() => {
		if (!graphSettingsOpen || !graphGearBtn) return null;
		const r = graphGearBtn.getBoundingClientRect();
		const top = r.bottom + 6;
		return { top, right: Math.max(8, window.innerWidth - r.right), maxH: Math.max(240, window.innerHeight - top - 12) };
	});
	$effect(() => {
		if (!graphSettingsOpen) return;
		const onDoc = (e: PointerEvent) => {
			const t = e.target as Node;
			if (graphSettingsPop?.contains(t) || graphGearBtn?.contains(t)) return;
			graphSettingsOpen = false;
		};
		const onKey = (e: KeyboardEvent) => {
			if (e.key === 'Escape') graphSettingsOpen = false;
		};
		window.addEventListener('pointerdown', onDoc);
		window.addEventListener('keydown', onKey);
		return () => {
			window.removeEventListener('pointerdown', onDoc);
			window.removeEventListener('keydown', onKey);
		};
	});
	// A sample that arrives (a dataset loaded, an example picked) brings its tab forward.
	let hadSample = false;
	$effect(() => {
		const has = !!sample;
		if (has && !hadSample) sideTab = 'sample';
		hadSample = has;
	});
	// The inspectors live in the Inspect tab: selecting something brings it forward.
	$effect(() => {
		const subject = selectedCallKey ?? selectedVariantKey ?? (hoverMode !== 'none' ? selected : null) ?? selectedFeature ?? selectedSkip ?? selectedExit;
		if (subject != null && !untrack(() => inspectorDismissed)) untrack(() => (sideTab = 'inspect'));
	});
	$effect(() => {
		if (sideTab === 'walks' && !showHaploBox) untrack(() => (sideTab = 'inspect'));
	});

	// Label nodes on screen with their length (e.g. "6 kb"): those at least the
	// slider's length, from 1 bp (everything) through 10 kb, or none.
	// (labels=none arrives as null, so only undefined means "not in the link".)
	let lengthLabelStep = $state(
		LENGTH_LABEL_STEPS.indexOf(untrack(() => (initialView.labels === undefined ? LENGTH_LABEL_DEFAULT : initialView.labels)))
	);
	const lengthLabelMinBp = $derived(LENGTH_LABEL_STEPS[lengthLabelStep] ?? null);
	/** A haplotype's span in the list, short so the name keeps the room: 812 bp,
	 * 20.1 kb, 1.24 Mb. The exact count is in the cell's tooltip. */
	const shortBp = (bp: number) =>
		bp < 1000 ? `${bp} bp` : bp < 1e6 ? `${(bp / 1000).toFixed(bp < 1e5 ? 1 : 0)} kb` : `${(bp / 1e6).toFixed(2)} Mb`;
	const fmtStep = (bp: number | null) =>(bp == null ? 'none' : bp >= 1000 ? `${bp / 1000} kb` : `${bp} bp`);

	// Render the graph on a light theme (for figures/publication) instead of the
	// dark screen one. The export button below writes a PNG of the current view.
	let lightMode = $state(untrack(() => initialView.theme) === 'light');
	let canvasApi = $state<CanvasApi | null>(null);
	// Whether the canvas view has been panned/zoomed off the fitted locus, which
	// brings the reset-view button in the footer forward (and puts `range=` in links).
	let viewMoved = $state(false);

	// What each node's fill encodes. Defaults to walk coverage (the original heatmap),
	// except on a graph with no real walks/paths — there every node's coverage is 0, so
	// the heatmap is a flat uniform colour; fall back to node length, which is always
	// meaningful. The picker lives in the on-graph legend at the foot of the canvas.
	const defaultColorMode: ColorMode = untrack(() => hasTraversals) ? 'coverage' : 'length';
	let colorMode = $state<ColorMode>(untrack(() => initialView.color) ?? defaultColorMode);
	const colorModeInfo = $derived(COLOR_MODES.find((m) => m.mode === colorMode) ?? COLOR_MODES[0]);
	// The graph's fill colour for a node, handed to the MSA colour track so it mirrors
	// the graph exactly. `colorMode`/`lightMode` are read only so this re-derives (and
	// the track redraws) when the "color by" setting or theme changes.
	const msaColorForSeg = $derived.by(() => {
		colorMode;
		lightMode;
		const api = canvasApi;
		const map = fullToShown;
		// MSA ids are full-graph ids: colour each by the node on screen that holds it,
		// and a node that was folded away in the reference tone.
		return api
			? (segId: string) => {
					const shown = map.get(segId);
					return shown ? api.colorForSegment(shown) : legendTheme.backbone;
				}
			: undefined;
	});
	// The legend swatch is drawn from the same ramp the canvas uses, so it tracks the
	// light/dark theme (the picker itself sits on the app's light chrome regardless).
	const legendTheme = $derived(lightMode ? lightTheme : darkTheme);

	// Which fields to surface about a node — in the hover tooltip and in the floating
	// inspector opened by clicking one. Configured from the gear menu inside that
	// inspector. Sequence is off by default since it can be long.
	let showNodeId = $state(true);
	let showLength = $state(true);
	let showCoords = $state(true);
	let showSequence = $state(false);
	// Whether the inspector's field-settings popover (the gear menu) is open.
	let nodeFieldsOpen = $state(false);

	let selected = $state<string | null>(null);

	// The MSA view: a resizable split below the graph showing the reference plus
	// the haplotypes in a window, laid out base by base along the graph's nodes
	// (msa.ts; no alignment is computed). Opened from the node inspector; the
	// selected node is highlighted in it.
	let msaOpen = $state(false);
	let msaHeight = $state(360);
	// The MSA view is base-level, so it always reads the full graph (every walk,
	// every small variant), loaded in the background, while the graph above keeps
	// showing whatever it shows (sites or full). It shows either a fixed
	// stretch of reference (what was in view when it was opened, if that was a few kb
	// or less) or a window that follows the selected node.
	const msaGfa = $derived(discoWalksGfa ?? (inputGfa.reduced ? null : inputGfa));
	/** Stretch of reference on screen, from the canvas (reference-based layouts only). */
	let viewRange = $state<{ contig: string; start: number; end: number } | null>(null);
	/** The window the open MSA view covers. */
	let msaRegion = $state<{ start: number; end: number } | null>(null);
	const viewSpan = $derived(viewRange ? viewRange.end - viewRange.start : Infinity);
	const viewFitsMsa = $derived(viewSpan > 0 && viewSpan <= limits.maxMsaColumns);
	// Opened from the node inspector: the stretch of reference in view when the
	// graph is zoomed in that far (reference-based layouts), otherwise a window
	// centred on the selected node.
	function openMsaFromInspector() {
		pileupOpen = false;
		msaRegion = viewRange && viewFitsMsa ? { start: viewRange.start, end: viewRange.end } : null;
		msaOpen = true;
		if (!msaGfa && discoAvailable && !discoLoading) onRequestDiscoGraph?.();
		trackEvent('widget_interact', {
			widget: 'graph_layout',
			action: 'open_msa',
			source: msaRegion ? 'view' : 'node'
		});
	}

	// ---- A sample over the graph: reads and calls --------------------------------
	// Reads are placed on the graph as drawn (depth along each node, reads across
	// each link), so Simplify on or off both show them; the base-level pileup
	// reads the full graph, like the MSA view.
	let showDepth = $state(untrack(() => initialView.depth) ?? true);
	// The pileup's own settings (its gear menu).
	let pileupSquish = $state(untrack(() => initialView.squish) ?? false);
	let pileupReadColor = $state<'strand' | 'ref'>(untrack(() => initialView.readcolor) ?? 'ref');
	let pileupColumns = $state<'graph' | 'reference'>(untrack(() => initialView.columns) ?? 'graph');
	/** How calls are drawn: as their records state them, or moved onto the graph's alleles. */
	let callDraw = $state<'record' | 'graph'>(untrack(() => initialView.callview) ?? 'graph');
	/** The pileup's haplotype rows picked to compare the reads to (`haps=`). */
	let pileupPicks = $state<string[]>(untrack(() => initialView.haps) ?? []);
	const foldBp = $derived(showingAllNodes ? 0 : Math.max(50, sitesThreshold));
	const readsTrack = $derived(
		sample?.reads
			? buildReadTrack(sample.reads.reads, sample.reads.nodeLengths, gfa, referenceSample, foldBp)
			: null
	);
	// A coverage track draws the depth and link counts with no reads in memory,
	// at any window width; the reads then only feed the pileup.
	const coverageTrack = $derived(
		sample?.coverage
			? buildCoverageTrack(sample.coverage.coverage, sample.coverage.nodeLengths, gfa, referenceSample, foldBp)
			: null
	);
	const readTrack = $derived(
		coverageTrack ? { ...coverageTrack, placed: readsTrack?.placed ?? [] } : readsTrack
	);
	const readsOnDemand = $derived(!!sample && sample.coverageStatus !== 'none' && sample.readsStatus !== 'none');
	$effect(() => {
		if (!readsOnDemand) return;
		// Asked again on every new query (a new graph from the query, not the
		// detailed stretch opened inside it), even of the same stretch: the query
		// dropped the reads the pileup had.
		void inputGfa;
		const region = pileupOpen ? pileupReadsRegion : null;
		untrack(() => onPileupReads?.(region));
	});
	// Original node → its length and bases, from the full graph when loaded, else
	// from the drawn one (a merged segment holds its members' sequence in order).
	const shownPlaces = $derived(buildNodePlaces(gfa));
	function origLen(id: string): number | undefined {
		const full = msaGfa?.segments.get(id);
		if (full) return full.length;
		const p = shownPlaces.get(id);
		if (!p) return undefined;
		const seg = gfa.segments.get(p.seg);
		return seg?.memberLengths?.[p.index] ?? seg?.length;
	}
	function origBase(id: string, orient: '+' | '-', offset: number): string | null {
		const len = origLen(id);
		if (len == null) return null;
		const fwd = orient === '+' ? offset : len - 1 - offset;
		const full = msaGfa?.segments.get(id);
		let b: string | undefined;
		if (full?.seq) b = full.seq[fwd];
		else {
			const p = shownPlaces.get(id);
			b = p ? gfa.segments.get(p.seg)?.seq?.[p.offset + fwd] : undefined;
		}
		if (!b) return null;
		b = b.toUpperCase();
		return orient === '+' ? b : complement(b);
	}

	// gRef coordinates: from the graph's own gRef paths, and from where a nested
	// vg VCF's records put their nodes on the insertions' contigs.
	const grefIndex = $derived.by((): GrefIndex | null => {
		const walks = [...grefWalks, ...(msaGfa?.walks.filter((w) => isGrefSample(w.sample)) ?? [])];
		const anchors = sample?.vcf?.gref?.anchors ?? [];
		if (walks.length === 0 && anchors.length === 0) return null;
		const index = emptyGref();
		addGrefWalks(index, walks, origLen);
		for (const a of anchors) addVcfRecord(index, a, origLen);
		// Records cover only the sites with variation; the invariant nodes between
		// them are found by walking the (full) graph.
		if (anchors.length > 0) fillGrefGaps(index, linkSuccessors((msaGfa ?? gfa).links), origLen);
		for (const s of sample?.vcf?.gref?.segs ?? []) index.segs.set(s.contig, s);
		return index.byNode.size > 0 ? index : null;
	});
	/** gRef span of a drawn segment, shown where it is off the reference. */
	function segGref(segId: string) {
		if (!grefIndex) return null;
		const seg = gfa.segments.get(segId);
		const members = seg?.members ?? [segId];
		const span = grefSpan(grefIndex, members) ?? grefSpanFromSome(members, seg?.memberLengths);
		return span && isAltContig(span.contig) ? span : null;
	}
	/**
	 * gRef span of a drawn node when the index knows only some of the nodes it
	 * holds (the index is built from records, so it has the nodes at varying sites
	 * and what could be filled in between them). The nodes of a merged node follow
	 * one another on every path, so one known node and the lengths place the rest.
	 */
	function grefSpanFromSome(members: readonly string[], lengths?: readonly number[]) {
		if (!grefIndex || members.length < 2) return null;
		const len = (k: number) => lengths?.[k] ?? origLen(members[k]) ?? 0;
		const known: { k: number; contig: string; start: number }[] = [];
		members.forEach((m, k) => {
			const p = grefIndex.byNode.get(m);
			if (p) known.push({ k, contig: p.contig, start: p.start });
		});
		if (known.length === 0 || known.some((p) => p.contig !== known[0].contig)) return null;
		let before = 0;
		for (let k = 0; k < known[0].k; k++) before += len(k);
		let total = 0;
		for (let k = 0; k < members.length; k++) total += len(k);
		// Along the contig, or against it: two known nodes say which.
		const last = known[known.length - 1];
		const backwards = known.length > 1 && last.start < known[0].start;
		const start = backwards ? known[0].start + len(known[0].k) + before - total : known[0].start - before;
		return start >= 0 ? { contig: known[0].contig, start: start + 1, end: start + total } : null;
	}

	// A vg VCF (gRef: `vg call -A`, `vg deconstruct -a`) names each record's graph
	// site, `>start>end` in ID and node walks in AT, so its records are placed on
	// the graph by those, like graph-coordinate calls: on the reference contig as
	// much as on gRef `_alt` contigs inside insertions. Records without graph
	// coordinates (any other caller's VCF) stay in the band along the reference.
	// The reference walk drawn, as runs of reference coordinates, for placing a
	// graph caller's records that have only a CHROM:POS.
	const refRuns = $derived.by(() => {
		const walk = gfa.walks.find((w) => w.sample === referenceSample);
		const runs: { start: number; seg: string; len: number }[] = [];
		if (!walk) return runs;
		let cursor = walk.start;
		for (const st of walk.steps) {
			const len = gfa.segments.get(st.id)?.length ?? 0;
			// The reference runs forward along its own nodes; a reversed step is left out.
			if (st.orient === '+') runs.push({ start: cursor, seg: st.id, len });
			cursor += len;
		}
		return runs;
	});
	function refAt(pos0: number): RefBase | null {
		const runs = refRuns;
		let lo = 0;
		let hi = runs.length - 1;
		while (lo <= hi) {
			const mid = (lo + hi) >> 1;
			const r = runs[mid];
			if (pos0 < r.start) hi = mid - 1;
			else if (pos0 >= r.start + r.len) lo = mid + 1;
			else {
				const seg = gfa.segments.get(r.seg);
				let off = pos0 - r.start;
				const base = seg?.seq?.[off]?.toUpperCase();
				if (!seg || !base) return null;
				if (!seg.members || !seg.memberLengths) return { node: seg.id, offset: off, base };
				for (let i = 0; i < seg.members.length; i++) {
					const len = seg.memberLengths[i] ?? 0;
					if (off < len) return { node: seg.members[i], offset: off, base };
					off -= len;
				}
				return null;
			}
		}
		return null;
	}
	// Several callers' VCFs side by side: which are switched off, and the rest
	// as the pileup's row groups.
	const callSets = $derived(
		(sample?.vcf?.sets ?? []).map((c, index) => ({ index, name: c.name })).filter((c) => !hiddenSets.has(c.index))
	);
	/** gRef contigs as sorted runs of nodes, for placing a record by its position
	 * on an `_alt` contig. */
	const grefRuns = $derived.by(() => {
		const by = new Map<string, { start: number; len: number; node: string; orient: '+' | '-' }[]>();
		for (const [node, p] of grefIndex?.byNode ?? []) {
			let r = by.get(p.contig);
			if (!r) by.set(p.contig, (r = []));
			r.push({ start: p.start, len: p.len, node, orient: p.orient });
		}
		for (const r of by.values()) r.sort((x, y) => x.start - y.start);
		return by;
	});
	function grefAt(contig: string, pos0: number): { node: string; orient: '+' | '-'; offset: number } | null {
		const runs = grefRuns.get(contig);
		if (!runs) return null;
		let lo = 0;
		let hi = runs.length - 1;
		while (lo <= hi) {
			const mid = (lo + hi) >> 1;
			const r = runs[mid];
			if (pos0 < r.start) hi = mid - 1;
			else if (pos0 >= r.start + r.len) lo = mid + 1;
			else return { node: r.node, orient: r.orient, offset: pos0 - r.start };
		}
		return null;
	}
	// Every caller's records are read the same way, by what the record states:
	// 1. node walks (INFO AT) that spell exactly its REF and ALT: on those nodes;
	// 2. a graph place (INFO GRAPH): there;
	// 3. a position on a gRef `_alt` contig: on the node at that position;
	// 4. a CHROM that is a node of the graph: at POS on that node;
	// 5. a position on the reference: on the reference walk (`byPosition`).
	// That is where the pileup draws them. In the graph view, only records of 3
	// and 4 (and a call table's calls, which name nodes) get a dot on the graph:
	// every record whose CHROM is the reference is drawn in its caller's row of
	// the band under the graph.
	/** A CHROM that names a node of the graph (not the reference, not a gRef contig). */
	function nodeContig(contig: string): boolean {
		return contig !== locusWindow?.contig && !isAltContig(contig) && origLen(contig) != null;
	}
	/** Records placed on the graph in the graph view: a gRef `_alt` contig, or a node. */
	const onGraphRecord = (contig: string) => isAltContig(contig) || nodeContig(contig);
	const vcfOnGraph = $derived.by(() => {
		const calls: GraphCall[] = [];
		const keys = new Set<string>();
		for (const v of sample?.vcf?.variants ?? []) {
			if (hiddenSets.has(v.set ?? 0)) continue;
			const alt = isAltContig(v.contig);
			let c = v.graph ? vcfGraphCall(v, origBase, origLen) : null;
			if (!c && v.at) c = vcfExactCall(v, origBase, alt ? undefined : refAt);
			if (!c && alt) {
				const s = grefAt(v.contig, v.pos - 1);
				const e = grefAt(v.contig, v.pos - 1 + v.ref.length);
				if (s && e) {
					c = vcfExactCall({ ...v, at: { start: s, end: e } }, origBase);
					const nest = v.graph?.nest;
					if (c?.vcf && nest) {
						c.vcf.ch = nest.ch;
						c.vcf.anchor = nest.rc && nest.rs != null && nest.rd != null ? { contig: nest.rc, start: nest.rs, end: nest.rd } : c.vcf.anchor;
					}
				}
			}
			const onNode = !alt && !c && nodeContig(v.contig);
			if (onNode) {
				const len = origLen(v.contig) ?? 0;
				if (v.pos >= 1 && v.pos - 1 + v.ref.length <= len)
					c = vcfExactCall(
						{
							...v,
							at: {
								start: { node: v.contig, orient: '+', offset: v.pos - 1 },
								end: { node: v.contig, orient: '+', offset: v.pos - 1 + v.ref.length - 1 }
							}
						},
						origBase
					);
			}
			if (!c && !alt && !onNode) c = vcfPositionCall(v, refAt);
			if (!c) continue;
			if (v.set != null) c.set = v.set;
			calls.push(c);
			keys.add(v.key);
		}
		return { calls, keys };
	});
	/** The call sets with dots on the graph, in order: each has a lane of its own. */
	const graphSets = $derived(
		callSets.filter((s) => vcfOnGraph.calls.some((c) => (c.set ?? 0) === s.index && !!c.vcf && onGraphRecord(c.vcf.contig)))
	);
	const vcfGraphCalls = $derived(vcfOnGraph.calls);
	const siteCalls = $derived(
		sample?.calls || vcfGraphCalls.length > 0
			? placeCalls([...(sample?.calls ?? []), ...vcfGraphCalls], gfa, msaGfa, referenceSample)
			: []
	);
	// A link can point at one variant (`call=contig:position`): the records there,
	// from whichever callers have one, are marked with an arrow in both views, and
	// the first is selected so the pileup goes to it.
	const sameContig = (a: string, b: string) => a.replace(/^chr/i, '') === b.replace(/^chr/i, '');
	const pointedCalls = $derived.by(() => {
		const t = initialView.call;
		const keys = new Set<string>();
		if (!t) return keys;
		for (const c of siteCalls) {
			const v = c.call.vcf;
			if (v && v.pos === t.pos && sameContig(v.contig, t.contig)) keys.add(c.call.key);
		}
		return keys;
	});
	let pointApplied = false;
	$effect(() => {
		const first = [...pointedCalls][0];
		if (!first || pointApplied) return;
		pointApplied = true;
		untrack(() => {
			selectedCallKey = first;
			selected = null;
			inspectorDismissed = false;
		});
	});
	const canvasCalls = $derived.by((): CanvasCall[] =>
		siteCalls
			.filter((c) => !c.call.vcf || onGraphRecord(c.call.vcf.contig))
			.map((c) => ({
				key: c.call.key,
				seg: c.seg,
				// At the record's position on its node.
				frac: (c.segOffset + 0.5) / Math.max(1, gfa.segments.get(c.seg)?.length ?? 1),
				// A site wider than an SNV with its two flanking bases is drawn at its length.
				end:
					c.endSeg && c.refSeq.length > 3
						? { seg: c.endSeg, frac: (c.endSegOffset + 0.5) / Math.max(1, gfa.segments.get(c.endSeg)?.length ?? 1) }
						: undefined,
				hom: c.hom,
				label: callSets.length > 1 ? `${callSets.find((s) => s.index === (c.call.set ?? 0))?.name ?? ''}: ${c.label}` : c.label,
				lane: callSets.length > 1 ? Math.max(0, graphSets.findIndex((s) => s.index === (c.call.set ?? 0))) : undefined,
				tint: c.call.vcf ? callSetColor(c.call.set ?? 0) : undefined
			}))
	);
	// Calls from an ordinary VCF: in reference coordinates, drawn in a band along the
	// reference rather than on the graph's nodes.
	// A gRef VCF whose records all went on the graph needs no band.
	// So is a whole call set whose records have reference positions only (a linear
	// caller's VCF beside graph callers'): the caller said nothing about nodes, so
	// in the graph view its calls stay off them, in the band. The pileup still
	// gives it a row, drawn outlined.
	const refVariants = $derived.by(() => {
		if (!sample?.vcf) return null;
		return (sample.vcf.variants ?? []).filter((v) => !hiddenSets.has(v.set ?? 0) && !onGraphRecord(v.contig));
	});
	/** Call sets (by index) with records on the reference: drawn in the band under the graph. */
	const refOnlySets = $derived(
		new Set((refVariants ?? []).map((v) => v.set ?? 0))
	);
	// For agents and tests: how the calls are drawn here (window.graphoscope.calls).
	$effect(() => {
		const onGraph = canvasCalls.length;
		const inBand = refVariants?.length ?? 0;
		setAgentCalls(onGraph || inBand ? { onGraph, inBand } : null);
	});
	/** The band's rows: one per caller with records on the reference, in the call sets' order. */
	const refVariantRows = $derived(
		callSets.length > 1
			? callSets
					.filter((s) => !hiddenSets.has(s.index))
					.map((s) => ({ set: s.index, label: s.name, color: callSetColor(s.index) }))
			: [{ set: null as number | null, label: sample?.vcf?.sample ? `VCF · ${sample.vcf.sample}` : 'VCF', color: null as string | null }]
	);
	let selectedVariantKey = $state<string | null>(null);
	const selectedVariant = $derived(
		selectedVariantKey ? (refVariants?.find((v) => v.key === selectedVariantKey) ?? null) : null
	);
	/** The reference stretch a selected VCF variant changes. */
	const selectedVariantSpan = $derived(
		selectedVariant
			? {
					start: Math.min(...selectedVariant.alleles.map((a) => a.start)),
					end: Math.max(...selectedVariant.alleles.map((a) => a.end))
				}
			: null
	);
	function focusVariant(key: string, zoom: boolean) {
		selectedVariantKey = key;
		selectedCallKey = null;
		selected = null;
		inspectorDismissed = false;
		const span = refVariants?.find((v) => v.key === key);
		if (zoom && span && locusWindow) {
			const s = Math.min(...span.alleles.map((a) => a.start));
			const e = Math.max(...span.alleles.map((a) => a.end));
			canvasApi?.zoomToRange({ contig: locusWindow.contig, start: s - 400, end: e + 400 });
		}
	}
	let selectedCallKey = $state<string | null>(null);
	const selectedCall = $derived(
		selectedCallKey ? (siteCalls.find((c) => c.call.key === selectedCallKey) ?? null) : null
	);
	// Calls are compared with the pangenome's haplotypes, which need the full graph.
	$effect(() => {
		if (selectedCall && !msaGfa && discoAvailable && !discoLoading) untrack(() => onRequestDiscoGraph?.());
	});

	// The pileup shares the split under the graph with the MSA view. It follows the
	// graph: the stretch of reference in view when that is a few kb or less,
	// otherwise a window around the selected call or node, otherwise the stretch
	// the query asked for (the graph shows more when the window was widened to
	// whole variant sites).
	let pileupOpen = $state(false);
	let pileupSettled = $state(true);
	let pileupRegion = $state<{ start: number; end: number } | null>(null);
	/** The stretch reads are asked for: `pileupRegion`, or with a node selected
	 * and no region, the stretch the pileup itself lays out around that node. */
	let pileupReadsRegion = $state<{ start: number; end: number } | null>(null);
	let pileupNodeWindow = $state<{ seg: string; start: number; end: number } | null>(null);
	/** Why the pileup shows less than the stretch it was pointed at, if it does. */
	let pileupNote = $state('');
	let pileupTimer: ReturnType<typeof setTimeout> | null = null;
	// Where the pileup is: a stretch of reference, or a window around a node. It
	// is set when the pileup opens and moves only when asked to: by a click on a
	// node or a call that is not on screen in the pileup, by "Show reads", by the
	// pileup's own "Graph view" button, or by a new locus. Panning or zooming
	// the graph leaves it where it is.
	type PileAnchor = { kind: 'range'; start: number; end: number } | { kind: 'node'; seg: string };
	let pileupAnchor = $state<PileAnchor | null>(null);
	/** A node or a call the pileup is asked to bring on screen. */
	let pileFocus = $state<{ segIds?: string[]; callKey?: string; nonce: number } | null>(null);
	let pileNonce = 0;
	/** What the pileup has on screen, and in its window off screen. */
	let pileVisible = $state.raw<{
		segs: Set<string>;
		calls: Set<string>;
		windowSegs: Set<string>;
		windowCalls: Set<string>;
	} | null>(null);
	// The node and the call under the pointer in the pileup, and the call under
	// the pointer in the graph: each is marked in the other view.
	let pileHoverSeg = $state<string | null>(null);
	let pileHoverCall = $state<string | null>(null);
	let graphHoverCall = $state<string | null>(null);
	const fullIdsOf = (shown: string) => gfa.segments.get(shown)?.members ?? [shown];
	const pileHoverShown = $derived.by(() => {
		if (!pileHoverSeg) return null;
		const shown = gfa.segments.has(pileHoverSeg) ? pileHoverSeg : fullToShown.get(pileHoverSeg);
		return shown ? new Set([shown]) : null;
	});
	/** The node under the pointer on the pileup's node track, by its own id. */
	let pileHoverExact = $state<string | null>(null);
	/** The one node hovered in the pileup, where the graph view draws it as itself. */
	const pileHoverOne = $derived(pileHoverExact && gfa.segments.has(pileHoverExact) ? new Set([pileHoverExact]) : null);
	const pileGroupOf = $derived.by(() => {
		const m = fullToShown;
		return (id: string) => m.get(id) ?? null;
	});
	const rangeAnchor = (start: number, end: number): PileAnchor => ({ kind: 'range', start, end });
	const callAnchor = (c: { refStart: number | null; refEnd: number | null; call: { startNode: string } }): PileAnchor =>
		c.refStart != null
			? rangeAnchor(c.refStart - 200, (c.refEnd ?? c.refStart + 1) + 200)
			: { kind: 'node', seg: c.call.startNode };
	/** Where the pileup opens, from what is in view and selected now. */
	function pileupAnchorNow(): PileAnchor | null {
		// Until the graph view is zoomed or panned, the stretch asked for: the graph
		// shows more than that (its context, and whole variant sites), and which of
		// the two was known first when the page loaded must not decide.
		const asked =
			askedRange && askedRange.end - askedRange.start <= limits.maxMsaColumns
				? rangeAnchor(askedRange.start, askedRange.end)
				: null;
		// A call the link points at: the pileup opens on it.
		if (selectedCall && pointedCalls.has(selectedCall.call.key)) return callAnchor(selectedCall);
		if (asked && !viewMoved && !selectedCall && !selectedVariantSpan && !msaSelected) return asked;
		if (viewRange && viewFitsMsa) return rangeAnchor(viewRange.start, viewRange.end);
		if (selectedCall) return callAnchor(selectedCall);
		if (selectedVariantSpan) return rangeAnchor(selectedVariantSpan.start - 200, selectedVariantSpan.end + 200);
		if (msaSelected) return { kind: 'node', seg: msaSelected };
		if (askedRange && askedRange.end - askedRange.start <= limits.maxMsaColumns)
			return rangeAnchor(askedRange.start, askedRange.end);
		return null;
	}
	/** The selection changed: move the pileup only when what was picked is not on
	 * screen there. In its window but off screen, it is panned to. */
	function pileupGoTo() {
		const vis = pileVisible;
		if (selectedCall) {
			const key = selectedCall.call.key;
			if (vis?.calls.has(key)) return;
			pileFocus = { callKey: key, nonce: ++pileNonce };
			if (!vis?.windowCalls.has(key)) pileupAnchor = callAnchor(selectedCall);
		} else if (selectedVariantSpan) {
			const { start, end } = selectedVariantSpan;
			if (!pileupRegion || start < pileupRegion.start || end > pileupRegion.end)
				pileupAnchor = rangeAnchor(start - 200, end + 200);
		} else if (selected) {
			const ids = fullIdsOf(selected);
			if (ids.some((id) => vis?.segs.has(id))) return;
			pileFocus = { segIds: [...ids], nonce: ++pileNonce };
			if (!ids.some((id) => vis?.windowSegs.has(id)) && msaSelected) pileupAnchor = { kind: 'node', seg: msaSelected };
		}
	}
	let lastPileSel = '';
	$effect(() => {
		const sig = `${selectedCallKey}|${selected}|${selectedVariantKey}`;
		untrack(() => {
			if (sig === lastPileSel) return;
			lastPileSel = sig;
			if (pileupOpen) pileupGoTo();
		});
	});
	// A new locus: the pileup goes with it.
	let lastAsked = '';
	$effect(() => {
		const sig = askedRange ? `${askedRange.start}-${askedRange.end}` : '';
		untrack(() => {
			if (sig === lastAsked) return;
			const first = lastAsked === '';
			lastAsked = sig;
			if (!pileupOpen || first) return;
			pileFocus = null;
			pileupAnchor =
				askedRange && askedRange.end - askedRange.start <= limits.maxMsaColumns
					? rangeAnchor(askedRange.start, askedRange.end)
					: null;
		});
	});
	/** Move the pileup to what the graph shows (the middle of it, when that is too wide). */
	function pileupMatchGraph() {
		if (!viewRange) return;
		const mid = (viewRange.start + viewRange.end) / 2;
		const half = Math.min(viewRange.end - viewRange.start, limits.maxMsaColumns) / 2;
		pileFocus = null;
		pileupAnchor = rangeAnchor(Math.round(mid - half), Math.round(mid + half));
	}
	/** A new stretch is about to be given to the pileup: the page is not done. */
	let pileupPending = $state(false);
	/** Reads the pileup is given at most. Past this the stretch is narrowed: at the
	 * 25,000× of a mitochondrial genome, 2 kb is 700,000 reads and 20 MB. */
	const PILEUP_MAX_READS = 30_000;
	const PILEUP_READ_BP = 150;
	$effect(() => {
		if (!pileupOpen) return;
		const anchor = pileupAnchor;
		if (!anchor) {
			// Opened before there was anything to open on: take the first there is.
			const now = pileupAnchorNow();
			if (now) pileupAnchor = now;
			return;
		}
		// The depth decides how wide a stretch can be loaded: wait for it, or a
		// 25,000× stretch is asked for in full before anything says to narrow it.
		if (sample?.coverageStatus === 'loading') return;
		const node =
			anchor.kind === 'node' && pileupNodeWindow && pileupNodeWindow.seg === anchor.seg ? pileupNodeWindow : null;
		let next =
			anchor.kind === 'range'
				? { start: anchor.start, end: anchor.end }
				: node
					? { start: node.start, end: node.end }
					: null;
		const onNode = anchor.kind === 'node';
		let note = '';
		const depth = coverageTrack?.baseline ?? 0;
		if (next && depth > 0) {
			// A read reaches the stretch from a read length before it, too.
			const maxSpan = Math.max(50, Math.round((PILEUP_MAX_READS * PILEUP_READ_BP) / depth) - PILEUP_READ_BP);
			if (next.end - next.start > maxSpan) {
				const mid = (next.start + next.end) / 2;
				next = { start: Math.round(mid - maxSpan / 2), end: Math.round(mid + maxSpan / 2) };
				note = `middle ${maxSpan.toLocaleString()} bp only, for the ${Math.round(depth).toLocaleString()}× depth`;
			}
		}
		// Panning the graph reports a new range every frame; settle before rebuilding.
		if (pileupTimer) clearTimeout(pileupTimer);
		pileupPending = true;
		pileupTimer = setTimeout(() => {
			pileupTimer = null;
			// Around a node the pileup lays itself out (and scrolls to the node); it is
			// given a stretch only when that had to be narrowed.
			const shown = onNode && !note ? null : next;
			if (shown?.start !== pileupRegion?.start || shown?.end !== pileupRegion?.end) pileupRegion = shown;
			if (next?.start !== pileupReadsRegion?.start || next?.end !== pileupReadsRegion?.end) pileupReadsRegion = next;
			pileupNote = note;
			pileupPending = false;
		}, 180);
	});
	function openPileup(at?: PileAnchor) {
		msaOpen = false;
		msaRegion = null;
		pileupOpen = true;
		pileupAnchor = at ?? pileupAnchorNow();
		pileFocus = selectedCall
			? { callKey: selectedCall.call.key, nonce: ++pileNonce }
			: selected && !(viewRange && viewFitsMsa)
				? { segIds: [...fullIdsOf(selected)], nonce: ++pileNonce }
				: null;
		// Reads need more rows than the alignment view's haplotypes: about two thirds
		// of the window, the graph keeping the rest.
		msaHeight = Math.max(msaHeight, Math.min(Math.round(window.innerHeight * 0.64), window.innerHeight - 260));
		if (!msaGfa && discoAvailable && !discoLoading) onRequestDiscoGraph?.();
	}
	/** Select a call, bring it into view and show its reads. */
	function focusCall(key: string, zoom: boolean) {
		selectedCallKey = key;
		selectedVariantKey = null;
		selected = null;
		inspectorDismissed = false;
		const c = siteCalls.find((x) => x.call.key === key);
		if (zoom && c?.refStart != null && locusWindow) {
			const pad = 400;
			canvasApi?.zoomToRange({ contig: locusWindow.contig, start: c.refStart - pad, end: (c.refEnd ?? c.refStart) + pad });
		} else if (zoom && c?.call.vcf?.anchor && locusWindow) {
			// Inside an insertion: bring the place it opens off the reference into view
			// (VCF RS/RD are 1-based).
			const { start, end } = c.call.vcf.anchor;
			canvasApi?.zoomToRange({ contig: locusWindow.contig, start: start - 1 - 400, end: end + 400 });
		}
	}
	// A read clicked in the pileup, traced on the graph through the nodes it follows.
	let tracedRead = $state<PlacedRead | null>(null);
	const tracedReadPath = $derived.by((): { path: DiscoStep[]; color: string }[] => {
		if (!tracedRead) return [];
		const path = projectWalkOnto(tracedRead.aln.steps, origToDisplayed);
		return path ? [{ path, color: '#facc15' }] : [];
	});
	/** Reads on the selected node, for the inspector. */
	const selectedDepth = $derived(selected && readTrack ? (readTrack.depth.get(selected) ?? null) : null);

	// Full-graph node id → the node on screen that stands for it (itself, or the
	// folded / unchopped node that absorbed it). Nodes dropped from view are absent.
	const fullToShown = $derived.by(() => {
		const m = new Map<string, string>();
		for (const seg of gfa.segments.values()) {
			m.set(seg.id, seg.id);
			if (seg.members) for (const orig of seg.members) m.set(orig, seg.id);
		}
		return m;
	});
	// The selection in full-graph terms, for the MSA view's highlight.
	const msaSelected = $derived.by(() => {
		if (!selected || !msaGfa) return null;
		if (msaGfa.segments.has(selected)) return selected;
		const members = gfa.segments.get(selected)?.members;
		return members && members.length ? members[Math.floor(members.length / 2)] : null;
	});
	// The MSA names its nodes (R1/A1/…) in full-graph ids; label the node on screen
	// that holds them. A folded node holding several gets the range, e.g. "R3–R7".
	let msaNamesFull = $state<Map<string, string> | null>(null);
	const msaNamesShown = $derived.by(() => {
		if (!msaNamesFull) return null;
		const first = new Map<string, string>();
		const last = new Map<string, string>();
		for (const [id, name] of msaNamesFull) {
			const shown = fullToShown.get(id);
			if (!shown) continue;
			if (!first.has(shown)) first.set(shown, name);
			last.set(shown, name);
		}
		const out = new Map<string, string>();
		for (const [shown, a] of first) {
			const b = last.get(shown)!;
			out.set(shown, a === b ? a : `${a}–${b}`);
		}
		return out;
	});
	// Short local names (R1/A1/…) the MSA assigns to the nodes in its window, so the
	// graph can label the same nodes; null when simplified names are off/closed.
	const msaNames = $derived(msaNamesShown);
	// A node clicked in the MSA gets flashed in the graph so the user can spot it.
	// `flashNonce` bumps on every click so re-clicking the same node re-triggers.
	let flashSegment = $state<string | null>(null);
	let flashNonce = $state(0);
	function flashGraphNode(fullId: string) {
		const shown = fullToShown.get(fullId);
		if (!shown) return; // folded away: nothing on screen to flash
		flashSegment = shown;
		flashNonce++;
	}
	// Walks the user clicked in the MSA rows: each is traced (disco-style) in the graph
	// in its own colour, and that colour is echoed back onto the MSA row label. Cleared
	// on a new graph (its walk keys won't carry over).
	let msaWalkKeys = $state<string[]>([]);
	function toggleMsaWalk(key: string) {
		msaWalkKeys = msaWalkKeys.includes(key)
			? msaWalkKeys.filter((k) => k !== key)
			: [...msaWalkKeys, key];
	}
	/** Find a walk by its `sample#hap#seq` key in the walk-bearing graph (the MSA rows
	 * use the same key format). Falls back to the displayed graph. */
	function findWalkByKey(key: string): { steps: { id: string; orient: '+' | '-' }[] } | null {
		const src = walksGfa ?? gfa;
		for (const w of src.walks) {
			if (w.kind === 'synthetic') continue;
			if (`${w.sample}#${w.hapIndex}#${w.seqId}` === key) return w;
		}
		return null;
	}
	const msaWalkColor = (key: string) => colorForSeed(Math.max(0, msaWalkKeys.indexOf(key)));
	// The traces the MSA-clicked walks add to the graph overlay.
	const msaWalkPaths = $derived.by((): { path: DiscoStep[]; color: string }[] => {
		const out: { path: DiscoStep[]; color: string }[] = [];
		for (const key of msaWalkKeys) {
			const w = findWalkByKey(key);
			const p = w ? projectWalk(w.steps) : null;
			if (p) out.push({ path: p, color: msaWalkColor(key) });
		}
		return out;
	});
	// Walk key → highlight colour for every walk currently spotlit in the graph, so the
	// MSA can echo the colour on the matching row. Covers MSA-clicked walks plus any
	// haplotype-panel pins/hover that happen to be lit.
	const msaRowHighlights = $derived.by((): Map<string, string> => {
		const m = new Map<string, string>();
		for (const key of msaWalkKeys) m.set(key, msaWalkColor(key));
		for (const w of pinnedWalks) m.set(w.key, colorForKey(w.key));
		if (hoverWalk) m.set(hoverWalk.key, colorForKey(hoverWalk.key));
		return m;
	});
	function startMsaResize(e: PointerEvent) {
		e.preventDefault();
		const startY = e.clientY;
		const startH = msaHeight;
		const onMove = (ev: PointerEvent) => {
			// Drag up grows the panel; clamp so neither the graph nor the panel vanish.
			msaHeight = Math.max(160, Math.min(Math.max(720, window.innerHeight - 220), startH + (startY - ev.clientY)));
		};
		const onUp = () => {
			window.removeEventListener('pointermove', onMove);
			window.removeEventListener('pointerup', onUp);
		};
		window.addEventListener('pointermove', onMove);
		window.addEventListener('pointerup', onUp);
	}

	// The node the highlighting is keyed to: the one under the pointer while hovering,
	// otherwise the clicked (selected) one. So a click *freezes* the highlight — you
	// can move off the node and pan/zoom around with the bubble or its walks still lit,
	// exploring what's connected — and hovering another node previews it live. The skip
	// equivalent works the same way (hoveredSkip ?? selectedSkip's key).
	const activeNode = $derived(hoveredNode ?? selected);
	// The skip whose arc is spotlit in the graph. Only in bubble mode, where the whole
	// bubble reads as one lit unit against a dimmed graph; in walk mode a skip instead
	// traces its walks (below), so we don't dim there.
	const activeSkipKey = $derived(
		hoverMode === 'bubble' ? (hoveredSkip ?? selectedSkip?.key ?? null) : null
	);
	// The inspector's × just hides the box; it doesn't clear the selection, so the
	// frozen bubble/walk highlight stays lit (the box was covering the view). Any new
	// selection re-opens it; clicking empty graph clears the selection entirely.
	let inspectorDismissed = $state(false);

	// A clicked gene/exon in the track below the graph, shown in the same floating
	// inspector as a node. The click callbacks below are mutually exclusive:
	// GraphCanvas emits them all on every click, so selecting one clears the rest.
	interface SelectedFeature {
		symbol: string;
		name: string;
		exonNum: number;
		nExons: number;
		contig: string;
		start: number;
		end: number;
	}
	let selectedFeature = $state<SelectedFeature | null>(null);

	// A clicked off-locus exit cue (a dashed strand leaving the subgraph), shown in
	// the same inspector.
	interface SelectedExit {
		segId: string;
	}
	let selectedExit = $state<SelectedExit | null>(null);

	$effect(() => {
		inputGfa;
		// The body reads and writes lots of other state; untrack keeps the graph swap
		// the only trigger.
		untrack(() => {
			selected = null;
			// A new graph is a new locus or a different simplification the parent swapped
			// in; close the MSA view rather than leave it on a window that moved.
			msaOpen = false;
			msaRegion = null;
			inspectorDismissed = false;
			selectedFeature = null;
			selectedExit = null;
			// A new graph clears any pinned haplotype traces (its walk keys won't exist).
			pinnedKeys = [];
			// …and any walks spotlit from the MSA (same reason).
			msaWalkKeys = [];
			straightenKey = null;
			// …and any node-restricted haplotype filter (node ids won't carry over).
			nodeFilter = null;
			// A new graph gets a fresh automatic bendy/rough decision (see effectiveBendy)
			// and drops any per-graph layout overrides back to the mode's defaults.
			bendyOverride = null;
			// …and a fresh chance to surface the slow-layout tip for the new graph.
			slowTipDismissed = false;
			// Hover highlighting doesn't carry across graphs (node ids won't match), and the
			// walk-graph load is per-graph.
			hoveredNode = null;
			hoveredSkip = null;
			selectedSkip = null;
			walkLoadRequested = false;
		});
	});

	// Walks that start or end exactly at the selected node — the tell for a
	// haplotype fragment/artifact: a walk that dead-ends inside the graph rather
	// than reaching the subgraph boundary or the far side of a bubble. A walk's
	// `start`/`end` fields are the W-line's own SeqStart/SeqEnd, i.e. its length
	// within this record (0 for anonymous haplotypes), so `end - start` is the
	// walk's real bp span — the same number you'd find by hand in the raw GFA.
	interface WalkEndpoint {
		label: string;
		length: number;
		role: 'start' | 'end' | 'both';
	}
	function walkEndpointsAt(nodeId: string): WalkEndpoint[] {
		// In reduced mode the individual walks are aggregated away, so we can't
		// name them — but the reducer counts how many begin and end at each node
		// (`WS`/`WE` tags), which is the part that actually flags an artifact.
		if (gfa.reduced) return [];
		const out: WalkEndpoint[] = [];
		for (const w of gfa.walks) {
			if (w.kind === 'synthetic') continue; // the computed backbone isn't a real walk
			if (w.steps.length === 0) continue;
			const startsHere = w.steps[0].id === nodeId;
			const endsHere = w.steps[w.steps.length - 1].id === nodeId;
			if (!startsHere && !endsHere) continue;
			const label = w.sample === 'unknown' ? `hap ${w.hapIndex}` : `${w.sample}#${w.hapIndex}`;
			const length = w.end - w.start;
			out.push({ label, length, role: startsHere && endsHere ? 'both' : startsHere ? 'start' : 'end' });
		}
		return out;
	}
	// The reference walk's first and last nodes sit on the edge of the queried
	// locus, where every walk is clipped by the window — expected, not an exit —
	// so they get no endpoints section.
	const locusEdgeNodes = $derived.by(() => {
		const edges = new Set<string>();
		for (const w of gfa.walks) {
			if (w.sample !== referenceSample || w.steps.length === 0) continue;
			edges.add(w.steps[0].id);
			edges.add(w.steps[w.steps.length - 1].id);
		}
		return edges;
	});
	const endpoints = $derived(selected && !locusEdgeNodes.has(selected) ? walkEndpointsAt(selected) : []);
	// Reduced mode: counts from the `WS`/`WE` tags on the selected segment.
	const endpointCounts = $derived.by(() => {
		if (!gfa.reduced || !selected || locusEdgeNodes.has(selected)) return null;
		const seg = gfa.segments.get(selected);
		const s = seg?.walkStarts ?? 0;
		const e = seg?.walkEnds ?? 0;
		return s === 0 && e === 0 ? null : { starts: s, ends: e };
	});
	// The endpoints panel (walks starting/ending here) carries its own "Increase
	// context & re-query" button plus the fuller explanation, so when it's showing
	// the bubble/walk exit notes above it drop their duplicate button and keep just
	// the note text.
	const hasEndpointSection = $derived(!!endpointCounts || endpoints.length > 0);

	const adapted = $derived(gfaToGraph(gfa, { referenceSample }));

	// --- disco-walks 🪩 -----------------------------------------------------------
	// Cycle a spotlight through every walk, one per tick, tracing each through the
	// graph that's on screen. Walks live only in the unsimplified graph (the reduced
	// one aggregates them into coverage tags), so we take them from `discoWalksGfa`
	// and map each walk's original node ids onto the displayed segment that stands
	// for them — the unchop-merged u-chain (via the `members` tag), or nothing for a
	// popped small variant (a gap in the trace). On the full graph that mapping is
	// the identity and the trace is exact; on the simplified graph it's a partial
	// but still recognisable path (missing whatever got collapsed away).
	const DISCO_INTERVAL_MS = 100;

	// Where the walks come from: the unsimplified graph if we've loaded it, else the
	// displayed graph when it already carries walks (i.e. it isn't the reduced one).
	const walksGfa = $derived(discoWalksGfa ?? (gfa.reduced ? null : gfa));

	interface DiscoWalk {
		steps: { id: string; orient: '+' | '-' }[];
	}
	const discoWalks = $derived.by((): DiscoWalk[] => {
		const src = walksGfa;
		if (!src) return [];
		const out: DiscoWalk[] = [];
		// Collapse walks that trace the same segments. At a repetitive/hypervariable
		// locus (e.g. HLA-A) gbz-base fragments haplotypes into many identical short
		// walk records; left in, the cycle spends seconds re-highlighting the same
		// handful of nodes, which reads as one node "blinking" forever. Direction
		// doesn't change the drawn line, so normalise a walk and its reverse to one
		// key and keep only the first walk with each distinct trace.
		const seen = new Set<string>();
		for (const w of src.walks) {
			if (w.kind === 'synthetic') continue; // the computed backbone isn't a real walk
			if (w.steps.length < 2) continue; // a single node isn't a path to trace
			// When a node filter is active (set from the node inspector), disco cycles
			// only the walks that actually pass through that node.
			if (nodeFilter && !walkThroughNode(w.steps, nodeFilter)) continue;
			const ids = w.steps.map((s) => s.id);
			const fwd = ids.join('>');
			let rev = '';
			for (let i = ids.length - 1; i >= 0; i--) rev += (rev ? '>' : '') + ids[i];
			const key = fwd < rev ? fwd : rev;
			if (seen.has(key)) continue;
			seen.add(key);
			out.push({ steps: w.steps });
		}
		return out;
	});

	// Whether a walk's steps pass through a given displayed node. Steps are mapped
	// through origToDisplayed so a click on a merged u-chain still matches the
	// original nodes it swallowed (identity on the full /gfa graph).
	function walkThroughNode(steps: { id: string; orient: '+' | '-' }[], nodeId: string): boolean {
		for (const s of steps) if (origToDisplayed.get(s.id) === nodeId) return true;
		return false;
	}

	// Map every original node id to the displayed segment that represents it — the
	// segment itself, or the unchop-merged u-chain that swallowed it (`members`).
	// Popped small variants aren't in the map. On the full graph this is 1:1.
	const origToDisplayed = $derived(buildOrigToDisplayed(gfa));

	const canDiscoNow = $derived(discoWalks.length > 0);

	// --- named haplotypes (the /gfa page) ---------------------------------------
	// The graph's walks with their real names kept, so a user can pick one and trace
	// just that haplotype. Unlike `discoWalks` (deduped by trace, anonymous), this
	// keeps every distinct named W-line so haplotypes sharing a path still each
	// appear. Only built when `showHaplotypes` is on.
	interface NamedWalk {
		key: string;
		sample: string;
		hapIndex: number;
		seqId: string;
		/** What the row shows: the real sample name, or "Walk N" for the anonymised
		 * `unknown` walks a gbz-base subgraph extract produces (the hosted locus
		 * browser), where every walk is `unknown` and only an ordinal tells them apart.
		 * "Walk", not "Haplotype", because several of these walks can belong to the
		 * same haplotype (one haplotype fragmented across W-lines). */
		label: string;
		span: number;
		steps: { id: string; orient: '+' | '-' }[];
	}
	const namedWalks = $derived.by((): NamedWalk[] => {
		if (!showHaplotypes) return [];
		const src = walksGfa;
		if (!src) return [];
		const out: NamedWalk[] = [];
		const seen = new Set<string>();
		let anonCount = 0;
		for (const w of src.walks) {
			if (w.kind === 'synthetic') continue; // the computed backbone isn't a real walk
			if (w.steps.length < 2) continue;
			const key = `${w.sample}#${w.hapIndex}#${w.seqId}`;
			if (seen.has(key)) continue;
			seen.add(key);
			const anon = w.sample === 'unknown';
			if (anon) anonCount++;
			out.push({
				key,
				sample: w.sample,
				hapIndex: w.hapIndex,
				seqId: w.seqId,
				label: anon ? `Walk ${anonCount}` : w.sample,
				span: w.end - w.start,
				steps: w.steps
			});
		}
		return out;
	});
	// Haplotypes the user has pinned by clicking rows: each is traced at once, in its
	// own colour, so several can be compared side by side. Cleared on a new graph and
	// when cycling disco starts.
	let pinnedKeys = $state<string[]>([]);
	// The one haplotype the layout straightens into a horizontal track above the
	// reference (see the straightenPath layout option). Distinct from `pinnedKeys`
	// (a colour-only comparison set): straighten reshapes the layout, so only one
	// walk can hold it. Cleared on a new graph and when its key drops out of the list.
	let straightenKey = $state<string | null>(null);
	let haploFilter = $state('');
	// A displayed node id the haplotype list is restricted to, set from the node
	// inspector's "haplotypes through this node" button. Independent of `selected`,
	// so it survives closing the inspector; cleared from the panel or on a new graph.
	let nodeFilter = $state<string | null>(null);
	// The named walks passing through the filter node (all of them when no filter).
	const throughNodeWalks = $derived.by(() =>
		nodeFilter ? namedWalks.filter((w) => walkThroughNode(w.steps, nodeFilter!)) : namedWalks
	);
	const filteredNamedWalks = $derived.by(() => {
		const base = throughNodeWalks;
		const q = haploFilter.trim().toLowerCase();
		if (!q) return base;
		return base.filter((w) => `${w.sample} ${w.seqId} hap ${w.hapIndex}`.toLowerCase().includes(q));
	});
	/**
	 * The list's rows: walks that take the same path through this graph (the same
	 * nodes, either way along) are one distinct haplotype, with its count, as in
	 * the pileup. Most common first. A row traces and pins its first walk.
	 */
	const walkGroups = $derived.by(() => {
		const bySig = new Map<string, NamedWalk[]>();
		for (const w of filteredNamedWalks) {
			const fwd = w.steps.map((q) => `${q.orient}${q.id}`).join(' ');
			const rev = [...w.steps].reverse().map((q) => `${q.orient === '+' ? '-' : '+'}${q.id}`).join(' ');
			const sig = fwd < rev ? fwd : rev;
			const g = bySig.get(sig);
			if (g) g.push(w);
			else bySig.set(sig, [w]);
		}
		return [...bySig.values()]
			.map((members) => ({ rep: members[0], members }))
			.sort((a, b) => b.members.length - a.members.length);
	});
	// Count of named walks through the currently-selected node — drives the label on
	// the inspector button (only computed while a node is selected and the list is on).
	const selectedThroughCount = $derived(
		showHaplotypes && selected ? namedWalks.filter((w) => walkThroughNode(w.steps, selected!)).length : 0
	);
	const pinnedWalks = $derived(
		pinnedKeys
			.map((k) => namedWalks.find((w) => w.key === k))
			.filter((w): w is NamedWalk => w != null)
	);
	// Transient hover preview: pointing at a haplotype row traces it without pinning,
	// so you can skim the list and see each path light up. Takes visual precedence
	// over pins/cycle while the pointer is on the row; clears on leave.
	let hoverKey = $state<string | null>(null);
	const hoverWalk = $derived(hoverKey ? (namedWalks.find((w) => w.key === hoverKey) ?? null) : null);

	// A stable colour per haplotype, keyed to its position in the list so a given
	// haplotype keeps its colour whether hovered, pinned, or cycled. A fixed cycle of
	// six, all clear of the red–orange–yellow band the strands are coloured in and of
	// the near-white backbone, ordered so neighbours in the list never share a hue.
	// Lightness is tuned per colour so blue and violet don't read dimmer than green.
	const WALK_COLORS: readonly { dark: string; light: string }[] = [
		{ dark: '#4ade80', light: '#16a34a' }, // green
		{ dark: '#b794ff', light: '#7c3aed' }, // violet
		{ dark: '#38bdf8', light: '#0284c7' }, // sky
		{ dark: '#f07ae0', light: '#c026d3' }, // magenta
		{ dark: '#2dd4bf', light: '#0d9488' }, // teal
		{ dark: '#7f9cff', light: '#2563eb' } // blue
	];
	function colorForSeed(seed: number): string {
		const c = WALK_COLORS[seed % WALK_COLORS.length];
		return lightMode ? c.light : c.dark;
	}
	function colorForKey(key: string): string {
		const i = namedWalks.findIndex((w) => w.key === key);
		return colorForSeed(i >= 0 ? i : 0);
	}

	function togglePin(key: string) {
		if (pinnedKeys.includes(key)) {
			pinnedKeys = pinnedKeys.filter((k) => k !== key);
			return;
		}
		// Add to the comparison set; pins and auto-cycling are mutually exclusive.
		pinnedKeys = [...pinnedKeys, key];
		disco = false;
		pendingDisco = false;
		trackEvent('widget_interact', { widget: 'graph_layout', action: 'haplotype_trace' });
	}

	// Straighten the chosen walk into a horizontal track above the reference (radio:
	// clicking the active one clears it). Stops auto-cycling — a moving spotlight over
	// a straightened track reads as noise.
	function toggleStraighten(key: string) {
		straightenKey = straightenKey === key ? null : key;
		if (straightenKey) {
			disco = false;
			pendingDisco = false;
			trackEvent('widget_interact', { widget: 'graph_layout', action: 'haplotype_straighten' });
		}
	}
	// Drop the straighten selection if its walk is no longer in the list (e.g. the
	// list rebuilt after a graph swap, or a node filter that excludes it).
	$effect(() => {
		if (straightenKey && !namedWalks.some((w) => w.key === straightenKey)) straightenKey = null;
	});
	// The chosen walk projected onto the displayed segments, in traversal order —
	// the layout's straightenPath. Recomputed when the selection or graph changes.
	const straightenPath = $derived.by((): DiscoStep[] | null => {
		if (!straightenKey) return null;
		const w = namedWalks.find((x) => x.key === straightenKey);
		return w ? projectWalk(w.steps) : null;
	});
	const straightenLabel = $derived(
		straightenKey ? (namedWalks.find((w) => w.key === straightenKey)?.label ?? 'walk') : ''
	);

	let disco = $state(false);
	let pendingDisco = $state(false);
	let discoIndex = $state(0);

	function toggleDisco() {
		if (disco) {
			disco = false;
			return;
		}
		// Cycling clears the pinned comparison traces, but keeps any straightened
		// layout: it's the point — lay the graph out along one walk, then watch every
		// other walk blink through that arrangement.
		pinnedKeys = [];
		if (canDiscoNow) {
			discoIndex = 0;
			disco = true;
			trackEvent('widget_interact', { widget: 'graph_layout', action: 'disco_walks_start' });
			return;
		}
		if (discoLoading || pendingDisco) return;
		// Need the walks; ask the parent to load the unsimplified graph. Only its
		// walks are used — the displayed graph stays exactly as it is.
		pendingDisco = true;
		trackEvent('widget_interact', { widget: 'graph_layout', action: 'disco_walks_start' });
		onRequestDiscoGraph?.();
	}

	// Start a pending run as soon as the walks arrive. There's no layout to wait for
	// — disco animates over whatever graph is already on screen.
	$effect(() => {
		if (pendingDisco && canDiscoNow) {
			pendingDisco = false;
			discoIndex = 0;
			disco = true;
		}
	});

	// The load finished (or failed) without producing walks — give up on the pending
	// start rather than showing "loading" forever.
	$effect(() => {
		if (pendingDisco && !discoLoading && !canDiscoNow) pendingDisco = false;
	});

	// If the walks disappear (e.g. a new query reverted to the reduced graph), stop.
	$effect(() => {
		if (disco && !canDiscoNow) disco = false;
	});

	// The cycling timer: advance one walk per tick while disco is on.
	$effect(() => {
		if (!disco || discoWalks.length === 0) return;
		const timer = setInterval(() => {
			discoIndex = (discoIndex + 1) % discoWalks.length;
		}, DISCO_INTERVAL_MS);
		return () => clearInterval(timer);
	});

	// The auto-cycling disco walk, if running (one step of the cycle at a time).
	const currentDiscoWalk = $derived(
		disco && discoWalks.length > 0 ? discoWalks[discoIndex % discoWalks.length] : null
	);
	// Project a walk onto the displayed segments (popped steps dropped, runs within
	// one merged segment collapsed) — see walkIndex.ts.
	function projectWalk(steps: DiscoStep[]): DiscoStep[] | null {
		return projectWalkOnto(steps, origToDisplayed);
	}
	// The set of coloured paths the canvas draws. Priority: a hover preview (single),
	// then — while disco is cycling — the blinking walk (so straighten + disco shows
	// every walk sweeping through the straightened layout), otherwise the pinned
	// comparison set plus the straightened track's own colour.
	const discoPaths = $derived.by((): { path: DiscoStep[]; color: string }[] => {
		if (hoverWalk) {
			const p = projectWalk(hoverWalk.steps);
			return p ? [{ path: p, color: colorForKey(hoverWalk.key) }] : [];
		}
		if (currentDiscoWalk) {
			const p = projectWalk(currentDiscoWalk.steps);
			return p ? [{ path: p, color: colorForSeed(discoIndex) }] : [];
		}
		const out: { path: DiscoStep[]; color: string }[] = [];
		for (const w of pinnedWalks) {
			const p = projectWalk(w.steps);
			if (p) out.push({ path: p, color: colorForKey(w.key) });
		}
		// Always colour the straightened track (unless it's already pinned), so the
		// walk the layout reshaped around is easy to pick out from the floating rest.
		if (straightenKey && !pinnedKeys.includes(straightenKey) && straightenPath) {
			out.push({ path: straightenPath, color: colorForKey(straightenKey) });
		}
		return out;
	});
	// --- walk mode: walks through the hovered node or deletion arc --------------
	// Index every displayed segment to the walks that pass through it (mapping each
	// walk's original node ids onto the displayed segments via origToDisplayed), plus
	// each skip (deletion) edge to the walks that *take* it — a walk takes a skip when
	// its projected path steps straight from the skip's `from` node to its `to` node
	// (walks don't name edges, but a traversed edge is just two consecutive steps).
	// Both are built in one pass over `walksGfa` (the full-walk graph, loaded on demand)
	// when walk mode turns on, so a hover is an O(1) lookup instead of a re-scan.
	const MAX_WALK_HOVER_PATHS = 48; // cap the glowing overlays so a hover stays smooth
	const walkIndex = $derived.by(() => {
		if (hoverMode !== 'walk' || !walksGfa)
			return { byNode: new Map<string, DiscoStep[][]>(), bySkip: new Map<string, DiscoStep[][]>() };
		return buildWalkIndex(walksGfa.walks, origToDisplayed, skipBubbles);
	});

	// What walk mode is currently tracing: a hovered target takes precedence over a
	// clicked (frozen) one, and a skip over a node when both are under the pointer.
	type WalkTarget = { type: 'node'; id: string } | { type: 'skip'; key: string } | null;
	const walkTarget = $derived.by((): WalkTarget => {
		if (hoverMode !== 'walk') return null;
		if (hoveredSkip) return { type: 'skip', key: hoveredSkip };
		if (hoveredNode) return { type: 'node', id: hoveredNode };
		// While disco is cycling, don't keep the *frozen* (clicked) selection lit —
		// its static walk highlight would sit on top of and hide the disco spotlight.
		// A live hover above still previews, so you can still inspect during disco.
		if (disco) return null;
		if (selectedSkip) return { type: 'skip', key: selectedSkip.key };
		if (selected) return { type: 'node', id: selected };
		return null;
	});

	// Dedupe a list of walk traces (a repetitive locus files many identical ones),
	// colour them, and cap the count so a hover stays smooth.
	function traceOverlays(paths: (DiscoStep[] | null)[]): { path: DiscoStep[]; color: string }[] {
		const out: { path: DiscoStep[]; color: string }[] = [];
		const seen = new Set<string>();
		for (const p of paths) {
			if (!p || p.length === 0) continue;
			const key = p.map((s) => s.id).join('>');
			if (seen.has(key)) continue;
			seen.add(key);
			out.push({ path: p, color: colorForSeed(out.length) });
			if (out.length >= MAX_WALK_HOVER_PATHS) break;
		}
		return out;
	}
	// Projected traces for a target — node walks are projected here; skip walks were
	// already projected when the index was built (that's how the edge was detected).
	function tracesFor(target: WalkTarget): (DiscoStep[] | null)[] {
		if (!target) return [];
		if (target.type === 'skip') return walkIndex.bySkip.get(target.key) ?? [];
		return (walkIndex.byNode.get(target.id) ?? []).map((steps) => projectWalk(steps));
	}

	const walkHoverPaths = $derived(
		hoverMode === 'walk' ? traceOverlays(tracesFor(walkTarget)) : []
	);
	// Counts are of walks, not of distinct projected paths: walks differing only in
	// popped variants draw as one trace but are separate walks (and Bubbles mode's
	// WC-coverage count counts them separately too).
	const activeWalkCount = $derived(hoverMode === 'walk' ? countWalks(tracesFor(walkTarget)) : 0);
	const activeTraceCount = $derived(
		hoverMode === 'walk' ? countDistinctTraces(tracesFor(walkTarget)) : 0
	);
	// Counts for the inspectors of a clicked node / clicked skip.
	const selectedWalkCount = $derived(
		hoverMode === 'walk' && selected ? countWalks(tracesFor({ type: 'node', id: selected })) : 0
	);
	const selectedSkipWalkCount = $derived(
		hoverMode === 'walk' && selectedSkip
			? countWalks(tracesFor({ type: 'skip', key: selectedSkip.key }))
			: 0
	);

	// Whether to load the full-walk graph automatically, offer a button, or refuse
	// it as a memory risk is decided from the reduced graph's own stats, all in the
	// shared `limits` module (device- and memory-aware — see limits.svelte.ts). The
	// full graph is ~97% walks (tens of MB at a repetitive locus), and it's the
	// *parsed* walks that can OOM a phone tab, so the ceilings scale with the device.
	// Full-graph size estimate from the reduced `X` line (0 when not a reduced graph).
	const fullGraphNodes = $derived(inputGfa.reduced?.segmentsBefore ?? 0);
	// Number of haplotype walks in the full graph — what the "load haplotypes"
	// button actually fetches (the walks are ~97% of the payload). Distinct from
	// `fullGraphNodes`: loading them doesn't change the node count on screen.
	const fullGraphWalks = $derived(inputGfa.reduced?.totalWalks ?? 0);
	// 'auto' → load without asking; 'manual' → load on a click; 'risky' → big
	// enough to threaten an OOM (refused on a memory-constrained device).
	const walkLoadTier = $derived(limits.walkLoadTier(inputGfa.reduced));
	const haploDataLight = $derived(fullGraphNodes > 0 && walkLoadTier === 'auto');
	// On a phone, a repetitive locus (LPA and the like) can crash the tab when its
	// walks are parsed. There we don't offer to load them at all — avoiding the
	// crash matters more than the feature. Desktop still allows it with a caution.
	const walkLoadBlocked = $derived(walkLoadTier === 'risky' && limits.lowMemory);

	// Walk mode needs the full-walk graph. On a reduced graph that means asking the
	// parent to load it once (the same fetch disco uses); on a graph that already
	// carries walks it's ready immediately.
	const walkModeNeedsLoad = $derived(hoverMode === 'walk' && !walksGfa);
	// The walk count under the Node inspector's Walks mode: the walks the Haplotypes
	// panel lists once loaded, else how many the full graph holds.
	const inspectorWalkCount = $derived(namedWalks.length || fullGraphWalks);
	$effect(() => {
		if (
			hoverMode === 'walk' &&
			!walksGfa &&
			discoAvailable &&
			!discoLoading &&
			!walkLoadRequested &&
			!walkLoadBlocked
		) {
			walkLoadRequested = true;
			onRequestDiscoGraph?.();
		}
	});

	// What the canvas actually spotlights: in walk mode a live hover supersedes the
	// disco/haplotype traces; otherwise the existing disco paths. MSA-clicked walk
	// traces are always layered on, so a walk picked in the MSA view stays lit.
	const overlayPaths = $derived([
		...(hoverMode === 'walk' && walkHoverPaths.length > 0 ? walkHoverPaths : discoPaths),
		...msaWalkPaths,
		...tracedReadPath
	]);
	const traceActive = $derived(overlayPaths.length > 0);
	// Show the button whenever disco is either already possible or loadable.
	const showDiscoButton = $derived(canDiscoNow || discoAvailable || disco || pendingDisco);

	// The Haplotypes box holds both the disco spotlight and the per-walk list. Before
	// the full-walk graph is fetched (hosted browser), the list can still be loaded on
	// demand; `showHaploBox` keeps the box up whenever any of that is available.
	const canLoadHaplos = $derived(
		walksGfa == null && (discoAvailable || discoLoading || walkLoadRequested)
	);
	const showHaploBox = $derived(
		showHaplotypes &&
			(showDiscoButton || namedWalks.length > 0 || canLoadHaplos || walkLoadBlocked)
	);

	$effect(() => {
		if (
			showHaplotypes &&
			walksGfa == null &&
			discoAvailable &&
			!discoLoading &&
			!walkLoadRequested &&
			haploDataLight
		) {
			walkLoadRequested = true;
			onRequestDiscoGraph?.();
		}
	});

	// Reference genomic coordinates for each reference segment. Walk the reference
	// sample's path (fall back to the first walk, matching gfaToGraph) and
	// accumulate segment lengths from the walk's own genomic start. After
	// simplification a reference node may be an unchopped merge of several original
	// nodes — its [start, end) here is the full merged span. Passed to the canvas
	// so backbone nodes can be labelled with their coordinates.
	interface RefCoord {
		contig: string;
		start: number;
		end: number;
	}
	const refCoords = $derived.by(() => {
		const map = new Map<string, RefCoord>();
		const refWalks = gfa.walks.filter((w) => w.sample === referenceSample);
		const ref = refWalks.length > 0 ? refWalks[0] : gfa.walks[0];
		if (!ref) return map;
		let cursor = ref.start ?? 0;
		for (const step of ref.steps) {
			const len = gfa.segments.get(step.id)?.length ?? 0;
			// If a segment recurs on the reference walk, keep the first occurrence's
			// coordinate (the layout draws each segment once anyway).
			if (!map.has(step.id)) map.set(step.id, { contig: ref.seqId, start: cursor, end: cursor + len });
			cursor += len;
		}
		return map;
	});

	// The reference genomic span this subgraph covers — the window to fetch genes
	// for. Derived from the reference coordinates so it always matches what the
	// backbone actually shows.
	const locusWindow = $derived.by(() => {
		let contig: string | null = null;
		let start = Infinity;
		let end = -Infinity;
		for (const c of refCoords.values()) {
			contig = c.contig;
			if (c.start < start) start = c.start;
			if (c.end > end) end = c.end;
		}
		return contig && Number.isFinite(start) ? { contig, start, end } : null;
	});

	// Gene models for the track under the backbone, fetched from UCSC bigBed. Best-
	// effort: on any failure (or when the track is switched off) it stays empty and
	// the graph is unaffected.
	let genes = $state<Transcript[]>([]);
	// A fetch is in flight — the render isn't finished until it lands (or fails).
	let genesLoading = $state(false);
	$effect(() => {
		const win = locusWindow;
		const key = refKey;
		if (!win || !key || !showGeneTrack) {
			genes = [];
			genesLoading = false;
			return;
		}
		let cancelled = false;
		genesLoading = true;
		// UCSC's server can hang without answering: past this the track is left
		// empty, so the view still finishes (and says done) without its genes.
		const GENES_TIMEOUT_MS = 15_000;
		Promise.race([
			transcriptsInRange(key, win.contig, win.start, win.end),
			new Promise<never>((_, reject) => setTimeout(() => reject(new Error('gene track timed out')), GENES_TIMEOUT_MS))
		])
			.then((t) => {
				if (!cancelled) genes = representativeTranscripts(t);
			})
			.catch(() => {
				if (!cancelled) genes = [];
			})
			.finally(() => {
				if (!cancelled) genesLoading = false;
			});
		return () => {
			cancelled = true;
		};
	});

	// --- bubble mode: node → the bubble it belongs to ---------------------------
	// Bubbles: everything that departs from the reference and survives simplification
	// — a connected component of non-reference segments, or a skip edge (see
	// bubbles.ts). Computed straight from the reduced graph the canvas draws, so each
	// is anchored at the reference coordinates where it attaches and carries the
	// shortest and longest path (bp) through it. Built in bubble mode (the node→bubble
	// map) and in walk mode (skip edges, so a deletion arc can be traced), but not for
	// a plain info-mode view of a large graph.
	const bubbleModel = $derived.by(() => {
		if (hoverMode !== 'bubble' && hoverMode !== 'walk') return null;
		return computeBubbles(gfa, referenceSample);
	});

	// --- node coloring: bubble-based color modes --------------------------------
	// The two bubble color modes (discrete `bubble` and the `bubbleSize` heatmap)
	// need the same bubble catalogue, computed independently of the hover mode.
	// Reuse `bubbleModel` when a bubble hover mode already built it; otherwise build
	// it here, only while a bubble color mode is actually selected.
	const colorBubbleModel = $derived.by(() => {
		if (colorMode !== 'bubble' && colorMode !== 'bubbleSize') return null;
		if (bubbleModel) return bubbleModel;
		return computeBubbles(gfa, referenceSample);
	});
	// segId → bubble index (discrete color) and segId → the longest bp path through
	// its bubble (size heatmap). Bubbles are ordered by reference position in the
	// model, so the discrete hues fall in a stable left-to-right sequence.
	const bubbleIdBySeg = $derived.by((): Map<string, number> | null => {
		if (colorMode !== 'bubble' || !colorBubbleModel) return null;
		const m = new Map<string, number>();
		colorBubbleModel.bubbles.forEach((b, i) => {
			for (const id of b.nodeIds) m.set(id, i);
		});
		return m;
	});
	const bubbleLongestBySeg = $derived.by((): Map<string, number> | null => {
		if (colorMode !== 'bubbleSize' || !colorBubbleModel) return null;
		const m = new Map<string, number>();
		for (const b of colorBubbleModel.bubbles) {
			for (const id of b.nodeIds) m.set(id, b.longest);
		}
		return m;
	});
	const maxBubbleLongest = $derived(
		colorMode === 'bubbleSize' && colorBubbleModel
			? colorBubbleModel.bubbles.reduce((mx, b) => Math.max(mx, b.longest), 0)
			: 0
	);

	// Maps every non-reference segment id to its bubble, so hovering (or selecting)
	// any one node can light up the whole bubble and read out its path extremes.
	interface NodeBubble {
		segIds: Set<string>;
		shortest: number;
		longest: number;
		refSpan: number;
		nodeCount: number;
		coverage: number;
		contig: string;
		gStart: number;
		gEnd: number;
	}
	const nodeToBubble = $derived.by((): Map<string, NodeBubble> => {
		const m = new Map<string, NodeBubble>();
		if (hoverMode !== 'bubble' || !bubbleModel) return m;
		const model = bubbleModel;
		for (const b of model.bubbles) {
			if (b.nodeIds.length === 0) continue; // a bare skip has no drawn nodes
			const nb: NodeBubble = {
				segIds: new Set(b.nodeIds),
				shortest: b.shortest,
				longest: b.longest,
				refSpan: b.refSpan,
				nodeCount: b.nodeCount,
				coverage: b.coverage,
				contig: model.contig,
				gStart: model.genomicStart + b.entryBp,
				gEnd: model.genomicStart + b.exitBp
			};
			for (const id of b.nodeIds) m.set(id, nb);
		}
		return m;
	});
	// The set of segments to spotlight in the graph: the active node's whole bubble.
	const bubbleHighlight = $derived.by((): Set<string> | null => {
		if (hoverMode !== 'bubble' || !activeNode) return null;
		return nodeToBubble.get(activeNode)?.segIds ?? null;
	});
	// The bubble of the *clicked* node, shown in the node inspector.
	const selectedBubble = $derived(
		hoverMode === 'bubble' && selected ? (nodeToBubble.get(selected) ?? null) : null
	);

	// Deletion-only (skip) bubbles: no drawn nodes, so they're handed to the canvas to
	// make their structural-link arc hoverable/clickable and inspectable like the rest.
	// Available in bubble mode (to inspect) and walk mode (to trace the walks that take
	// the deletion).
	const skipBubbles = $derived.by((): CanvasSkip[] => {
		if ((hoverMode !== 'bubble' && hoverMode !== 'walk') || !bubbleModel) return [];
		const model = bubbleModel;
		return model.bubbles
			.filter((b) => b.isSkip)
			.map((b) => ({
				key: `${b.linkFrom}>${b.linkTo}`,
				from: b.linkFrom,
				to: b.linkTo,
				refSpan: b.refSpan,
				coverage: b.coverage,
				contig: model.contig,
				gStart: model.genomicStart + b.entryBp,
				gEnd: model.genomicStart + b.exitBp
			}));
	});

	// --- off-locus exits: which highlighted strands leave the fetched window --------
	// The canvas reports every displayed segment that has an exit cue (a chopped
	// strand); we intersect that with the active bubble/walk to (a) tell the canvas
	// which cues to light up and (b) note it in the inspector.
	let exitSegIds = $state<Set<string>>(new Set());
	// Displayed segments the active highlight covers — the bubble's members, or the
	// segments the traced walks pass through — so the canvas can brighten their exit
	// cues. Only the ones that actually have a cue end up emphasised (canvas-side).
	const exitHighlightSegments = $derived.by((): Set<string> | null => {
		if (hoverMode === 'bubble') return bubbleHighlight;
		if (hoverMode === 'walk' && walkHoverPaths.length > 0) {
			const s = new Set<string>();
			for (const { path } of walkHoverPaths) for (const step of path) s.add(step.id);
			return s;
		}
		return null;
	});
	// Whether the clicked node's bubble / walks include a strand that leaves the locus.
	const selectedBubbleExits = $derived(
		selectedBubble ? [...selectedBubble.segIds].some((id) => exitSegIds.has(id)) : false
	);
	const selectedWalkExits = $derived.by(() => {
		if (hoverMode !== 'walk' || !selected || exitSegIds.size === 0) return false;
		const walks = walkIndex.byNode.get(selected);
		if (!walks) return false;
		for (const steps of walks) {
			const p = projectWalk(steps);
			if (p && p.some((s) => exitSegIds.has(s.id))) return true;
		}
		return false;
	});

	// "Bendy nodes" = the full-detail layout, where each segment relaxes into a
	// curved strand. It costs ~5 ms/node, so on a large graph it's dropped for the
	// ~0.55 ms/node rough layout (one straight node per segment). Small graphs get
	// it automatically; the Bendy-nodes switch lets the user force it either way.
	// `bendyOverride`: null = follow the automatic decision, true/false = a manual
	// override. Reset to null on every new graph so it re-decides per query.
	const autoBendy = $derived(adapted.keptSegments <= limits.roughLayoutNodes);
	let bendyOverride = $state<boolean | null>(null);
	const effectiveBendy = $derived(bendyOverride ?? autoBendy);

	// Warn "this can take a bit" only for genuinely heavy layouts, well above the
	// point where rough mode kicks in — rough keeps even a ~10k-node graph to a
	// handful of seconds (measured ~5–6 s on a 9,892-node fixture). The phone bar is
	// lower (see limits): a slow layout there also means more time holding memory.
	const showSlowLayoutWarning = $derived(adapted.keptSegments > limits.slowLayoutWarnNodes);

	// Past this the hover modes build a noticeably heavy index (and walk mode also
	// loads the full-walk graph), so the mode control warns before switching. The
	// modes still stay off by default (info) on every graph — this only softens the
	// opt-in on a big locus, per the "context by default, warn on slow-down" rule.
	const hoverModeHeavy = $derived(adapted.keptSegments > limits.hoverHeavyNodes);

	// Live slowness tip: react to the layout time we actually measured, not a node
	// count — the clock already reflects the device, so a slow machine trips this at
	// a smaller graph on its own. When the finished layout ran long AND there's a
	// cheaper option in reach, surface one dismissible suggestion pointing straight
	// at the lever. Reset per graph (see the new-graph block above).
	let slowTipDismissed = $state(false);
	const slowLayoutTip = $derived.by((): { text: string; action: null | (() => void); cta: string } | null => {
		if (slowTipDismissed || computing || !layoutIsCurrent) return null;
		if (ms <= limits.slowLayoutMs) return null;
		const secs = `${Math.round(ms / 1000)} s`;
		// Most direct lever first. Bendy detail on a big graph is the biggest win.
		if (effectiveBendy && !modeCfg.lanes && adapted.keptSegments > limits.roughLayoutNodes) {
			return {
				text: `Layout took ${secs}. Bendy nodes is on — turning it off redraws almost instantly.`,
				cta: 'Turn off Bendy nodes',
				action: () => (bendyOverride = false)
			};
		}
		if (showingAllNodes) {
			return {
				text: `Layout took ${secs} on the full graph.`,
				cta: 'Back to simplified',
				action: () => onToggleSimplify?.()
			};
		}
		if (hoverMode === 'walk' || hoverMode === 'bubble') {
			return {
				text: `Layout took ${secs}. Heavy hover modes add to it.`,
				cta: 'Set hover to Info',
				action: () => (hoverMode = 'info')
			};
		}
		return {
			text: `Layout took ${secs} — a wide or repetitive locus. A narrower window redraws faster.`,
			cta: '',
			action: null
		};
	});

	// --- layout worker ---
	let worker: Worker | null = null;
	// `mainReqId` is the id of the layout request we're currently awaiting; a
	// response with any other id has been superseded and is dropped.
	let nextReqId = 0;
	let mainReqId = -1;
	// `$state.raw`, not `$state`: the layout is a large graph structure (a
	// `nodesById` Map of thousands of nodes, the chains array, every SimNode) that
	// GraphCanvas reads hundreds of thousands of times per draw. Plain `$state`
	// deep-proxies all of it, so every one of those reads pays Svelte's proxy-trap
	// cost — enough to drop disco-walks (which redraws ~10×/s) to a few FPS. We only
	// ever reassign `layout` wholesale (never mutate its innards), so raw state is
	// both correct and dramatically faster: the canvas iterates plain objects.
	let layout = $state.raw<LayoutResult | null>(null);
	let ms = $state(0);
	let computing = $state(false);
	// The gfa the current `layout` was built for, so we can tell a re-layout of the
	// same graph (a knob toggle) from a switch to a different graph.
	let layoutGfa = $state.raw<Gfa | null>(null);
	let mainReqGfa: Gfa | null = null;
	// True while a recompute is running that we can keep the current canvas up for
	// (same graph, just new knobs) — so a toggle updates in place instead of blanking
	// the view behind the "computing" overlay.
	let recomputeKeepsCanvas = $state(false);

	// A provisional, backbone-only layout built straight from the reference
	// coordinates — no force simulation, so it's ready the instant the query returns.
	// It lays the reference segments out along a horizontal line by cumulative bp,
	// which is all GraphCanvas needs to draw the reference axis and place the variant
	// and gene tracks. We show it while the real (bubble-relaxing) layout is still
	// computing, so on a big, slow locus the quantitative tracks appear right away and
	// the graph strands fill in when they're ready. The provisional backbone carries
	// no bubbles or coverage, so the graph area reads as "still forming".
	const provisionalLayout = $derived.by((): LayoutResult | null => {
		if (refCoords.size === 0) return null;
		// Reference segments in genomic order — monotone along the backbone, the same
		// assumption the coordinate axis relies on.
		const segs = [...refCoords.entries()].sort((a, b) => a[1].start - b[1].start);
		const nodesById = new Map<string, SimNode>();
		const chains: SegmentChain[] = [];
		const backboneSegIds = new Set<string>();
		const segmentLengths = new Map<string, number>();
		let x = 0;
		for (const [segId, c] of segs) {
			const len = Math.max(1, c.end - c.start);
			const startId = `${segId}#s`;
			const endId = `${segId}#e`;
			// Two nodes per segment (start + end) so the chain has real on-screen width
			// for the bp→x mapping; y is a flat baseline the fit will center.
			const mk = (id: string, posIndex: number, nx: number): SimNode => ({
				id,
				segId,
				posIndex,
				isChainEnd: true,
				x: nx,
				y: 0,
				componentBaselineY: 0
			});
			nodesById.set(startId, mk(startId, 0, x));
			nodesById.set(endId, mk(endId, 1, x + len));
			chains.push({ segId, nodeIds: [startId, endId] });
			backboneSegIds.add(segId);
			segmentLengths.set(segId, len);
			x += len;
		}
		return {
			nodesById,
			chains,
			structuralLinkPaths: [],
			backbones: [],
			backboneSegIds,
			segmentLengths,
			pathCoverage: new Map(),
			maxPathCoverage: 0
		};
	});

	// The real layout only stands in for the current graph once it's been built *for*
	// it — during a fresh query the previous graph's layout is still in `layout`, so
	// we fall back to the provisional backbone for the new locus rather than showing
	// the stale graph. `usingProvisional` drives the lighter "still computing" badge
	// (instead of the full blanking overlay) so the preview stays visible.
	/**
	 * Nodes under 5 bp, spelled out on the graph: the bases as the haplotypes read
	 * them, so a node the graph stores on its reverse strand (every link enters it
	 * on that strand) reads as the bases it adds.
	 */
	const NODE_BASES_MAX = 4;
	const nodeBases = $derived.by(() => {
		const out = new Map<string, string>();
		if (!gfa) return out;
		const strands = new Map<string, Set<string>>();
		const note = (id: string, o: string) => {
			let set = strands.get(id);
			if (!set) strands.set(id, (set = new Set()));
			set.add(o);
		};
		for (const l of gfa.links) {
			note(l.from, l.fromOrient);
			note(l.to, l.toOrient);
		}
		for (const [id, seg] of gfa.segments) {
			const seq = (seg.seq ?? '').toUpperCase();
			if (!seq || seq === '*' || seq.length > NODE_BASES_MAX) continue;
			const st = strands.get(id);
			out.set(id, st && st.has('-') && !st.has('+') ? revcomp(seq) : seq);
		}
		return out;
	});
	const layoutIsCurrent = $derived(layout != null && layoutGfa === gfa);
	const displayLayout = $derived(layoutIsCurrent ? layout : (provisionalLayout ?? layout));
	const usingProvisional = $derived(displayLayout != null && displayLayout === provisionalLayout);

	// ---- Settings from the URL, and back ------------------------------------------
	// The plain switches were seeded from `initialView` above. The rest — zoom range,
	// selected node, MSA, pinned walks — only mean something on a laid-out graph, so
	// they're applied once, to the first graph that has settled (no query or Simplify
	// re-run in flight, genes in, layout built for it). After that every change is
	// reported back as URL parameters, so the address bar reproduces the view.
	let initialApplied = $state(false);
	let pinsApplied = $state(untrack(() => !initialView.pin?.length));
	let viewWarnings: string[] = [];
	const settledGraph = $derived(layoutIsCurrent && !querying && !sitesLoading && !genesLoading && !computing);

	function warn(w: string) {
		viewWarnings = [...viewWarnings, w];
		onWarnings?.(viewWarnings);
	}

	function fmtDistance(bp: number): string {
		return bp < 1000 ? `${bp} bp` : bp < 1e6 ? `${(bp / 1000).toFixed(1)} kb` : `${(bp / 1e6).toFixed(2)} Mb`;
	}

	$effect(() => {
		if (initialApplied || !settledGraph || !canvasApi) return;
		const api = canvasApi;
		// Deferred past this flush: the canvas re-fits itself when a layout or the gene
		// band lands, and a zoom applied before that would be thrown away.
		const t = setTimeout(() =>
			untrack(() => {
				const v = initialView;
				const win = locusWindow;
				for (const m of v.marks) {
					if (referenceFree) warn(`Mark "${m.label}" isn't drawn: marks need a reference-based layout.`);
					else if (!win) warn(`Mark "${m.label}" isn't drawn: this graph has no reference coordinates.`);
					else if (m.contig !== win.contig)
						warn(`Mark "${m.label}" is on ${m.contig}, but this graph's reference is ${win.contig}.`);
					else if (m.end < win.start || m.start > win.end)
						warn(
							`Mark "${m.label}" is ${fmtDistance(m.end < win.start ? win.start - m.end : m.start - win.end)} outside the loaded window ${formatRange(win)}. Check it uses this graph's reference assembly, or raise context.`
						);
				}
				if (v.range && !api.zoomToRange(v.range))
					warn(
						`Couldn't zoom to range ${formatRange(v.range)}: ${referenceFree ? 'reference-free layouts have no coordinate axis' : `it isn't on this graph's reference${win ? ` (${formatRange(win)})` : ''}`}.`
					);
				if (v.select) {
					// A node of the graph as queried may be drawn inside a merged or
					// folded one: select the node that holds it.
					const shown = gfa.segments.has(v.select) ? v.select : fullToShown.get(v.select);
					if (shown) {
						selected = shown;
						inspectorDismissed = false;
					} else warn(`select=${v.select}: there's no node with that id in this graph.`);
				}
				// With a sample, the pileup opens unless the link says pileup=0 (or asks
				// for the MSA instead).
				if (sample && (v.pileup === true || (v.pileup !== false && !v.msa))) openPileup();
				else if (v.msa) {
					msaRegion = viewRange && viewFitsMsa ? { start: viewRange.start, end: viewRange.end } : null;
					msaOpen = true;
					if (!msaGfa && discoAvailable && !discoLoading) onRequestDiscoGraph?.();
				}
				if (v.pin?.length && namedWalks.length === 0) {
					if (discoAvailable && !discoLoading) onRequestDiscoGraph?.();
					else if (!discoAvailable) {
						warn(`pin: this graph's haplotype walks aren't available to trace.`);
						pinsApplied = true;
					}
				}
				initialApplied = true;
			})
		);
		return () => clearTimeout(t);
	});

	// Pins wait for the named walks, which on the locus browser arrive with the
	// full-walk graph (requested above).
	$effect(() => {
		const want = initialView.pin;
		const walks = namedWalks;
		if (pinsApplied || !initialApplied || !want?.length || walks.length === 0) return;
		untrack(() => {
			const keys: string[] = [];
			for (const name of want) {
				const lc = name.toLowerCase();
				// A bare sample name pins every walk of that sample (both haplotypes).
				const hits = walks.filter(
					(w) =>
						w.key === name ||
						`${w.sample}#${w.hapIndex}` === name ||
						w.sample === name ||
						(w.sample === 'unknown' && w.label.toLowerCase() === lc)
				);
				if (hits.length) keys.push(...hits.map((w) => w.key));
				else warn(`pin=${name}: no walk with that name. Use a sample name, sample#haplotype, a full key, or "Walk N".`);
			}
			pinnedKeys = [...new Set(keys)];
			pinsApplied = true;
		});
	});

	/** The shortest name `pin=` will match back to this walk. */
	function pinName(key: string): string {
		const w = namedWalks.find((x) => x.key === key);
		if (!w) return key;
		if (w.sample === 'unknown') return w.label;
		const same = (pred: (x: NamedWalk) => boolean) => namedWalks.filter(pred).length === 1;
		if (same((x) => x.sample === w.sample)) return w.sample;
		if (same((x) => x.sample === w.sample && x.hapIndex === w.hapIndex)) return `${w.sample}#${w.hapIndex}`;
		return w.key;
	}

	$effect(() => {
		if (!onParams || !initialApplied) return;
		const patch: ParamPatch = {
			layout: layoutMode === defaultLayoutMode ? null : layoutMode,
			theme: lightMode ? 'light' : null,
			color: colorMode === defaultColorMode ? null : colorMode,
			genes: showGeneTrack ? null : '0',
			bases: showNodeBases ? null : '0',
			labels: lengthLabelMinBp === LENGTH_LABEL_DEFAULT ? null : formatLengthLabels(lengthLabelMinBp),
			msa: msaOpen ? '1' : null,
			pileup: pileupOpen || !sample ? null : '0',
			squish: pileupSquish ? '1' : null,
			readcolor: pileupReadColor === 'ref' ? null : pileupReadColor,
			columns: pileupColumns === 'graph' ? null : pileupColumns,
			callview: callDraw === 'graph' ? null : callDraw,
			haps: pileupPicks.length ? pileupPicks.join(',') : null,
			depth: showDepth ? null : '0',
			select: selected,
			pin: pinsApplied ? (pinnedKeys.length ? pinnedKeys.map(pinName) : null) : (initialView.pin ?? null),
			range: viewMoved && viewRange ? formatRange(viewRange) : null
		};
		if (windowedSubgraph) patch.exits = showExits ? null : '0';
		untrack(() => onParams(patch));
	});

	// Report where the render is. "done" needs a settled graph, the URL settings
	// applied, pins traced, the MSA's graph in, and then the canvas quiet (no eased
	// re-fit or debounce pending) on two checks in a row. Polled on a timer rather
	// than animation frames, which stop in background tabs.
	$effect(() => {
		if (!onRenderState) return;
		const stage = querying || sitesLoading ? 'querying' : !layoutIsCurrent || computing ? 'layout' : 'drawing';
		const waiting =
			genesLoading ||
			!initialApplied ||
			!pinsApplied ||
			((msaOpen || pileupOpen) && discoLoading) ||
			(pileupOpen && (!pileupSettled || pileupPending)) ||
			sample?.readsStatus === 'loading' ||
			sample?.coverageStatus === 'loading' ||
			sample?.vcf?.status === 'loading' ||
			!canvasApi;
		const api = canvasApi;
		untrack(() => onRenderState(stage, { layoutMs: ms }));
		if (stage !== 'drawing' || waiting || !api) return;
		let calm = 0;
		let timer: ReturnType<typeof setTimeout>;
		const check = () => {
			calm = api.isSettled() ? calm + 1 : 0;
			if (calm >= 2) untrack(() => onRenderState('done', { layoutMs: ms }));
			else timer = setTimeout(check, 50);
		};
		timer = setTimeout(check, 50);
		return () => clearTimeout(timer);
	});

	// The layout-shaping options the user controls — anything here changes the
	// computed layout, so it's the worker's options.
	interface LayoutKnobs {
		mode: LayoutMode;
		// The bendy (full-detail) decision: null = auto, true/false = manual override.
		// The effective decision folds in each graph's own node count inside
		// layoutOptionsFor.
		bendyOverride: boolean | null;
		// The chosen haplotype straightened above the reference, or null. Included here
		// so picking/clearing it re-runs the layout (it changes node positions).
		straightenPath: DiscoStep[] | null;
		// Assembly mode's layout parts (ignored by every other mode).
		assembly: AssemblyOptions;
	}
	const layoutKnobs = $derived<LayoutKnobs>({
		mode: layoutMode,
		bendyOverride,
		straightenPath,
		assembly: { ...assemblyParts }
	});

	// Worker options for a graph of this size. The mode carries the whole recipe —
	// the worker resolves every force knob from it (see layoutModes.ts / forceLayout)
	// — so all we add here is the reference sample and the bendy/rough decision.
	// Rough (not bendy: past the threshold unless overridden) collapses each segment
	// to one straight node and cuts iterations — the much faster layout (see the
	// 62.5s→6.0s note); bendy applies the mode's full-quality settings.
	function layoutOptionsFor(keptSegments: number, knobs: LayoutKnobs): LayoutRequest['options'] {
		const { mode, bendyOverride, straightenPath } = knobs;
		const base = { referenceSample, mode, straightenPath: straightenPath ?? undefined };
		// A lanes layout places nodes directly, with no simulation to speed up, so
		// it always gets full detail (its skip arcs need the bend nodes).
		if (getModeConfig(mode).lanes) return base;
		// Assembly mode sizes its own simulation; it only needs which parts are on.
		if (getModeConfig(mode).assembly) return { ...base, assembly: knobs.assembly };
		const bendy = bendyOverride ?? keptSegments <= limits.roughLayoutNodes;
		return bendy
			? base
			: { ...base, maxEdgesPerSegment: 1, targetTotalSubNodes: 400, iterations: 60, bendNodes: false };
	}

	function ensureWorker(): Worker {
		if (!worker) {
			worker = new Worker(new URL('./layout.worker.ts', import.meta.url), { type: 'module' });
			worker.onmessage = (ev: MessageEvent<LayoutResponse>) => {
				if (ev.data.id !== mainReqId) return; // superseded — drop it
				layout = ev.data.layout;
				ms = ev.data.ms;
				layoutGfa = mainReqGfa;
				computing = false;
				recomputeKeepsCanvas = false;
			};
		}
		return worker;
	}

	// `graph` traces back into `gfa`, which the parent now holds as `$state.raw` —
	// so its nodes/links/steps are plain objects, not Svelte Proxies, and
	// `postMessage` can structured-clone the graph directly. (Under plain `$state`
	// this needed a `$state.snapshot` to de-proxy first, and that de-proxy was the
	// ~1s main-thread stall when re-laying-out the full graph.)
	function postLayout(graph: GfaGraph, options: LayoutRequest['options']): number {
		const id = ++nextReqId;
		ensureWorker().postMessage({ id, graph, options } satisfies LayoutRequest);
		return id;
	}

	// Kick off a (re)layout whenever the displayed graph or a layout knob changes.
	$effect(() => {
		const graph = adapted.graph;
		const knobs = layoutKnobs;
		// Same graph, only the knobs changed → keep the current canvas up while it
		// re-lays out, so a toggle updates in place instead of blanking the view.
		recomputeKeepsCanvas = untrack(() => layout != null && layoutGfa === gfa);
		computing = true;
		mainReqGfa = gfa;
		mainReqId = postLayout(graph, layoutOptionsFor(adapted.keptSegments, knobs));
	});

	onDestroy(() => worker?.terminate());

	// --- Simplify off, where the reads are -----------------------------------------
	// The graph view draws the simplified graph: one of its nodes can hold many of
	// the nodes the read pileup shows, so a node hovered there could only light up
	// the whole big one. While the pileup is open, the drawn nodes that hold its
	// stretch are opened up again (see `gfa` above): that part of the graph is
	// drawn node for node, still joined to the rest, and the two views are linked
	// node for node.
	// Opened without asking only where it stays readable: a stretch of more nodes
	// than this (a large insertion with all its small alleles) is a tangle, and is
	// opened only when asked for, up to OPEN_MAX_NODES.
	const OPEN_AUTO_NODES = 50;
	const OPEN_MAX_NODES = 1500;
	let openForce = $state(false);
	/** Nodes the pileup shows, when they are too many to open without asking. */
	let openAsk = $state(0);
	/** Which drawn node of the graph as given holds each unsimplified node. */
	const givenHolder = $derived.by(() => {
		const m = new Map<string, string>();
		for (const seg of inputGfa.segments.values()) {
			m.set(seg.id, seg.id);
			for (const orig of seg.members ?? []) m.set(orig, seg.id);
		}
		return m;
	});
	/** Why nothing is opened, when the pileup is open and it would help. */
	let openNote = $state('');
	$effect(() => {
		const vis = pileupOpen && inputGfa.reduced ? pileVisible : null;
		const holder = givenHolder;
		const given = inputGfa;
		const limit = openForce ? OPEN_MAX_NODES : OPEN_AUTO_NODES;
		const t = setTimeout(
			() =>
				untrack(() => {
					let next: string[] = [];
					let note = '';
					let ask = 0;
					if (vis) {
						// The pileup's whole stretch when that is few enough nodes, else what
						// is on screen there.
						for (const set of [vis.windowSegs, vis.segs]) {
							// Something there must be simplified: a node inside a merged one,
							// or one folded away.
							let simplified = false;
							for (const id of set) {
								const h = holder.get(id);
								if (h == null || (given.segments.get(h)?.members?.length ?? 1) > 1) {
									simplified = true;
									break;
								}
							}
							if (!simplified) break;
							if (set.size <= limit) {
								next = [...set].sort();
								note = '';
								ask = 0;
								break;
							}
							if (set.size <= OPEN_MAX_NODES) ask = ask || set.size;
							else note = 'Too many nodes where the reads are to draw them unsimplified: zoom in there';
						}
					}
					if (next.join(',') !== openSegs.join(',')) openSegs = next;
					openNote = ask ? '' : note;
					openAsk = ask;
				}),
			300
		);
		return () => clearTimeout(t);
	});
	/** Simplify off where the reads are: the switch in Settings and the pileup's gear. */
	const simplifyOffCtl = $derived.by(() => {
		if (!pileupOpen || !inputGfa.reduced) return null;
		const on = !!opened && opened.raw.size > 0;
		return {
			on,
			count: on ? opened!.raw.size : openAsk,
			canForce: !on && !openOff && openAsk > 0,
			note: on || openOff ? '' : openNote,
			set: (v: boolean) => {
				openOff = !v;
				if (!v) openForce = false;
			},
			force: () => {
				openOff = false;
				openForce = true;
			}
		};
	});
	// Opening or closing a stretch lays the graph out again. The view stays on the
	// stretch of reference it was on, where it had been moved.
	let keepRange: { contig: string; start: number; end: number } | null = null;
	let lastOpenKey = '';
	$effect(() => {
		const key = opened ? `${opened.raw.size}:${openSegs.length}:${openSegs[0] ?? ''}:${openSegs[openSegs.length - 1] ?? ''}` : '';
		untrack(() => {
			if (key === lastOpenKey) return;
			lastOpenKey = key;
			keepRange = viewMoved && viewRange ? { ...viewRange } : null;
		});
	});
	$effect(() => {
		if (!keepRange || !layoutIsCurrent || computing || !canvasApi) return;
		const r = keepRange;
		const api = canvasApi;
		const t = setTimeout(() => {
			keepRange = null;
			api.zoomToRange(r);
		}, 0);
		return () => clearTimeout(t);
	});

	// Feed the query report at the top of the options panel. `reportComputing`
	// excludes quick in-place recomputes (knob toggles) — those get the canvas
	// busy-badge, not a full report takeover. `reportBusy` also dims the controls.
	const reportStats = $derived(gfaStats(gfa, referenceSample));
	const reportComputing = $derived(computing && !recomputeKeepsCanvas);
	const reportBusy = $derived(querying || reportComputing);

	const selectedLen = $derived(selected ? (gfa.segments.get(selected)?.length ?? null) : null);
	const selectedCoord = $derived(selected ? (refCoords.get(selected) ?? null) : null);
	const selectedGref = $derived(selected ? segGref(selected) : null);
	const selectedGrefSeg = $derived(selectedGref ? (grefIndex?.segs.get(selectedGref.contig) ?? null) : null);
	/** vg's graph coordinate for the selected node: its id, or the run of original
	 * nodes a merged segment stands for. */
	const selectedGraphCoord = $derived.by(() => {
		if (!selected) return null;
		const m = gfa.segments.get(selected)?.members;
		if (!m || m.length < 2) return null;
		return `${m[0]} … ${m[m.length - 1]} (${m.length} nodes)`;
	});
	/** gRef coordinate of the first changed base of a call off the reference. */
	function callGref(site: { call: GraphCall; alleles: { change: { kind: string; offset: number } }[] }) {
		if (!grefIndex) return null;
		const c = site.call;
		const len = origLen(c.startNode) ?? 0;
		const fwdOffset = c.startOrient === '+' ? c.startOffset : len - 1 - c.startOffset;
		const p = grefPosition(grefIndex, c.startNode, fwdOffset);
		if (!p || !isAltContig(p.contig)) return null;
		const changes = site.alleles.map((a) => a.change).filter((x) => x.kind !== 'ref');
		const first = changes.length ? changes.reduce((a, b) => (b.offset < a.offset ? b : a)) : null;
		// Along the contig's strand, like a VCF POS: the first changed base, or the
		// base before an insertion or deletion.
		const sameStrand = p.forward === (c.startOrient === '+');
		if (!first || !sameStrand) return { contig: p.contig, pos: p.pos, seg: grefIndex.segs.get(p.contig) ?? null };
		const indel = first.kind === 'ins' || first.kind === 'del';
		return {
			contig: p.contig,
			pos: p.pos + first.offset + (indel && first.offset > 0 ? -1 : 0),
			seg: grefIndex.segs.get(p.contig) ?? null
		};
	}
	function fmtCoord(c: RefCoord): string {
		// 1-based, inclusive.
		return `${c.contig}:${(c.start + 1).toLocaleString()}–${c.end.toLocaleString()}`;
	}

	let linkCopied = $state(false);
	async function copyLink() {
		try {
			await navigator.clipboard.writeText(window.location.href);
			linkCopied = true;
			setTimeout(() => (linkCopied = false), 1500);
			trackEvent('widget_interact', { widget: 'graph_layout', action: 'copy_link' });
		} catch {
			// Clipboard blocked (permissions, insecure context): the address bar has it.
		}
	}

	/** The pileup's drawing for a PNG, while it is open. */
	let pileupApi = $state<{ renderImage: (scale: number) => HTMLCanvasElement | null } | null>(null);
	/** `pileupOnly`: the pileup alone (it is full screen). */
	function exportImage(opts: { pileupOnly?: boolean } = {}) {
		const win = locusWindow;
		const base = win ? `${win.contig}_${win.start + 1}-${win.end}` : 'graphoscope-graph';
		// The PNG carries the link that reproduces it; the address bar is kept in sync
		// with every view setting, so the current URL is that link.
		const meta = {
			Source: window.location.href,
			Software: 'Graphoscope',
			...(locusLabel ? { Title: locusLabel } : {})
		};
		const pile = pileupOpen ? pileupApi : null;
		if (!pile) {
			canvasApi?.exportImage(`${base}.png`, meta);
			return;
		}
		// Graph and pileup, as on screen: one above the other in one PNG.
		const scale = 3;
		const parts = [opts.pileupOnly ? null : canvasApi?.renderImage(scale), pile.renderImage(scale)].filter(
			(c): c is HTMLCanvasElement => !!c
		);
		if (parts.length === 0) return;
		const gap = 6 * scale;
		const out = document.createElement('canvas');
		out.width = Math.max(...parts.map((c) => c.width));
		out.height = parts.reduce((h, c) => h + c.height, 0) + gap * (parts.length - 1);
		const ctx = out.getContext('2d');
		if (!ctx) return;
		ctx.fillStyle = lightMode ? '#ffffff' : '#0b0d12';
		ctx.fillRect(0, 0, out.width, out.height);
		let y = 0;
		for (const c of parts) {
			ctx.drawImage(c, 0, y);
			y += c.height + gap;
		}
		const bin = atob(out.toDataURL('image/png').split(',')[1]);
		const png = pngWithText(Uint8Array.from(bin, (ch) => ch.charCodeAt(0)), meta);
		const url = URL.createObjectURL(new Blob([png as BlobPart], { type: 'image/png' }));
		const link = document.createElement('a');
		link.href = url;
		link.download = `${base}.png`;
		link.click();
		setTimeout(() => URL.revokeObjectURL(url), 1000);
		trackEvent('widget_interact', { widget: 'graph_layout', action: 'export_png_with_pileup' });
	}

	// Tooltip text for a hovered node, built from the fields the user has enabled.
	// Sequence is truncated here (the full one lives in the panel under the graph).
	function nodeTooltip(segId: string): string {
		const seg = gfa.segments.get(segId);
		const parts: string[] = [];
		if (showNodeId) parts.push(segId);
		if (showLength) parts.push(`${(seg?.length ?? 0).toLocaleString()} bp`);
		if (showCoords && !referenceFree) {
			const c = refCoords.get(segId);
			if (c) parts.push(fmtCoord(c));
			else {
				const g = segGref(segId);
				if (g) parts.push(`gRef ${fmtGref(g.contig, g.start, g.end)}`);
			}
		}
		if (showSequence && seg?.seq) {
			parts.push(seg.seq.length > 40 ? `${seg.seq.slice(0, 40)}…` : seg.seq);
		}
		// With the pileup open: what a click on this node would do there.
		if (pileupOpen && pileVisible && !fullIdsOf(segId).some((id) => pileVisible!.segs.has(id)))
			parts.push('click to show it in the reads');
		return parts.join(' · ') || segId;
	}

	const selectedSeq = $derived(selected ? (gfa.segments.get(selected)?.seq ?? '') : '');
	async function copySelectedSeq() {
		if (selectedSeq) await navigator.clipboard.writeText(selectedSeq);
	}
</script>

<div class="wrap">
	<div class="body">
		{#if !bare}
		<aside class="sidebar">
			<!-- Query report: progressive while a query/layout runs, then a one-liner. -->
			<QueryReport
				{locusLabel}
				stats={reportStats}
				reduced={simplifyMode === 'sites' ? (inputGfa.reduced ?? null) : null}
				{fetchInfo}
				{querying}
				computing={reportComputing}
				layoutMs={ms}
				{walkNoun}
			/>

			<div class="side-tabs" role="tablist" aria-label="Sidebar">
				<button
					role="tab"
					aria-selected={sideTab === 'inspect'}
					class:active={sideTab === 'inspect'}
					onclick={() => (sideTab = 'inspect')}>Inspect</button
				>
				{#if showHaploBox}
					<button
						role="tab"
						aria-selected={sideTab === 'walks'}
						class:active={sideTab === 'walks'}
						onclick={() => (sideTab = 'walks')}>Walks</button
					>
				{/if}
				{#if sample || onAddSample || samplePageHref}
					<button
						role="tab"
						aria-selected={sideTab === 'sample'}
						class:active={sideTab === 'sample'}
						onclick={() => (sideTab = 'sample')}>Reads</button
					>
				{/if}
				<button
					role="tab"
					aria-selected={sideTab === 'settings'}
					class:active={sideTab === 'settings'}
					onclick={() => (sideTab = 'settings')}>Settings</button
				>
			</div>

			<div class="ctl-wrap" class:dimmed={reportBusy}>
			<!-- Live slowness tip: appears only after a layout that actually ran long,
			     pointing at the cheapest lever available. Dismissible; one per graph. -->
			{#if slowLayoutTip}
				<div class="slow-tip" role="status">
					<span class="slow-tip-text">{slowLayoutTip.text}</span>
					<div class="slow-tip-actions">
						{#if slowLayoutTip.action}
							<button
								class="slow-tip-cta"
								onclick={() => {
									slowLayoutTip.action?.();
									slowTipDismissed = true;
								}}>{slowLayoutTip.cta}</button
							>
						{/if}
						<button
							class="slow-tip-dismiss"
							onclick={() => (slowTipDismissed = true)}
							aria-label="Dismiss">Dismiss</button
						>
					</div>
				</div>
			{/if}
			{#if sideTab === 'sample'}
			{#if sample}
				<SampleBox
					{sample}
					simplified={simplifyMode === 'sites'}
					track={readTrack}
					calls={siteCalls}
					bind:hiddenSets
					walksLoaded={!!msaGfa}
					bind:showDepth
					{pileupOpen}
					{selectedCallKey}
					onPileup={() => (pileupOpen ? (pileupOpen = false) : openPileup())}
					onCall={(key) => focusCall(key, true)}
					{selectedVariantKey}
					onVariant={(key) => focusVariant(key, true)}
				/>
			{:else if samplePageHref}
				<section class="group sample-empty">
					<span class="group-title">Reads and variant calls</span>
					<p>
						A sequenced sample can be laid over this graph: a ribbon of read depth along every node, a pileup
						of its reads base by base, and its variant calls. That lives on a separate page while it is in
						beta.
					</p>
					<a
						class="sample-add"
						href="{base}/experimental"
						data-sveltekit-reload
						onclick={(e) => (e.currentTarget.href = samplePageHref())}
						onauxclick={(e) => (e.currentTarget.href = samplePageHref())}>Open this locus with reads and variants</a
					>
					<a href="{base}/documentation/reads-and-variants" target="_blank" rel="noopener">Supported formats →</a>
				</section>
			{:else}
				<section class="group sample-empty">
					<span class="group-title">No sample loaded</span>
					<p>
						Lay a sequenced sample over this graph: a ribbon of read depth along every node, a pileup of
						its reads base by base, and its variant calls as dots.
					</p>
					<p>
						Load them in the query menu at the top, under <b>Reads and variant calls</b>: a
						<code>dataset.json</code> link, or any of the reads, coverage and calls files you have. Each is
						optional. The reads must be aligned to this graph.
					</p>
					{#if onAddSample}
						<button class="sample-add" onclick={onAddSample}>Open the query menu</button>
					{/if}
					<a href="{base}/documentation/reads-and-variants#files" target="_blank" rel="noopener">Supported formats, and how to build them →</a>
				</section>
			{/if}
			{/if}
			{#if sideTab === 'inspect'}
			<!-- Hover mode: what pointing at a node does, over and above the tooltip.
			     Info (default) keeps hover cheap; Bubbles and Walks each build an index
			     over the graph, so they read as opt-in and warn on a large locus. -->
			<!-- The graph view's own key: what the colours mean and how to move about.
			     Here, not under the graph, so the graph and the reads get that height. -->
			<section class="group view-key">
				<div class="vk-head">
					<span class="group-title">Graph view</span>
					<button
						class="vk-reset"
						class:armed={viewMoved}
						onclick={() => canvasApi?.resetView()}
						title="Reset the view to the whole locus">⟲ Reset view</button
					>
				</div>
				<label class="vk-color" title="What each node's fill encodes">
					<span class="vk-k">Colour</span>
					<select
						class="color-select"
						bind:value={colorMode}
						onchange={() => trackEvent('widget_interact', { widget: 'graph_layout', action: 'color_mode' })}
					>
						{#each COLOR_MODES as m (m.mode)}
							<option value={m.mode}>{m.label}</option>
						{/each}
					</select>
				</label>
				<div class="vk-scale">
					<span
						class="sw vk-bar"
						class:grad={colorModeInfo.kind === 'heatmap'}
						class:bubbles={colorModeInfo.kind === 'discrete'}
						style={colorModeInfo.kind === 'heatmap' ? `background:${legendGradientCss(colorMode, lightMode, legendTheme)}` : ''}
					></span>
					<span class="vk-cap">{colorModeInfo.caption}{colorModeInfo.kind === 'heatmap' ? ' →' : ''}</span>
				</div>
				<div class="vk-scale">
					<span class="sw backbone vk-bar"></span>
					<span class="vk-cap">reference backbone</span>
				</div>
				<dl class="vk-keys">
					<dt>scroll</dt>
					<dd>pan</dd>
					<dt>⌘/ctrl + scroll · pinch</dt>
					<dd>zoom</dd>
					{#if !referenceFree}
						<dt>add ⌥/alt</dt>
						<dd>zoom height only</dd>
					{/if}
				</dl>
				{#if onShowRawData}
					<button class="raw-link" onclick={() => onShowRawData?.()} title="The graph as GFA text and tables: segments, links and walks, with a download"
						>Raw data (GFA) →</button
					>
				{/if}
			</section>
			<section class="group hover-group">
				<span class="group-title">Node inspector</span>
				<div class="seg" role="radiogroup" aria-label="Node inspector mode">
					<button
						class:active={hoverMode === 'none'}
						role="radio"
						aria-checked={hoverMode === 'none'}
						onclick={() => (hoverMode = 'none')}
						title="Don't open the inspector on click — click node to node to switch the MSA view without the box popping up.">None</button
					>
					<button
						class:active={hoverMode === 'info'}
						role="radio"
						aria-checked={hoverMode === 'info'}
						onclick={() => (hoverMode = 'info')}
						title="Just show the node tooltip; click a node to inspect it.">Info</button
					>
					<button
						class:active={hoverMode === 'bubble'}
						role="radio"
						aria-checked={hoverMode === 'bubble'}
						onclick={() => (hoverMode = 'bubble')}
						title="Light up every node of the bubble the hovered node belongs to, and show its shortest/longest path in the inspector."
						>Bubbles</button
					>
					<button
						class:active={hoverMode === 'walk'}
						role="radio"
						aria-checked={hoverMode === 'walk'}
						onclick={() => (hoverMode = 'walk')}
						title="Trace every walk that passes through the hovered node, each in its own colour (needs the full-walk graph)."
						>Walks</button
					>
				</div>
				{#if hoverMode === 'none'}
					<span class="switch-sub">no inspector on click · MSA still switches</span>
				{:else if hoverMode === 'info'}
					<span class="switch-sub">{adapted.keptSegments.toLocaleString()} node{adapted.keptSegments === 1 ? '' : 's'}</span>
				{:else if hoverMode === 'bubble'}
					{#if bubbleModel}
						<span class="switch-sub"
							>{bubbleModel.bubbles.length.toLocaleString()} bubble{bubbleModel.bubbles.length === 1 ? '' : 's'}</span
						>
					{/if}
					{#if hoverModeHeavy}
						<span class="switch-sub note"
							>{adapted.keptSegments.toLocaleString()} nodes — cataloguing bubbles may take a moment.</span
						>
					{/if}
				{:else if hoverMode === 'walk'}
					{#if !hasTraversals}
						<span class="switch-sub note"
							>⚠︎ This graph has no walks or paths to trace — its only backbone is the computed
							one. Try <b>Bubbles</b> instead.</span
						>
					{:else if walkLoadBlocked}
						<span class="switch-sub note"
							>too much memory to load these walks on this device — open on a desktop</span
						>
					{:else if walkModeNeedsLoad}
						<span class="switch-sub"
							>{#if discoLoading || walkLoadRequested}loading the full-walk graph…{:else if discoAvailable}needs
								the full-walk graph{:else}no walk data available for this graph{/if}</span
						>
					{:else}
						<span class="switch-sub">{inspectorWalkCount.toLocaleString()} {inspectorWalkCount === 1 ? panelNoun.slice(0, -1) : panelNoun}</span>
					{/if}
					{#if hoverModeHeavy}
						<span class="switch-sub note"
							>{adapted.keptSegments.toLocaleString()} nodes — tracing every walk can be slow on a large
							locus.</span
						>
					{/if}
				{/if}
			</section>
			<!-- The inspector of what is selected, under its mode switch, in a box of its own. -->
			<div class="insp-dock">{@render inspectors()}</div>

			{:else if sideTab === 'walks'}
			<!-- Haplotypes: the disco-walks spotlight and the per-walk list live in one
			     box. On the hosted locus browser the walks live only in the unsimplified
			     graph (loaded on demand), so before that's fetched this offers to load
			     them — the same fetch disco-walks uses. -->
			{#if showHaploBox}
				<section class="group haplo">
					<div class="haplo-head">
						<span class="switch-label">{panelHeader}</span>
						{#if namedWalks.length > 0}
							{#if nodeFilter}
								<span class="switch-sub"
									>{throughNodeWalks.length} of {namedWalks.length} through node <code>{nodeFilter}</code
									></span
								>
							{:else if straightenKey}
								<span class="switch-sub">one {panelNoun === 'paths' ? 'path' : 'walk'} straightened below the reference</span>
							{:else if pinnedKeys.length > 0}
								<span class="switch-sub">{pinnedKeys.length} traced · click more to compare</span>
							{:else}
								<span class="switch-sub"
									>{walkGroups.length.toLocaleString()} distinct of {namedWalks.length.toLocaleString()} {panelNoun} · click to trace, 📐 to straighten</span
								>
							{/if}
						{/if}
					</div>

					{#if showDiscoButton}
						<button
							class="disco"
							class:on={disco}
							onclick={toggleDisco}
							disabled={discoLoading || pendingDisco}
							title="Spotlight every walk in turn, tracing each one through the graph (uses the full unsimplified graph)"
						>
							{#if discoLoading || pendingDisco}
								🪩 loading walks…
							{:else if disco}
								🪩 stop · walk {(discoIndex % discoWalks.length) + 1}/{discoWalks.length}
							{:else}
								🪩 disco-walks
							{/if}
						</button>
						{#if disco}
							<span class="switch-sub"
								>spotlighting each of {discoWalks.length.toLocaleString()} unique walks{straightenKey
									? ' through the straightened layout'
									: ''}</span
							>
						{/if}
					{/if}

					{#if namedWalks.length > 0}
						{#if nodeFilter}
							<button
								class="haplo-nodefilter"
								onclick={() => (nodeFilter = null)}
								title="Show all walks again"
							>
								<span>filtered to node <code>{nodeFilter}</code></span>
								<span class="hnf-x">clear ×</span>
							</button>
						{/if}
						{#if throughNodeWalks.length > 8}
							<input class="haplo-filter" placeholder="filter…" bind:value={haploFilter} />
						{/if}
						<ul class="haplo-list">
							{#each walkGroups as g (g.rep.key)}
								{@const w = g.rep}
								{@const isPinned = pinnedKeys.includes(w.key)}
								{@const isStraight = straightenKey === w.key}
								<li class="haplo-row">
									<button
										class="haplo-item"
										class:active={isPinned}
										class:hovering={w.key === hoverKey && !isPinned}
										onclick={() => togglePin(w.key)}
										onmouseenter={() => (hoverKey = w.key)}
										onmouseleave={() => hoverKey === w.key && (hoverKey = null)}
										onfocus={() => (hoverKey = w.key)}
										onblur={() => hoverKey === w.key && (hoverKey = null)}
										title={g.members.length > 1
											? `${g.members.length} ${panelNoun} take this path: ${g.members
													.slice(0, 30)
													.map((m) => `${m.sample}#${m.hapIndex}`)
													.join(', ')}${g.members.length > 30 ? ', …' : ''}`
											: `${w.sample} · hap ${w.hapIndex} · ${w.seqId}`}
									>
										{#if isPinned || isStraight || w.key === hoverKey}
											<span class="hl-dot" style="background:{colorForKey(w.key)}"></span>
										{/if}
										<span class="hl-name"
											>{#if g.members.length > 1 && g.members.every((m) => m.sample === 'unknown')}{g.members.length.toLocaleString()}
												{panelNoun}{:else}{w.label}{#if g.members.length > 1}<span class="hl-more">
														+{g.members.length - 1}</span
													>{/if}{/if}</span
										>
										{#if g.members.length === 1 && w.sample !== 'unknown' && !traversalsArePaths}<span class="hl-hap">hap {w.hapIndex}</span>{/if}
										<span class="hl-span" title={w.span > 0 ? `${w.span.toLocaleString()} bp` : undefined}
											>{w.span > 0 ? shortBp(w.span) : ''}</span
										>
									</button>
									<button
										class="haplo-straighten"
										class:active={isStraight}
										onclick={() => toggleStraighten(w.key)}
										title={isStraight
											? 'Stop straightening this walk'
											: 'Straighten this walk into a horizontal track below the reference'}
										aria-pressed={isStraight}
										aria-label="Straighten {w.label}">📐</button
									>
								</li>
							{/each}
							{#if filteredNamedWalks.length === 0}
								<li class="haplo-empty">
									{#if haploFilter.trim()}no walk matches “{haploFilter}”{:else}no walks through this
										node{/if}
								</li>
							{/if}
						</ul>
						{#if straightenKey}
							<button
								class="haplo-clear straighten-clear"
								onclick={() => (straightenKey = null)}
								title="Stop straightening and relax the layout back to normal"
								>📐 clear straightened {straightenLabel}</button
							>
						{/if}
						{#if pinnedKeys.length > 0}
							<button class="haplo-clear" onclick={() => (pinnedKeys = [])}
								>clear {pinnedKeys.length > 1 ? `all ${pinnedKeys.length} traces` : 'trace'}</button
							>
						{/if}
					{:else if walkLoadBlocked}
						<!-- Memory-constrained device, repetitive locus (LPA and the like):
						     parsing every walk would likely crash the tab, so don't offer it. -->
						<span class="switch-sub note"
							>{fullGraphWalks.toLocaleString()} haplotype walks — too much memory to load on this device
							without risking a crash. Open on a desktop to inspect them.</span
						>
					{:else if canLoadHaplos}
						{#if discoLoading || walkLoadRequested || haploDataLight}
							<!-- Light loci auto-load (an effect fires as soon as `haploDataLight`),
							     so this covers both the auto-load and an in-flight manual load. -->
							<span class="switch-sub">loading haplotypes…</span>
						{:else}
							<button
								class="haplo-load"
								onclick={() => {
									walkLoadRequested = true;
									onRequestDiscoGraph?.();
								}}
								title="Fetch the full-walk graph so individual walks can be traced and straightened"
								>Load haplotypes to inspect</button
							>
							<span class="switch-sub"
								>{fullGraphWalks.toLocaleString()} haplotype walks — loaded on request</span
							>
						{/if}
					{/if}
				</section>
			{/if}

			{:else if sideTab === 'settings'}
			<section class="group ctl-panel">
				<span class="group-title">View</span>
						<label class="switch" title="Render on a white background for figures and publication screenshots">
							<input type="checkbox" bind:checked={lightMode} />
							<span class="track"><span class="thumb"></span></span>
							<span class="switch-text">
								<span class="switch-label">Light mode</span>
								<span class="switch-sub">white background for figures</span>
							</span>
						</label>
						<button class="action" onclick={() => exportImage()} title="Download the current view as a high-resolution PNG (the link to this view is embedded in the file)">
							<svg class="cam" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z" /><circle cx="12" cy="13" r="3" /></svg> Export PNG
						</button>
						<button
							class="action"
							onclick={copyLink}
							title="Copy a link that reopens exactly this view: query, layout, theme, zoom, selection, and marks"
						>
							{linkCopied ? '✓ Copied' : '🔗 Copy link to this view'}
						</button>
				<p class="settings-moved">Layout, Simplify and the graph's own view options are in the graph view's ⚙ menu.</p>
			</section>
			{/if}
			</div>
		</aside>
		{/if}

	<div class="stage-col">
		{#if graphSettingsOpen && graphSettingsPos}
			<div
				class="graph-settings-pop"
				bind:this={graphSettingsPop}
				style="top:{graphSettingsPos.top}px; right:{graphSettingsPos.right}px; max-height:{graphSettingsPos.maxH}px"
			>
				<div class="gsp-title">Graph view settings</div>
				{@render graphSettings()}
			</div>
		{/if}
			{#if contextGlowMsg}
				<div class="context-glow-msg" role="status">
					<span class="cgm-dot"></span>
					<span class="cgm-text">
						Context increased. New nodes are shown glowing until this message is dismissed. Nodes
						that were previously shown as alt nodes but now appear in the reference walk are shown
						with a <span class="cgm-green">green glow</span>.
					</span>
					<button class="cgm-dismiss" onclick={dismissContextGlow} aria-label="Dismiss">Dismiss</button>
				</div>
			{/if}
			{#snippet graphSettings()}
			<!-- Pinned primary controls: Simplify and the Load MSA button, the two
			     most-reached-for actions, share one box. Simplify offers On / Off on the
			     hosted locus browser (they swap the parent's reduced and full graphs); a
			     plain GFA is shown as loaded. -->
			<section class="group primary">
				<div class="simplify">
					<span class="group-title">Simplify</span>
					{#if hasSitesMode}
					<div class="family-toggle" role="group" aria-label="Simplification">
							<button
								type="button"
								class:active={simplifyMode === 'sites'}
								aria-pressed={simplifyMode === 'sites'}
								onclick={() => setSimplify('sites')}
								title="At each variant site, fold every haplotype's allele into the nearest kept allele that differs from it by no variant over the threshold (the query's own simplification)"
								>On</button
							>
						<button
							type="button"
							class:active={simplifyMode === 'off'}
							aria-pressed={simplifyMode === 'off'}
							disabled={hasSitesMode && allNodesTooMany && !showingAllNodes}
							onclick={() => setSimplify('off')}
							title={hasSitesMode && allNodesTooMany && !showingAllNodes
								? `${allNodesCount.toLocaleString()} nodes — ${limits.lowMemory ? 'too much memory to show in full on this device' : 'too slow to render in full'}`
								: 'Show every node in the graph'}>Off</button
						>
					</div>
					{/if}
					<span class="switch-sub">
						{#if simplifyMode === 'sites'}
							{#if discoLoading || sitesLoading}loading…{:else if inputGfa.reduced}{inputGfa.reduced.segmentsBefore.toLocaleString()}
								→ {inputGfa.reduced.segmentsAfter.toLocaleString()} nodes{#if inputGfa.reduced.alleles != null}
									· {inputGfa.reduced.allelesShown?.toLocaleString()} of {inputGfa.reduced.alleles.toLocaleString()} alleles shown{:else}
									· small variant sites collapsed{/if}{:else}small variant sites collapsed{/if}
						{:else if showingAllNodes}
							all {allNodesCount.toLocaleString()} nodes shown
						{:else}
							every node, as loaded
						{/if}
					</span>
					{#if simplifyMode === 'sites' && inputGfa.reduced?.window}
						<span
							class="switch-sub"
							title="A haplotype that leaves the window inside a bubble would be cut there and left as a loose end. The query fetches each bubble it touches whole, unless that comes to too many nodes."
						>
							{#if openEnds === 0}
								no strand leaves the window
							{:else if inputGfa.reduced.window === 'snarls'}
								{openEnds} strand{openEnds === 1 ? '' : 's'} leave the window through bubbles wider than it
							{:else if inputGfa.reduced.windowBudgetNodes}
								{openEnds} strand{openEnds === 1 ? '' : 's'} leave the window: its bubbles whole would be {inputGfa.reduced.windowBudgetNodes.toLocaleString()} nodes
							{:else}
								{openEnds} strand{openEnds === 1 ? '' : 's'} leave the window
							{/if}
						</span>
					{/if}
					{#if simplifyMode === 'sites' && onSitesThreshold}
						<label class="sites-threshold">
							variants under
							<select
								value={sitesThreshold}
								disabled={sitesLoading}
								onchange={(e) => onSitesThreshold?.(Number(e.currentTarget.value))}
							>
								{#each SITES_STEPS as t (t)}
									<option value={t}>{t.toLocaleString()} bp</option>
								{/each}
							</select>
						</label>
					{/if}
					{#if hasSitesMode && allNodesTooMany && !showingAllNodes}
						<span class="switch-sub note"
							>{allNodesCount.toLocaleString()} nodes — {limits.lowMemory
								? 'too much memory to show in full on this device'
								: 'too slow to render in full'}</span
						>
					{/if}
					{#if simplifyOffCtl}
						<label
							class="switch"
							title="Where the read pileup is, draw the graph node for node inside the simplified graph, so the two line up."
						>
							<input
								type="checkbox"
								checked={simplifyOffCtl.on}
								onchange={(e) => simplifyOffCtl?.set(e.currentTarget.checked)}
							/>
							<span class="track"><span class="thumb"></span></span>
							<span class="switch-text">
								<span class="switch-label">Show detailed graph where the reads are</span>
								{#if simplifyOffCtl.on}
									<span class="switch-sub">{simplifyOffCtl.count.toLocaleString()} nodes in full</span>
								{:else if simplifyOffCtl.note}
									<span class="switch-sub note">{simplifyOffCtl.note}</span>
								{/if}
							</span>
						</label>
						{#if simplifyOffCtl.canForce}
							<button
								class="action"
								onclick={simplifyOffCtl.force}
								title="More than the {OPEN_AUTO_NODES} nodes drawn in full without asking"
								>Show every node ({simplifyOffCtl.count.toLocaleString()})</button
							>
						{/if}
					{/if}
				</div>
			</section>

			<section class="group ctl-panel layout-panel">
				<span class="group-title">Layout</span>
						<div class="mode-picker">
							<div class="family-toggle" role="group" aria-label="Layout family">
								<button
									type="button"
									class:active={modeCfg.family === 'anchored'}
									onclick={() => selectFamily('anchored')}
									title="Lay the graph out along the reference — a coordinate axis with variant bubbles hanging off it."
								>
									Reference-based
								</button>
								<button
									type="button"
									class:active={modeCfg.family === 'free'}
									onclick={() => selectFamily('free')}
									title="Ignore the reference and let the graph settle into its own shape. No coordinates or gene track."
								>
									Reference-free
								</button>
							</div>
							<LayoutModePicker
								modes={LAYOUT_MODES.filter((m) => m.family === modeCfg.family)}
								bind:mode={layoutMode}
							/>
							{#if modeCfg.assembly}
								<div class="assembly-parts">
									{#if simplifyMode !== 'sites' && hasSitesMode}
										<p class="assembly-hint">
											Reads best with small variants folded away.
											<button type="button" class="link-btn" onclick={() => setSimplify('sites')}>Turn on Simplify</button>
										</p>
									{/if}
									<span class="parts-title">Layout</span>
									<label title="Lay out one node per unbranched chain, then split it back into its members">
										<input type="checkbox" bind:checked={assemblyParts.collapseChains} /> Collapse chains
									</label>
									<label class="parts-select" title="How a node's bp length maps to its drawn length">
										Length
										<select bind:value={assemblyParts.lengthMap}>
											{#each LENGTH_MAPS as m (m.id)}
												<option value={m.id} title={m.blurb}>{m.label}</option>
											{/each}
										</select>
									</label>
									<label title="Lay each deletion out through a hidden node half as long as the reference it skips; draw it as a dashed arc">
										<input type="checkbox" bind:checked={assemblyParts.routeDeletions} /> Route deletions
									</label>
									<label title="Start the reference along x by its coordinate, and turn the result so it runs left to right">
										<input type="checkbox" bind:checked={assemblyParts.anchorReference} /> Anchor reference
									</label>
									<span class="parts-title">Drawing</span>
									<label title="Flat-ended strands smoothed with a centripetal Catmull-Rom spline; edges as curves that leave and arrive along the nodes">
										<input type="checkbox" bind:checked={assemblyStyle.shape} /> Smooth strands, tangent edges
									</label>
									<label title="Colour the reference by position (a rainbow along it) and everything else dark grey">
										<input type="checkbox" bind:checked={assemblyStyle.rainbow} /> Rainbow reference
									</label>
									<label title="Width follows how many haplotypes pass through the node">
										<input type="checkbox" bind:checked={assemblyStyle.carriage} /> Width by carriage
									</label>
								</div>
							{/if}
							<!-- Backbone picker / note: only meaningful for a reference-anchored
							     layout, so it lives here (and only when the parent supplies choices —
							     the /gfa page). More than one option → a picker bound to the chosen
							     reference; otherwise the note explaining a computed/rGFA backbone. -->
							{#if modeCfg.family === 'anchored'}
								{#if backboneOptions.length > 1}
									<label class="backbone-pick">
										<span class="backbone-label">Backbone</span>
										<select bind:value={referenceSample} aria-label="Reference backbone">
											{#each backboneOptions as s (s)}
												<option value={s}>{s}</option>
											{/each}
										</select>
									</label>
								{:else if backboneNote}
									<p class="backbone-note">{backboneNote}</p>
								{/if}
							{/if}
						</div>
						<!-- Bendy nodes: the single biggest speed lever, phrased as the pretty
						     option so it reads as a choice, not a downgrade. On means the
						     full-detail force layout (each segment relaxes into a curve) — pretty
						     but ~5 ms/node, seconds on a large graph. Off is the rough layout
						     (one straight node per segment), an order of magnitude faster. It
						     turns off automatically past limits.roughLayoutNodes; this switch
						     forces it either way for the current graph. A lanes layout has no
						     relaxation to trade off, so it hides the switch. -->
						{#if !modeCfg.lanes && !modeCfg.assembly}
						<label
							class="switch"
							title="Draw each segment as a relaxed curve (full detail). Prettier but much slower on large graphs, so it turns off automatically on big ones — toggle to override for this graph."
						>
							<input
								type="checkbox"
								checked={effectiveBendy}
								onchange={(e) => (bendyOverride = e.currentTarget.checked)}
							/>
							<span class="track"><span class="thumb"></span></span>
							<span class="switch-text">
								<span class="switch-label">Bendy nodes</span>
								<span class="switch-sub">Pretty but slower</span>
							</span>
						</label>
						{/if}
			</section>
			<section class="group ctl-panel">
				<span class="group-title">View</span>
						{#if !referenceFree}
							<label class="switch" title="Draw the gene track (exons, strand, UTRs) below the reference axis.">
								<input type="checkbox" bind:checked={showGeneTrack} />
								<span class="track"><span class="thumb"></span></span>
								<span class="switch-text">
									<span class="switch-label">Gene track</span>
									<span class="switch-sub">annotated transcripts under the graph</span>
								</span>
							</label>
						{/if}
						{#if windowedSubgraph}
							<label
								class="switch"
								title="Mark strands cut off at the locus edge with a fading dashed cue, so a haplotype that leaves the fetched window (its continuation is outside this subgraph) doesn't read as a random dangle. Off for a clean figure."
							>
								<input type="checkbox" bind:checked={showExits} />
								<span class="track"><span class="thumb"></span></span>
								<span class="switch-text">
									<span class="switch-label">Off-locus exits</span>
									<span class="switch-sub">cue chopped-off haplotypes</span>
								</span>
							</label>
						{/if}
						<label class="switch" title="Spell out the bases of nodes under 5 bp as coloured tiles. Drawn only zoomed in, with 20 or fewer such nodes in view.">
							<input type="checkbox" bind:checked={showNodeBases} />
							<span class="track"><span class="thumb"></span></span>
							<span class="switch-text">
								<span class="switch-label">Bases on short nodes</span>
								<span class="switch-sub">tiles on nodes under 5 bp, zoomed in</span>
							</span>
						</label>
						<label
							class="length-labels"
							title="Label every node on screen at least this long with its length. Where labels would overlap the longer node wins; zoom in to make room. In the assembly view, deletion arcs get what they skip."
						>
							<span class="length-labels-head">
								<span class="switch-label">Length labels</span>
								<span class="length-labels-value"
									>{lengthLabelMinBp == null ? 'none' : `nodes ≥ ${fmtStep(lengthLabelMinBp)}`}</span
								>
							</span>
							<input
								type="range"
								min="0"
								max={LENGTH_LABEL_STEPS.length - 1}
								step="1"
								bind:value={lengthLabelStep}
								aria-valuetext={lengthLabelMinBp == null ? 'none' : `nodes at least ${fmtStep(lengthLabelMinBp)}`}
							/>
							<span class="length-labels-ticks" aria-hidden="true">
								{#each LENGTH_LABEL_STEPS as bp (bp)}<span>{fmtStep(bp)}</span>{/each}
							</span>
						</label>
			</section>
			{/snippet}
			<div class="stage" class:msa-open={msaOpen || pileupOpen}>
				<div class="graph-tools">
					<button class="gt-btn" onclick={() => exportImage()} title="Download the graph view, and the read pileup when it is open, as a high-resolution PNG (the link to this view is embedded in the file)" aria-label="Export PNG"><svg class="cam" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z" /><circle cx="12" cy="13" r="3" /></svg></button>
					<button
						class="gt-btn"
						class:active={graphSettingsOpen}
						bind:this={graphGearBtn}
						onclick={() => (graphSettingsOpen = !graphSettingsOpen)}
						title="Graph view settings: simplify, layout, genes, bases, exits, length labels"
						aria-label="Graph view settings"
						aria-expanded={graphSettingsOpen}>⚙</button
					>
				</div>
				{#if displayLayout}
					<GraphCanvas
						layout={displayLayout}
						assemblyStyle={modeCfg.assembly ? assemblyStyle : null}
						{lengthLabelMinBp}
						refCoords={referenceFree ? undefined : refCoords}
						genes={referenceFree ? [] : genes}
						showGenes={showGeneTrack && !referenceFree}
						discoPaths={overlayPaths}
						highlightSegments={bubbleHighlight}
						onHoverSegment={(id) => (hoveredNode = id)}
						{skipBubbles}
						{activeSkipKey}
						onHoverSkip={(k) => (hoveredSkip = k)}
						{exitHighlightSegments}
						onExitSegments={(ids) => (exitSegIds = new Set(ids))}
						{lightMode}
						{nodeTooltip}
						showExits={showExits && windowedSubgraph}
						{colorMode}
						{bubbleIdBySeg}
						{bubbleLongestBySeg}
						{maxBubbleLongest}
						nodeLabels={msaNames}
						nodeBases={showNodeBases ? nodeBases : null}
						{flashSegment}
						{flashNonce}
						glowSegments={pileHoverOne ?? pileHoverShown ?? glowSegments}
						{glowGreenSegments}
						hoverCallKey={pileHoverCall}
						onHoverCall={(k) => (graphHoverCall = k)}
						callHint={(k) => (pileupOpen && pileVisible && !pileVisible.calls.has(k) ? ' · click to show it in the reads' : '')}
						discoActive={traceActive}
						onReady={(api) => (canvasApi = api)}
						showResetButton={bare}
						onViewMoved={(m) => (viewMoved = m)}
						onViewRange={(r) => (viewRange = r)}
						marks={initialView.marks}
						sampleDepth={showDepth && readTrack ? readTrack.depth : null}
						sampleLinks={showDepth && readTrack ? readTrack.linkReads : null}
						sampleBaseline={readTrack?.baseline ?? 0}
						calls={canvasCalls}
						pointCallKeys={pointedCalls}
						activeCallKey={selectedCallKey}
						onSelectCall={(key) => {
							if (key) focusCall(key, false);
							else selectedCallKey = null;
						}}
						{refVariants}
						{refVariantRows}
						refVariantsColor={refOnlySets.size > 0 ? callSetColor([...refOnlySets][0]) : null}
						refVariantColorOf={callSets.length > 1 ? (v) => callSetColor(v.set ?? 0) : null}
						refVariantsLabel={refOnlySets.size > 0
							? `${callSets.filter((c) => refOnlySets.has(c.index)).map((c) => c.name).join(', ') || 'VCF'} · ${referenceSample ?? 'reference'} positions`
							: sample?.vcf?.sample
								? `VCF · ${sample.vcf.sample}`
								: 'VCF'}
						activeRefVariantKey={selectedVariantKey}
						onSelectRefVariant={(key) => {
							if (key) focusVariant(key, false);
							else selectedVariantKey = null;
						}}
						onSelectSegment={(id) => {
							selected = id;
							if (id) {
								inspectorDismissed = false;
								trackEvent('widget_interact', { widget: 'graph_layout', action: 'select_node' });
							}
						}}
						onSelectFeature={(f) => {
							selectedFeature = f;
							if (f) {
								inspectorDismissed = false;
								trackEvent('widget_interact', { widget: 'graph_layout', action: 'select_gene' });
							}
						}}
						onSelectSkip={(s) => {
							selectedSkip = s;
							if (s) {
								inspectorDismissed = false;
								trackEvent('widget_interact', { widget: 'graph_layout', action: 'select_skip' });
							}
						}}
						onSelectExit={(e) => {
							selectedExit = e;
							if (e) {
								inspectorDismissed = false;
								trackEvent('widget_interact', { widget: 'graph_layout', action: 'select_exit' });
							}
						}}
					/>
				{/if}
				{#if fetchingRegion}
					<div class="overlay fetching">
						<span><span class="spinner"></span> fetching {fetchingRegion}…</span>
					</div>
				{:else if computing && !recomputeKeepsCanvas && !usingProvisional}
					<div class="overlay">
						<span>
							computing layout…
							{#if showSlowLayoutWarning}
								<br />
								<span class="overlay-warning">
									{adapted.keptSegments.toLocaleString()} nodes is a lot — this can take up to a minute
									on a large or repetitive locus. Still working, not stuck.
								</span>
							{/if}
						</span>
					</div>
					<!-- Provisional preview up (the reference axis + tracks are already drawn) or
					     an in-place recompute: keep the canvas visible and just badge it, rather
					     than blanking it behind the overlay above. -->
				{:else if sitesLoading}
					<!-- A new Simplify threshold re-runs the whole query (seconds on a big
					     locus like LPA); the old graph stays up until the new one lands. -->
					<div class="busy-badge">
						<span class="spinner"></span> re-querying with variants under {sitesThreshold.toLocaleString()} bp…
					</div>
				{:else if computing && usingProvisional}
					<div class="busy-badge">
						<span class="spinner"></span> laying out the graph…
					</div>
					{#if showSlowLayoutWarning}
						<div class="preview-note">
							{adapted.keptSegments.toLocaleString()} nodes — the graph can take up to a minute on a
							large or repetitive locus. The variant&nbsp;arcs and gene track below are ready now.
						</div>
					{/if}
				{:else if computing}
					<div class="busy-badge">
						<span class="spinner"></span> computing layout…
					</div>
				{/if}

				<!-- Hover-mode readout: a small badge naming what's lit up under the pointer
				     (or frozen by a click). Bubble mode names the bubble's path extremes;
				     walk mode names how many walks run through the node (the count is exact
				     even when the drawn overlays are capped). -->
				{#if hoverMode === 'bubble' && bubbleHighlight}
					{@const nb = activeNode ? nodeToBubble.get(activeNode) : null}
					{#if nb}
						<div class="trace-badge">
							<span class="tb-dot" style="background:#22d3ee"></span>
							bubble · <b
								>{nb.shortest === nb.longest
									? `${nb.longest.toLocaleString()} bp`
									: `${nb.shortest.toLocaleString()}–${nb.longest.toLocaleString()} bp`}</b
							>
							path · {nb.nodeCount.toLocaleString()} nodes
						</div>
					{/if}
				{:else if hoverMode === 'walk' && activeWalkCount > 0}
					<div class="trace-badge">
						tracing <b>{activeWalkCount.toLocaleString()}</b> walk{activeWalkCount === 1 ? '' : 's'}
						{walkTarget?.type === 'skip' ? 'taking this deletion' : 'through this node'}{#if activeTraceCount > MAX_WALK_HOVER_PATHS}
							<span class="tb-more">· showing {MAX_WALK_HOVER_PATHS} paths</span>{:else if activeTraceCount < activeWalkCount}
							<span class="tb-more"
								>· {activeTraceCount.toLocaleString()} distinct path{activeTraceCount === 1 ? '' : 's'}</span
							>{/if}
					</div>
				{/if}

				<!-- On-graph legend of the traced haplotypes. A hover preview (single)
				     supersedes the pinned comparison set. -->
				{#if hoverWalk}
					<div class="trace-badge">
						<span class="tb-dot" style="background:{colorForKey(hoverWalk.key)}"></span>
						preview <b>{hoverWalk.sample} · hap {hoverWalk.hapIndex}</b>
					</div>
				{:else if pinnedWalks.length > 0}
					<div class="trace-legend">
						{#each pinnedWalks as w (w.key)}
							<div class="tl-row">
								<span class="tb-dot" style="background:{colorForKey(w.key)}"></span>
								<span class="tl-name">{w.sample} · hap {w.hapIndex}</span>
								<button class="tb-close" onclick={() => togglePin(w.key)} aria-label="Remove from comparison"
									>×</button
								>
							</div>
						{/each}
						{#if pinnedWalks.length > 1}
							<button class="tl-clear" onclick={() => (pinnedKeys = [])}>clear all</button>
						{/if}
					</div>
				{/if}
			</div>

			<!-- MSA view split: a resizable panel below the graph, driven by
			     the selected node. A drag handle on top resizes it; the graph (flex:1)
			     shrinks to make room. -->
			{#if msaOpen}
				<div class="msa-split" style="height:{msaHeight}px">
					<div
						class="msa-resize"
						onpointerdown={startMsaResize}
						role="separator"
						aria-label="Resize the MSA panel"
						title="Drag to resize"
					></div>
					<div class="msa-split-inner">
						<MsaPanel
							gfa={msaGfa}
							{referenceSample}
							selectedSegId={msaSelected}
							region={msaRegion}
							{lightMode}
							colorForSeg={msaColorForSeg}
							{colorMode}
							rowHighlights={msaRowHighlights}
							loadingFullGraph={discoLoading && !msaGfa}
							fullGraphBlocked={!msaGfa && !discoAvailable}
							onClose={() => {
								msaOpen = false;
								msaRegion = null;
							}}
							onNames={(m) => (msaNamesFull = m)}
							onNodeFlash={flashGraphNode}
							onWalkSpotlight={toggleMsaWalk}
						/>
					</div>
				</div>
			{/if}

			{#if pileupOpen && sample}
				<div class="msa-split" style="height:{msaHeight}px">
					<div
						class="msa-resize"
						onpointerdown={startMsaResize}
						role="separator"
						aria-label="Resize the reads panel"
						title="Drag to resize"
					></div>
					<div class="msa-split-inner">
						<PileupPanel
							onReady={(api) => (pileupApi = api)}
							onExport={exportImage}
							gfa={msaGfa}
							{referenceSample}
							placed={readTrack?.placed ?? []}
							calls={siteCalls}
							{callSets}
							activeCallKey={selectedCallKey}
							anchorSegId={pileupAnchor?.kind === 'node' ? pileupAnchor.seg : null}
							selectedSegIds={selected ? fullIdsOf(selected) : null}
							groupOf={pileGroupOf}
							focus={pileFocus}
							hoverSegIds={hoveredNode ? fullIdsOf(hoveredNode) : null}
							onHoverExact={(id) => (pileHoverExact = id)}
							pointCallKeys={pointedCalls}
							hoverCallKey={graphHoverCall}
							onHoverNode={(id) => (pileHoverSeg = id)}
							onHoverCall={(k) => (pileHoverCall = k)}
							onVisible={(v) => (pileVisible = v)}
							onMatchGraph={pileupMatchGraph}
							region={pileupRegion}
							regionNote={pileupNote}
							readsLoading={sample.readsStatus === 'loading' || (readsOnDemand && pileupPending)}
							sampleLabel={sample.label}
							{lightMode}
							loadingFullGraph={discoLoading && !msaGfa}
							fullGraphBlocked={!msaGfa && !discoAvailable}
							bind:squish={pileupSquish}
							bind:readColor={pileupReadColor}
							bind:columns={pileupColumns}
							bind:callDraw
							bind:picked={pileupPicks}
							simplifyOff={simplifyOffCtl}
							onClose={() => {
								pileupOpen = false;
								pileupRegion = null;
								pileupReadsRegion = null;
								pileupNodeWindow = null;
								pileupAnchor = null;
								pileVisible = null;
								pileHoverSeg = null;
								pileHoverCall = null;
							}}
							onNodeFlash={flashGraphNode}
							onReadSelect={(r) => (tracedRead = r)}
							onCallSelect={(key) => focusCall(key, false)}
							onSettled={(v) => (pileupSettled = v)}
							onNodeWindow={(w) => (pileupNodeWindow = w)}
						/>
					</div>
				</div>
			{/if}

				<!-- Embedded (bare) view: no side panel, so the inspector floats here. -->
				{#if bare}{@render inspectors()}{/if}
	</div>
	</div>
</div>

<!-- The inspectors: in the side panel's Inspect tab (floating only when bare). -->
{#snippet inspectors()}
				{#if selectedCall && !inspectorDismissed}
					<div class="inspector">
						<div class="insp-head">
							<span class="insp-title">Variant call</span>
							<button class="insp-close" onclick={() => (inspectorDismissed = true)} aria-label="Close">×</button>
						</div>
						<CallCard
							site={selectedCall}
							gref={callGref(selectedCall)}
							hasReads={!!sample && sample.readsStatus !== 'none'}
							contig={locusWindow?.contig ?? null}
							sampleLabel={sample?.label ?? 'sample'}
							caller={sample?.vcf?.sets?.[selectedCall.call.set ?? 0]?.name ?? null}
							walksLoading={discoLoading && !msaGfa}
							walksUnavailable={!msaGfa && !discoAvailable}
							onShowReads={() => {
								focusCall(selectedCall.call.key, true);
								openPileup(callAnchor(selectedCall));
							}}
						/>
					</div>
				{/if}

				<!-- Node inspector: lives OUTSIDE .stage (which clips with overflow:hidden)
				     so on mobile it can drop below the graph instead of overlapping it. On
				     desktop it still floats over the graph's top-left corner — absolute,
				     anchored to .stage-col. The × only hides the box (keeping the frozen
				     highlight lit); clicking the empty graph clears the selection. -->
				{#if selectedVariant && !selectedCall && !inspectorDismissed}
					<div class="inspector">
						<div class="insp-head">
							<span class="insp-title">Variant (VCF)</span>
							<button class="insp-close" onclick={() => (inspectorDismissed = true)} aria-label="Close">×</button>
						</div>
						<VcfVariantCard
							variant={selectedVariant}
							contig={locusWindow?.contig ?? null}
							sampleLabel={sample?.label ?? 'sample'}
							hasReads={!!sample && sample.readsStatus !== 'none'}
							onShowReads={() => {
								focusVariant(selectedVariant.key, true);
								if (selectedVariantSpan)
									openPileup(rangeAnchor(selectedVariantSpan.start - 200, selectedVariantSpan.end + 200));
								else openPileup();
							}}
						/>
					</div>
				{/if}
				{#if (selectedCall || selectedVariant) && !inspectorDismissed}
					<!-- the call card above -->
				{:else if selected && !inspectorDismissed && hoverMode !== 'none'}
					<div class="inspector">
						<div class="insp-head">
							<span class="insp-title">Node</span>
							<div class="insp-actions">
								<button
									class="insp-gear"
									class:active={nodeFieldsOpen}
									onclick={() => (nodeFieldsOpen = !nodeFieldsOpen)}
									aria-label="Node fields"
									aria-expanded={nodeFieldsOpen}
									title="Choose which fields to show about a node"
								>
									⚙
								</button>
								<button class="insp-close" onclick={() => (inspectorDismissed = true)} aria-label="Close">×</button>
							</div>
						</div>

						{#if nodeFieldsOpen}
							<!-- The old "Nodes" tab, now a per-inspector settings popover: picks which
							     fields appear here and in the hover tooltip. -->
							<div class="ni-settings">
								<span class="ni-settings-title">Show fields</span>
								<label class="check"><input type="checkbox" bind:checked={showNodeId} /> Node ID</label>
								<label class="check"><input type="checkbox" bind:checked={showLength} /> Length (bp)</label>
								<label class="check" class:disabled={referenceFree}>
									<input type="checkbox" bind:checked={showCoords} disabled={referenceFree} /> Coordinates
								</label>
								<label class="check"><input type="checkbox" bind:checked={showSequence} /> Sequence</label>
								{#if referenceFree}
									<span class="ni-settings-note">Coordinates need a reference-based layout.</span>
								{/if}
							</div>
						{/if}

						{#if showNodeId || showLength || (showCoords && !referenceFree)}
							<div class="ni-fields">
								{#if showNodeId}
									<span class="ni-field"
										><span class="ni-key">node id</span> <code>{selected}</code></span
									>
								{/if}
								{#if showLength}
									<span class="ni-field"
										><span class="ni-key">length</span> {selectedLen?.toLocaleString() ?? '—'} bp</span
									>
								{/if}
								{#if readTrack && sample}
									<span class="ni-field"
										><span class="ni-key">{sample.label} reads</span>
										{#if selectedDepth}
											{selectedDepth.mean.toFixed(1)}× depth{#if readTrack.baseline > 0}
												({(selectedDepth.mean / readTrack.baseline).toFixed(2)} of typical){/if}
											{#if selectedDepth.reads != null}· {selectedDepth.reads.toLocaleString()} reads{/if}{#if selectedDepth.low > 0.005}
												· {selectedDepth.low.toFixed(1)}× of it below MAPQ {LOW_MAPQ}{/if}
										{:else}<b>none</b>{/if}</span
									>
								{/if}
								{#if showCoords && !referenceFree}
									<span class="ni-field"
										><span class="ni-key">coords</span>
										{#if selectedCoord}<span class="coord">{fmtCoord(selectedCoord)}</span>{:else if selectedGref}<span
												class="muted">off the reference</span
											>{:else}<span class="muted">—</span>{/if}</span
									>
									{#if selectedGref}
										<span
											class="ni-field"
											title="Graph Reference (gRef) coordinate: the position on the gRef contig covering this inserted sequence, as vg's nested VCFs and surjected BAMs name it"
											><span class="ni-key">gRef</span>
											<span class="coord">{fmtGref(selectedGref.contig, selectedGref.start, selectedGref.end)}</span></span
										>
										{#if selectedGrefSeg}
											<span class="ni-field ni-sub"
												>{selectedGrefSeg.level === 1 ? 'an insertion' : `nested ${selectedGrefSeg.level} deep`} at
												<span class="coord"
													>{fmtGref(selectedGrefSeg.refContig, selectedGrefSeg.refStart + 1, selectedGrefSeg.refEnd)}</span
												>, from {selectedGrefSeg.sourcePath}</span
											>
										{/if}
									{/if}
								{/if}
								{#if showNodeId && selectedGraphCoord}
									<span class="ni-field" title="The original pangenome nodes this drawn segment stands for"
										><span class="ni-key">nodes</span> <code>{selectedGraphCoord}</code></span
									>
								{/if}
							</div>
						{/if}

						{#if hoverMode === 'bubble'}
							<div class="ni-bubble">
								{#if selectedBubble}
									<span class="ni-bubble-title">This node's bubble</span>
									<div class="ni-fields">
										<span class="ni-field"
											><span class="ni-key">shortest path</span>
											{selectedBubble.shortest.toLocaleString()} bp</span
										>
										<span class="ni-field"
											><span class="ni-key">longest path</span>
											{selectedBubble.longest.toLocaleString()} bp</span
										>
										<span class="ni-field"
											><span class="ni-key">reference span</span>
											{selectedBubble.refSpan.toLocaleString()} bp</span
										>
										<span class="ni-field"
											><span class="ni-key">segments</span>
											{selectedBubble.nodeCount.toLocaleString()}</span
										>
										<span class="ni-field"
											><span class="ni-key">walks</span>
											{selectedBubble.coverage.toLocaleString()}</span
										>
									</div>
									{#if selectedBubbleExits}
										<span class="ni-exit-note">↳ leaves the locus — a strand of this bubble is
											chopped at the window edge (highlighted dashed).</span
										>
										{#if onRequestMoreContext && !hasEndpointSection}
											<button class="exit-more" onclick={() => onRequestMoreContext?.()}>
												Increase context &amp; re-query
											</button>
										{/if}
									{/if}
								{:else}
									<span class="ni-haplo-hint muted">this node is on the reference backbone (not a bubble)</span>
								{/if}
							</div>
						{:else if hoverMode === 'walk'}
							<div class="ni-bubble">
								{#if walkModeNeedsLoad}
									<span class="ni-haplo-hint muted"
										>{#if discoLoading || walkLoadRequested}loading the full-walk graph…{:else}walk data
											isn't available for this graph{/if}</span
									>
								{:else if selectedWalkCount > 0}
									<span class="ni-field"
										><span class="ni-key">walks through here</span>
										{selectedWalkCount.toLocaleString()}</span
									>
									<span class="ni-haplo-hint">hover the node to trace them on the graph</span>
									{#if selectedWalkExits}
										<span class="ni-exit-note">↳ leaves the locus — a walk through this node is
											chopped at the window edge (highlighted dashed).</span
										>
										{#if onRequestMoreContext && !hasEndpointSection}
											<button class="exit-more" onclick={() => onRequestMoreContext?.()}>
												Increase context &amp; re-query
											</button>
										{/if}
									{/if}
								{:else}
									<span class="ni-haplo-hint muted">no walk passes through this node</span>
								{/if}
							</div>
						{/if}

						{#if showHaplotypes && namedWalks.length > 0}
							<div class="ni-haplo">
								{#if selectedThroughCount > 0}
									<button
										class="ni-haplo-btn"
										class:active={nodeFilter === selected}
										onclick={() => {
									nodeFilter = nodeFilter === selected ? null : selected;
									if (nodeFilter) sideTab = 'walks';
								}}
									>
										{#if nodeFilter === selected}
											✓ showing {selectedThroughCount} haplotype{selectedThroughCount === 1 ? '' : 's'} through
											this node
										{:else}
											Filter haplotypes to the {selectedThroughCount} through this node
										{/if}
									</button>
								{:else}
									<span class="ni-haplo-hint muted">no named haplotype passes through this node</span>
								{/if}
							</div>
						{/if}

						<!-- MSA view: the stretch of reference in view when the graph is zoomed in
						     to a few kb, otherwise a window around this node. Hidden once open. -->
						{#if !msaOpen}
							<button
								type="button"
								class="msa-view-btn"
								onclick={openMsaFromInspector}
								title="Open the MSA view below the graph: the sequence of every haplotype, laid out base by base along the graph's nodes"
							>
								≡ {viewFitsMsa ? 'Show MSA for sequences in view' : 'Show MSA around this node'}
							</button>
						{/if}

						{#if showSequence}
							<div class="ni-seq">
								<div class="ni-seq-head">
									<span class="ni-key">sequence</span>
									{#if selectedSeq}
										<span class="muted">{selectedSeq.length.toLocaleString()} bp</span>
										<button class="copy" onclick={copySelectedSeq}>copy</button>
									{/if}
								</div>
								{#if selectedSeq}
									<textarea class="seq-box" readonly rows="3" onclick={(e) => e.currentTarget.select()}
										>{selectedSeq}</textarea
									>
								{:else}
									<span class="muted">no sequence stored for this node</span>
								{/if}
							</div>
						{/if}

						{#if endpointCounts || endpoints.length > 0}
							<div class="endpoints">
								<p class="exit-note">
									A haplotype leaves the queried window here and continues into the graph
									<b>beyond the region that was fetched</b>. We can't show where it reconnects — that node
									is outside this subgraph (exit point shown as dashed line). Note that reference nodes outside this locus that
									are pulled in by their connections to this locus are unfortunately not marked as reference
									(a limitation of querying because they don't appear in the reference walk).
								</p>
								{#if endpointCounts}
									{@const total = endpointCounts.starts + endpointCounts.ends}
									<span class="etag"
										>{total.toLocaleString()} walk{total === 1 ? ' is' : 's are'} cut off here</span
									>
								{:else}
									<div class="erow">
										<span class="etag"
											>{endpoints.length} walk{endpoints.length === 1 ? ' is' : 's are'} cut off here</span
										>
										{#each endpoints.slice(0, 6) as e (e.label)}
											<span class="chip">{e.label} · {e.length.toLocaleString()}bp</span>
										{/each}
										{#if endpoints.length > 6}<span class="muted">+{endpoints.length - 6}</span>{/if}
									</div>
								{/if}
								{#if onRequestMoreContext}
									<button class="exit-more" onclick={() => onRequestMoreContext?.()}>
										Increase context &amp; re-query
									</button>
								{/if}
							</div>
						{/if}
					</div>
				{:else if selectedFeature && !inspectorDismissed}
					<div class="inspector">
						<div class="insp-head">
							<span class="insp-title">Gene <code>{selectedFeature.symbol}</code></span>
							<button class="insp-close" onclick={() => (inspectorDismissed = true)} aria-label="Close"
								>×</button
							>
						</div>
						<div class="ni-fields">
							{#if selectedFeature.name && selectedFeature.name !== selectedFeature.symbol}
								<span class="ni-field"><span class="ni-key">name</span> {selectedFeature.name}</span>
							{/if}
							<span class="ni-field"
								><span class="ni-key">exon</span> {selectedFeature.exonNum} of
								{selectedFeature.nExons}</span
							>
							<span class="ni-field"
								><span class="ni-key">coords</span>
								<span class="coord"
									>{selectedFeature.contig}:{(selectedFeature.start + 1).toLocaleString()}–{selectedFeature.end.toLocaleString()}</span
								></span
							>
							<span class="ni-field"
								><span class="ni-key">length</span>
								{(selectedFeature.end - selectedFeature.start).toLocaleString()} bp</span
							>
						</div>
					</div>
				{:else if selectedSkip && !inspectorDismissed}
					<div class="inspector">
						<div class="insp-head">
							<span class="insp-title">Deletion (skip)</span>
							<button class="insp-close" onclick={() => (inspectorDismissed = true)} aria-label="Close"
								>×</button
							>
						</div>
						<p class="insp-explain">
							A skip bubble jumps straight over the reference with no alternate node — the
							alternate path takes <b>0 bp</b>, so it's shown by the reference it deletes.
						</p>
						<div class="ni-fields">
							<span class="ni-field"
								><span class="ni-key">alternate path</span> 0 bp</span
							>
							<span class="ni-field"
								><span class="ni-key">reference deleted</span> {selectedSkip.refSpan.toLocaleString()} bp</span
							>
							{#if readTrack && sample}
								{@const n = readTrack.linkReads.get(`${selectedSkip.from}>${selectedSkip.to}`) ?? 0}
								<span class="ni-field"
									><span class="ni-key">{sample.label} reads</span>
									{#if n > 0}<b>{n.toLocaleString()}</b> cross the deletion{:else}none cross it{/if}</span
								>
							{/if}
							{#if hoverMode !== 'walk'}
								<span class="ni-field"
									><span class="ni-key">walks</span> {selectedSkip.coverage.toLocaleString()}</span
								>
							{/if}
							<span class="ni-field"
								><span class="ni-key">coords</span>
								<span class="coord"
									>{selectedSkip.contig}:{(selectedSkip.gStart + (selectedSkip.gStart !== selectedSkip.gEnd ? 1 : 0)).toLocaleString()}{selectedSkip.gStart !==
									selectedSkip.gEnd
										? '–' + selectedSkip.gEnd.toLocaleString()
										: ''}</span
								></span
							>
						</div>
						{#if hoverMode === 'walk'}
							<div class="ni-bubble">
								{#if selectedSkipWalkCount > 0}
									<span class="ni-field"
										><span class="ni-key">walks taking it</span>
										{selectedSkipWalkCount.toLocaleString()}</span
									>
									<span class="ni-haplo-hint">hover the arc to trace them on the graph</span>
								{:else}
									<span class="ni-haplo-hint muted">no walk takes this deletion</span>
								{/if}
							</div>
						{/if}
					</div>
				{:else if selectedExit && !inspectorDismissed}
					<div class="inspector">
						<div class="insp-head">
							<span class="insp-title">Off-locus exit</span>
							<button class="insp-close" onclick={() => (inspectorDismissed = true)} aria-label="Close"
								>×</button
							>
						</div>
						<p class="exit-note">
							A haplotype leaves the queried window here and continues into the graph
							<b>beyond the region that was fetched</b>. We can't show where it reconnects — that node
							is outside this subgraph — so it's marked with a short dashed cue trailing up toward the
							top. The cue only flags the loose end; its direction carries no information. Note that
							reference nodes outside this locus that are pulled in by their connections to this locus
							are unfortunately not marked as reference (a limitation of querying because they don't
							appear in the reference walk).
						</p>
						{#if onRequestMoreContext}
							<button class="exit-more" onclick={() => onRequestMoreContext?.()}>
								Increase context &amp; re-query
							</button>
						{/if}
					</div>
				{/if}
{/snippet}

<style>
	.wrap {
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
		min-height: 0;
		height: 100%;
		padding: 0.6rem;
	}
	/* The graph view's key, at the top of the Inspect tab. */
	.view-key {
		gap: 0.4rem;
	}
	.vk-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
	}
	.vk-reset {
		all: unset;
		cursor: pointer;
		font-size: 0.7rem;
		color: #6b7280;
		padding: 1px 6px;
		border: 1px solid #e5e7eb;
		border-radius: 6px;
	}
	.vk-reset.armed {
		color: #1d4ed8;
		border-color: #bfdbfe;
		background: #eff6ff;
	}
	.vk-reset:hover {
		background: #f3f4f6;
	}
	.vk-color {
		display: grid;
		grid-template-columns: auto 1fr;
		align-items: center;
		gap: 0.5rem;
	}
	.vk-color .color-select {
		width: 100%;
		min-width: 0;
		font-size: 0.74rem;
		padding: 2px 4px;
	}
	.vk-k {
		color: #6b7280;
		font-size: 0.74rem;
	}
	.vk-scale {
		display: grid;
		grid-template-columns: 56px 1fr;
		align-items: center;
		gap: 0.5rem;
	}
	.vk-scale .vk-bar {
		width: 56px;
		height: 6px;
	}
	.vk-cap {
		color: #4b5563;
		font-size: 0.72rem;
		line-height: 1.25;
	}
	.vk-keys {
		display: grid;
		grid-template-columns: 1fr auto;
		gap: 0.15rem 0.6rem;
		margin: 0.15rem 0 0;
		padding-top: 0.4rem;
		border-top: 1px solid #f0f0f0;
		font-size: 0.7rem;
	}
	.vk-keys dt {
		color: #6b7280;
	}
	.vk-keys dd {
		margin: 0;
		color: #111827;
		text-align: right;
	}
	.raw-link {
		all: unset;
		cursor: pointer;
		color: #6d28d9;
		font-size: 0.74rem;
	}
	.raw-link:hover {
		text-decoration: underline;
	}
	/* Once the view has moved there is somewhere to go back to. */

	/* Body: a controls sidebar beside the canvas. Grows to fill the wrap so the
	   canvas gets the whole available height. */
	.body {
		display: flex;
		gap: 0.75rem;
		align-items: stretch;
		flex: 1;
		min-height: 0;
	}
	/* The graph column: canvas above its own footer, so the scroll/zoom hint and
	   legend sit under the graph rather than spanning under the sidebar too. */
	.stage-col {
		flex: 1 1 auto;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
		/* Positioning context for the node inspector, which now lives here (a sibling
		   of .stage) so it can float over the graph on desktop but flow below it on
		   mobile. */
		position: relative;
	}
	.context-glow-msg {
		display: flex;
		align-items: center;
		gap: 0.6rem;
		padding: 0.5rem 0.7rem;
		border-radius: 9px;
		background: #eaf6fb;
		border: 1px solid #b8dff0;
		color: #0d5b70;
		font-size: 0.78rem;
		line-height: 1.4;
	}
	.cgm-dot {
		flex: none;
		width: 10px;
		height: 10px;
		border-radius: 50%;
		background: #ffffff;
		border: 1px solid #7cc7e0;
		box-shadow: 0 0 7px 2px rgba(124, 199, 224, 0.9);
	}
	.cgm-text {
		flex: 1 1 auto;
	}
	.cgm-green {
		color: #15803d;
		font-weight: 600;
	}
	.cgm-dismiss {
		flex: none;
		font: inherit;
		font-size: 0.74rem;
		cursor: pointer;
		border: 1px solid #9ecfe2;
		background: #fff;
		color: #0d5b70;
		padding: 0.28rem 0.6rem;
		border-radius: 6px;
	}
	.cgm-dismiss:hover {
		background: #f3fbfe;
	}
	.sidebar {
		flex: 0 0 224px;
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
		font-size: 0.8rem;
		overflow-y: auto;
		padding-right: 0.15rem;
	}
	.ctl-wrap {
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
		flex: 1 1 auto;
		min-height: 0;
		transition: opacity 0.15s ease;
	}
	.ctl-wrap.dimmed {
		opacity: 0.4;
		pointer-events: none;
	}
	/* Side panel sections sit directly in the panel: no card, a rule between them. */
	.group {
		display: flex;
		flex-direction: column;
		gap: 0.45rem;
		padding: 0.5rem 0.1rem 0.6rem;
		border-bottom: 1px solid #eee;
	}
	.group-title {
		font-size: 0.68rem;
		font-weight: 700;
		letter-spacing: 0.04em;
		text-transform: uppercase;
		color: #9aa0aa;
	}
	/* Segmented control (Info / Bubbles / Walks) for the hover mode. */
	.seg {
		display: flex;
		gap: 2px;
		background: #eef0f4;
		border: 1px solid #e6e8ec;
		border-radius: 8px;
		padding: 2px;
	}
	.seg button {
		flex: 1;
		font: inherit;
		font-size: 0.72rem;
		font-weight: 600;
		cursor: pointer;
		background: transparent;
		border: none;
		color: #6b7280;
		padding: 0.3rem 0.2rem;
		border-radius: 6px;
	}
	.seg button:hover {
		color: #333;
	}
	.seg button.active {
		background: #fff;
		color: #0e7490;
		box-shadow: 0 1px 2px rgba(16, 24, 40, 0.1);
	}

	/* Pinned primary controls sit a touch brighter than the tabbed panel below. */
	.primary {
		gap: 0.5rem;
	}

	/* The sidebar's top-level tabs (Inspect / Settings). */
	.side-tabs {
		display: flex;
		gap: 2px;
		background: #eef0f4;
		border: 1px solid #e6e8ec;
		border-radius: 8px;
		padding: 2px;
	}
	.side-tabs button {
		flex: 1;
		font: inherit;
		font-size: 0.72rem;
		font-weight: 600;
		cursor: pointer;
		background: transparent;
		border: none;
		color: #6b7280;
		padding: 0.3rem 0.2rem;
		border-radius: 6px;
	}
	.side-tabs button:hover {
		color: #333;
	}
	.side-tabs button.active {
		background: #fff;
		color: #2563eb;
		box-shadow: 0 1px 2px rgba(16, 24, 40, 0.1);
	}
	.ctl-panel {
		gap: 0.6rem;
	}
	.sample-empty p {
		margin: 0;
		font-size: 0.74rem;
		line-height: 1.45;
		color: #4b5563;
	}
	.sample-empty code {
		font-size: 0.7rem;
	}
	.sample-empty a {
		font-size: 0.74rem;
		color: #6d28d9;
		text-decoration: none;
	}
	a.sample-add {
		color: #fff;
		text-align: center;
	}
	.sample-add {
		font: inherit;
		font-size: 0.78rem;
		font-weight: 600;
		cursor: pointer;
		border: 1px solid #0e7490;
		background: #0e7490;
		color: #fff;
		padding: 0.35rem 0.5rem;
		border-radius: 7px;
	}

	/* Compact checkbox rows (node-info field picker). */
	.check {
		display: flex;
		align-items: center;
		gap: 0.4rem;
		color: #333;
		cursor: pointer;
	}
	.check input {
		width: 15px;
		height: 15px;
		accent-color: #2563eb;
		cursor: pointer;
	}

	/* Toggle switch. */
	.switch {
		display: flex;
		align-items: flex-start;
		gap: 0.55rem;
		cursor: pointer;
	}
	.switch input {
		position: absolute;
		opacity: 0;
		width: 0;
		height: 0;
	}
	.track {
		flex: 0 0 auto;
		position: relative;
		width: 32px;
		height: 18px;
		margin-top: 1px;
		border-radius: 999px;
		background: #d3d6dd;
		transition: background 0.15s ease;
	}
	.thumb {
		position: absolute;
		top: 2px;
		left: 2px;
		width: 14px;
		height: 14px;
		border-radius: 50%;
		background: #fff;
		box-shadow: 0 1px 2px rgba(0, 0, 0, 0.25);
		transition: transform 0.15s ease;
	}
	.switch input:checked + .track {
		background: #2563eb;
	}
	.switch input:checked + .track .thumb {
		transform: translateX(14px);
	}
	.switch input:focus-visible + .track {
		outline: 2px solid #2563eb;
		outline-offset: 2px;
	}
	.switch-text {
		display: flex;
		flex-direction: column;
		line-height: 1.25;
	}
	.switch-label {
		color: #333;
	}
	.switch-sub {
		color: #9aa0aa;
		font-size: 0.7rem;
	}
	.switch-sub.note {
		color: #b45309;
	}

	/* Length-label slider: five stops, ticks named under the track. */
	.length-labels {
		display: flex;
		flex-direction: column;
		gap: 0.15rem;
		margin-top: 0.15rem;
	}
	.length-labels-head {
		display: flex;
		justify-content: space-between;
		align-items: baseline;
	}
	.length-labels-value {
		color: #2563eb;
		font-size: 0.72rem;
		font-variant-numeric: tabular-nums;
	}
	.length-labels input {
		width: 100%;
		margin: 0;
		accent-color: #2563eb;
	}
	.length-labels-ticks {
		display: flex;
		justify-content: space-between;
		color: #9aa0aa;
		font-size: 0.65rem;
	}
	/* A disabled switch (a reference-anchored knob while a free mode is active). */
	.switch:has(input:disabled) {
		cursor: default;
		opacity: 0.45;
	}

	/* Layout-mode picker — the primary layout control. */
	/* Settings fits the column: Simplify and View keep their height, and Layout
	   takes what is left, its mode list shrinking (and scrolling) down to about one
	   row. Past that floor the Layout section scrolls (e.g. the assembly options),
	   and in a really short column the whole sidebar does; nothing overlaps. */
	.layout-panel {
		flex: 1 1 auto;
		min-height: 210px;
		overflow-y: auto;
	}
	.mode-picker {
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
		flex: 1 1 auto;
		/* the family toggle plus one row of the mode list */
		min-height: 124px;
	}
	/* Segmented control that splits the two layout families apart. */
	.assembly-parts {
		display: flex;
		flex-direction: column;
		gap: 0.3rem;
		margin-top: 0.5rem;
		padding: 0.5rem 0.6rem;
		border: 1px solid #e3e6eb;
		border-radius: 8px;
		font-size: 0.76rem;
		color: #374151;
	}
	.assembly-parts label {
		display: flex;
		align-items: center;
		gap: 0.4rem;
		cursor: pointer;
	}
	.assembly-parts .parts-title {
		font-size: 0.66rem;
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.04em;
		color: #9ca3af;
		margin-top: 0.2rem;
	}
	.assembly-parts select {
		font: inherit;
		padding: 0.1rem 0.25rem;
		border: 1px solid #cbd0d8;
		border-radius: 6px;
		background: #fff;
	}
	.assembly-hint {
		margin: 0;
		color: #6b7280;
	}
	.link-btn {
		font: inherit;
		padding: 0;
		border: none;
		background: none;
		color: #2563eb;
		cursor: pointer;
		text-decoration: underline;
	}
	.simplify {
		display: flex;
		flex-direction: column;
		gap: 0.3rem;
	}
	.sites-threshold {
		display: flex;
		align-items: center;
		gap: 0.4rem;
		font-size: 0.74rem;
		color: #6b7280;
	}
	.sites-threshold select {
		font: inherit;
		padding: 0.15rem 0.3rem;
		border: 1px solid #cbd0d8;
		border-radius: 6px;
		background: #fff;
		color: #222;
	}
	.family-toggle button:disabled {
		opacity: 0.45;
		cursor: not-allowed;
	}
	.family-toggle {
		display: flex;
		gap: 2px;
		padding: 2px;
		background: #eef0f3;
		border-radius: 8px;
	}
	.family-toggle button {
		flex: 1;
		font: inherit;
		font-size: 0.72rem;
		font-weight: 600;
		padding: 0.35rem 0.3rem;
		border: none;
		border-radius: 6px;
		background: transparent;
		color: #6b7280;
		cursor: pointer;
	}
	.family-toggle button.active {
		background: #fff;
		color: #1a1a1a;
		box-shadow: 0 1px 2px rgba(0, 0, 0, 0.12);
	}
	.family-toggle button:focus-visible {
		outline: 2px solid #2563eb;
		outline-offset: 1px;
	}
	/* Backbone picker inside the reference-based layout options (the /gfa page). */
	.backbone-pick {
		display: flex;
		align-items: center;
		gap: 0.4rem;
		margin-top: 0.5rem;
		font-size: 0.76rem;
		color: #6b7280;
	}
	.backbone-label {
		flex: 0 0 auto;
	}
	.backbone-pick select {
		flex: 1 1 auto;
		min-width: 0;
		font: inherit;
		font-size: 0.78rem;
		padding: 0.3rem 0.4rem;
		border: 1px solid #cbd0d8;
		border-radius: 6px;
		background: #fff;
		color: #222;
		cursor: pointer;
	}
	.backbone-note {
		margin: 0.5rem 0 0;
		font-size: 0.74rem;
		line-height: 1.35;
		color: #5b6472;
		background: #f4f6fa;
		border: 1px solid #e3e7ee;
		border-radius: 6px;
		padding: 0.35rem 0.5rem;
	}

	/* Node-inspector header actions (gear + close) and the gear settings popover. */
	.insp-actions {
		display: flex;
		align-items: center;
		gap: 0.15rem;
	}
	/* Gear + close share one square, flex-centred box so the two glyphs line up
	   despite their different sizes and metrics. */
	.insp-gear,
	.insp-close {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 1.3rem;
		height: 1.3rem;
		padding: 0;
		line-height: 1;
		border-radius: 5px;
	}
	.insp-gear {
		border: none;
		background: transparent;
		color: #9aa0aa;
		font-size: 0.8rem;
		cursor: pointer;
	}
	.insp-gear:hover,
	.insp-gear.active {
		color: #e5e7eb;
		background: rgba(255, 255, 255, 0.08);
	}
	.ni-settings {
		display: flex;
		flex-direction: column;
		gap: 0.2rem;
		margin: 0.1rem 0 0.35rem;
		padding: 0.4rem;
		border-radius: 6px;
		background: rgba(255, 255, 255, 0.05);
	}
	.ni-settings-title {
		font-size: 0.64rem;
		font-weight: 600;
		text-transform: uppercase;
		letter-spacing: 0.03em;
		color: #9aa0aa;
	}
	.ni-settings .check {
		color: #d7dae0;
		font-size: 0.72rem;
	}
	.ni-settings .check.disabled {
		opacity: 0.45;
		cursor: default;
	}
	.ni-settings-note {
		font-size: 0.68rem;
		line-height: 1.3;
		color: #8b909a;
	}

	/* Named-haplotype panel (the /gfa page). */
	/* The haplotype list takes whatever height the column has left, and scrolls
	   inside itself; past a minimum the whole sidebar scrolls instead. */
	.haplo {
		gap: 0.4rem;
		flex: 1 1 auto;
		min-height: 220px;
	}
	.haplo-head {
		display: flex;
		flex-direction: column;
		line-height: 1.25;
	}
	.haplo-filter {
		font: inherit;
		font-size: 0.78rem;
		padding: 0.25rem 0.4rem;
		border: 1px solid #d3d6dd;
		border-radius: 6px;
		background: #fff;
		color: #333;
	}
	.haplo-filter:focus {
		outline: 2px solid #2563eb;
		outline-offset: -1px;
		border-color: #2563eb;
	}
	.haplo-list {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 2px;
		flex: 1 1 0;
		min-height: 80px;
		overflow-y: auto;
	}
	.haplo-row {
		display: flex;
		align-items: stretch;
		gap: 2px;
	}
	.haplo-item {
		display: flex;
		align-items: baseline;
		gap: 0.4rem;
		flex: 1 1 auto;
		min-width: 0;
		font: inherit;
		font-size: 0.78rem;
		text-align: left;
		cursor: pointer;
		background: #fff;
		border: 1px solid #eee;
		border-radius: 6px;
		padding: 0.25rem 0.45rem;
		color: #333;
	}
	.haplo-item:hover {
		border-color: #c7b8ec;
		background: #faf7ff;
	}
	.haplo-item.active {
		border-color: #7c3aed;
		background: #f3ecff;
		box-shadow: inset 0 0 0 1px rgba(124, 58, 237, 0.35);
	}
	.haplo-item.hovering {
		border-color: #c7b8ec;
		background: #faf7ff;
	}
	.haplo-straighten {
		flex: 0 0 auto;
		font-size: 0.8rem;
		line-height: 1;
		cursor: pointer;
		border: 1px solid #eee;
		background: #fff;
		border-radius: 6px;
		padding: 0 0.35rem;
		filter: grayscale(1);
		opacity: 0.55;
	}
	.haplo-straighten:hover {
		border-color: #c7b8ec;
		background: #faf7ff;
		filter: none;
		opacity: 1;
	}
	.haplo-straighten.active {
		border-color: #7c3aed;
		background: #f3ecff;
		box-shadow: inset 0 0 0 1px rgba(124, 58, 237, 0.35);
		filter: none;
		opacity: 1;
	}
	/* Live slow-layout tip: an actionable amber card above the controls. */
	.slow-tip {
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
		background: #fdf1dd;
		border: 1px solid #f0d9a8;
		border-radius: 9px;
		padding: 0.6rem 0.7rem;
		margin-bottom: 0.7rem;
	}
	.slow-tip-text {
		font-size: 0.78rem;
		line-height: 1.4;
		color: #7a4f07;
	}
	.slow-tip-actions {
		display: flex;
		flex-wrap: wrap;
		gap: 0.4rem;
		align-items: center;
	}
	.slow-tip-cta {
		font: inherit;
		font-size: 0.76rem;
		font-weight: 600;
		cursor: pointer;
		border: 1px solid #e0b667;
		background: #fff;
		color: #92600b;
		padding: 0.3rem 0.55rem;
		border-radius: 6px;
	}
	.slow-tip-cta:hover {
		background: #fff8ec;
	}
	.slow-tip-dismiss {
		font: inherit;
		font-size: 0.74rem;
		cursor: pointer;
		border: none;
		background: none;
		color: #b07d2a;
		padding: 0.3rem 0.3rem;
		text-decoration: underline;
	}
	.slow-tip-dismiss:hover {
		color: #7a4f07;
	}

	.haplo-load {
		font: inherit;
		font-size: 0.78rem;
		font-weight: 600;
		cursor: pointer;
		border: 1px solid #d1c4f0;
		background: #f6f2ff;
		color: #5b21b6;
		padding: 0.35rem 0.5rem;
		border-radius: 7px;
		text-align: left;
	}
	.haplo-load:hover {
		background: #efe7ff;
		border-color: #c7b8ec;
	}
	.hl-dot {
		flex: 0 0 auto;
		width: 8px;
		height: 8px;
		border-radius: 50%;
		align-self: center;
	}
	.hl-name {
		font-weight: 600;
		color: #1f2430;
		/* The name matters most: the span gives way first (its large shrink
		   weight), then the hap, and only then does the name truncate. Long path
		   names (e.g. rGFA/odgi "gi|568815592:32578768-32589835") still truncate
		   rather than shove the columns out of the box; the full name stays in the
		   row's title tooltip. */
		flex: 0 1 auto;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.hl-hap {
		flex: 0 20 auto;
		min-width: 0;
		overflow: hidden;
		white-space: nowrap;
		color: #9aa0aa;
		font-size: 0.7rem;
	}
	.hl-span {
		flex: 0 100 auto;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		margin-left: auto;
		color: #9aa0aa;
		font-size: 0.7rem;
		font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
		white-space: nowrap;
	}
	.haplo-empty {
		list-style: none;
		font-size: 0.74rem;
		color: #9aa0aa;
		padding: 0.3rem 0.2rem;
	}
	.haplo-clear {
		font: inherit;
		font-size: 0.76rem;
		cursor: pointer;
		border: 1px solid #d3d6dd;
		background: #fff;
		color: #5b21b6;
		padding: 0.25rem 0.5rem;
		border-radius: 6px;
	}
	.haplo-clear:hover {
		background: #f6f2ff;
		border-color: #c7b8ec;
	}
	/* Straighten clear — tinted to match the active 📐 toggle so it's clearly its
	   companion (the list can be long, so this is how you undo without hunting). */
	.straighten-clear {
		border-color: #c7b8ec;
		background: #f3ecff;
		font-weight: 600;
	}
	.straighten-clear:hover {
		background: #e9dcff;
		border-color: #7c3aed;
	}
	/* Active node-filter chip at the top of the haplotype panel. */
	.haplo-nodefilter {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.4rem;
		width: 100%;
		font: inherit;
		font-size: 0.72rem;
		cursor: pointer;
		border: 1px solid #bfdbfe;
		background: #eff6ff;
		color: #1d4ed8;
		padding: 0.25rem 0.45rem;
		border-radius: 6px;
		text-align: left;
	}
	.haplo-nodefilter:hover {
		background: #dbeafe;
	}
	.haplo-nodefilter code {
		background: rgba(37, 99, 235, 0.12);
		padding: 0 3px;
		border-radius: 3px;
	}
	.hnf-x {
		flex: 0 0 auto;
		font-weight: 600;
		white-space: nowrap;
	}
	/* Node-inspector "filter haplotypes through this node" control. */
	.ni-haplo {
		display: flex;
		flex-direction: column;
		gap: 0.25rem;
	}
	.ni-haplo-btn {
		font: inherit;
		font-size: 0.72rem;
		font-weight: 600;
		cursor: pointer;
		border: 1px solid #d1c4f0;
		background: #f6f2ff;
		color: #5b21b6;
		padding: 0.28rem 0.4rem;
		border-radius: 6px;
		text-align: left;
		line-height: 1.3;
	}
	.ni-haplo-btn:hover {
		background: #efe7ff;
		border-color: #c7b8ec;
	}
	.ni-haplo-btn.active {
		border-color: #7c3aed;
		background: linear-gradient(90deg, #7c3aed, #db2777);
		color: #fff;
	}
	.ni-haplo-hint {
		font-size: 0.66rem;
		line-height: 1.3;
		color: #9aa0aa;
	}
	/* Bubble/walk block in the node inspector. */
	.ni-bubble {
		display: flex;
		flex-direction: column;
		gap: 0.2rem;
		padding-top: 0.3rem;
		border-top: 1px solid #eceef2;
	}
	.ni-bubble-title {
		font-size: 0.64rem;
		font-weight: 700;
		letter-spacing: 0.03em;
		text-transform: uppercase;
		color: #0e7490;
	}
	.tb-more {
		opacity: 0.7;
	}
	.ni-exit-note {
		font-size: 0.66rem;
		line-height: 1.3;
		color: #0e7490;
	}
	/* Floating "tracing X" badge over the graph while a haplotype is pinned. */
	.trace-badge {
		position: absolute;
		top: 10px;
		/* Clear of the canvas's reset button, which owns the very corner. */
		right: 44px;
		z-index: 6;
		display: flex;
		align-items: center;
		gap: 0.4rem;
		padding: 0.25rem 0.5rem 0.25rem 0.6rem;
		border-radius: 999px;
		background: rgba(11, 13, 18, 0.82);
		border: 1px solid rgba(154, 163, 178, 0.35);
		color: #e6e9ef;
		font-size: 0.76rem;
	}
	.trace-badge b {
		font-weight: 600;
		color: #fff;
	}
	/* Legend of the pinned comparison set, top-right over the graph. */
	.trace-legend {
		position: absolute;
		top: 10px;
		right: 44px;
		z-index: 6;
		display: flex;
		flex-direction: column;
		gap: 0.2rem;
		max-width: 260px;
		max-height: calc(100% - 20px);
		overflow-y: auto;
		padding: 0.35rem 0.5rem;
		border-radius: 10px;
		background: rgba(11, 13, 18, 0.82);
		border: 1px solid rgba(154, 163, 178, 0.35);
		color: #e6e9ef;
		font-size: 0.75rem;
	}
	.tl-row {
		display: flex;
		align-items: center;
		gap: 0.4rem;
	}
	.tl-name {
		flex: 1;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.tl-clear {
		align-self: flex-end;
		margin-top: 0.15rem;
		background: none;
		border: none;
		color: #cbd3e0;
		font: inherit;
		font-size: 0.72rem;
		cursor: pointer;
		text-decoration: underline;
		padding: 0;
	}
	.tl-clear:hover {
		color: #fff;
	}
	.tb-dot {
		flex: 0 0 auto;
		width: 9px;
		height: 9px;
		border-radius: 50%;
	}
	.tb-close {
		background: none;
		border: none;
		color: #cbd3e0;
		font-size: 1rem;
		line-height: 1;
		cursor: pointer;
		padding: 0 0.1rem;
	}
	.tb-close:hover {
		color: #fff;
	}

	.disco {
		font: inherit;
		font-size: 0.82rem;
		cursor: pointer;
		border: 1px solid #d1c4f0;
		background: #f6f2ff;
		color: #5b21b6;
		padding: 0.32rem 0.5rem;
		border-radius: 8px;
		white-space: nowrap;
		text-align: center;
	}
	.disco:hover:not(:disabled) {
		background: #efe7ff;
	}
	.disco.on {
		border-color: #7c3aed;
		background: linear-gradient(90deg, #7c3aed, #db2777);
		color: #fff;
		box-shadow: 0 0 0 1px rgba(124, 58, 237, 0.3);
	}
	.disco:disabled {
		opacity: 0.7;
		cursor: default;
	}
	.action {
		font: inherit;
		font-size: 0.8rem;
		cursor: pointer;
		border: 1px solid #d3d6dd;
		background: #fff;
		color: #333;
		padding: 0.3rem 0.5rem;
		border-radius: 8px;
		text-align: center;
	}
	.action:hover {
		border-color: #9aa0aa;
		background: #f6f7f9;
	}
	/* The graph view's own buttons, top right over the graph: export and its ⚙ menu. */
	.hl-more {
		margin-left: 0.3em;
		color: #9aa0aa;
		font-weight: 400;
	}
	.graph-tools {
		position: absolute;
		top: 6px;
		right: 6px;
		z-index: 6;
		display: flex;
		gap: 4px;
	}
	.gt-btn {
		font: inherit;
		font-size: 0.72rem;
		font-weight: 600;
		cursor: pointer;
		background: rgba(18, 21, 28, 0.85);
		color: #e6ebf5;
		border: 1px solid rgba(140, 155, 180, 0.35);
		border-radius: 6px;
		padding: 0.15rem 0.45rem;
	}
	.gt-btn {
		display: inline-flex;
		align-items: center;
	}
	:global(svg.cam) {
		display: block;
	}
	.gt-btn:hover,
	.gt-btn.active {
		background: rgba(56, 189, 248, 0.25);
		border-color: rgba(56, 189, 248, 0.7);
	}
	.graph-settings-pop {
		position: fixed;
		z-index: 40;
		width: 300px;
		overflow-y: auto;
		overscroll-behavior: contain;
		background: #fff;
		color: #1f2937;
		border: 1px solid #e5e7eb;
		border-radius: 9px;
		padding: 0.5rem 0.75rem 0.6rem;
		box-shadow: 0 8px 26px rgba(0, 0, 0, 0.25);
		font-size: 0.8rem;
		display: flex;
		flex-direction: column;
	}
	.graph-settings-pop .layout-panel {
		min-height: 0;
		overflow: visible;
	}
	.gsp-title {
		font-size: 0.72rem;
		font-weight: 700;
		letter-spacing: 0.04em;
		text-transform: uppercase;
		color: #9aa0aa;
	}
	.settings-moved {
		margin: 0;
		font-size: 0.72rem;
		color: #6b7280;
		line-height: 1.4;
	}
	.stage {
		flex: 1 1 auto;
		min-width: 0;
		min-height: 300px;
		position: relative;
		border: 1px solid #eee;
		border-radius: 8px;
		overflow: hidden;
		background: #0b0d12;
	}
	/* When the MSA panel is open below it, the graph must be free to shrink so the
	   two together don't overflow the column (which would flicker a scrollbar and
	   thrash both canvases' resize observers). */
	.stage.msa-open {
		min-height: 140px;
	}

	/* MSA view split panel below the graph. Fixed (drag-resizable) height, so
	   the graph above it (flex:1) yields the remaining space. */
	.msa-split {
		flex: 0 0 auto;
		display: flex;
		flex-direction: column;
		min-height: 0;
		border: 1px solid #eee;
		border-radius: 8px;
		overflow: hidden;
	}
	.msa-resize {
		height: 8px;
		flex: 0 0 auto;
		cursor: ns-resize;
		background: repeating-linear-gradient(
			90deg,
			transparent 0 6px,
			rgba(140, 155, 180, 0.5) 6px 10px
		);
		background-position: center;
		background-size: 32px 2px;
		background-repeat: no-repeat;
		background-color: rgba(140, 155, 180, 0.12);
	}
	.msa-resize:hover {
		background-color: rgba(140, 155, 180, 0.28);
	}
	.msa-split-inner {
		flex: 1 1 auto;
		min-height: 0;
	}
	/* On narrow screens, the graph first and the sidebar under it. */
	@media (max-width: 640px) {
		.body {
			flex-direction: column;
		}
		.sidebar {
			flex-basis: auto;
			order: 2;
		}
		/* More graph on a phone: the inspector no longer overlaps it (it flows below),
		   so give the canvas a taller frame. */
		.stage {
			min-height: 60vh;
		}
		/* The .inspector override lives after its base rule (search "position: static")
		   so it isn't undone by source order. */
	}
	.overlay {
		position: absolute;
		inset: 0;
		display: flex;
		align-items: center;
		justify-content: center;
		text-align: center;
		color: #9aa3b2;
		background: rgba(11, 13, 18, 0.55);
		font-size: 0.9rem;
		padding: 0 1.5rem;
	}
	/* Non-blocking "still working" pill for in-place recomputes: sits in a corner
	   over the (still-visible, still-interactive) graph. */
	.msa-view-btn {
		display: block;
		width: 100%;
		margin-top: 0.5rem;
		padding: 0.35rem 0.6rem;
		font: inherit;
		font-size: 0.78rem;
		font-weight: 600;
		text-align: center;
		border: 1px solid rgba(103, 232, 249, 0.5);
		border-radius: 7px;
		background: rgba(103, 232, 249, 0.12);
		color: #0e7490;
		cursor: pointer;
	}
	.msa-view-btn:hover {
		background: rgba(103, 232, 249, 0.22);
	}
	.busy-badge {
		position: absolute;
		top: 10px;
		left: 50%;
		transform: translateX(-50%);
		display: flex;
		align-items: center;
		gap: 0.4rem;
		pointer-events: none;
		padding: 0.25rem 0.6rem;
		border-radius: 999px;
		background: rgba(11, 13, 18, 0.78);
		border: 1px solid rgba(154, 163, 178, 0.3);
		color: #cbd3e0;
		font-size: 0.76rem;
	}
	/* Note under the badge while the provisional preview is up on a slow locus,
	   explaining that the tracks are ready and the graph is still forming. */
	.preview-note {
		position: absolute;
		top: 42px;
		left: 50%;
		transform: translateX(-50%);
		max-width: min(90%, 30rem);
		pointer-events: none;
		text-align: center;
		padding: 0.3rem 0.7rem;
		border-radius: 8px;
		background: rgba(11, 13, 18, 0.7);
		border: 1px solid rgba(154, 163, 178, 0.25);
		color: #cbd3e0;
		font-size: 0.74rem;
		line-height: 1.45;
	}
	.spinner {
		width: 12px;
		height: 12px;
		border-radius: 50%;
		border: 2px solid rgba(154, 163, 178, 0.35);
		border-top-color: #a9c7ff;
		animation: spin 0.7s linear infinite;
	}
	@keyframes spin {
		to {
			transform: rotate(360deg);
		}
	}
	.overlay.fetching {
		background: rgba(11, 13, 18, 0.88);
	}
	.overlay.fetching > span {
		display: inline-flex;
		align-items: center;
		gap: 0.5rem;
	}
	.overlay-warning {
		display: inline-block;
		margin-top: 0.4rem;
		max-width: 32rem;
		color: #fbbf24;
		font-size: 0.78rem;
		line-height: 1.4;
	}
	.sw {
		display: inline-block;
		width: 22px;
		height: 5px;
		border-radius: 2px;
	}
	.sw.backbone {
		background: #f2f4f8;
		border: 1px solid #ccc;
	}
	.sw.grad {
		width: 60px;
		background: linear-gradient(90deg, rgb(255, 214, 10), rgb(214, 30, 30));
	}
	/* Discrete-bubble swatch: a few well-separated golden-angle hues. */
	.sw.bubbles {
		width: 60px;
		background: linear-gradient(
			90deg,
			hsl(0, 68%, 55%) 0 25%,
			hsl(137.5, 68%, 55%) 25% 50%,
			hsl(275, 68%, 55%) 50% 75%,
			hsl(52.5, 68%, 55%) 75% 100%
		);
	}
	/* Color-by picker, folded into the on-graph legend at the foot of the canvas. */
	.color-select {
		font: inherit;
		font-size: 0.78em;
		color: #333;
		background: #fff;
		border: 1px solid #d7dae0;
		border-radius: 6px;
		padding: 1px 4px;
		cursor: pointer;
	}
	.color-select:focus-visible {
		outline: 2px solid #2563eb;
		outline-offset: 1px;
	}
	.muted {
		color: #888;
	}
	.coord {
		font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
		color: #2563eb;
		white-space: nowrap;
	}
	code {
		background: #f0f0f0;
		padding: 0 4px;
		border-radius: 4px;
	}
	/* Floating node inspector, overlaid on the graph while a node is selected. */
	.inspector {
		position: absolute;
		top: 10px;
		left: 10px;
		/* Above the passive hover/trace readouts (z-index 6): on a narrow screen the
		   inspector spans nearly the full width, so a top-right trace badge would
		   otherwise land on top of the × and steal the tap. The interactive panel
		   always wins over a passive badge. */
		z-index: 7;
		/* Deliberately compact: this floats over the graph, so every millimetre it
		   gives back is graph the user can see. Narrow column, small type, tight
		   gaps — it stays a readout, not a sidebar. */
		width: 216px;
		max-width: calc(100% - 20px);
		max-height: calc(100% - 20px);
		overflow: auto;
		display: flex;
		flex-direction: column;
		gap: 0.4rem;
		font-size: 0.74rem;
		line-height: 1.35;
		background: #fff;
		border: 1px solid #d7dbe2;
		border-radius: 7px;
		padding: 0.4rem 0.5rem;
		box-shadow: 0 10px 28px rgba(16, 24, 40, 0.22);
	}
	/* Phone: drop the inspector below the graph instead of floating over it — on a
	   small screen the overlay covers most of the canvas. As a normal-flow child of
	   .stage-col it sits right under the graph, full width, and grows to fit. This
	   block must follow the base .inspector rule above so source order doesn't undo
	   `position: static`. */
	@media (max-width: 640px) {
		.inspector {
			position: static;
			width: auto;
			max-width: 100%;
			max-height: none;
		}
	}
	/* Docked in the Inspect tab: in the panel's flow, not over the graph. */
	.insp-dock:empty {
		display: none;
	}
	.insp-dock .inspector {
		position: static;
		width: auto;
		max-width: none;
		max-height: none;
		overflow: visible;
		box-shadow: 0 1px 2px rgba(15, 23, 42, 0.05);
		border: 1px solid #e2e8f0;
		border-radius: 8px;
		padding: 0.5rem 0.6rem 0.6rem;
		margin: 0.1rem 0 0.6rem;
		background: #f8fafc;
	}
	.insp-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.4rem;
		/* The header row is only a label plus two icon buttons — pull it in tight so
		   it doesn't cost a full line of height. */
		margin: -0.15rem 0 -0.2rem;
	}
	.insp-title {
		font-weight: 600;
		font-size: 0.72rem;
		text-transform: uppercase;
		letter-spacing: 0.05em;
		color: #6b7280;
	}
	/* The gene inspector still names its subject in the header (there's no field
	   list to move it into), so opt that chip out of the header's label styling. */
	.insp-title code {
		background: #eef1f5;
		padding: 0 3px;
		border-radius: 3px;
		font-size: 0.72rem;
		text-transform: none;
		letter-spacing: 0;
	}
	.insp-explain {
		margin: 0;
		font-size: 0.7rem;
		line-height: 1.4;
		color: #4b5563;
		background: #f6f8fc;
		border: 1px solid #e3e7ee;
		border-radius: 6px;
		padding: 0.35rem 0.45rem;
	}
	.insp-explain b {
		color: #1f2430;
	}
	.insp-close {
		flex: 0 0 auto;
		background: none;
		border: none;
		font-size: 1rem;
		color: #98a0ac;
		cursor: pointer;
	}
	.insp-close:hover {
		color: #1f2430;
	}
	.ni-fields {
		display: flex;
		flex-direction: column;
		gap: 0.15rem;
	}
	.ni-key {
		color: #9aa0aa;
		font-size: 0.64rem;
		text-transform: uppercase;
		letter-spacing: 0.04em;
		margin-right: 0.15rem;
	}
	/* Node ID sits at the top of the field list, so it gets the code chip the
	   header used to carry. */
	.ni-sub {
		color: #6b7280;
		font-size: 0.7rem;
		padding-left: 0.6rem;
	}
	.ni-field code {
		background: #eef1f5;
		padding: 0 3px;
		border-radius: 3px;
		font-size: 0.72rem;
	}
	.ni-seq {
		display: flex;
		flex-direction: column;
		gap: 0.2rem;
	}
	.ni-seq-head {
		display: flex;
		align-items: center;
		gap: 0.5rem;
	}
	.copy {
		font: inherit;
		font-size: 0.72rem;
		cursor: pointer;
		border: 1px solid #d3d6dd;
		background: #fff;
		color: #333;
		padding: 0.05rem 0.4rem;
		border-radius: 4px;
	}
	.copy:hover {
		border-color: #9aa0aa;
		background: #f6f7f9;
	}
	.seq-box {
		width: 100%;
		box-sizing: border-box;
		resize: vertical;
		font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
		font-size: 0.68rem;
		line-height: 1.4;
		color: #1f2937;
		background: #fff;
		border: 1px solid #e5e7eb;
		border-radius: 4px;
		padding: 0.35rem 0.45rem;
		white-space: pre-wrap;
		word-break: break-all;
	}
	.endpoints {
		display: flex;
		flex-direction: column;
		gap: 0.3rem;
		font-size: 0.72rem;
		background: #fffbeb;
		border: 1px solid #fde68a;
		border-radius: 6px;
		padding: 0.4rem 0.5rem;
	}
	.endpoints .exit-note {
		font-size: 0.7rem;
	}
	.erow {
		display: flex;
		align-items: center;
		gap: 0.4rem;
		flex-wrap: wrap;
	}
	.etag {
		font-weight: 600;
		padding: 0.05rem 0.4rem;
		border-radius: 4px;
		white-space: nowrap;
		background: #fef3c7;
		color: #92400e;
		align-self: flex-start;
	}
	.chip {
		background: #fff;
		border: 1px solid #e5e7eb;
		border-radius: 4px;
		padding: 0.05rem 0.4rem;
		font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
		font-size: 0.74rem;
	}
	.exit-note {
		margin: 0;
		font-size: 0.8rem;
		line-height: 1.45;
		color: #4b5563;
	}
	.exit-more {
		font: inherit;
		font-size: 0.8rem;
		font-weight: 600;
		cursor: pointer;
		border: 1px solid #bfdbfe;
		background: #eff6ff;
		color: #1d4ed8;
		padding: 0.35rem 0.5rem;
		border-radius: 7px;
		text-align: center;
	}
	.exit-more:hover {
		background: #dbeafe;
		border-color: #93c5fd;
	}
</style>
