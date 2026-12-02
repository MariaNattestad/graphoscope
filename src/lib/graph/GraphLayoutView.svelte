<script lang="ts">
	// Reference-anchored "stringy" graph layout (ported from mini-web-viz-for-gfa).
	// Each segment is drawn as a strand whose length ∝ its sequence length; the
	// reference/backbone path is pinned to a straight horizontal line and variant
	// bubbles are laid out above it (in lanes, or force-relaxed, depending on the
	// mode). The layout runs in a Web Worker so a
	// dense subgraph never freezes the tab. Graph simplification happens upstream,
	// so this component just lays out and draws whatever graph it's given.
	import { onDestroy, untrack, type Snippet } from 'svelte';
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
	import PileupPanel, { walkPickColors, type PileupStatus } from '../reads/PileupPanel.svelte';
	import SampleBox from '../reads/SampleBox.svelte';
	import { base } from '$app/paths';
	import CallCard from '../reads/CallCard.svelte';
	import VcfVariantCard from '../reads/VcfVariantCard.svelte';
	import VcfRecords from '../reads/VcfRecords.svelte';
	import type { VcfFieldDocs, VcfVariant } from '../reads/vcf';
	import { buildNodePlaces, buildReadTrack, complement, LOW_MAPQ, revcomp, type PlacedRead } from '../reads/model';
	import { callPosition, placeCalls, vcfExactCall, vcfGraphCall, vcfPositionCall, type GraphCall, type RefBase } from '../reads/calls';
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
	import Icon, { type IconName } from '../Icon.svelte';
	import { tips } from '../tips';
	import SettingsMenu from '../settings/SettingsMenu.svelte';
	import SettingsSection from '../settings/SettingsSection.svelte';
	import SettingsChoice from '../settings/SettingsChoice.svelte';
	import SettingsSwitch from '../settings/SettingsSwitch.svelte';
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
	import { COLOR_MODES, legendGradientCss, heatmapModeColor, darkTheme, lightTheme, BACKBONE_COLOR, type ColorMode } from './colors';
	import { trackEvent } from '../analytics';
	import { transcriptsInRange, representativeTranscripts, type Transcript } from '../geneTrack';
	import type { RefKey } from '../genes';
	import {
		LENGTH_LABEL_DEFAULT,
		LENGTH_LABEL_STEPS,
		BASES_STEPS,
		formatLengthLabels,
		formatRange,
		formatNote,
		type Note,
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
		reportExtra,
		hasTraversals = true,
		simplifyNote = null,
		windowedSubgraph = false,
		initialView = { marks: [] },
		hiddenSets = $bindable(new Set<number>()),
		onShowRawData,
		sample = null,
		grefWalks = [],
		onAddSample,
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
		/** More for the query report's popover on the global rail (the /gfa page's graph report). */
		reportExtra?: Snippet;
		/** Whether the graph has real haplotype walks / paths to trace. False for a
		 * reference-less GFA whose only "walk" is the computed backbone: walk-tracing
		 * and walk-coverage coloring are meaningless there, so the walk hover mode
		 * shows a note and the default coloring avoids coverage. Defaults to true (the
		 * hosted locus browser, whose walks load on demand). */
		hasTraversals?: boolean;
		/** Why this graph cannot be simplified, said under a switched-off Simplify
		 * choice (a GFA with no walks to tell alleles apart). Null where it can. */
		simplifyNote?: string | null;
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
		 * sample's popover even before there is one, with a button that opens the menu. */
		onAddSample?: () => void;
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
	/** Simplify off for one stretch of reference only (Off chosen while zoomed in,
	 * or `expand=`): its nodes are drawn in full inside the simplified graph. It
	 * stays where it was put: moving about the graph opens nothing. */
	let detailRange = $state<{ contig: string; start: number; end: number } | null>(untrack(() => initialView.expand ?? null));
	const opened = $derived(
		openSegs.length > 0 && inputGfa.reduced && discoWalksGfa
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
		simplifyMenuOpen = false;
		trackEvent('widget_interact', { widget: 'graph_layout', action: `simplify_${mode}` });
		onToggleSimplify?.();
	}

	// --- context-increase glow -------------------------------------------------
	// When the user re-queries the SAME locus with a larger context (from the query
	// pop-up, the "Increase context & re-query" button, or any other path — they all
	// funnel through the `context` prop and a new `gfa`), the graph gains nodes that
	// were outside the previous window. Glow those new nodes until the info message is
	// dismissed, and glow GREEN the ones that used to show as alt but now sit on the
	// reference walk. "Don't change the color scheme" — the glow is a halo behind the
	// node (see GraphCanvas), not a recolor.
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
	/** Base tiles on short nodes: those up to this many bp, or none (the default). */
	let basesStep = $state(Math.max(0, BASES_STEPS.indexOf(untrack(() => initialView.bases ?? null))));
	const basesMaxBp = $derived(BASES_STEPS[basesStep] ?? null);

	// The gene track drawn in a band under the backbone, inside the graph canvas. On
	// by default; switched off from the side panel.
	let showGeneTrack = $state(untrack(() => initialView.genes) ?? true);

	// What hovering a node does, on top of the always-on tooltip:
	//   'info'   — nothing extra (just the tooltip / click-to-inspect).
	//   'bubble' — light up every node of the bubble the hovered node belongs to,
	//              and show that bubble's shortest/longest path in the inspector.
	//   'walk'   — trace (disco-style) every haplotype walk that passes through the
	//              hovered node, each in its own color.
	// Info by default so nothing extra is computed until asked — the two richer modes
	// build an index over the graph (and walk mode may load the full-walk graph), so
	// on a large locus they carry a slow-down warning (see hoverModeHeavy). This is
	// Graphoscope's general rule: show context by default unless it slows the app, and
	// then keep it one switch away with a warning.
	let hoverMode = $state<'info' | 'bubble' | 'walk'>(untrack(() => (initialView.hover === 'bubble' ? 'bubble' : initialView.hover === 'walks' ? 'walk' : 'info')));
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

	// The page has three rails of buttons and one bar. The global rail, left of both
	// views, holds what belongs to the whole picture (counts, GFA, the sample, which
	// views are on, the link, the PNG, the theme). Each view has a rail of its own
	// inside its box. The bar between the two views is the inspector: what is
	// hovered or selected, the calls, and the key to the depth ribbons.
	/** The graph view is shown. Off: the pileup has the whole height. */
	let graphOpen = $state(untrack(() => initialView.graph ?? true));
	/** The popover open off the global rail. */
	let railPop = $state<'report' | 'sample' | null>(null);
	let railEl = $state<HTMLElement>();
	/** The graph rail's Simplify menu: on, off. */
	let simplifyMenuOpen = $state(false);
	let simplifyMenuEl = $state<HTMLElement>();
	let simplifyBtn = $state<HTMLElement>();
	/** The graph rail's Backbone menu (a GFA of the user's own): which walk or path is the straight axis. */
	let backboneMenuOpen = $state(false);
	let backboneMenuEl = $state<HTMLElement>();
	let backboneBtn = $state<HTMLElement>();
	const backboneMenuPos = $derived.by(() => {
		if (!backboneMenuOpen || !backboneBtn) return null;
		const r = backboneBtn.getBoundingClientRect();
		return { top: Math.max(8, Math.min(r.top - 4, window.innerHeight - 340)), left: r.right + 8 };
	});
	const simplifyMenuPos = $derived.by(() => {
		if (!simplifyMenuOpen || !simplifyBtn) return null;
		const r = simplifyBtn.getBoundingClientRect();
		return { top: Math.max(8, Math.min(r.top - 4, window.innerHeight - 250)), left: r.right + 8 };
	});
	/** The nodes the graph view has on screen (null: more than 200). */
	let graphVisibleSegs = $state.raw<string[] | null>(null);
	/** The bar's second row: everything about the selection. It opens and shuts by
	 * its button only, never because something was clicked. */
	let detailsOpen = $state(untrack(() => initialView.details ?? false));
	/** Which calls the bar steps through; the rest are drawn faint. */
	let callFilter = $state<CallFilter>(untrack(() => initialView.callfilter ?? 'all'));
	let callMenuOpen = $state(false);
	let callMenuEl = $state<HTMLElement>();
	/** The pileup's zoom buttons, off unless switched on in its settings. */
	let pileupZoomButtons = $state(untrack(() => initialView.zoombuttons ?? false));
	/** The key drawn in a corner of each view (so a PNG has it), each with its own switch. */
	// Shown or hidden as the link says; with nothing in the link, as this person
	// last left each one (kept in the browser). Only their own switching is kept:
	// a link that says otherwise is for that visit.
	const LEGEND_PREF = 'graphoscope:legend:';
	type LegendKey = 'legend' | 'depthlegend' | 'pileuplegend';
	const readLegendPref = (k: LegendKey): boolean | undefined => {
		try {
			const v = localStorage.getItem(LEGEND_PREF + k);
			return v == null ? undefined : v === '1';
		} catch {
			return undefined;
		}
	};
	let legendPrefs = $state<Record<LegendKey, boolean | undefined>>({
		legend: readLegendPref('legend'),
		depthlegend: readLegendPref('depthlegend'),
		pileuplegend: readLegendPref('pileuplegend')
	});
	let graphLegend = $state(untrack(() => initialView.legend ?? legendPrefs.legend ?? true));
	let depthLegend = $state(untrack(() => initialView.depthlegend ?? legendPrefs.depthlegend ?? true));
	/** The graph view's width: under 520 px its legends would cover the drawing, so they are left out. */
	let stageW = $state(1000);
	let stageH = $state(600);
	let pileupLegend = $state(untrack(() => initialView.pileuplegend ?? legendPrefs.pileuplegend ?? true));
	{
		const seen: Record<LegendKey, boolean> = { legend: graphLegend, depthlegend: depthLegend, pileuplegend: pileupLegend };
		$effect(() => {
			const now: Record<LegendKey, boolean> = { legend: graphLegend, depthlegend: depthLegend, pileuplegend: pileupLegend };
			untrack(() => {
				for (const k of Object.keys(now) as LegendKey[]) {
					if (now[k] === seen[k]) continue;
					seen[k] = now[k];
					legendPrefs[k] = now[k];
					try {
						localStorage.setItem(LEGEND_PREF + k, now[k] ? '1' : '0');
					} catch {
						// No storage (private mode): the choice lasts for this visit.
					}
				}
			});
		});
	}
	/** A legend's link parameter: said when it is off, and when it is on against this person's own choice. */
	const legendParam = (on: boolean, k: LegendKey) => (on ? (legendPrefs[k] === false ? '1' : null) : '0');
	/** The faint column the pileup draws through what is selected. */
	let pileupSpotlight = $state(untrack(() => initialView.spotlight ?? true));
	/** What the pileup shows, for the bar. */
	let pileStatus = $state<PileupStatus | null>(null);
	// A pileup with nothing to draw is a short strip with its message, and the
	// graph has the height. Only once it has stayed empty a moment: it is empty for
	// an instant every time it opens.
	let pileIdle = $state(false);
	$effect(() => {
		if (!pileStatus?.idle) {
			pileIdle = false;
			return;
		}
		const t = setTimeout(() => (pileIdle = true), 800);
		return () => clearTimeout(t);
	});
	$effect(() => {
		if (!railPop && !callMenuOpen && !simplifyMenuOpen && !backboneMenuOpen) return;
		const onDoc = (e: PointerEvent) => {
			const t = e.target as Node;
			if (railPop && !railEl?.contains(t)) railPop = null;
			if (callMenuOpen && !callMenuEl?.contains(t)) callMenuOpen = false;
			if (simplifyMenuOpen && !simplifyMenuEl?.contains(t) && !simplifyBtn?.contains(t)) simplifyMenuOpen = false;
			if (backboneMenuOpen && !backboneMenuEl?.contains(t) && !backboneBtn?.contains(t)) backboneMenuOpen = false;
		};
		const onKey = (e: KeyboardEvent) => {
			if (e.key !== 'Escape') return;
			railPop = null;
			callMenuOpen = false;
			simplifyMenuOpen = false;
			backboneMenuOpen = false;
		};
		window.addEventListener('pointerdown', onDoc);
		window.addEventListener('keydown', onKey);
		return () => {
			window.removeEventListener('pointerdown', onDoc);
			window.removeEventListener('keydown', onKey);
		};
	});
	// The graph view's own settings (its ⚙ menu): what applies to the graph view only.
	let graphSettingsOpen = $state(false);
	let graphGearBtn = $state<HTMLElement>();
	let graphSettingsPop = $state<HTMLElement>();
	const graphSettingsPos = $derived.by(() => {
		if (!graphSettingsOpen || !graphGearBtn) return null;
		// Beside the button column, over the drawing's left edge.
		const r = graphGearBtn.getBoundingClientRect();
		// As high as it needs to be to show whole: it starts level with the button and
		// moves up by what would not fit under it (its height is measured once drawn).
		const top = Math.max(8, Math.min(r.top, window.innerHeight - (graphSettingsH || 720) - 12));
		return { top, left: r.right + 8, maxH: Math.max(240, window.innerHeight - top - 12) };
	});
	let graphSettingsMenu = $state<HTMLElement>();
	let graphSettingsH = $state(0);
	$effect(() => {
		const el = graphSettingsMenu;
		if (!el) return;
		const measure = () => (graphSettingsH = el.scrollHeight + 2);
		measure();
		// Its sections grow and shrink with the settings: watch the columns, not the
		// menu, whose own box is capped at the window.
		const ro = new ResizeObserver(measure);
		for (const col of el.querySelectorAll('.sm-col')) ro.observe(col);
		return () => ro.disconnect();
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
	// A sample aligned to another graph is said at once: its popover opens.
	$effect(() => {
		if (sample?.graphMismatch) untrack(() => (railPop = 'sample'));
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
	// the heatmap is a flat uniform color; fall back to node length, which is always
	// meaningful. The picker lives in the on-graph legend at the foot of the canvas.
	const defaultColorMode: ColorMode = untrack(() => hasTraversals) ? 'coverage' : 'length';
	let colorMode = $state<ColorMode>(untrack(() => initialView.color) ?? defaultColorMode);
	const colorModeInfo = $derived(COLOR_MODES.find((m) => m.mode === colorMode) ?? COLOR_MODES[0]);
	// The legend swatch is drawn from the same ramp the canvas uses, so it tracks the
	// light/dark theme (the picker itself sits on the app's light chrome regardless).
	const legendTheme = $derived(lightMode ? lightTheme : darkTheme);

	// Which fields to surface about a node — in the hover tooltip and in the floating
	// inspector opened by clicking one. Configured from the gear menu inside that
	// inspector. A long sequence is cut to its first 40 bases in the tooltip.
	let showNodeId = $state(true);
	let showLength = $state(true);
	let showCoords = $state(true);
	let showSequence = $state(true);
	// Whether the inspector's field-settings popover (the gear menu) is open.
	let nodeFieldsOpen = $state(false);

	let selected = $state<string | null>(null);

	// The MSA view: a resizable split below the graph showing the reference plus
	// the haplotypes in a window, laid out base by base along the graph's nodes
	// (msa.ts; no alignment is computed). Opened from the node inspector; the
	// selected node is highlighted in it.
	let msaHeight = $state(360);
	// The MSA view is base-level, so it always reads the full graph (every walk,
	// every small variant), loaded in the background, while the graph above keeps
	// showing whatever it shows (sites or full). It shows either a fixed
	// stretch of reference (what was in view when it was opened, if that was a few kb
	// or less) or a window that follows the selected node.
	const msaGfa = $derived(discoWalksGfa ?? (inputGfa.reduced ? null : inputGfa));
	/** Stretch of reference on screen, from the canvas (reference-based layouts only). */
	let viewRange = $state<{ contig: string; start: number; end: number } | null>(null);
	/** Off acts on the stretch in view when the view is zoomed in on one. */
	const canOpenHere = $derived(!!inputGfa.reduced && viewMoved && !!viewRange && discoAvailable);
	const simplifyOffBlocked = $derived(allNodesTooMany && !showingAllNodes && !canOpenHere && !detailRange);
	/** Simplify as the two choices the menus offer. Off is checked while a stretch is open. */
	const simplifyChoice = $derived(simplifyMode !== 'sites' || detailRange ? 'off' : 'on');
	const simplifyOffSub = $derived(
		showingAllNodes
			? 'Every node, everywhere.'
			: canOpenHere
				? detailRange
					? `Open now: ${formatRange(detailRange)}. Choose Off again to move it to the stretch in view.`
					: 'Every node of the stretch in view. The rest stays simplified, and moving about the graph changes nothing.'
				: detailRange
					? `Open now: ${formatRange(detailRange)}.`
					: allNodesTooMany
						? `Too many nodes here (${allNodesCount.toLocaleString()}) to draw them all: zoom in, then choose Off for that stretch alone.`
						: 'Every node, everywhere. Zoomed in, Off opens the stretch in view alone.'
	);
	function chooseSimplify(v: 'on' | 'off') {
		simplifyMenuOpen = false;
		if (v === 'on') {
			detailRange = null;
			setSimplify('sites');
		} else if (showingAllNodes) {
			return;
		} else if (canOpenHere && viewRange) {
			detailRange = { ...viewRange };
			trackEvent('widget_interact', { widget: 'graph_layout', action: 'simplify_off_here' });
		} else if (!allNodesTooMany) {
			detailRange = null;
			setSimplify('off');
		}
	}
	const viewSpan = $derived(viewRange ? viewRange.end - viewRange.start : Infinity);
	const viewFitsMsa = $derived(viewSpan > 0 && viewSpan <= limits.maxMsaColumns);
	// ---- A sample over the graph: reads and calls --------------------------------
	// Reads are placed on the graph as drawn (depth along each node, reads across
	// each link), so Simplify on or off both show them; the base-level pileup
	// reads the full graph, like the MSA view.
	let showDepth = $state(untrack(() => initialView.depth) ?? true);
	/** Read counts written on the links of the graph (off: read them in the bar). */
	let showDepthNumbers = $state(untrack(() => initialView.depthnumbers) ?? false);
	// The pileup's own settings (its gear menu).
	let pileupSquish = $state(untrack(() => initialView.squish) ?? false);
	let pileupReadColor = $state<'strand' | 'ref'>(untrack(() => initialView.readcolor) ?? 'ref');
	let pileupColumns = $state<'graph' | 'reference'>(untrack(() => initialView.columns) ?? 'graph');
	/** How calls are drawn: as their records state them, or moved onto the graph's alleles. */
	let callDraw = $state<'record' | 'graph'>(untrack(() => initialView.callview) ?? 'graph');
	/** The pileup's haplotype rows picked to compare the reads to (`haps=`). */
	let pileupPicks = $state<string[]>(untrack(() => initialView.haps) ?? []);
	/** With reads, which walks the pileup gives a row: the relevant ones, or all. */
	let pileupWalkRows = $state<'relevant' | 'all'>(untrack(() => initialView.walkrows) ?? 'relevant');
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

	// --- The calls, site by site: what the bar steps through and filters -------
	// One site is every record at one position with one change, whichever callers
	// made it. A record is a call placed on the graph (a SiteCall, by its key) or,
	// when it has no place there, a variant of the band under the graph.
	type CallFilter = 'all' | 'indel' | 'sv' | 'differ';
	interface CallSite {
		id: string;
		/** The contig its records are on (the reference, or a gRef alt contig). */
		contig: string;
		pos: number;
		label: string;
		/** The longest change at the site, in bp (1 for an SNV). */
		size: number;
		sets: Set<number>;
		records: { kind: 'site' | 'variant'; key: string; set: number; het: boolean }[];
	}
	const callSites = $derived.by((): CallSite[] => {
		const by = new Map<string, CallSite>();
		const add = (contig: string, pos: number, label: string, size: number, rec: CallSite['records'][number]) => {
			const id = `${contig}:${pos}:${label}`;
			let site = by.get(id);
			if (!site) by.set(id, (site = { id, contig, pos, label, size, sets: new Set(), records: [] }));
			site.size = Math.max(site.size, size);
			site.sets.add(rec.set);
			site.records.push(rec);
		};
		const placed = new Set<string>();
		for (const c of siteCalls) {
			placed.add(c.call.key);
			const alts = c.alleles.filter((a) => a.change.kind !== 'ref');
			const label = [...new Set(alts.map((a) => a.change.label))].join(' / ') || 'reference';
			const size = Math.max(0, ...alts.map((a) => Math.max(a.change.ref.length, a.change.alt.length)));
			const pos = c.call.vcf?.pos ?? callPosition(c) ?? (c.refStart != null ? c.refStart + 1 : 0);
			add(c.call.vcf?.contig ?? locusWindow?.contig ?? '', pos, label, size, { kind: 'site', key: c.call.key, set: c.call.set ?? 0, het: !c.hom });
		}
		for (const v of refVariants ?? []) {
			if (placed.has(`vcf:${v.key}`)) continue;
			const size = Math.max(0, ...v.alleles.map((a) => Math.max(a.end - a.start, a.inserted)));
			add(v.contig, v.pos, v.alleles.map((a) => a.label).join(' / ') || 'reference', size, {
				kind: 'variant',
				key: v.key,
				set: v.set ?? 0,
				het: v.zygosity === 'het'
			});
		}
		return [...by.values()].sort((a, b) => a.pos - b.pos);
	});
	const CALL_FILTERS: { value: CallFilter; label: string; title: string }[] = [
		{ value: 'all', label: 'All calls', title: 'Every call in this window' },
		{ value: 'indel', label: 'Longer than 1 bp', title: 'Skip the single-base changes' },
		{ value: 'sv', label: '50 bp or longer', title: 'Structural variants only' },
		{ value: 'differ', label: 'Callers differ', title: 'Sites that not every call set shown has' }
	];
	const siteMatches = (site: CallSite, f: CallFilter) =>
		// With one call set nothing can differ: that filter is then no filter.
		f === 'indel' ? site.size > 1 : f === 'sv' ? site.size >= 50 : f === 'differ' && callSets.length > 1 ? site.sets.size < callSets.length : true;
	const shownSites = $derived(callSites.filter((x) => siteMatches(x, callFilter)));
	/** Records the filter leaves out, by the keys the two views draw them under. */
	const dimCallKeys = $derived.by(() => {
		const keys = new Set<string>();
		if (callFilter === 'all') return keys;
		for (const site of callSites)
			if (!siteMatches(site, callFilter))
				for (const r of site.records) {
					keys.add(r.key);
					// A placed record of the reference is also a mark in the band, under its own key.
					if (r.kind === 'site' && r.key.startsWith('vcf:')) keys.add(r.key.slice(4));
				}
		return keys;
	});
	/** The site of the selected call, among all of them. */
	const selectedSite = $derived.by(() => {
		const key = selectedCallKey ?? (selectedVariantKey ? selectedVariantKey : null);
		if (!key) return null;
		return callSites.find((x) => x.records.some((r) => r.key === key || r.key === `vcf:${key}`)) ?? null;
	});
	const siteIndex = $derived(selectedSite ? shownSites.indexOf(selectedSite) : -1);
	/** The selected site's records as their VCFs have them, one per call set, for
	 * the details row. Empty for calls that are not from a VCF. */
	const siteVcfRecords = $derived.by(() => {
		const all = sample?.vcf?.variants;
		if (!selectedSite || !all) return [];
		const several = (sample?.vcf?.sets?.length ?? 0) > 1;
		const out: { caller: string | null; color: string | null; sample: string | null; docs: VcfFieldDocs | null; v: VcfVariant }[] = [];
		for (const r of selectedSite.records) {
			const key = r.key.startsWith('vcf:') ? r.key.slice(4) : r.key;
			const v = all.find((x) => x.key === key);
			if (!v?.raw) continue;
			out.push({
				caller: several ? (sample?.vcf?.sets?.[r.set]?.name ?? null) : null,
				color: several ? callSetColor(r.set) : null,
				sample: sample?.vcf?.sample ?? null,
				docs: (several ? sample?.vcf?.sets?.[r.set]?.fields : sample?.vcf?.fields) ?? null,
				v
			});
		}
		return out.sort((a, b) => (a.v.set ?? 0) - (b.v.set ?? 0));
	});
	/** Select the next (or previous) site the filter keeps. */
	function stepCall(dir: 1 | -1) {
		const n = shownSites.length;
		if (!n) return;
		let i: number;
		if (siteIndex >= 0) i = (siteIndex + dir + n) % n;
		else if (selectedSite) {
			// The selected call is filtered out: the nearest kept one on that side.
			const after = shownSites.findIndex((x) => x.pos > selectedSite.pos);
			i = dir > 0 ? (after < 0 ? 0 : after) : ((after < 0 ? n : after) - 1 + n) % n;
		} else i = dir > 0 ? 0 : n - 1;
		// The graph view stays put (it is the overview): the call is marked there,
		// and the pileup goes to it.
		const rec = shownSites[i].records[0];
		if (rec.kind === 'site') focusCall(rec.key, false);
		else focusVariant(rec.key, false);
		trackEvent('widget_interact', { widget: 'graph_layout', action: 'step_call' });
	}
	function toggleCallSet(i: number) {
		const next = new Set(hiddenSets);
		if (!next.delete(i)) next.add(i);
		hiddenSets = next;
	}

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
	// node or a call that is not on screen in the pileup, by the
	// pileup's own "Graph view" button, or by a new locus. Panning or zooming
	// the graph leaves it where it is.
	type PileAnchor = { kind: 'range'; start: number; end: number } | { kind: 'node'; seg: string };
	let pileupAnchor = $state<PileAnchor | null>(null);
	/** A node or a call the pileup is asked to bring on screen. */
	let pileFocus = $state<{ segIds?: string[]; callKey?: string; ref?: { start: number; end: number }; center?: boolean; nonce: number } | null>(null);
	/** The selection about to change was made in the pileup itself: it stays where it is. */
	let selectingInPileup = false;
	let pileNonce = 0;
	/** What the pileup has on screen, and in its window off screen. */
	let pileVisible = $state.raw<{
		segs: Set<string>;
		calls: Set<string>;
		windowSegs: Set<string>;
		windowCalls: Set<string>;
		ref: { start: number; end: number } | null;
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
	/** Nodes named by the VCF record under the pointer in the details row (its ID
	 * or an AT walk), by their ids in the full graph: lit in both views. */
	let recordHoverSegs = $state<string[] | null>(null);
	const recordHoverShown = $derived.by(() => {
		if (!recordHoverSegs) return null;
		const out = new Set<string>();
		for (const id of recordHoverSegs) {
			const shown = gfa.segments.has(id) ? id : fullToShown.get(id);
			if (shown) out.add(shown);
		}
		return out.size ? out : null;
	});
	// The record card goes away with the selection: nothing is left lit.
	$effect(() => {
		void selectedCallKey;
		void selectedVariantKey;
		void inspectorDismissed;
		untrack(() => (recordHoverSegs = null));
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
	function pileupGoTo(fromPileup = false) {
		const vis = pileVisible;
		// While the pileup is on its way to a new stretch, what counts is where it is
		// going, not what it still shows (or two quick steps leave it on the first).
		const anchor = pileupAnchor;
		const inRegion = (start: number, end: number) =>
			pileupPending
				? anchor?.kind === 'range' && start >= anchor.start && end <= anchor.end
				: !!pileupRegion && start >= pileupRegion.start && end <= pileupRegion.end;
		if (selectedCall) {
			const key = selectedCall.call.key;
			// Picked in the pileup itself: it is under the pointer, nothing moves.
			if (fromPileup && vis?.calls.has(key)) return;
			pileFocus = { callKey: key, center: !fromPileup, nonce: ++pileNonce };
			const held =
				pileupPending && selectedCall.refStart != null
					? inRegion(selectedCall.refStart, selectedCall.refEnd ?? selectedCall.refStart + 1)
					: !pileupPending && !!vis?.windowCalls.has(key);
			if (!held) pileupAnchor = callAnchor(selectedCall);
		} else if (selectedVariantSpan) {
			const { start, end } = selectedVariantSpan;
			pileFocus = { ref: { start, end }, center: true, nonce: ++pileNonce };
			if (!inRegion(start, end)) pileupAnchor = rangeAnchor(start - 200, end + 200);
		} else if (selected) {
			const ids = fullIdsOf(selected);
			pileFocus = { segIds: [...ids], center: true, nonce: ++pileNonce };
			if (!ids.some((id) => vis?.windowSegs.has(id)) && msaSelected) pileupAnchor = { kind: 'node', seg: msaSelected };
		} else if (selectedSkip) {
			// A deletion: the stretch it skips, whole when the pileup can hold it, else
			// its left end.
			const { gStart, gEnd } = selectedSkip;
			const max = limits.maxMsaColumns;
			const whole = gEnd - gStart + 400 <= max;
			const at = whole ? { start: gStart, end: gEnd } : { start: gStart - 1, end: gStart + 1 };
			pileFocus = { ref: at, center: true, nonce: ++pileNonce };
			if (!inRegion(at.start, at.end))
				pileupAnchor = whole ? rangeAnchor(gStart - 200, gEnd + 200) : rangeAnchor(Math.round(gStart - max / 2), Math.round(gStart + max / 2));
		}
	}
	let lastPileSel = '';
	$effect(() => {
		const sig = `${selectedCallKey}|${selected}|${selectedVariantKey}|${selectedSkip?.key ?? ''}`;
		untrack(() => {
			const fromPileup = selectingInPileup;
			selectingInPileup = false;
			if (sig === lastPileSel) return;
			lastPileSel = sig;
			if (pileupOpen) pileupGoTo(fromPileup);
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
	/** Move the graph view to the stretch of reference the pileup has on screen. */
	function graphMatchPileup() {
		const r = pileVisible?.ref ?? pileupRegion;
		if (!r || !locusWindow) return;
		canvasApi?.zoomToRange({ contig: locusWindow.contig, start: r.start, end: r.end });
		// The pileup is spelling out bases: the graph view does too, on its short nodes.
		if (pileStatus?.letters && basesMaxBp == null) basesStep = BASES_STEPS.indexOf(10);
		trackEvent('widget_interact', { widget: 'graph_layout', action: 'graph_match_pileup' });
	}
	/** A new stretch is about to be given to the pileup: the page is not done. */
	let pileupPending = $state(false);
	// --- Following ---------------------------------------------------------------
	// The arrows between the views, pressed for you: one view goes where the other
	// is taken. A view moved this way does not move the first one back (`driven`).
	let pileupFollows = $state(untrack(() => initialView.follow === 'pileup' || initialView.follow === 'both'));
	let graphFollows = $state(untrack(() => initialView.follow === 'graph' || initialView.follow === 'both'));
	const canFollow = $derived(graphOpen && pileupOpen && !referenceFree);
	const DRIVEN_MS = 1200;
	let graphDrivenAt = -Infinity;
	let pileDrivenAt = -Infinity;
	/** The pileup is still loading the stretch it was sent to. */
	let pileDrivenHold = false;
	let lastFollowedGraph = '';
	/** The pileup is about to be sent after the graph view: the page is not done. */
	let followPending = $state(false);
	$effect(() => {
		const on = pileupFollows && canFollow;
		const r = viewRange;
		const key = on && r ? `${r.contig}:${Math.round(r.start)}-${Math.round(r.end)}` : '';
		if (!key) {
			lastFollowedGraph = '';
			return;
		}
		if (key === lastFollowedGraph) return;
		// The graph was moved to the pileup: the pileup is where it should be.
		if (performance.now() - graphDrivenAt < DRIVEN_MS) {
			lastFollowedGraph = key;
			return;
		}
		// Once the view has come to rest: every stretch is a fetch of its reads.
		followPending = true;
		const t = setTimeout(() => {
			lastFollowedGraph = key;
			pileDrivenAt = performance.now();
			pileDrivenHold = true;
			untrack(pileupMatchGraph);
			followPending = false;
		}, 350);
		return () => {
			clearTimeout(t);
			followPending = false;
		};
	});
	let lastFollowedPile = '';
	$effect(() => {
		const on = graphFollows && canFollow;
		const r = pileVisible?.ref ?? null;
		const pending = pileupPending;
		const key = on && r ? `${Math.round(r.start)}-${Math.round(r.end)}` : '';
		if (!key) {
			lastFollowedPile = '';
			return;
		}
		// Sent here by the graph: wait out the load, and what it reports as it settles.
		if (pileDrivenHold) {
			if (pending || performance.now() - pileDrivenAt < 150) return;
			pileDrivenHold = false;
			pileDrivenAt = performance.now();
		}
		if (pending) return;
		if (key === lastFollowedPile) return;
		if (performance.now() - pileDrivenAt < DRIVEN_MS) {
			lastFollowedPile = key;
			return;
		}
		const t = setTimeout(() => {
			if (!r || !locusWindow) return;
			lastFollowedPile = key;
			graphDrivenAt = performance.now();
			canvasApi?.zoomToRange({ contig: locusWindow.contig, start: r.start, end: r.end });
		}, 120);
		return () => clearTimeout(t);
	});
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
		pileupOpen = true;
		pileupAnchor = at ?? pileupAnchorNow();
		pileFocus = selectedCall
			? { callKey: selectedCall.call.key, nonce: ++pileNonce }
			: selected && !(viewRange && viewFitsMsa)
				? { segIds: [...fullIdsOf(selected)], nonce: ++pileNonce }
				: null;
		// Reads need more rows than the walks alone: about two thirds of the window,
		// the graph keeping the rest.
		if (sample) msaHeight = Math.max(msaHeight, Math.min(Math.round(window.innerHeight * 0.64), window.innerHeight - 350));
		if (!msaGfa && discoAvailable && !discoLoading) onRequestDiscoGraph?.();
		trackEvent('widget_interact', { widget: 'graph_layout', action: 'open_pileup', source: sample ? 'reads' : 'walks' });
	}
	function closePileup() {
		pileupOpen = false;
		pileupRegion = null;
		pileupReadsRegion = null;
		pileupNodeWindow = null;
		pileupAnchor = null;
		pileVisible = null;
		pileHoverSeg = null;
		pileHoverExact = null;
		pileHoverCall = null;
		pileStatus = null;
	}
	// The two views, each on or off; one is always on.
	function toggleGraph() {
		if (graphOpen && !pileupOpen) openPileup();
		graphOpen = !graphOpen;
		trackEvent('widget_interact', { widget: 'graph_layout', action: graphOpen ? 'show_graph' : 'hide_graph' });
	}
	function togglePileup() {
		if (pileupOpen) {
			closePileup();
			graphOpen = true;
		} else openPileup();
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
	// The walks selected in the pileup (a click on a walk row): each is traced in the
	// graph in the color the pileup gives it. Selecting a walk is one thing in both
	// views: with reads, they are grouped by the selected walks too.
	// The selection is one list of walk keys (`haps` in the link), made in the pileup's
	// rows or in the Walks panel's list; its colors go by the order of selection.
	const pickColors = $derived(walkPickColors(pileupPicks));
	/** Find a walk by its `sample#hap#seq` key in the walk-bearing graph (the pileup's rows
	 * use the same key format). Falls back to the displayed graph. */
	function findWalkByKey(key: string): { steps: { id: string; orient: '+' | '-' }[] } | null {
		const src = walksGfa ?? gfa;
		for (const w of src.walks) {
			if (w.kind === 'synthetic') continue;
			if (`${w.sample}#${w.hapIndex}#${w.seqId}` === key) return w;
		}
		return null;
	}
	const pickPaths = $derived.by((): { path: DiscoStep[]; color: string }[] => {
		const out: { path: DiscoStep[]; color: string }[] = [];
		// The row under the pointer, in the Walks panel or the pileup, traced while it is there.
		if (previewWalkKey && !pickColors.has(previewWalkKey)) {
			const w = findWalkByKey(previewWalkKey);
			const p = w ? projectWalk(w.steps) : null;
			if (p) out.push({ path: p, color: lightMode ? '#475569' : '#e2e8f0' });
		}
		for (const [key, color] of pickColors) {
			const w = findWalkByKey(key);
			const p = w ? projectWalk(w.steps) : null;
			if (p) out.push({ path: p, color });
		}
		return out;
	});
	// --- The Walks panel (the graph rail's Walks button) --------------------------
	// Every distinct path through the locus, most common first, named by how many
	// walks take it: the pileup's walk rows, for the whole graph view rather than the
	// pileup's window. Two walks the pileup puts in one row can be two paths here
	// (they differ outside its window). A row is selected here as it is there, and
	// the selection is the same list of walks, so each list marks the other's picks.
	let walksOpen = $state(false);
	let walksBtn = $state<HTMLElement>();
	let walksEl = $state<HTMLElement>();
	let previewWalkKey = $state<string | null>(null);
	const walksPos = $derived.by(() => {
		if (!walksOpen || !walksBtn) return null;
		const r = walksBtn.getBoundingClientRect();
		// Inside the graph view, top to bottom: the list scrolls rather than run over
		// the bar and the pileup below.
		void stageH;
		const stage = walksBtn.closest('.stage')?.getBoundingClientRect();
		const floor = stage ? stage.bottom - 6 : window.innerHeight - 12;
		const top = Math.max(8, stage ? stage.top + 4 : Math.min(r.top - 4, window.innerHeight - 320));
		return { top, left: r.right + 8, maxH: Math.max(150, floor - top) };
	});
	$effect(() => {
		if (!walksOpen) return;
		const onDoc = (e: PointerEvent) => {
			const t = e.target as Node;
			// A click on the graph leaves it open: the list marks the paths through the clicked node.
			if (!walksEl?.contains(t) && !walksBtn?.contains(t) && !(t as Element).closest?.('.graph-draw')) walksOpen = false;
		};
		const onKey = (e: KeyboardEvent) => {
			if (e.key === 'Escape') walksOpen = false;
		};
		window.addEventListener('pointerdown', onDoc);
		window.addEventListener('keydown', onKey);
		return () => {
			window.removeEventListener('pointerdown', onDoc);
			window.removeEventListener('keydown', onKey);
			previewWalkKey = null;
		};
	});
	// The list needs every walk: on a simplified graph they are loaded when the
	// panel first opens (the same load disco-walks and the pileup use).
	$effect(() => {
		if (walksOpen && !walksGfa && discoAvailable && !discoLoading && !walkLoadRequested && !walkLoadBlocked) {
			walkLoadRequested = true;
			onRequestDiscoGraph?.();
		}
	});
	interface WalkGroup {
		/** The first walk on this path: the one traced, and the one a selection names. */
		key: string;
		members: string[];
		/** The walks on it that the file names (`HG00438#1`, or a path's name): none
		 * for the anonymous `unknown` walks of a hosted graph or a GFA that has no names. */
		names: string[];
		steps: { id: string; orient: '+' | '-' }[];
	}
	/** How many names a row of the Walks list spells out before "+N more". */
	const WALK_NAMES_SHOWN = 3;
	const pathGroups = $derived.by((): { groups: WalkGroup[]; total: number } => {
		const src = walksOpen ? walksGfa : null;
		if (!src) return { groups: [], total: 0 };
		const by = new Map<string, WalkGroup>();
		let total = 0;
		for (const w of src.walks) {
			if (w.kind === 'synthetic' || w.sample === referenceSample || w.steps.length < 2) continue;
			total++;
			// A walk and its reverse are one path: the smaller of the two spellings names it.
			let fwd = '';
			let rev = '';
			for (const st of w.steps) {
				fwd += `${st.id}>`;
				rev = `${st.id}>${rev}`;
			}
			const sig = fwd < rev ? fwd : rev;
			const key = `${w.sample}#${w.hapIndex}#${w.seqId}`;
			const name = w.sample === 'unknown' || !w.sample ? null : w.kind === 'P' ? w.sample : `${w.sample}#${w.hapIndex}`;
			let g = by.get(sig);
			if (g) g.members.push(key);
			else by.set(sig, (g = { key, members: [key], names: [], steps: w.steps }));
			if (name && !g.names.includes(name)) g.names.push(name);
		}
		return { groups: [...by.values()].sort((a, b) => b.members.length - a.members.length), total };
	});
	const WALK_LIST_MAX = 200;
	/** The paths through the node under the pointer (or the selected one), and how
	 * many walks they are: marked in the list while the panel is open. */
	const pathsThrough = $derived.by(() => {
		const node = walksOpen ? activeNode : null;
		if (!node) return null;
		const set = new Set<WalkGroup>();
		let walks = 0;
		for (const g of pathGroups.groups)
			if (walkThroughNode(g.steps, node)) {
				set.add(g);
				walks += g.members.length;
			}
		return { set, walks };
	});
	/** The selected walk in a group, if one is (its color is the group's). */
	const groupPick = (g: WalkGroup) => pileupPicks.find((k) => k !== '#ref' && g.members.includes(k)) ?? null;
	function toggleWalkGroup(g: WalkGroup) {
		const had = pileupPicks.filter((k) => g.members.includes(k));
		if (had.length) pileupPicks = pileupPicks.filter((k) => !had.includes(k));
		else {
			// Up to four walks at once, as in the pileup: a fifth takes the first one's place.
			const others = pileupPicks.filter((k) => k !== '#ref');
			pileupPicks = [...pileupPicks.filter((k) => k === '#ref'), ...others, g.key].slice(-(4 + (pileupPicks.includes('#ref') ? 1 : 0)));
		}
		trackEvent('widget_interact', { widget: 'graph_layout', action: 'select_walk_group' });
	}

	// Walk key → highlight color for every walk spotlit in the graph, so the pileup
	// echoes the color on the matching row: the selected walks, and walks pinned by
	// a link (`pin=`).
	const msaRowHighlights = $derived.by((): Map<string, string> => {
		const m = new Map<string, string>(pickColors);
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
			msaHeight = Math.max(160, Math.min(window.innerHeight - 330, startH + (startY - ev.clientY)));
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
			// in; the pileup moves with it (see the askedRange effect).
			inspectorDismissed = false;
			selectedFeature = null;
			selectedExit = null;
			// A new graph clears any pinned haplotype traces (its walk keys won't exist).
			pinnedKeys = [];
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
		// doesn't change the drawn line, so normalize a walk and its reverse to one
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
	// own color, so several can be compared side by side. Cleared on a new graph and
	// when cycling disco starts.
	let pinnedKeys = $state<string[]>([]);
	// The one haplotype the layout straightens into a horizontal track above the
	// reference (see the straightenPath layout option). Distinct from `pinnedKeys`
	// (a color-only comparison set): straighten reshapes the layout, so only one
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

	// A stable color per haplotype, keyed to its position in the list so a given
	// haplotype keeps its color whether hovered, pinned, or cycled. A fixed cycle of
	// six, all clear of the red–orange–yellow band the strands are colored in and of
	// the near-white backbone, ordered so neighbors in the list never share a hue.
	// Lightness is tuned per color so blue and violet don't read dimmer than green.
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
	// The set of colored paths the canvas draws. Priority: a hover preview (single),
	// then — while disco is cycling — the blinking walk (so straighten + disco shows
	// every walk sweeping through the straightened layout), otherwise the pinned
	// comparison set plus the straightened track's own color.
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
		// Always color the straightened track (unless it's already pinned), so the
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
	// color them, and cap the count so a hover stays smooth.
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
		...pickPaths,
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
	// The deletions (reference-to-reference links), for the canvas to make their arcs
	// hoverable and clickable in every hover mode. The bubble catalogue has them
	// when it is built; otherwise they are read off the links alone, which is cheap.
	const skipModel = $derived(bubbleModel ?? computeBubbles(gfa, referenceSample, { skipsOnly: true }));
	const skipBubbles = $derived.by((): CanvasSkip[] => {
		if (!skipModel) return [];
		const model = skipModel;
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
	/** What was asked for, to tell a new query from another layout of the same one:
	 * the locus, or for a graph with none (a loaded file) the graph itself. */
	let inputSerial = 0;
	let lastInput: Gfa | null = null;
	const locusKey = $derived.by(() => {
		if (locusLabel || askedRange) return `${locusLabel}|${askedRange?.start ?? ''}-${askedRange?.end ?? ''}`;
		if (inputGfa !== lastInput) {
			lastInput = inputGfa;
			inputSerial++;
		}
		return `#${inputSerial}`;
	});
	let laidOutLocus = $state<string | null>(null);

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
	 * Short nodes (up to the Bases setting's length), spelled out on the graph: the bases as the haplotypes read
	 * them, so a node the graph stores on its reverse strand (every link enters it
	 * on that strand) reads as the bases it adds.
	 */
	const nodeBases = $derived.by(() => {
		const out = new Map<string, string>();
		const max = basesMaxBp;
		if (!gfa || max == null) return out;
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
			if (!seq || seq === '*' || seq.length > max) continue;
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
				// With a sample the pileup opens unless the link says pileup=0; without
				// one, when it says pileup=1 (or msa=1, its name before).
				// Open unless the link closes it. Without a sample it shows the walks, so
				// it waits for a locus whose walks load by themselves (not a heavy one).
				if (v.pileup === true || v.msa || (v.pileup !== false && (sample || (hasTraversals && !walkLoadBlocked && walkLoadTier === 'auto')))) openPileup();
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
			bases: basesMaxBp == null ? null : String(basesMaxBp),
			labels: lengthLabelMinBp === LENGTH_LABEL_DEFAULT ? null : formatLengthLabels(lengthLabelMinBp),
			msa: null,
			pileup: pileupOpen ? null : '0',
			walkrows: pileupWalkRows === 'all' ? 'all' : null,
			squish: pileupSquish ? '1' : null,
			readcolor: pileupReadColor === 'ref' ? null : pileupReadColor,
			columns: pileupColumns === 'graph' ? null : pileupColumns,
			follow: pileupFollows && graphFollows ? 'both' : pileupFollows ? 'pileup' : graphFollows ? 'graph' : null,
			callview: callDraw === 'graph' ? null : callDraw,
			haps: pileupPicks.length ? pileupPicks.join(',') : null,
			graph: graphOpen ? null : '0',
			details: detailsOpen ? '1' : null,
			callfilter: callFilter === 'all' ? null : callFilter,
			hover: hoverMode === 'bubble' ? 'bubble' : hoverMode === 'walk' ? 'walks' : null,
			zoombuttons: pileupZoomButtons ? '1' : null,
			spotlight: pileupSpotlight ? null : '0',
			expand: detailRange && !showingAllNodes ? formatRange(detailRange) : null,
			note: notes.length ? notes.map(formatNote) : null,
			legend: legendParam(graphLegend, 'legend'),
			depthlegend: legendParam(depthLegend, 'depthlegend'),
			pileuplegend: legendParam(pileupLegend, 'pileuplegend'),
			depth: showDepth ? null : '0',
			depthnumbers: showDepthNumbers ? '1' : null,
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
			(pileupOpen && discoLoading) ||
			detailPending ||
			followPending ||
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
				laidOutLocus = locusKey;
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
	/** Where each unsimplified node lies on the reference, from the full graph's reference walk. */
	const fullRefPos = $derived.by(() => {
		const m = new Map<string, [number, number]>();
		const full = discoWalksGfa;
		if (!full) return m;
		const walk = full.walks.find((w) => w.sample === referenceSample);
		if (!walk) return m;
		let at = walk.start;
		for (const st of walk.steps) {
			const len = full.segments.get(st.id)?.length ?? 0;
			if (!m.has(st.id)) m.set(st.id, [at, at + len]);
			at += len;
		}
		return m;
	});
	// Simplify off for one stretch (`detailRange`): the unsimplified nodes to draw
	// there. The reference nodes the stretch covers, and the nodes off the
	// reference reached from them without crossing it, as far along as the stretch
	// is wide: a long allele that starts here is opened as far as the view is, not
	// to its end.
	const fullNeighbors = $derived.by(() => {
		const m = new Map<string, string[]>();
		const full = discoWalksGfa;
		if (!full || !detailRange) return m;
		const add = (a: string, b: string) => (m.get(a) ?? m.set(a, []).get(a)!).push(b);
		for (const l of full.links) {
			add(l.from, l.to);
			add(l.to, l.from);
		}
		return m;
	});
	const detailWant = $derived.by(() => {
		const r = detailRange;
		const full = discoWalksGfa;
		if (!r || !full || !inputGfa.reduced) return null;
		const reach = Math.max(200, r.end - r.start);
		const dist = new Map<string, number>();
		const stack: string[] = [];
		for (const [id, at] of fullRefPos)
			if (at[1] > r.start && at[0] < r.end) {
				dist.set(id, 0);
				stack.push(id);
			}
		while (stack.length && dist.size <= OPEN_MAX_NODES) {
			const id = stack.pop()!;
			const d = dist.get(id)!;
			if (d > reach) continue;
			for (const n of fullNeighbors.get(id) ?? []) {
				if (fullRefPos.has(n)) continue;
				const nd = d + (full.segments.get(n)?.length ?? 0);
				if ((dist.get(n) ?? Infinity) <= nd) continue;
				dist.set(n, nd);
				stack.push(n);
			}
		}
		return { want: [...dist.keys()], tooMany: dist.size > OPEN_MAX_NODES };
	});
	// The full graph is fetched the first time a stretch is asked for.
	$effect(() => {
		if (detailRange && inputGfa.reduced && !discoWalksGfa && discoAvailable && !discoLoading) untrack(() => onRequestDiscoGraph?.());
	});
	// A new locus starts simplified everywhere.
	{
		let last = untrack(() => locusKey);
		$effect(() => {
			const k = locusKey;
			untrack(() => {
				if (k === last) return;
				last = k;
				if (initialApplied) detailRange = null;
			});
		});
	}
	/** The asked-for stretch is still on its way to the picture (the page is not done). */
	const detailPending = $derived.by(() => {
		if (!detailRange || !inputGfa.reduced) return false;
		if (!discoWalksGfa) return discoAvailable;
		if (!detailWant || detailWant.tooMany) return false;
		const open = new Set(openSegs);
		return detailWant.want.some((id) => !open.has(id) && (inputGfa.segments.get(givenHolder.get(id) ?? '')?.members?.length ?? 1) > 1);
	});
	/** The pileup's stretch is among what is drawn in full. */
	let pileOpened = $state(false);
	/** Why nothing is opened, when the pileup is open and it would help. */
	let openNote = $state('');
	$effect(() => {
		const vis = pileupOpen && inputGfa.reduced && !openOff ? pileVisible : null;
		const holder = givenHolder;
		const given = inputGfa;
		const limit = openForce ? OPEN_MAX_NODES : OPEN_AUTO_NODES;
		const detail = detailWant;
		// While a layout is on its way the canvas shows a stand-in of the whole
		// locus: what it has on screen then says nothing about where the view is.
		if (!layoutIsCurrent || computing) return;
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
					pileOpened = next.length > 0;
					// The stretch Simplify was switched off for.
					if (detail && !detail.tooMany) next = [...new Set([...next, ...detail.want])].sort();
					if (next.join(',') !== openSegs.join(',')) {
						// Where the view is now: the canvas forgets it as soon as the graph changes.
						rangeAtOpen = { range: viewMoved && viewRange ? { ...viewRange } : null, at: performance.now() };
						openSegs = next;
					}
					openNote = ask ? '' : note;
					openAsk = ask;
				}),
			300
		);
		return () => clearTimeout(t);
	});
	/** Short nodes (10 bp or less, with a sequence) among the few on screen. */
	const shortInView = $derived.by(() => {
		const ids = graphVisibleSegs;
		if (!ids || ids.length >= 20) return [];
		const lens: number[] = [];
		for (const id of ids) {
			const seq = gfa.segments.get(id)?.seq ?? '';
			if (seq && seq !== '*' && seq.length <= 10) lens.push(seq.length);
		}
		return lens;
	});
	/** The rail's bases button: on at the smallest stop that spells out most of the
	 * short nodes in view (5 bp when none are), and off again. */
	function toggleBases() {
		if (basesMaxBp != null) {
			basesStep = 0;
			return;
		}
		const need = [...shortInView].sort((a, b) => a - b)[Math.max(0, Math.ceil(shortInView.length * 0.75) - 1)] ?? 5;
		const stop = BASES_STEPS.findIndex((b) => b != null && b >= need);
		basesStep = stop < 0 ? BASES_STEPS.length - 1 : stop;
	}

	/** Simplify off where the reads are: the switch in Settings and the pileup's gear. */
	const simplifyOffCtl = $derived.by(() => {
		if (!pileupOpen || !inputGfa.reduced) return null;
		const on = !openOff && pileOpened && !!opened && opened.raw.size > 0;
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
	let rangeAtOpen: { range: { contig: string; start: number; end: number } | null; at: number } | null = null;
	let lastOpenKey = '';
	$effect(() => {
		const key = opened ? `${opened.raw.size}:${openSegs.length}:${openSegs[0] ?? ''}:${openSegs[openSegs.length - 1] ?? ''}` : '';
		untrack(() => {
			if (key === lastOpenKey) return;
			lastOpenKey = key;
			const noted = rangeAtOpen && performance.now() - rangeAtOpen.at < 2000 ? rangeAtOpen : null;
			rangeAtOpen = null;
			keepRange = noted ? noted.range : viewMoved && viewRange ? { ...viewRange } : null;
		});
	});
	$effect(() => {
		// Read first: `keepRange` is a plain variable, and an effect that returned on
		// it alone would depend on nothing and never run again. The canvas hands over
		// a new api object often, so it is not a dependency: that would keep
		// cancelling the timer.
		const ready = layoutIsCurrent && !computing;
		if (!keepRange || !ready) return;
		const r = keepRange;
		// After the canvas has fitted itself to the new layout.
		const t = setTimeout(() => {
			keepRange = null;
			untrack(() => canvasApi)?.zoomToRange(r);
		}, 60);
		return () => clearTimeout(t);
	});

	// Feed the query report at the top of the options panel. `reportComputing`
	// excludes quick in-place recomputes (knob toggles) — those get the canvas
	// busy-badge, not a full report takeover. `reportBusy` also dims the controls.
	const reportStats = $derived(gfaStats(gfa, referenceSample));
	// A layout of a locus that already has one (Simplify switched, a stretch opened
	// by Simplify: Off or the pileup, a new threshold) is not a new query: the small badge
	// on the graph says it is working, and the report card stays away.
	const reportComputing = $derived(computing && !recomputeKeepsCanvas && laidOutLocus !== locusKey);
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
			parts.push('click to show it in the pileup');
		return parts.join(' · ') || segId;
	}

	const selectedSeq = $derived(selected ? (gfa.segments.get(selected)?.seq ?? '') : '');
	async function copySelectedSeq() {
		if (selectedSeq) await navigator.clipboard.writeText(selectedSeq);
	}
	async function copySelectedId() {
		if (selected) await navigator.clipboard.writeText(selected);
	}

	// --- Annotations ------------------------------------------------------------
	// An arrow on a node, a deletion arc or a call, with a few words: for showing
	// someone what to look at. They are in the link (`note=`) and in the PNG. The pen
	// on the global rail turns the mode on: a click on a thing then adds its arrow,
	// and the bar lists them, each with a box for its words.
	let notes = $state<Note[]>(untrack(() => initialView.notes ?? []));
	let annotating = $state(false);
	const hasNote = (kind: Note['kind'], id: string) => notes.some((n) => n.kind === kind && n.id === id);
	function addNote(kind: Note['kind'], id: string) {
		if (!annotating || !id || hasNote(kind, id)) return;
		notes = [...notes, { kind, id, text: '' }];
		trackEvent('widget_interact', { widget: 'graph_layout', action: 'add_note' });
	}
	/** The call a record belongs to, as a note names it: `contig:position`. */
	function callNoteId(key: string): string | null {
		const site = callSites.find((x) => x.records.some((r) => r.key === key || r.key === `vcf:${key}`));
		return site ? `${site.contig}:${site.pos}` : null;
	}
	const noteLabel = (n: Note) => (n.kind === 'node' ? `node ${n.id}` : n.kind === 'del' ? 'deletion' : n.id.replace(/(\d)(?=(\d{3})+$)/g, '$1,'));
	/** Every record of the call a note names, by the keys the two views draw them under. */
	function noteCallKeys(id: string): string[] {
		const keys: string[] = [];
		for (const site of callSites)
			if (`${site.contig}:${site.pos}` === id)
				for (const r of site.records) {
					keys.push(r.key);
					if (r.kind === 'site' && r.key.startsWith('vcf:')) keys.push(r.key.slice(4));
				}
		return keys;
	}
	// Where each annotation is in the graph view. A node can be gone from it: the
	// graph is simplified (small alleles folded into their neighbors), and turning
	// that on or off, or the pileup's "detailed graph where the reads are", changes
	// which nodes are drawn. An annotation on a node that is not drawn keeps its
	// arrow, on the nearest node that is, and says so; it is exact again when the
	// node is back.
	const noteSpots = $derived.by(() => {
		const need = notes.some((n) => n.kind === 'node' && !gfa.segments.has(n.id) && !fullToShown.has(n.id));
		// The full graph's links, to walk from a folded node to one that is drawn.
		const adj = new Map<string, string[]>();
		if (need && msaGfa)
			for (const l of msaGfa.links) {
				(adj.get(l.from) ?? adj.set(l.from, []).get(l.from)!).push(l.to);
				(adj.get(l.to) ?? adj.set(l.to, []).get(l.to)!).push(l.from);
			}
		const nearest = (id: string): string | null => {
			const seen = new Set([id]);
			let frontier = [id];
			for (let depth = 0; depth < 12 && frontier.length; depth++) {
				const next: string[] = [];
				for (const u of frontier)
					for (const v of adj.get(u) ?? []) {
						if (seen.has(v)) continue;
						seen.add(v);
						const shown = fullToShown.get(v);
						if (shown) return shown;
						next.push(v);
					}
				frontier = next;
			}
			return null;
		};
		return notes.map((n): { state: 'ok' | 'folded' | 'missing'; seg?: string } => {
			if (n.kind === 'node') {
				const shown = gfa.segments.has(n.id) ? n.id : fullToShown.get(n.id);
				if (shown) return { state: 'ok', seg: shown };
				const near = nearest(n.id);
				return near ? { state: 'folded', seg: near } : { state: 'missing' };
			}
			if (n.kind === 'del') return { state: skipBubbles.some((x) => x.key === n.id) ? 'ok' : 'missing' };
			return { state: noteCallKeys(n.id).length ? 'ok' : 'missing' };
		});
	});
	const graphNotes = $derived(
		notes.map((n, i) => {
			const spot = noteSpots[i];
			const text = spot.state === 'folded' ? `${n.text ? `${n.text} ` : ''}(node folded by Simplify)` : n.text;
			return n.kind === 'node'
				? { kind: n.kind, seg: spot.seg ?? n.id, text, approx: spot.state === 'folded' }
				: n.kind === 'del'
					? { kind: n.kind, skip: n.id, text }
					: { kind: n.kind, keys: noteCallKeys(n.id), text };
		})
	);
	const pileNotes = $derived(
		notes.map((n) => {
			// The pileup has every node of the full graph: a folded node is still itself there.
			if (n.kind === 'node') return { segIds: gfa.segments.has(n.id) ? [...fullIdsOf(n.id)] : [n.id], text: n.text };
			if (n.kind === 'call') return { callKeys: noteCallKeys(n.id), text: n.text };
			const sk = skipBubbles.find((x) => x.key === n.id);
			return sk ? { ref: { start: sk.gStart, end: sk.gEnd }, text: n.text } : { text: n.text };
		})
	);

	// --- The bar between the two views ------------------------------------------
	/** Counts on the narrow global rail: 12,345 → 12k. */
	const railCount = (n: number) =>
		n < 10_000 ? n.toLocaleString() : n < 1_000_000 ? `${Math.round(n / 1000)}k` : `${(n / 1_000_000).toFixed(1)}M`;
	/** Something about the sample needs saying: its button on the rail is marked. */
	const sampleAlert = $derived(
		!!sample &&
			(!!sample.graphMismatch ||
				sample.coverageStatus === 'error' ||
				sample.readsStatus === 'error' ||
				sample.vcf?.status === 'error' ||
				!!sample.callsNote)
	);
	/** What is under the pointer in the graph, in one line: it follows the pointer,
	 * and gives way to the selection when the pointer is on the selected node. */
	const walksText = (n: number) => (n < 0 ? '' : ` · ${n.toLocaleString()} walk${n === 1 ? '' : 's'}`);
	const barHover = $derived.by((): { text: string; depth: DepthViz | null } | null => {
		if (hoveredSkip && hoveredSkip !== selectedSkip?.key) {
			const sk = skipBubbles.find((x) => x.key === hoveredSkip);
			if (sk)
				return {
					text: `deletion · ${sk.refSpan.toLocaleString()} bp of the reference skipped${
						hoverMode === 'walk' && activeWalkCount > 0
							? ` · ${activeWalkCount.toLocaleString()} walk${activeWalkCount === 1 ? '' : 's'} take it`
							: walksText(sk.coverage)
					}`,
					depth: skipDepthViz(sk.key)
				};
		}
		if (!hoveredNode || hoveredNode === selected) return null;
		const parts = [`node ${nodeTooltip(hoveredNode)}`];
		if (hoverMode === 'bubble') {
			const nb = nodeToBubble.get(hoveredNode);
			if (nb)
				parts.push(
					`bubble: ${nb.shortest === nb.longest ? nb.longest.toLocaleString() : `${nb.shortest.toLocaleString()}–${nb.longest.toLocaleString()}`} bp path, ${nb.nodeCount.toLocaleString()} node${nb.nodeCount === 1 ? '' : 's'}`
				);
		} else if (hoverMode === 'walk' && activeWalkCount > 0) {
			parts.push(
				`${activeWalkCount.toLocaleString()} walk${activeWalkCount === 1 ? '' : 's'} through it${
					activeTraceCount > MAX_WALK_HOVER_PATHS
						? `, ${MAX_WALK_HOVER_PATHS} paths shown`
						: activeTraceCount < activeWalkCount
							? `, ${activeTraceCount.toLocaleString()} distinct path${activeTraceCount === 1 ? '' : 's'}`
							: ''
				}`
			);
		}
		return { text: parts.join(' · '), depth: nodeDepthViz(hoveredNode) };
	});
	/** Read depth as the graph draws it, in small: a ribbon as thick as the depth
	 * is to the sample's typical depth, with the low-MAPQ part as its orange core. */
	interface DepthViz {
		/** Ribbon thickness in px (10 = the typical depth), and the orange core's. */
		h: number;
		low: number;
		text: string;
		title: string;
	}
	function depthViz(depth: number, low: number, text: string): DepthViz | null {
		const base = readTrack?.baseline ?? 0;
		if (!sample || !readTrack || base <= 0) return null;
		const px = (d: number) => (d <= 0 ? 0 : Math.max(1.5, Math.min(18, (d / base) * 10)));
		return {
			h: px(depth),
			low: Math.min(px(depth), px(low)),
			text,
			title: `${sample.label}: ${(depth / base).toFixed(2)} of the typical depth here (${Math.round(base).toLocaleString()}×). The ribbon is as thick as on the graph${low > 0.005 ? `; its orange core is the ${low.toFixed(1)}× from reads below MAPQ ${LOW_MAPQ}` : ''}.`
		};
	}
	function nodeDepthViz(segId: string): DepthViz | null {
		const d = readTrack?.depth.get(segId);
		if (!d) return depthViz(0, 0, 'no reads');
		return depthViz(d.mean, d.low, `${d.mean.toFixed(1)}×${d.reads != null ? ` · ${d.reads.toLocaleString()} read${d.reads === 1 ? '' : 's'}` : ''}`);
	}
	function skipDepthViz(key: string): DepthViz | null {
		const n = readTrack?.linkReads.get(key) ?? 0;
		return depthViz(n, 0, n > 0 ? `${n.toLocaleString()} read${n === 1 ? '' : 's'} cross it` : 'no reads cross it');
	}
	interface BarSelection {
		kind: string;
		depth?: DepthViz | null;
		/** One genotype dot per call set shown: its color, half-filled for a het, hollow where the set has no call. */
		dots?: { color: string; het: boolean; on: boolean; title: string }[];
		/** The thing's name or position, in the monospace face. */
		mono?: string;
		strong?: string;
		parts: string[];
		/** Said in the warning color: one caller only. */
		flag?: string;
		details: boolean;
	}
	const callerNames = (site: CallSite) =>
		callSets.length < 2
			? null
			: site.sets.size >= callSets.length
				? callSets.length === 2
					? 'both callers'
					: 'every caller'
				: null;
	const siteDots = (site: CallSite | null) =>
		site && callSets.length > 1
			? callSets.map((cs) => {
					const rec = site.records.find((r) => r.set === cs.index);
					return {
						color: callSetColor(cs.index),
						het: rec?.het ?? false,
						on: !!rec,
						title: `${cs.name}: ${rec ? (rec.het ? 'heterozygous' : 'homozygous') : 'no call here'}`
					};
				})
			: undefined;
	const onlyCallers = (site: CallSite | null) =>
		site && callSets.length > 1 && site.sets.size < callSets.length
			? `${callSets
					.filter((cs) => site.sets.has(cs.index))
					.map((cs) => cs.name)
					.join(', ')} only`
			: undefined;
	/** What is selected, in one line. */
	const barSelection = $derived.by((): BarSelection | null => {
		if (tracedRead) {
			const a = tracedRead.aln;
			return {
				kind: 'read',
				mono: a.name,
				parts: [`MAPQ ${a.mapq}`, `${a.len.toLocaleString()} bp`, a.edits ? `${a.edits} base${a.edits === 1 ? '' : 's'} differ from the graph` : 'matches the graph exactly', 'traced in the graph'],
				details: false
			};
		}
		if (selectedCall) {
			const c = selectedCall;
			const same = c.alleles[0].seq === c.alleles[1].seq;
			const zyg = c.call.vcf?.oneCopy ? 'on one copy' : !c.hom ? 'heterozygous' : same ? 'homozygous' : 'two different alleles';
			const parts = [zyg];
			const who = selectedSite ? callerNames(selectedSite) : null;
			if (who) parts.push(who);
			if (c.call.gq) parts.push(`GQ ${c.call.gq}`);
			return {
				kind: 'call',
				dots: siteDots(selectedSite),
				mono: (selectedSite?.pos ?? 0).toLocaleString(),
				strong: selectedSite?.label ?? c.label,
				parts,
				flag: onlyCallers(selectedSite),
				details: true
			};
		}
		if (selectedVariant) {
			const v = selectedVariant;
			const zyg = v.zygosity === 'het' ? 'heterozygous' : v.zygosity === 'hom' ? 'homozygous' : v.zygosity === 'hemi' ? 'one copy' : '';
			const parts = zyg ? [zyg] : [];
			const who = selectedSite ? callerNames(selectedSite) : null;
			if (who) parts.push(who);
			if (v.gq != null) parts.push(`GQ ${v.gq}`);
			return {
				kind: 'call',
				dots: siteDots(selectedSite),
				mono: v.pos.toLocaleString(),
				strong: v.alleles.map((a) => a.label).join(' / '),
				parts,
				flag: onlyCallers(selectedSite),
				details: true
			};
		}
		if (selected) {
			const parts: string[] = [];
			if (selectedLen != null) parts.push(`${selectedLen.toLocaleString()} bp`);
			if (selectedSeq && selectedSeq.length <= 12) parts.push(selectedSeq);
			if (!referenceFree) parts.push(selectedCoord ? fmtCoord(selectedCoord) : 'off the reference');
			if (selectedGref) parts.push(`gRef ${fmtGref(selectedGref.contig, selectedGref.start, selectedGref.end)}`);
			if (hoverMode === 'bubble' && selectedBubble)
				parts.push(
					`bubble: ${selectedBubble.shortest === selectedBubble.longest ? selectedBubble.longest.toLocaleString() : `${selectedBubble.shortest.toLocaleString()}–${selectedBubble.longest.toLocaleString()}`} bp path, ${selectedBubble.coverage.toLocaleString()} walk${selectedBubble.coverage === 1 ? '' : 's'}`
				);
			if (hoverMode === 'walk' && !walkModeNeedsLoad)
				parts.push(`${selectedWalkCount.toLocaleString()} walk${selectedWalkCount === 1 ? '' : 's'} through it`);
			return { kind: hoverMode === 'bubble' && selectedBubble ? 'bubble' : 'node', mono: selected, parts, depth: nodeDepthViz(selected), details: true };
		}
		if (selectedFeature) {
			const f = selectedFeature;
			return {
				kind: 'gene',
				strong: f.symbol,
				parts: [`exon ${f.exonNum} of ${f.nExons}`, `${f.contig}:${(f.start + 1).toLocaleString()}–${f.end.toLocaleString()}`, `${(f.end - f.start).toLocaleString()} bp`],
				details: true
			};
		}
		if (selectedSkip)
			return {
				kind: 'deletion',
				mono: `${selectedSkip.contig}:${(selectedSkip.gStart + (selectedSkip.gStart !== selectedSkip.gEnd ? 1 : 0)).toLocaleString()}${selectedSkip.gStart !== selectedSkip.gEnd ? `–${selectedSkip.gEnd.toLocaleString()}` : ''}`,
				parts: [
					`${selectedSkip.refSpan.toLocaleString()} bp of the reference skipped`,
					...(selectedSkip.coverage >= 0 ? [`${selectedSkip.coverage.toLocaleString()} walk${selectedSkip.coverage === 1 ? '' : 's'}`] : [])
				],
				depth: skipDepthViz(selectedSkip.key),
				details: true
			};
		if (selectedExit) return { kind: 'off-locus exit', parts: ['a walk leaves the fetched window here'], details: true };
		return null;
	});
	/** Clear everything selected, in both views. */
	function clearSelection() {
		selected = null;
		selectedCallKey = null;
		selectedVariantKey = null;
		selectedFeature = null;
		selectedSkip = null;
		selectedExit = null;
		tracedRead = null;
	}
</script>

<div class="wrap">
	<div class="body">
		{#if !bare}
		<!-- The global rail: what belongs to the whole picture, left of both views. -->
		<nav class="grail" aria-label="Whole view" bind:this={railEl} use:tips={'.gr-btn, .gr-counts'}>
			<button
				class="gr-counts"
				class:active={railPop === 'report'}
				onclick={() => (railPop = railPop === 'report' ? null : 'report')}
				aria-expanded={railPop === 'report' || reportBusy}
				aria-label="Query report"
				title={reportStats && !reportBusy
					? `${reportStats.segments.toLocaleString()} nodes, ${reportStats.links.toLocaleString()} links${walkNoun ? `, ${reportStats.walks.toLocaleString()} ${walkNoun}` : ''}. Click for the query report.`
					: 'The query report'}
			>
				{#if reportBusy || !reportStats}
					<span class="spinner"></span>
				{:else}
					<span><b>{railCount(reportStats.segments)}</b> n</span>
					<span><b>{railCount(reportStats.links)}</b> l</span>
					{#if walkNoun}<span><b>{railCount(reportStats.walks)}</b> w</span>{/if}
				{/if}
			</button>
			{#if onShowRawData}
				<button class="gr-btn" onclick={onShowRawData} aria-label="GFA" title="The graph as GFA text and tables: segments, links and walks, with a download"
					><Icon name="download" /></button
				>
			{/if}
			<!-- The sample has no button of its own: this one appears only when something
			     about it needs saying (the wrong graph, a file that could not be read). -->
			{#if sample && sampleAlert}
				<button
					class="gr-btn"
					class:active={railPop === 'sample'}
					class:alert={sampleAlert}
					onclick={() => (railPop = railPop === 'sample' ? null : 'sample')}
					aria-expanded={railPop === 'sample'}
					aria-label="Sample warning"
					title={`Something went wrong with ${sample.label}'s reads or calls: click to read it`}
					><Icon name="reads" /></button
				>
			{/if}
			<span class="gr-sep"></span>
			<div class="gr-pair" role="group" aria-label="Views shown">
				<button
					class:active={graphOpen}
					aria-pressed={graphOpen}
					aria-label="Graph view"
					onclick={toggleGraph}
					title={graphOpen ? 'Hide the graph view: the pileup gets the whole height' : 'Show the graph view'}
					><Icon name="viewGraph" /></button
				>
				<button
					class:active={pileupOpen}
					aria-pressed={pileupOpen}
					aria-label="Pileup"
					onclick={togglePileup}
					title={pileupOpen
						? 'Hide the pileup'
						: hasTraversals
							? `Show the pileup: every walk's sequence${sample ? ', and the reads,' : ''} base by base along the graph's nodes`
							: "Show the pileup: the backbone's sequence base by base along the graph's nodes (no walks or paths in this GFA, so it is the only row)"}
					><Icon name="viewPileup" /></button
				>
			</div>
			<button
				class="gr-btn"
				onclick={copyLink}
				title="Copy a link that reopens exactly this view: query, layout, theme, zoom, selection and marks"
				aria-label="Copy link to this view"><Icon name={linkCopied ? 'check' : 'link'} /></button
			>
			<button
				class="gr-btn"
				onclick={() => exportImage({ pileupOnly: !graphOpen })}
				title="Download the views that are on as one high-resolution PNG (the link to this view is embedded in the file)"
				aria-label="Export PNG"><Icon name="camera" /></button
			>
			<button
				class="gr-btn"
				class:active={annotating}
				onclick={() => (annotating = !annotating)}
				aria-pressed={annotating}
				aria-label="Annotate"
				title="Annotate: click a node, a deletion arc or a call to put an arrow on it, and write a few words beside it. Annotations are in the link and in the PNG."
				><Icon name="pen" />{#if notes.length && !annotating}<span class="gr-badge">{notes.length}</span>{/if}</button
			>
			<button
				class="gr-btn"
				class:active={lightMode}
				onclick={() => (lightMode = !lightMode)}
				title={lightMode ? 'Dark background' : 'Light mode: a white background for figures'}
				aria-label="Light mode"
				aria-pressed={lightMode}><Icon name={lightMode ? 'moon' : 'sun'} /></button
			>
			<!-- The query report, on request (while a query runs it is a card over the views). -->
			{#if railPop === 'report' && !reportBusy}
				<div class="gr-pop" class:roomy={!!reportExtra}>
					{@render queryReport()}
					{#if reportExtra}{@render reportExtra()}{/if}
				</div>
			{:else if railPop === 'sample'}
				<div class="gr-pop">
					{#if sample}
						<SampleBox {sample} simplified={simplifyMode === 'sites'} track={readTrack} calls={siteCalls} />
					{/if}
				</div>
			{/if}
		</nav>
		{/if}

	<div class="stage-col">
		<!-- A query or a layout is running: its report is a card over the middle of the
		     views, which keep their places under it. -->
		{#if reportBusy && !bare}
			<div class="query-modal" role="status">{@render queryReport()}</div>
		{/if}
		<!-- Live slowness tip: appears only after a layout that actually ran long,
		     pointing at the cheapest lever available. Dismissible; one per graph. -->
		{#if slowLayoutTip && !bare}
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
					<button class="slow-tip-dismiss" onclick={() => (slowTipDismissed = true)} aria-label="Dismiss">Dismiss</button>
				</div>
			</div>
		{/if}
							{#if backboneMenuOpen && backboneMenuPos}
								<div class="gt-menu" role="menu" aria-label="Backbone" bind:this={backboneMenuEl} style="top:{backboneMenuPos.top}px; left:{backboneMenuPos.left}px">
									<b>Backbone</b>
									{#if backboneOptions.length === 0}
										<small class="gt-note">{backboneNote}. With no walks or paths in this GFA there is none to choose.</small>
									{:else}
										<small class="gt-hint"
											>The {traversalsArePaths ? 'path' : 'walk'} drawn as the straight axis, whose coordinates the graph is read in.{#if referenceFree}
												Seen in a reference-based layout.{/if}{#if backboneOptions.length === 1}
												This GFA has only this one.{/if}</small
										>
										<div class="gt-scroll">
											{#each backboneOptions as s (s)}
												<button
													role="menuitemradio"
													aria-checked={s === referenceSample}
													class:active={s === referenceSample}
													onclick={() => {
														referenceSample = s;
														backboneMenuOpen = false;
														trackEvent('widget_interact', { widget: 'graph_layout', action: 'backbone' });
													}}><span class="gt-mono">{s}</span></button
												>
											{/each}
										</div>
									{/if}
								</div>
							{/if}
							{#if simplifyMenuOpen && simplifyMenuPos}
								<div class="gt-menu" role="menu" bind:this={simplifyMenuEl} style="top:{simplifyMenuPos.top}px; left:{simplifyMenuPos.left}px">
									<b>Simplify</b>
									{#if !hasSitesMode}<small class="gt-note">{simplifyNote}</small>{/if}
									<button role="menuitemradio" aria-checked={simplifyChoice === 'on'} class:active={simplifyChoice === 'on'} disabled={!hasSitesMode} onclick={() => chooseSimplify('on')}>
										<span>On</span><small>Variants under {sitesThreshold.toLocaleString()} bp (SNPs, small indels) are folded into the nearest larger allele. Larger structure stays, and every haplotype is still a path through the graph.</small>
									</button>
									<button
										role="menuitemradio"
										aria-checked={simplifyChoice === 'off'}
										class:active={simplifyChoice === 'off'}
										disabled={hasSitesMode && simplifyOffBlocked}
										onclick={() => (hasSitesMode ? chooseSimplify('off') : (simplifyMenuOpen = false))}
									>
										<span>{canOpenHere && !showingAllNodes ? 'Off, in this view' : 'Off'}</span><small>{simplifyOffSub}</small>
										{#if detailWant?.tooMany}<small class="gt-warn">Too many nodes in that stretch to draw them all: zoom in and choose Off again.</small>{/if}
									</button>
									<a class="gt-doc" href="{base}/documentation/simplify" target="_blank" rel="noopener">How Simplify works →</a>
								</div>
							{/if}
		{#if walksOpen && walksPos}
			<!-- The Walks panel: beside the graph's rail, fixed to the window (the graph's box clips). -->
			<div class="walks-pop" role="dialog" aria-label="Walks" bind:this={walksEl} style="top:{walksPos.top}px; left:{walksPos.left}px; max-height:{walksPos.maxH}px">
				<div class="wp-title">Walks{#if traversalsArePaths && hasTraversals} · this GFA's paths{/if}</div>
				{#if !hasTraversals}
					<p class="wp-note">No walks or paths in this GFA: it has no W or P lines, so there is nothing to list, trace or play through.</p>
					{#if backboneNote}<p class="wp-sub">{backboneNote}.</p>{/if}
				{:else if walkLoadBlocked}
					<p class="wp-note">Too much memory to load these walks on this device: open it on a desktop.</p>
				{:else if !walksGfa}
					<p class="wp-note">
						{#if discoLoading || walkLoadRequested}<span class="spinner"></span> Loading the walks{fullGraphWalks ? ` (${fullGraphWalks.toLocaleString()})` : ''}…{:else}No walk data is available for this graph.{/if}
					</p>
				{:else}
					<SettingsSwitch
						label="Trace the walks through a hovered node"
						sub={hoverModeHeavy ? `${adapted.keptSegments.toLocaleString()} nodes: this can be slow here.` : 'Each in its own color; a deletion arc traces the walks that take it.'}
						checked={hoverMode === 'walk'}
						onchange={(on) => (hoverMode = on ? 'walk' : 'info')}
					/>
					<button
						class="wp-play"
						class:active={disco}
						onclick={toggleDisco}
						aria-label="Disco-walks"
						aria-pressed={disco}
						title="Disco-walks: spotlight every distinct path in turn, tracing each one through the graph"
					>
						<Icon name={disco ? 'stop' : 'play'} size={13} />
						{#if disco}Stop · path {(discoIndex % Math.max(1, discoWalks.length)) + 1} of {discoWalks.length.toLocaleString()}{:else}Play through every path{/if}
					</button>
					<div class="wp-head">
						<span><b>{pathGroups.total.toLocaleString()}</b> walks on <b>{pathGroups.groups.length.toLocaleString()}</b> distinct paths</span>
						{#if pileupPicks.some((k) => k !== '#ref')}<button class="wp-clear" onclick={() => (pileupPicks = [])}>Clear</button>{/if}
					</div>
					{#if pathsThrough}
						<p class="wp-through">
							<b>{pathsThrough.walks.toLocaleString()}</b> walks on <b>{pathsThrough.set.size.toLocaleString()}</b> of these paths go through the
							{hoveredNode ? 'hovered' : 'selected'} node
						</p>
					{/if}
					<p class="wp-sub">{#if pathGroups.groups.some((g) => g.names.length)}Walks that take the same path share a row, each named as in the file.{' '}{/if}Click a path to select it: it is traced in the graph{sample ? ', and the pileup groups the reads by the selected walks' : ''}. Up to four.</p>
					<ul class="wp-list" onpointerleave={() => (previewWalkKey = null)}>
						{#each pathGroups.groups.slice(0, WALK_LIST_MAX) as g, gi (gi)}
							{@const pick = groupPick(g)}
							<li>
								<button
									class:active={!!pick}
									class:through={pathsThrough?.set.has(g)}
									class:off={pathsThrough != null && !pathsThrough.set.has(g)}
									aria-pressed={!!pick}
									onclick={() => toggleWalkGroup(g)}
									onpointerenter={() => (previewWalkKey = g.key)}
								>
									<i class="wp-sw" style="background:{pick ? pickColors.get(pick) : 'transparent'}; border-color:{pick ? pickColors.get(pick) : 'transparent'}"></i>
									{#if g.members.length === 1 && g.names.length === 1}
										<span class="wp-n wp-name1" title="{g.names[0]}: the only walk on this path">{g.names[0]}</span>
									{:else}
										<span class="wp-n">{g.members.length.toLocaleString()} walk{g.members.length === 1 ? '' : 's'}</span>
									{/if}
									<span class="wp-bar"><i style="width:{(g.members.length / Math.max(1, pathGroups.total)) * 100}%"></i></span>
									{#if g.names.length && g.members.length > 1}
										<span class="wp-names" title={g.names.join(', ')}
											>{g.names.slice(0, WALK_NAMES_SHOWN).join(', ')}{#if g.names.length > WALK_NAMES_SHOWN}
												<i>+{(g.names.length - WALK_NAMES_SHOWN).toLocaleString()} more</i>{/if}</span
										>
									{/if}
								</button>
							</li>
						{/each}
					</ul>
					{#if pathGroups.groups.length > WALK_LIST_MAX}
						<p class="wp-sub">{(pathGroups.groups.length - WALK_LIST_MAX).toLocaleString()} rarer paths are not listed.</p>
					{/if}
				{/if}
			</div>
		{/if}
		{#if graphSettingsOpen && graphSettingsPos}
			<div
				class="graph-settings-pop"
				bind:this={graphSettingsPop}
				style="top:{graphSettingsPos.top}px; left:{graphSettingsPos.left}px"
			>
				<SettingsMenu title="Graph view settings" wide={3} bind:el={graphSettingsMenu} style="max-height:{graphSettingsPos.maxH}px">
					{@render graphSettings()}
				</SettingsMenu>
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
			<div class="sm-col">
			<SettingsSection title="Simplify">
				{#if !hasSitesMode && simplifyNote}<span class="sm-sub note">{simplifyNote}</span>{/if}
				<a class="sm-sub sm-doc" href="{base}/documentation/simplify" target="_blank" rel="noopener">How Simplify works →</a>
				<span class="sm-sub">
					{#if simplifyMode === 'sites'}
						{#if detailRange && detailWant?.tooMany}<span class="note">Too many nodes in {formatRange(detailRange)} to draw them all: zoom in and choose Off again.</span>
						{:else if detailRange && opened && !detailPending}{opened.raw.size.toLocaleString()} nodes drawn in full in {formatRange(detailRange)} ·
						{/if}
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
						class="sm-sub"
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
					<label class="sm-row">
						<span>Fold variants under</span>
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
				{#if hasSitesMode && simplifyOffBlocked}
					<span class="sm-sub note"
						>{allNodesCount.toLocaleString()} nodes — {limits.lowMemory
							? 'too much memory to show in full on this device'
							: 'too slow to render in full'}</span
					>
				{/if}
				{#if simplifyOffCtl}
					<SettingsSwitch
						label="Show detailed graph where the reads are"
						title="Where the read pileup is, draw the graph node for node inside the simplified graph, so the two line up."
						checked={simplifyOffCtl.on}
						onchange={(on) => simplifyOffCtl?.set(on)}
						sub={simplifyOffCtl.on ? `${simplifyOffCtl.count.toLocaleString()} nodes in full` : (simplifyOffCtl.note ?? '')}
						note={!simplifyOffCtl.on && !!simplifyOffCtl.note}
					/>
					{#if simplifyOffCtl.canForce}
						<button
							class="sm-btn"
							onclick={simplifyOffCtl.force}
							title="More than the {OPEN_AUTO_NODES} nodes drawn in full without asking"
							>Show every node ({simplifyOffCtl.count.toLocaleString()})</button
						>
					{/if}
				{/if}
			</SettingsSection>

			<SettingsSection title="Color">
				<label class="sm-row" title="What each node's fill encodes">
					<span>Nodes by</span>
					<select
						bind:value={colorMode}
						onchange={() => trackEvent('widget_interact', { widget: 'graph_layout', action: 'color_mode' })}
					>
						{#each COLOR_MODES as m (m.mode)}
							<option value={m.mode} disabled={m.mode === 'coverage' && !hasTraversals}
								>{m.label}{m.mode === 'coverage' && !hasTraversals ? ' (no walks or paths)' : ''}</option
							>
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
			</SettingsSection>

			<SettingsSection title="Hovering a node lights up">
				<SettingsChoice
					label="Hovering a node lights up"
					value={hoverMode}
					onchange={(v) => (hoverMode = v)}
					options={[
						{ value: 'info', label: 'The node', sub: 'Its facts as you point; click to keep them.' },
						{
							value: 'bubble',
							label: 'Its bubble',
							sub: `Every node of the bubble it belongs to.${bubbleModel && hoverMode === 'bubble' ? ` ${bubbleModel.bubbles.length.toLocaleString()} bubble${bubbleModel.bubbles.length === 1 ? '' : 's'} here.` : ''}${hoverModeHeavy ? ` ${adapted.keptSegments.toLocaleString()} nodes: this can be slow here.` : ''}`
						},
						...(hasTraversals && !walkLoadBlocked
							? [{ value: 'walk' as const, label: 'The walks through it', sub: 'Each traced in its own color (also in Walks).' }]
							: [])
					]}
				/>
			</SettingsSection>

			{#if readTrack}
				<SettingsSection title="Reads">
					<SettingsSwitch
						label="Read depth on the graph"
						sub="Ribbons as thick as the depth; links as the reads across them."
						bind:checked={showDepth}
					/>
					<SettingsSwitch
						label="Read counts as numbers"
						sub="On deletion arcs and links off the reference. Off: hover or click one to read it."
						bind:checked={showDepthNumbers}
						disabled={!showDepth}
					/>
				</SettingsSection>
			{/if}

			</div>
			<div class="sm-col">
			<SettingsSection title="Layout">
				<div class="layout-panel">
					<SettingsChoice
						label="Layout family"
						value={modeCfg.family}
						onchange={(v) => selectFamily(v)}
						options={[
							{ value: 'anchored', label: 'Reference-based', sub: 'Along the reference, variant bubbles hanging off it.' },
							{ value: 'free', label: 'Reference-free', sub: 'The graph settles into its own shape; no coordinates or genes.' }
						]}
					/>
					<SettingsSwitch
						label="Bendy nodes"
						sub={modeCfg.lanes || modeCfg.assembly ? 'Not used by this layout.' : 'Pretty but slower; off by itself on a big graph.'}
						title="Draw each segment as a relaxed curve (full detail). Prettier but much slower on large graphs, so it turns off automatically on big ones — toggle to override for this graph."
						checked={effectiveBendy && !modeCfg.lanes && !modeCfg.assembly}
						disabled={modeCfg.lanes || modeCfg.assembly}
						onchange={(on) => (bendyOverride = on)}
					/>
					<LayoutModePicker modes={LAYOUT_MODES.filter((m) => m.family === modeCfg.family)} bind:mode={layoutMode} />
				</div>
				{#if modeCfg.assembly}
					{#if simplifyMode !== 'sites' && hasSitesMode}
						<span class="sm-sub"
							>Reads best with small variants folded away. <button type="button" class="link-btn" onclick={() => setSimplify('sites')}
								>Turn on Simplify</button
							></span
						>
					{/if}
					<SettingsSwitch label="Collapse chains" sub="One node per unbranched chain, split back afterwards." bind:checked={assemblyParts.collapseChains} />
					<label class="sm-row" title="How a node's bp length maps to its drawn length">
						<span>Length</span>
						<select bind:value={assemblyParts.lengthMap}>
							{#each LENGTH_MAPS as m (m.id)}
								<option value={m.id} title={m.blurb}>{m.label}</option>
							{/each}
						</select>
					</label>
					<SettingsSwitch label="Route deletions" sub="Through a hidden node; drawn as a dashed arc." bind:checked={assemblyParts.routeDeletions} />
					<SettingsSwitch label="Anchor reference" sub="The reference along x by its coordinate." bind:checked={assemblyParts.anchorReference} />
					<SettingsSwitch label="Smooth strands, tangent edges" sub="Spline strands; edges leave along the nodes." bind:checked={assemblyStyle.shape} />
					<SettingsSwitch label="Rainbow reference" sub="The reference colored by position, the rest gray." bind:checked={assemblyStyle.rainbow} />
					<SettingsSwitch label="Width by carriage" sub="As wide as the haplotypes through the node." bind:checked={assemblyStyle.carriage} />
				{/if}
				{#if modeCfg.family === 'anchored'}
					{#if backboneOptions.length > 1}
						<label class="sm-row">
							<span>Backbone</span>
							<select bind:value={referenceSample} aria-label="Reference backbone">
								{#each backboneOptions as s (s)}
									<option value={s}>{s}</option>
								{/each}
							</select>
						</label>
					{:else if backboneNote}
						<span class="sm-sub">{backboneNote}</span>
					{/if}
				{/if}
			</SettingsSection>

			</div>
			<div class="sm-col">
			<SettingsSection title="View">
				<SettingsSwitch
					label="Gene track"
					sub={!refKey
						? 'No gene annotations for this graph: they come with the hosted GRCh38 and CHM13 graphs.'
						: referenceFree
							? 'Needs a reference-based layout.'
							: 'Annotated transcripts under the graph.'}
					checked={showGeneTrack && !!refKey}
					onchange={(on) => (showGeneTrack = on)}
					disabled={referenceFree || !refKey}
				/>
				{#if !windowedSubgraph}
					<SettingsSwitch
						label="Off-locus exits"
						sub="Nothing is cut off here: this is the whole graph, not a window of a larger one."
						checked={false}
						disabled
					/>
				{:else}
					<SettingsSwitch
						label="Off-locus exits"
						sub="Cue haplotypes cut off at the window edge."
						title="Mark strands cut off at the locus edge with a fading dashed cue, so a haplotype that leaves the fetched window doesn't read as a random dangle. Off for a clean figure."
						bind:checked={showExits}
					/>
				{/if}
				<label
					class="length-labels"
					title="Label every node on screen at least this long with its length. Where labels would overlap the longer node wins; zoom in to make room. In the assembly view, deletion arcs get what they skip."
				>
					<span class="length-labels-head">
						<span class="switch-label">Length labels</span>
						<span class="length-labels-value">{lengthLabelMinBp == null ? 'none' : `nodes ≥ ${fmtStep(lengthLabelMinBp)}`}</span>
					</span>
					<input
						type="range"
						min="0"
						max={LENGTH_LABEL_STEPS.length - 1}
						step="1"
						bind:value={lengthLabelStep}
					aria-label="Length labels"
						aria-valuetext={lengthLabelMinBp == null ? 'none' : `nodes at least ${fmtStep(lengthLabelMinBp)}`}
					/>
					<span class="length-labels-ticks" aria-hidden="true">
						{#each LENGTH_LABEL_STEPS as bp (bp)}<span>{fmtStep(bp)}</span>{/each}
					</span>
				</label>
				<label
					class="length-labels"
					title="Spell out the bases of nodes up to this long as colored tiles. Drawn only when zoomed in to fewer than 20 nodes."
				>
					<span class="length-labels-head">
						<span class="switch-label">Bases on short nodes</span>
						<span class="length-labels-value">{basesMaxBp == null ? 'never' : `nodes ≤ ${basesMaxBp} bp`}</span>
					</span>
					<input
						type="range"
						min="0"
						max={BASES_STEPS.length - 1}
						step="1"
						bind:value={basesStep}
						aria-label="Bases on short nodes"
						aria-valuetext={basesMaxBp == null ? 'never' : `nodes up to ${basesMaxBp} bp`}
					/>
					<span class="length-labels-ticks" aria-hidden="true">
						{#each BASES_STEPS as bp (bp)}<span>{bp == null ? 'never' : `${bp} bp`}</span>{/each}
					</span>
				</label>
			</SettingsSection>
			<SettingsSection title="Legend">
				<SettingsSwitch label="Node color legend" sub="In the corner of the graph; it is in the PNG too." bind:checked={graphLegend} />
				{#if readTrack}<SettingsSwitch label="Read depth legend" sub="In a box of its own under it." bind:checked={depthLegend} />{/if}
			</SettingsSection>
			<SettingsSection title="Node tooltips">
				<SettingsSwitch label="Node ID" bind:checked={showNodeId} />
				<SettingsSwitch label="Length" bind:checked={showLength} />
				<SettingsSwitch
					label="Coordinates"
					sub={referenceFree ? 'Needs a reference-based layout.' : ''}
					bind:checked={showCoords}
					disabled={referenceFree}
				/>
				<SettingsSwitch label="Sequence" sub="The first 40 bases of a long one." bind:checked={showSequence} />
			</SettingsSection>
			</div>
			{/snippet}
			<div class="stage" class:msa-open={pileupOpen} class:off={!graphOpen} bind:clientWidth={stageW} bind:clientHeight={stageH}>
				<div class="graph-tools" class:light={lightMode} use:tips={'.gt-btn'}>
					{#if !bare}
						<button
							bind:this={walksBtn}
							class="gt-btn"
							class:unavailable={!hasTraversals}
							class:active={walksOpen || (hasTraversals && (disco || hoverMode === 'walk'))}
							onclick={() => (walksOpen = !walksOpen)}
							aria-haspopup="dialog"
							aria-expanded={walksOpen}
							aria-label={hasTraversals ? 'Walks' : 'Walks (no walks or paths in this GFA)'}
							title={hasTraversals
								? 'Walks: every distinct path through this locus with its count, select some to trace them, trace the walks through a hovered node, or play through them all'
								: 'Walks (no walks or paths in this GFA)'}
							><Icon name="walks" />{#if disco}<span class="gt-txt">{(discoIndex % Math.max(1, discoWalks.length)) + 1}/{discoWalks.length}</span>{/if}</button
						>
					{/if}
					{#if showDiscoButton && bare}
						<button
							class="gt-btn"
							class:active={disco}
							onclick={toggleDisco}
							disabled={discoLoading || pendingDisco}
							title={disco
								? `Stop disco-walks (walk ${(discoIndex % Math.max(1, discoWalks.length)) + 1} of ${discoWalks.length.toLocaleString()})`
								: 'Disco-walks: spotlight every walk in turn, tracing each one through the graph'}
							aria-label="Disco-walks"
							aria-pressed={disco}
							><Icon name="disco" />{#if discoLoading || pendingDisco}<span class="gt-txt">loading…</span>{:else if disco}<span class="gt-txt"
									>{(discoIndex % Math.max(1, discoWalks.length)) + 1}/{discoWalks.length}</span
								>{/if}</button
						>
					{/if}
					{#if !bare && (backboneOptions.length > 0 || backboneNote)}
						<button
							bind:this={backboneBtn}
							class="gt-btn"
							class:unavailable={backboneOptions.length === 0}
							class:active={backboneMenuOpen}
							onclick={() => (backboneMenuOpen = !backboneMenuOpen)}
							aria-haspopup="menu"
							aria-expanded={backboneMenuOpen}
							aria-label={backboneOptions.length ? 'Backbone' : 'Backbone (no walks or paths in this GFA to choose from)'}
							title={backboneOptions.length
								? `Backbone: ${referenceSample}. Choose which ${traversalsArePaths ? 'path' : 'walk'} is the straight axis`
								: `Backbone (no walks or paths in this GFA to choose from). ${backboneNote}`}
							><Icon name="backbone" /></button
						>
					{/if}
					{#if !bare && (hasSitesMode || simplifyNote)}
						<button
							bind:this={simplifyBtn}
							class="gt-btn"
							class:unavailable={!hasSitesMode}
							class:active={simplifyMode === 'sites' || simplifyMenuOpen}
							onclick={() => (simplifyMenuOpen = !simplifyMenuOpen)}
							aria-haspopup="menu"
							aria-expanded={simplifyMenuOpen}
							aria-label={hasSitesMode ? 'Simplify' : 'Simplify (not for this GFA)'}
							title={!hasSitesMode
								? `Simplify. ${simplifyNote}`
								: simplifyChoice === 'on'
								? 'Simplify is on: small variants are folded away'
								: detailRange && !showingAllNodes
									? `Simplify is off in ${formatRange(detailRange)}: every node there is shown`
									: 'Simplify is off: every node is shown'}
							><Icon name={simplifyChoice === 'on' ? 'simplified' : 'detailed'} /></button
						>
					{/if}
					{#if !bare}
						<button class="gt-btn" class:active={basesMaxBp != null} aria-pressed={basesMaxBp != null} aria-label="Bases on short nodes" title={basesMaxBp != null ? 'Hide bases' : 'Show bases'} onclick={toggleBases}
							><span class="gt-base" aria-hidden="true">T</span></button
						>
						<button class="gt-btn" onclick={() => canvasApi?.resetView()} title="Reset the view to the whole locus" aria-label="Reset view"
							><Icon name="reset" /></button
						>
						{#if canFollow}
							<button
								class="gt-btn"
								class:active={pileupFollows}
								aria-pressed={pileupFollows}
								aria-label="Pileup follows the graph"
								title="Pileup follows the graph"
								onclick={() => (pileupFollows = !pileupFollows)}><Icon name="followDown" /></button
							>
						{/if}
					{/if}
					{#if bare}
						<button class="gt-btn" onclick={() => exportImage()} title="Download the graph view as a high-resolution PNG (the link to this view is embedded in the file)" aria-label="Export PNG"><Icon name="camera" /></button>
					{/if}
					<!-- Always there, whatever the view: at the foot of the column. -->
					<span class="gt-spring"></span>
					<button
						class="gt-btn gt-gear"
						class:active={graphSettingsOpen}
						bind:this={graphGearBtn}
						onclick={() => (graphSettingsOpen = !graphSettingsOpen)}
						title="Graph view settings: simplify, layout, color, hovering, read depth, genes, exits, length labels, bases, tooltips"
						aria-label="Graph view settings"
						aria-expanded={graphSettingsOpen}><Icon name="gear" /></button
					>
					{#if !bare}
						<div class="gt-help-wrap">
							<button class="gt-btn gt-help" aria-label="How to move about the graph" aria-describedby="graph-keys"><Icon name="help" /></button>
							<div class="keys-pop" id="graph-keys" role="tooltip">
								<b>Moving about the graph</b>
								<span>scroll</span><span>pan</span>
								<span>⌘/ctrl + scroll · pinch</span><span>zoom</span>
								{#if !referenceFree}<span>add ⌥/alt</span><span>zoom height only</span>{/if}
							</div>
						</div>
					{/if}
				</div>
				<!-- The drawing itself, beside the button column: nothing covers it but its own badges. -->
				<div class="graph-draw">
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
						markSkipKey={hoveredSkip ?? selectedSkip?.key ?? null}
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
						nodeBases={basesMaxBp != null ? nodeBases : null}
						{flashSegment}
						{flashNonce}
						glowSegments={recordHoverShown ?? pileHoverOne ?? pileHoverShown ?? glowSegments}
						{glowGreenSegments}
						selectedSegments={selectedBubble ? selectedBubble.segIds : selected ? new Set([selected]) : null}
						hoverCallKey={pileHoverCall}
						onHoverCall={(k) => (graphHoverCall = k)}
						callHint={(k) => (pileupOpen && pileVisible && !pileVisible.calls.has(k) ? ' · click to show it in the pileup' : '')}
						discoActive={traceActive}
						onReady={(api) => (canvasApi = api)}
						showResetButton={bare}
						onViewMoved={(m) => (viewMoved = m)}
						onViewRange={(r) => (viewRange = r)}
						onVisibleSegs={(ids) => (graphVisibleSegs = ids)}
						marks={initialView.marks}
						sampleDepth={showDepth && readTrack ? readTrack.depth : null}
						sampleLinks={showDepth && readTrack ? readTrack.linkReads : null}
						sampleBaseline={readTrack?.baseline ?? 0}
						sampleLinkCounts={showDepthNumbers}
						notes={graphNotes}
						legend={!bare && stageW >= 520
							? {
									color: !graphLegend ? null : {
										caption: colorModeInfo.caption,
										stops:
											colorModeInfo.kind === 'heatmap'
												? [0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => heatmapModeColor(colorMode, i / 8, lightMode, legendTheme))
												: null
									},
									backbone: !referenceFree,
									side: initialView.legendside ?? 'right',
									backboneLabel: backboneNote ? (backboneNote.includes('longest path') ? 'longest path (no reference)' : 'backbone (rGFA)') : 'reference',
									depth: depthLegend && showDepth && readTrack && readTrack.baseline > 0 ? { typical: readTrack.baseline, lowMapq: LOW_MAPQ } : null
								}
							: null}
						onLegendClose={(which) => (which === 'color' ? (graphLegend = false) : (depthLegend = false))}
						calls={canvasCalls}
						pointCallKeys={pointedCalls}
						activeCallKey={selectedCallKey}
						{dimCallKeys}
						onSelectCall={(key) => {
							if (key) focusCall(key, false);
							else selectedCallKey = null;
							const noteId = key ? callNoteId(key) : null;
							if (noteId) addNote('call', noteId);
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
						activeRefVariantKey={selectedVariantKey ?? (selectedCallKey?.startsWith('vcf:') ? selectedCallKey.slice(4) : null)}
						onSelectRefVariant={(key) => {
							if (key) focusVariant(key, false);
							else selectedVariantKey = null;
							const noteId = key ? callNoteId(key) : null;
							if (noteId) addNote('call', noteId);
						}}
						onSelectSegment={(id) => {
							selected = id;
							if (id) addNote('node', id);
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
							if (s) addNote('del', s.key);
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

				<!-- What is hovered, selected or traced is named in the bar under the graph, not over it. -->
				{#if straightenKey}
					<div class="straight-badge">
						<Icon name="straighten" size={14} /> <b>{straightenLabel}</b> straightened
						<button class="tb-close" onclick={() => (straightenKey = null)} aria-label="Stop straightening" title="Stop straightening">×</button>
					</div>
				{/if}
				</div>
			</div>

			{#if !bare}{@render selectionBar()}{/if}

			{#if pileupOpen}
				<!-- The pileup: a resizable split under the graph. With a sample, its reads
				     and calls under the walks that matter; without one, every walk. -->
				<div class="msa-split" class:whole={!graphOpen} style="height:{pileIdle && graphOpen ? Math.min(msaHeight, 130) : msaHeight}px">
					<div
						class="msa-resize"
						onpointerdown={startMsaResize}
						role="separator"
						aria-label="Resize the pileup"
						title="Drag to resize"
					></div>
					<div class="msa-split-inner">
						<PileupPanel
							walksOnly={!sample}
							onReady={(api) => (pileupApi = api)}
							onStatus={(st) => (pileStatus = st)}
							bind:zoomButtons={pileupZoomButtons}
							bind:spotlight={pileupSpotlight}
							bind:legend={pileupLegend}
							notes={pileNotes}
							spotRef={selectedCall ? null : selectedSkip ? { start: selectedSkip.gStart, end: selectedSkip.gEnd } : selectedVariantSpan}
							gfa={msaGfa}
							{referenceSample}
							placed={sample ? (readTrack?.placed ?? []) : []}
							calls={sample ? siteCalls : []}
							{callSets}
							activeCallKey={selectedCallKey}
							anchorSegId={pileupAnchor?.kind === 'node' ? pileupAnchor.seg : null}
							selectedSegIds={selectedBubble ? [...selectedBubble.segIds].flatMap((id) => fullIdsOf(id)) : selected ? fullIdsOf(selected) : null}
							groupOf={pileGroupOf}
							focus={pileFocus}
							hoverSegIds={recordHoverSegs ?? (hoveredNode ? fullIdsOf(hoveredNode) : null)}
							onHoverExact={(id) => (pileHoverExact = id)}
							pointCallKeys={pointedCalls}
							hoverCallKey={graphHoverCall}
							onHoverNode={(id) => (pileHoverSeg = id)}
							onHoverCall={(k) => (pileHoverCall = k)}
							onVisible={(v) => (pileVisible = v)}
							region={pileupRegion}
							regionNote={pileupNote}
							readsLoading={sample?.readsStatus === 'loading' || (readsOnDemand && pileupPending)}
							sampleLabel={sample?.label ?? 'sample'}
							{lightMode}
							loadingFullGraph={discoLoading && !msaGfa}
							fullGraphBlocked={!msaGfa && !discoAvailable}
							bind:squish={pileupSquish}
							bind:readColor={pileupReadColor}
							bind:columns={pileupColumns}
							bind:graphFollows
							{canFollow}
							bind:callDraw
							bind:picked={pileupPicks}
							bind:walkRows={pileupWalkRows}
							simplifyOff={sample ? simplifyOffCtl : null}
							rowHighlights={msaRowHighlights}
							onClearWalks={() => (pinnedKeys = [])}
							onHoverWalk={(k) => {
								previewWalkKey = k;
								// For the tutorial, which ticks "hover a row" off: once is enough.
								if (k) document.documentElement.dataset.walkHover = '1';
							}}
							onWalkStraighten={showHaplotypes ? toggleStraighten : undefined}
							{straightenKey}
							onNodeFlash={flashGraphNode}
							onReadSelect={(r) => (tracedRead = r)}
							onCallSelect={(key) => {
								selectingInPileup = key !== selectedCallKey;
								focusCall(key, false);
								const noteId = callNoteId(key);
								if (noteId) addNote('call', noteId);
							}}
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

<!-- The bar between the two views: the inspector. One line for whatever is hovered
     or selected, then the calls, then the key to the depth ribbons. A second row
     holds everything about the selection: it opens by its button only. -->
{#snippet selectionBar()}
	{@const sel = barSelection}
	<div class="selbar">
		<div class="sb-row">
			<div class="sb-sel">
				{#if barHover}
					<span class="sb-k">Hover</span>
					<span class="sb-text">{barHover.text}</span>
					{#if barHover.depth}{@render depthMark(barHover.depth)}{/if}
				{:else if sel}
					<span class="sb-k">{sel.kind}</span>
					{#if sel.dots}
						<span class="sb-dots"
							>{#each sel.dots as d (d.title)}<i class="sb-dot" class:het={d.het} class:off={!d.on} style="--c:{d.color}" title={d.title}></i>{/each}</span
						>
					{/if}
					{#if sel.mono}<code class="sb-mono">{sel.mono}</code>{/if}
					{#if sel.strong}<b class="sb-strong">{sel.strong}</b>{/if}
					<span class="sb-text">{sel.parts.join(' · ')}</span>
					{#if sel.depth}{@render depthMark(sel.depth)}{/if}
					{#if sel.flag}<span class="sb-flag">{sel.flag}</span>{/if}
					{#if sel.kind === 'node'}
						<button class="sb-btn" onclick={copySelectedId} title="Copy the node id"><Icon name="copy" size={12} />id</button>
						{#if selectedSeq}
							<button class="sb-btn" onclick={copySelectedSeq} title="Copy the node's sequence ({selectedSeq.length.toLocaleString()} bp)"
								><Icon name="copy" size={12} />sequence</button
							>
						{/if}
					{/if}
					{#if sel.details}
						<button
							class="sb-btn"
							class:active={detailsOpen}
							aria-expanded={detailsOpen}
							onclick={() => (detailsOpen = !detailsOpen)}
							title="Everything about what is selected, in a row under this bar. It stays open or shut as you leave it.">Details</button
						>
					{/if}
					<button class="sb-x" onclick={clearSelection} aria-label="Clear the selection" title="Clear the selection"
						><Icon name="close" size={13} /></button
					>
				{:else if pileupOpen && pileStatus && !pileStatus.message}
					{@const st = pileStatus}
					<span class="sb-k">Pileup</span>
					<span class="sb-text">
						{#if st.region}<code class="sb-mono">{st.region}</code>{#if st.regionNote}
								<span class="sb-note">({st.regionNote})</span>{/if} ·{/if}
						{#if st.reads != null}
							{#if st.readsLoading}reads loading…{:else}<b>{st.reads.toLocaleString()}</b> read{st.reads === 1 ? '' : 's'}{/if}{#if st.offRef},
								<b>{st.offRef.toLocaleString()}</b> on alleles off the reference{/if}{#if st.hidden}
								· {st.hidden.toLocaleString()} more not shown{/if} ·
						{/if}
						{#if st.walks}<b>{st.walks.toLocaleString()}</b> walks{#if st.distinct != null}, {st.distinct.toLocaleString()} distinct{/if}{/if}{#each st.notes ?? [] as n (n)}
							· <span class="sb-note">{n}</span>{/each}
					</span>
				{:else}
					<span class="sb-text sb-hint">Hover or click a node{sample ? ', a call' : ''} or a gene to read it here.</span>
				{/if}
			</div>
			{#if graphOpen && pileupOpen && !referenceFree}
				<!-- The two views, brought to the same stretch: the arrow points at the view that moves. -->
				<div class="sb-match" role="group" aria-label="Match the two views">
					<button
						class="sb-step"
						onclick={graphMatchPileup}
						disabled={!pileVisible?.ref && !pileupRegion}
						aria-label="Graph: go to what the pileup shows"
						title="Move the graph view (above) to the stretch the pileup shows"><Icon name="arrowUp" size={14} /></button
					>
					<button
						class="sb-step"
						onclick={pileupMatchGraph}
						disabled={!viewRange}
						aria-label="Pileup: go to what the graph shows"
						title="Move the pileup (below) to the stretch the graph view shows; the middle of it, when that is too wide for the pileup"
						><Icon name="arrowDown" size={14} /></button
					>
				</div>
			{/if}
			{#if pinnedWalks.length > 0}
				<!-- Walks a link pinned (`pin=`), by name: traced in the graph in these colors. -->
				<div class="sb-traced" title="Walks traced in the graph">
					<span class="sb-k">Traced</span>
					{#each pinnedWalks.slice(0, 3) as w (w.key)}
						<span class="sb-walk"
							><i class="sb-sw" style="background:{colorForKey(w.key)}"></i>{w.sample === 'unknown' ? w.label : `${w.sample} · hap ${w.hapIndex}`}</span
						>
					{/each}
					{#if pinnedWalks.length > 3}<span>+{pinnedWalks.length - 3}</span>{/if}
					<button class="sb-x" onclick={() => (pinnedKeys = [])} aria-label="Stop tracing these walks" title="Stop tracing these walks"
						><Icon name="close" size={13} /></button
					>
				</div>
			{/if}
			{#if callSites.length > 0 || (sample?.vcf?.sets?.length ?? 0) > 1}
				<div class="sb-calls" bind:this={callMenuEl}>
					<button class="sb-step" onclick={() => stepCall(-1)} disabled={!shownSites.length} aria-label="Previous call" title="Previous call"
						><Icon name="chevronLeft" size={14} /></button
					>
					<span class="sb-count"
						>{siteIndex >= 0
							? `call ${(siteIndex + 1).toLocaleString()} of ${shownSites.length.toLocaleString()}`
							: `${shownSites.length.toLocaleString()} call${shownSites.length === 1 ? '' : 's'}`}</span
					>
					<button class="sb-step" onclick={() => stepCall(1)} disabled={!shownSites.length} aria-label="Next call" title="Next call"
						><Icon name="chevronRight" size={14} /></button
					>
					<button
						class="sb-btn"
						class:active={callFilter !== 'all' || callMenuOpen}
						aria-haspopup="menu"
						aria-expanded={callMenuOpen}
						onclick={() => (callMenuOpen = !callMenuOpen)}
						title={(sample?.vcf?.sets?.length ?? 0) > 1
							? 'Which calls to step through (the rest are drawn faint), and which call sets to show'
							: 'Which calls to step through (the rest are drawn faint)'}
						>{CALL_FILTERS.find((f) => f.value === (callFilter === 'differ' && callSets.length < 2 ? 'all' : callFilter))?.label} ▾</button
					>
					{#if callMenuOpen}
						<div class="sb-menu" role="menu">
							<span class="sb-menu-title">Step through</span>
							{#each CALL_FILTERS as f (f.value)}
								{#if f.value !== 'differ' || callSets.length > 1}
									<label title={f.title}>
										<input type="radio" name="callfilter" checked={callFilter === f.value} onchange={() => (callFilter = f.value)} />
										{f.label}
										<span class="sb-n">{callSites.filter((x) => siteMatches(x, f.value)).length.toLocaleString()}</span>
									</label>
								{/if}
							{/each}
							{#if sample?.vcf?.sets && sample.vcf.sets.length > 1}
								<span class="sb-menu-title sb-menu-rule">Call sets</span>
								{#each sample.vcf.sets as cs, i (i)}
									<label title={cs.note ?? ''}>
										<input type="checkbox" checked={!hiddenSets.has(i)} onchange={() => toggleCallSet(i)} />
										<i class="sb-sw" style="background:{callSetColor(i)}"></i>
										{cs.name}
										<span class="sb-n"
											>{cs.error
												? 'could not be read'
												: hiddenSets.has(i)
													? 'hidden'
													: callSites.reduce((n, x) => n + x.records.filter((r) => r.set === i).length, 0).toLocaleString()}</span
										>
									</label>
								{/each}
							{/if}
						</div>
					{/if}
				</div>
			{/if}
		</div>
		{#if annotating}
			<!-- Annotation mode: the arrows so far, each with a box for its words. -->
			<div class="sb-notes">
				<span class="sb-k">Annotate</span>
				{#if notes.length === 0}
					<span class="sb-hint">Click a node, a deletion arc or a call to put an arrow on it.</span>
				{/if}
				{#each notes as n, ni (n.kind + n.id)}
					<span class="sb-note-item">
						<Icon name="arrowDown" size={12} />
						<span class="sb-note-what">{noteLabel(n)}</span>
						{#if noteSpots[ni]?.state === 'folded'}
							<span
								class="sb-note-flag"
								title="This node is folded into its neighbors in the graph view (Simplify). Its arrow is on the nearest node that is drawn, and says so; the pileup still shows it exactly. Turn Simplify off in the graph's settings to see the node itself."
								>folded by Simplify</span
							>
						{:else if noteSpots[ni]?.state === 'missing'}
							<span
								class="sb-note-flag"
								title={n.kind === 'call'
									? 'No call is drawn at this position: its call set may be switched off, or the window does not hold it.'
									: 'This is not in the graph shown: the window does not hold it, or the full graph is still loading.'}
								>not in this view</span
							>
						{/if}
						<input
							type="text"
							placeholder="a few words"
							aria-label="Text for the annotation on {noteLabel(n)}"
							maxlength="60"
							value={n.text}
							oninput={(e) => (notes = notes.map((x, i) => (i === ni ? { ...x, text: e.currentTarget.value } : x)))}
						/>
						<button class="sb-x" onclick={() => (notes = notes.filter((_, i) => i !== ni))} aria-label="Remove this annotation" title="Remove"
							><Icon name="close" size={12} /></button
						>
					</span>
				{/each}
				<span class="sb-notes-end">
					{#if notes.length > 0}
						<button class="sb-btn" onclick={copyLink} title="Copy a link to this view with its annotations: whoever opens it sees the same arrows and words"
							><Icon name={linkCopied ? 'check' : 'link'} size={12} />{linkCopied ? 'Copied' : 'Copy link'}</button
						>
					{/if}
					{#if notes.length > 1}<button class="sb-btn" onclick={() => (notes = [])}>Clear all</button>{/if}
					<button class="sb-btn active" onclick={() => (annotating = false)}>Done</button>
				</span>
			</div>
		{/if}
		{#if detailsOpen && sel?.details}
			<div class="sb-details">{@render inspectors()}</div>
		{/if}
	</div>
{/snippet}

{#snippet queryReport()}
	<QueryReport
		{locusLabel}
		stats={reportStats}
		reduced={simplifyMode === 'sites' ? (inputGfa.reduced ?? null) : null}
		fullNodes={simplifyMode === 'sites' ? 0 : allNodesCount}
		{fetchInfo}
		{querying}
		computing={reportComputing}
		layoutMs={ms}
		{walkNoun}
		expanded
	/>
{/snippet}

<!-- Read depth in small, as the graph draws it: the node's line through a ribbon as
     thick as the depth is to the typical depth, its low-MAPQ part as an orange core. -->
{#snippet depthMark(d: DepthViz)}
	<span class="sb-depthmark" title={d.title}>
		<i class="sb-rib" style="height:{Math.max(3, d.h)}px; --h:{d.h}px; --low:{d.low}px"></i>
		{d.text}
	</span>
{/snippet}

<!-- A selected call's or variant's card: in the bar's details row (floating only when bare). -->
{#snippet callInspectors()}
				{#if (selectedCall || selectedVariant) && !inspectorDismissed && siteVcfRecords.length > 0}
					<div class="inspector">
						<div class="insp-head">
							<span class="insp-title">Variant call</span>
							<button class="insp-close" onclick={() => (inspectorDismissed = true)} aria-label="Close">×</button>
						</div>
						<VcfRecords
							records={siteVcfRecords}
							onHoverNodes={(ids) => (recordHoverSegs = ids)}
						/>
					</div>
				{:else if selectedCall && !inspectorDismissed}
					<div class="inspector">
						<div class="insp-head">
							<span class="insp-title">Variant call</span>
							<button class="insp-close" onclick={() => (inspectorDismissed = true)} aria-label="Close">×</button>
						</div>
						<CallCard
							site={selectedCall}
							gref={callGref(selectedCall)}
							contig={locusWindow?.contig ?? null}
							sampleLabel={sample?.label ?? 'sample'}
							caller={sample?.vcf?.sets?.[selectedCall.call.set ?? 0]?.name ?? null}
							walksLoading={discoLoading && !msaGfa}
							walksUnavailable={!msaGfa && !discoAvailable}
						/>
					</div>
				{/if}

				<!-- Node inspector: lives OUTSIDE .stage (which clips with overflow:hidden)
				     so on mobile it can drop below the graph instead of overlapping it. On
				     desktop it still floats over the graph's top-left corner — absolute,
				     anchored to .stage-col. The × only hides the box (keeping the frozen
				     highlight lit); clicking the empty graph clears the selection. -->
				{#if selectedVariant && !selectedCall && !inspectorDismissed && siteVcfRecords.length === 0}
					<div class="inspector">
						<div class="insp-head">
							<span class="insp-title">Variant (VCF)</span>
							<button class="insp-close" onclick={() => (inspectorDismissed = true)} aria-label="Close">×</button>
						</div>
						<VcfVariantCard
							variant={selectedVariant}
							contig={locusWindow?.contig ?? null}
							sampleLabel={sample?.label ?? 'sample'}
						/>
					</div>
				{/if}
{/snippet}

<!-- The inspectors: in the bar's details row (floating only when bare). -->
{#snippet inspectors()}
				{@render callInspectors()}
				{#if (selectedCall || selectedVariant) && !inspectorDismissed}
					<!-- the call card above -->
				{:else if selected && !inspectorDismissed}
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
									<Icon name="gear" size={14} />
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

						<!-- The pileup: the stretch of reference in view when the graph is zoomed in
						     to a few kb, otherwise a window around this node. Hidden once open. -->
						{#if !pileupOpen}
							<button
								type="button"
								class="msa-view-btn"
								onclick={() => openPileup()}
								title="Open the pileup below the graph: every walk's sequence{sample ? ', and the reads,' : ''} base by base along the graph's nodes"
							>
								<Icon name="rows" size={14} />
								{viewFitsMsa ? 'Show the pileup for what is in view' : 'Show the pileup around this node'}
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
							{#if hoverMode !== 'walk' && selectedSkip.coverage >= 0}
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
	/* Once the view has moved there is somewhere to go back to. */

	/* Body: the global rail beside the two views. Grows to fill the wrap so the
	   views get the whole available height. */
	.body {
		display: flex;
		gap: 0.5rem;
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
		gap: 0.35rem;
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

	.switch-label {
		color: #333;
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
	.link-btn {
		font: inherit;
		padding: 0;
		border: none;
		background: none;
		color: #2563eb;
		cursor: pointer;
		text-decoration: underline;
	}

	/* Node-inspector header actions (gear + close) and the gear settings popover. */
	.insp-actions {
		display: flex;
		align-items: center;
		gap: 0.15rem;
	}
	/* Gear + close share one square, flex-centered box so the two glyphs line up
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
		display: inline-flex;
		align-items: center;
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
	.ni-exit-note {
		font-size: 0.66rem;
		line-height: 1.3;
		color: #0e7490;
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

	/* The graph view's buttons: a column of their own left of the drawing, so they never cover it. */
	.graph-tools {
		position: absolute;
		top: 0;
		bottom: 0;
		left: 0;
		width: 36px;
		z-index: 6;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 4px;
		padding: 6px 0;
		background: #12151c;
		border-right: 1px solid rgba(140, 155, 180, 0.22);
	}
	.graph-tools.light {
		background: #f3f4f6;
		border-right-color: #e5e7eb;
	}
	.graph-tools.light .gt-btn,
	.graph-tools.light .gt-btn .gt-txt {
		background: #fff;
		color: #1f2937;
		border-color: #d1d5db;
	}
	.graph-tools.light .gt-btn:hover,
	.graph-tools.light .gt-btn.active {
		background: #e0f2fe;
		border-color: #38bdf8;
	}
	/* Buttons offered for the view as it is now: a group of their own at the top. */
	/* A base tile, as the graph draws them (T in IGV's red). */
	.gt-base {
		font: 700 13px ui-monospace, SFMono-Regular, Menlo, monospace;
		color: #f87171;
	}
	.graph-tools.light .gt-base {
		color: #dc2626;
	}
	/* Pushes what follows (settings, help) to the foot of the column. */
	.gt-spring {
		flex: 1 1 auto;
	}
	.graph-draw {
		position: absolute;
		top: 0;
		right: 0;
		bottom: 0;
		left: 36px;
	}
	/* Icons, not text: drawn larger than the button text would be. */
	.graph-tools .gt-btn {
		width: 28px;
		height: 26px;
		justify-content: center;
		padding: 0;
		font-size: 0.95rem;
		line-height: 1;
	}

	/* The disco count is shown beside its button, over the drawing's edge. */
	.graph-tools .gt-btn .gt-txt {
		font-size: 0.72rem;
		position: absolute;
		left: 34px;
		background: rgba(18, 21, 28, 0.9);
		border: 1px solid rgba(140, 155, 180, 0.35);
		border-radius: 5px;
		padding: 0.05rem 0.35rem;
		white-space: nowrap;
	}
	.gt-help-wrap {
		position: relative;
	}
	.keys-pop {
		display: none;
		position: absolute;
		left: 32px;
		top: -4px;
		z-index: 20;
		grid-template-columns: auto auto;
		gap: 0.2rem 0.8rem;
		width: max-content;
		padding: 0.5rem 0.65rem;
		font-size: 0.74rem;
		background: #fff;
		color: #1f2937;
		border: 1px solid #e5e7eb;
		border-radius: 8px;
		box-shadow: 0 8px 26px rgba(0, 0, 0, 0.25);
	}
	.keys-pop b {
		grid-column: 1 / -1;
		font-size: 0.7rem;
		text-transform: uppercase;
		letter-spacing: 0.04em;
		color: #9aa0aa;
	}
	.keys-pop span:nth-of-type(odd) {
		font-weight: 600;
	}
	.gt-help-wrap:hover .keys-pop,
	.gt-help:focus + .keys-pop {
		display: grid;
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
	/* There, but with nothing to act on in this graph: its title and panel say why. */
	.gt-btn.unavailable {
		opacity: 0.45;
	}
	.gt-btn:disabled {
		opacity: 0.6;
		cursor: default;
	}
	.gt-txt {
		margin-left: 0.3em;
		font-variant-numeric: tabular-nums;
	}
	.gt-help {
		cursor: help;
	}
	.straight-badge {
		position: absolute;
		left: 8px;
		bottom: 8px;
		z-index: 5;
		display: flex;
		align-items: center;
		gap: 0.35rem;
		font-size: 0.74rem;
		background: rgba(18, 21, 28, 0.85);
		color: #e6ebf5;
		border: 1px solid rgba(140, 155, 180, 0.35);
		border-radius: 6px;
		padding: 0.2rem 0.4rem 0.2rem 0.5rem;
	}
	.gt-btn:hover,
	.gt-btn.active {
		background: rgba(56, 189, 248, 0.25);
		border-color: rgba(56, 189, 248, 0.7);
	}
	.graph-settings-pop {
		position: fixed;
		z-index: 40;
		display: flex;
	}
	.layout-panel {
		display: flex;
		flex-direction: column;
		gap: 0.45rem;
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
		/* Room for the rail's six buttons. */
		min-height: 200px;
	}

	/* MSA view split panel below the graph. Fixed (drag-resizable) height, so
	   the graph above it (flex:1) yields the remaining space. */
	.msa-split {
		/* It gives height back when the bar grows a row (Details, Annotate). */
		flex: 0 1 auto;
		display: flex;
		flex-direction: column;
		min-height: 110px;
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
	/* On narrow screens, the global rail lies across the top, over the views. */
	@media (max-width: 640px) {
		.body {
			flex-direction: column;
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
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 0.4rem;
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

	/* --- The three rails and the bar ----------------------------------------- */
	/* The global rail: page chrome left of both views, in the page's light colors. */
	.grail {
		flex: 0 0 44px;
		position: relative;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 5px;
		padding: 6px 0;
		border: 1px solid #e5e7eb;
		border-radius: 8px;
		background: #fff;
		font-size: 0.72rem;
	}
	.gr-counts {
		width: 40px;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 0;
		padding: 2px 0;
		font: inherit;
		font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
		font-size: 0.66rem;
		line-height: 1.4;
		color: #6b7280;
		background: transparent;
		border: 1px solid transparent;
		border-radius: 6px;
		cursor: pointer;
	}
	.gr-counts b {
		color: #111827;
	}
	.gr-counts:hover,
	.gr-counts.active {
		background: #e0f2fe;
		border-color: #38bdf8;
	}
	.gr-btn,
	.gr-pair button {
		width: 28px;
		height: 26px;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		padding: 0;
		cursor: pointer;
		background: #fff;
		color: #1f2937;
		border: 1px solid #d1d5db;
		border-radius: 6px;
		position: relative;
	}
	.gr-btn:hover,
	.gr-btn.active,
	.gr-pair button:hover,
	.gr-pair button.active {
		background: #e0f2fe;
		border-color: #38bdf8;
	}
	/* Something to read in the sample's popover: a dot on its button. */
	.gr-btn.alert::after {
		content: '';
		position: absolute;
		top: -3px;
		right: -3px;
		width: 8px;
		height: 8px;
		border-radius: 50%;
		background: #dc2626;
		border: 1.5px solid #fff;
	}
	.gr-sep {
		width: 26px;
		height: 1px;
		background: #e5e7eb;
		margin: 1px 0;
	}
	/* The two views' switches, joined: the graph's half over the pileup's. */
	.gr-pair {
		display: flex;
		flex-direction: column;
	}
	.gr-pair button:first-child {
		border-radius: 6px 6px 0 0;
	}
	.gr-pair button:last-child {
		border-radius: 0 0 6px 6px;
		margin-top: -1px;
	}
	.gr-pair button.active {
		color: #075985;
		z-index: 1;
	}
	.gr-pair button:not(.active) {
		color: #9ca3af;
	}
	.gr-pop.roomy {
		width: 300px;
		max-height: min(80vh, 640px);
	}
	.gr-pop {
		position: absolute;
		left: calc(100% + 8px);
		top: 0;
		z-index: 30;
		width: 250px;
		max-height: min(70vh, 520px);
		overflow-y: auto;
		padding: 0.6rem 0.7rem;
		font-size: 0.8rem;
		background: #fff;
		color: #1f2937;
		border: 1px solid #e5e7eb;
		border-radius: 8px;
		box-shadow: 0 8px 26px rgba(15, 23, 42, 0.18);
	}
	.grail .spinner {
		margin: 4px 0;
	}
	/* The graph rail's hover-mode menu: beside the rail, over the drawing's left edge. */
	.gt-menu {
		position: fixed;
		z-index: 40;
		width: 250px;
		display: flex;
		flex-direction: column;
		gap: 2px;
		padding: 0.4rem;
		background: #fff;
		color: #1f2937;
		border: 1px solid #e5e7eb;
		border-radius: 8px;
		box-shadow: 0 8px 26px rgba(15, 23, 42, 0.18);
	}
	.gt-menu b {
		font-size: 0.68rem;
		text-transform: uppercase;
		letter-spacing: 0.04em;
		color: #6b7280;
		padding: 0.1rem 0.35rem 0.2rem;
	}
	.gt-menu button {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 1px;
		text-align: left;
		font: inherit;
		font-size: 0.78rem;
		color: inherit;
		background: transparent;
		border: 1px solid transparent;
		border-radius: 6px;
		padding: 0.3rem 0.4rem;
		cursor: pointer;
	}
	.gt-menu button span {
		font-weight: 600;
	}
	.gt-menu .gt-hint {
		padding: 0 0.35rem 0.25rem;
		font-size: 0.68rem;
		line-height: 1.35;
		color: #6b7280;
	}
	.gt-menu .gt-scroll {
		display: flex;
		flex-direction: column;
		max-height: 240px;
		overflow-y: auto;
	}
	.gt-menu .gt-mono {
		font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
		font-size: 0.74rem;
		font-weight: 500;
		overflow-wrap: anywhere;
	}
	.gt-menu .gt-note {
		padding: 0 0.35rem 0.25rem;
		font-size: 0.7rem;
		line-height: 1.35;
		color: #b45309;
	}
	.gt-menu button:disabled {
		opacity: 0.5;
		cursor: default;
	}
	.gt-menu button small {
		font-size: 0.68rem;
		line-height: 1.35;
		color: #6b7280;
	}
	.gt-doc,
	.sm-doc {
		color: #4338ca;
		font-size: 0.72rem;
		text-decoration: none;
	}
	.gt-doc {
		padding: 0.25rem 0.45rem 0.1rem;
	}
	.gt-doc:hover,
	.sm-doc:hover {
		text-decoration: underline;
	}
	.gt-menu button:hover {
		background: #f3f4f6;
	}
	.gt-menu button.active {
		background: #e0f2fe;
		border-color: #38bdf8;
	}
	/* The help button sits at the foot of the graph rail. */
	.graph-tools .gt-help-wrap {
		margin-top: auto;
	}
	.graph-tools .gt-help-wrap .keys-pop {
		top: auto;
		bottom: -4px;
	}
	/* The graph view switched off: kept at a size (its canvas goes on measuring
	   itself) but out of the flow and out of sight. */
	.stage.off {
		position: absolute;
		left: 0;
		top: 0;
		width: 100%;
		height: 300px;
		visibility: hidden;
		pointer-events: none;
	}
	/* …and the pileup then has the column's whole height. */
	.msa-split.whole {
		flex: 1 1 auto;
		height: auto !important;
	}
	.msa-split.whole .msa-resize {
		display: none;
	}

	.query-modal {
		position: absolute;
		top: 50%;
		left: 50%;
		transform: translate(-50%, -50%);
		z-index: 30;
		width: 260px;
		border-radius: 8px;
		box-shadow: 0 8px 26px rgba(0, 0, 0, 0.35);
	}
	/* The bar between the two views. */
	.selbar {
		flex: 0 0 auto;
		display: flex;
		flex-direction: column;
		border: 1px solid #e5e7eb;
		border-radius: 8px;
		background: #f8fafc;
		color: #374151;
		font-size: 0.76rem;
		position: relative;
	}
	.sb-row {
		display: flex;
		align-items: center;
		gap: 0.8rem;
		min-height: 30px;
		padding: 0 0.5rem;
	}
	.sb-sel {
		flex: 1 1 auto;
		min-width: 0;
		display: flex;
		align-items: center;
		gap: 0.45rem;
		white-space: nowrap;
		overflow: hidden;
	}
	.sb-k {
		flex: 0 0 auto;
		font-size: 0.64rem;
		font-weight: 700;
		letter-spacing: 0.05em;
		text-transform: uppercase;
		color: #6b7280;
	}
	.sb-text {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.sb-text b,
	.sb-strong {
		color: #111827;
	}
	.sb-hint {
		color: #6b7280;
	}
	.sb-note,
	.sb-flag {
		color: #9a3412;
		font-weight: 600;
	}
	.sb-mono {
		flex: 0 0 auto;
		font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
		font-size: 0.74rem;
		color: #111827;
		max-width: 22rem;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.sb-dots {
		display: inline-flex;
		gap: 3px;
		flex: 0 0 auto;
	}
	.sb-dot {
		width: 9px;
		height: 9px;
		box-sizing: border-box;
		border-radius: 50%;
		border: 1.5px solid var(--c);
		background: var(--c);
	}
	.sb-dot.het {
		background: linear-gradient(90deg, var(--c) 50%, #fff 50%);
	}
	.sb-dot.off {
		border-color: #cbd5e1;
		background: transparent;
	}
	.sb-btn,
	.sb-step,
	.sb-x {
		flex: 0 0 auto;
		display: inline-flex;
		align-items: center;
		gap: 0.25rem;
		font: inherit;
		font-size: 0.72rem;
		color: #1f2937;
		background: #fff;
		border: 1px solid #d1d5db;
		border-radius: 5px;
		padding: 0.1rem 0.4rem;
		height: 22px;
		cursor: pointer;
	}
	.sb-step {
		padding: 0 0.15rem;
	}
	.sb-x {
		border-color: transparent;
		background: transparent;
		color: #6b7280;
		padding: 0 0.2rem;
	}
	.sb-btn:hover,
	.sb-btn.active,
	.sb-step:hover:not(:disabled),
	.sb-x:hover {
		background: #e0f2fe;
		border-color: #38bdf8;
	}
	.sb-step:disabled {
		opacity: 0.45;
		cursor: default;
	}
	.sb-calls {
		flex: 0 0 auto;
		position: relative;
		display: flex;
		align-items: center;
		gap: 0.25rem;
	}
	.sb-match {
		flex: 0 0 auto;
		display: flex;
		gap: 2px;
	}
	.sb-notes {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.35rem 0.7rem;
		padding: 0.3rem 0.5rem;
		border-top: 1px solid #e5e7eb;
		background: #fffbeb;
	}
	.sb-note-item {
		display: inline-flex;
		align-items: center;
		gap: 0.25rem;
		color: #92400e;
	}
	.sb-note-what {
		font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
		font-size: 0.72rem;
		color: #111827;
	}
	.sb-note-item input {
		font: inherit;
		font-size: 0.74rem;
		width: 11rem;
		height: 22px;
		box-sizing: border-box;
		padding: 0 0.35rem;
		border: 1px solid #d1d5db;
		border-radius: 5px;
		background: #fff;
		color: #111827;
	}
	.sb-note-flag {
		font-size: 0.68rem;
		font-weight: 600;
		color: #9a3412;
		background: #ffedd5;
		border-radius: 8px;
		padding: 0 0.4rem;
		cursor: help;
	}
	.sb-notes-end {
		margin-left: auto;
		display: inline-flex;
		gap: 0.3rem;
	}
	.gr-badge {
		position: absolute;
		top: -5px;
		right: -5px;
		min-width: 13px;
		height: 13px;
		box-sizing: border-box;
		padding: 0 3px;
		border-radius: 7px;
		background: #f59e0b;
		color: #111827;
		font-size: 9px;
		font-weight: 700;
		line-height: 13px;
		text-align: center;
	}
	.sb-traced {
		flex: 0 1 auto;
		min-width: 0;
		display: flex;
		align-items: center;
		gap: 0.45rem;
		white-space: nowrap;
		overflow: hidden;
	}
	.sb-walk {
		display: inline-flex;
		align-items: center;
		gap: 0.25rem;
		color: #111827;
	}
	.sb-count {
		min-width: 5.2rem;
		text-align: center;
		color: #111827;
		font-variant-numeric: tabular-nums;
	}
	.sb-menu {
		position: absolute;
		right: 0;
		top: calc(100% + 6px);
		z-index: 30;
		width: 250px;
		display: flex;
		flex-direction: column;
		gap: 0.3rem;
		padding: 0.5rem 0.6rem;
		background: #fff;
		border: 1px solid #e5e7eb;
		border-radius: 8px;
		box-shadow: 0 8px 26px rgba(15, 23, 42, 0.18);
		white-space: normal;
	}
	.sb-menu-title {
		font-size: 0.64rem;
		font-weight: 700;
		letter-spacing: 0.05em;
		text-transform: uppercase;
		color: #6b7280;
	}
	.sb-menu-rule {
		margin-top: 0.2rem;
		padding-top: 0.4rem;
		border-top: 1px solid #e5e7eb;
	}
	.sb-menu label {
		display: flex;
		align-items: center;
		gap: 0.4rem;
		cursor: pointer;
	}
	.sb-menu input {
		margin: 0;
	}
	.sb-n {
		margin-left: auto;
		color: #6b7280;
		font-variant-numeric: tabular-nums;
	}
	.sb-sw {
		width: 9px;
		height: 9px;
		border-radius: 2px;
		flex: 0 0 auto;
	}
	.sb-depthmark {
		flex: 0 0 auto;
		display: inline-flex;
		align-items: center;
		gap: 0.3rem;
		color: #111827;
		padding-left: 0.5rem;
		border-left: 1px solid #d1d5db;
	}
	/* A depth ribbon in small: the node's line through a band as thick as the depth,
	   with the low-MAPQ depth as an orange core. */
	.sb-rib {
		width: 22px;
		background:
			linear-gradient(#6b7280, #6b7280) center / 100% 2px no-repeat,
			linear-gradient(rgba(251, 146, 60, 0.8), rgba(251, 146, 60, 0.8)) center / 100% var(--low) no-repeat,
			linear-gradient(rgba(34, 211, 238, 0.5), rgba(34, 211, 238, 0.5)) center / 100% var(--h) no-repeat;
	}
	/* The second row: everything about the selection, laid out sideways. */
	.sb-details {
		border-top: 1px solid #e5e7eb;
		background: #fff;
		border-radius: 0 0 8px 8px;
		/* Room for two callers' records, one under the other; more scrolls. */
		max-height: min(300px, 38vh);
		overflow: auto;
	}
	.sb-details:empty {
		display: none;
	}
	.sb-details .inspector {
		position: static;
		width: auto;
		max-width: none;
		max-height: none;
		overflow: visible;
		box-shadow: none;
		border: 0;
		border-radius: 0;
		background: transparent;
		padding: 0.5rem 0.7rem 0.6rem;
		display: flex;
		flex-direction: row;
		flex-wrap: wrap;
		align-items: flex-start;
		gap: 0.5rem 1.6rem;
	}
	.sb-details .inspector > :global(*) {
		flex: 0 1 auto;
		max-width: 340px;
		margin: 0;
	}
	.sb-details .insp-head {
		display: none;
	}
	@media (max-width: 720px) {
		.sb-row {
			flex-wrap: wrap;
			padding: 0.25rem 0.5rem;
			row-gap: 0.3rem;
		}
		.sb-sel {
			flex-basis: 100%;
		}
	}
	/* On a narrow screen the global rail lies across the top. */
	@media (max-width: 640px) {
		.grail {
			flex: 0 0 auto;
			flex-direction: row;
			padding: 4px 6px;
		}
		.gr-counts {
			flex-direction: row;
			width: auto;
			gap: 0.4rem;
			padding: 0 0.3rem;
		}
		.gr-sep {
			width: 1px;
			height: 22px;
		}
		.gr-pair {
			flex-direction: row;
		}
		.gr-pair button:first-child {
			border-radius: 6px 0 0 6px;
		}
		.gr-pair button:last-child {
			border-radius: 0 6px 6px 0;
			margin: 0 0 0 -1px;
		}
		.gr-pop {
			left: 0;
			top: calc(100% + 6px);
		}
	}

	/* The Walks panel, beside the graph's rail. */
	.walks-pop {
		position: fixed;
		z-index: 40;
		width: 290px;
		box-sizing: border-box;
		display: flex;
		flex-direction: column;
		gap: 0.45rem;
		padding: 0.55rem 0.7rem 0.6rem;
		background: #fff;
		color: #1f2937;
		border: 1px solid #e5e7eb;
		border-radius: 9px;
		box-shadow: 0 8px 26px rgba(15, 23, 42, 0.2);
		font-size: 0.8rem;
		line-height: 1.3;
	}
	.wp-title {
		font-size: 0.72rem;
		font-weight: 700;
		letter-spacing: 0.04em;
		text-transform: uppercase;
		color: #6b7280;
	}
	.wp-note,
	.wp-sub {
		margin: 0;
		font-size: 0.72rem;
		color: #6b7280;
	}
	.wp-note {
		display: flex;
		align-items: center;
		gap: 0.4rem;
		font-size: 0.78rem;
		color: #374151;
	}
	.wp-play {
		display: inline-flex;
		align-items: center;
		gap: 0.4rem;
		align-self: flex-start;
		font: inherit;
		font-size: 0.76rem;
		font-weight: 600;
		color: #1f2937;
		background: #fff;
		border: 1px solid #d1d5db;
		border-radius: 6px;
		padding: 0.25rem 0.55rem;
		cursor: pointer;
	}
	.wp-play:hover,
	.wp-play.active {
		background: #e0f2fe;
		border-color: #38bdf8;
	}
	.wp-head {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 0.5rem;
		padding-top: 0.45rem;
		border-top: 1px solid #eee;
		font-size: 0.76rem;
	}
	.wp-clear {
		font: inherit;
		font-size: 0.72rem;
		color: #0e7490;
		background: none;
		border: 0;
		padding: 0;
		cursor: pointer;
		text-decoration: underline;
	}
	.wp-list {
		list-style: none;
		margin: 0;
		padding: 0;
		min-height: 0;
		overflow-y: auto;
		display: flex;
		flex-direction: column;
		gap: 1px;
	}
	.wp-names {
		grid-column: 2 / -1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		text-align: left;
		font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
		font-size: 0.68rem;
		color: #4b5563;
	}
	.wp-name1 {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
		font-size: 0.68rem;
	}
	.wp-names i {
		font-style: normal;
		font-family: ui-sans-serif, system-ui, sans-serif;
		color: #9ca3af;
	}
	.wp-list button {
		width: 100%;
		display: grid;
		grid-template-columns: 10px 5.5rem minmax(0, 1fr);
		align-items: center;
		gap: 0.45rem;
		font: inherit;
		font-size: 0.76rem;
		text-align: left;
		color: inherit;
		background: transparent;
		border: 1px solid transparent;
		border-radius: 5px;
		padding: 0.14rem 0.3rem;
		cursor: pointer;
	}
	.wp-list button:hover {
		background: #f3f4f6;
	}
	.wp-list button.active {
		background: #e0f2fe;
		border-color: #38bdf8;
		font-weight: 600;
	}
	/* With a node hovered or selected: the paths through it stand out, the rest fade. */
	.wp-list button.through .wp-n {
		font-weight: 700;
		color: #0e7490;
	}
	.wp-list button.through .wp-bar i {
		background: #0e7490;
	}
	.wp-list button.off {
		opacity: 0.4;
	}
	.wp-through {
		margin: 0;
		font-size: 0.74rem;
		color: #0e7490;
	}
	.wp-sw {
		width: 9px;
		height: 9px;
		border-radius: 2px;
		border: 1px solid #cbd5e1;
		box-sizing: border-box;
	}
	.wp-n {
		font-variant-numeric: tabular-nums;
	}
	.wp-bar {
		height: 5px;
		border-radius: 3px;
		background: #e5e7eb;
		overflow: hidden;
	}
	.wp-bar i {
		display: block;
		height: 100%;
		background: #64748b;
	}
</style>
