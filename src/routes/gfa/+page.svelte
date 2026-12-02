<script lang="ts">
	import { replaceUrlState } from '$lib/replaceUrl';
	// A general-purpose GFA viewer, reusing the same graph-layout module the hosted
	// locus browser uses — but for any .gfa file the user drops in, not just the
	// coordinate-queried HPRC subgraphs. Unlike the front page, there's no reference
	// path assumption: a GFA may carry named haplotype W-lines (or none). When it
	// does, the layout view shows a haplotype list you can click to trace one walk's
	// path (see GraphLayoutView's `showHaplotypes`).
	//
	// This is a client-only page: parsing happens in the browser off the picked
	// File, exactly like the query pipeline elsewhere. Deliberately separate from the
	// front page — nothing here touches the hosted-graph flow.
	import { parseGfa, gfaStats, type Gfa, type Walk } from '$lib/gfa';
	import { splitGref } from '$lib/gref';
	import { pageTitle } from '$lib/pageTitle';
	import { computeLongestPath } from '$lib/graph/longestPath';
	import { rgfaBackbone } from '$lib/graph/rgfaBackbone';
	import { computeAssemblyStats, type AssemblyStats } from '$lib/graph/assemblyStats';
	import type { LayoutMode } from '$lib/graph/layoutModes';
	import GraphLayoutView from '$lib/graph/GraphLayoutView.svelte';
	import RawDataView from '$lib/RawDataView.svelte';
	import { SITES_DEFAULT } from '$lib/gbzClient';
	import type { ReduceRequest, ReduceResult } from '$lib/gfaReduce.worker';
	import AssemblyReport from './AssemblyReport.svelte';
	import AppBar from '$lib/AppBar.svelte';
	import { base } from '$app/paths';
	import { onMount, untrack } from 'svelte';
	import ParamWarnings from '$lib/ParamWarnings.svelte';
	import { initAgentStatus, setAgentStatus, setAgentWarnings } from '$lib/agentStatus';
	import { graphComplexity } from '$lib/apiReport';
	import {
		parseParams,
		applyPatch,
		formatQuery,
		type GraphViewParams,
		type PageParams,
		type ParamPatch
	} from '$lib/urlState';

	// The label given to the synthetic longest-path backbone we compute for a graph
	// that carries no reference of its own. Kept distinct from anything a real file
	// would name so it can never collide with a user's sample/path.
	const SYNTH_BACKBONE = '(computed backbone)';
	// The label for a reference recovered from rGFA SN/SO/SR tags.
	const RGFA_BACKBONE = '(rGFA reference)';

	let gfa = $state.raw<Gfa | null>(null);
	// The file as it was read: its text (the GFA tab and the download) and its parse
	// before any computed backbone was added to the walks.
	let fileText = $state.raw('');
	let fileGfa = $state.raw<Gfa | null>(null);
	let fileName = $state<string>('');
	let error = $state<string | null>(null);
	let loading = $state(false);
	let dragOver = $state(false);
	// The file picker popover, opened from the header pill (mirrors the locus browser's
	// query popover). Open on first load — there's no file yet — and closed once one is
	// loaded; the pill toggles it thereafter, over the current graph.
	let pickerOpen = $state(true);

	// What the layout hangs its straight reference axis off, and where it came from:
	//  - 'walk'      — the file has W-line haplotypes (GFA 1.1).
	//  - 'path'      — the file has P-line paths (GFA 1.0: odgi/vg/seqwish/minigraph).
	//  - 'rgfa'      — no walks/paths, but rGFA SN/SO/SR tags gave a real reference.
	//  - 'synthetic' — none of the above; we computed a longest-path backbone so the
	//                  anchored layouts still work. Flagged so the UI can say so.
	//  - 'none'      — nothing usable, and too big to compute one; reference-free.
	type BackboneKind = 'walk' | 'path' | 'rgfa' | 'synthetic' | 'none';
	let backboneKind = $state<BackboneKind>('none');
	// The rGFA reference contig name (for the note), when backboneKind === 'rgfa'.
	let rgfaContig = $state<string>('');

	// The backbone/reference sample the layout pins to a straight line. For a general
	// GFA there may be no canonical reference, so this is user-choosable; it defaults
	// to the header RS: sample, else the first walk/path's name. `gfaToGraph` falls
	// back to the first walk when the named sample isn't found, so any value is safe.
	let referenceSample = $state<string>('');
	// The backbone the file opens on (left out of the link), and one a link asked
	// for (`backbone=`), used for the first file loaded.
	let defaultReference = $state<string>('');
	let linkedBackbone: string | null = null;
	let grefWalks = $state.raw<Walk[]>([]);

	// Distinct real sample/path names across the graph's traversals, in first-seen
	// order — the choices for the backbone picker. Excludes the synthetic backbone
	// (there's nothing to pick when it's the only "walk").
	const samples = $derived.by(() => {
		if (!gfa) return [];
		const seen = new Set<string>();
		const out: string[] = [];
		for (const w of gfa.walks) {
			if (w.kind === 'synthetic') continue;
			if (!seen.has(w.sample)) {
				seen.add(w.sample);
				out.push(w.sample);
			}
		}
		return out;
	});

	// Whether the file carries its own selectable references (W/P lines).
	const hasReference = $derived(backboneKind === 'walk' || backboneKind === 'path');
	// A graph with no W/P reference — the assembly / raw-graph case. Gets the graph
	// report pane and the various no-reference notes.
	const referenceless = $derived(
		backboneKind === 'rgfa' || backboneKind === 'synthetic' || backboneKind === 'none'
	);
	// The report/haplotype-panel wording. Reference-less graphs still get a row —
	// showing "walks 0" — so the info box makes the absence of traversals explicit
	// rather than hiding it (gfaStats excludes the synthetic backbone from the count).
	const walkNoun = $derived<string>(
		backboneKind === 'walk' ? 'haplotype walks' : backboneKind === 'path' ? 'paths' : 'walks'
	);
	const initialLayoutMode = $derived<LayoutMode | undefined>(
		backboneKind === 'none' ? 'simple-force' : undefined
	);
	// The backbone picker (moved into GraphLayoutView's reference-based options) gets
	// the real sample/path names when the file has its own reference; otherwise a note
	// explaining where the backbone came from is shown in its place.
	const backboneOptions = $derived<string[]>(hasReference ? samples : []);
	const backboneNote = $derived<string | null>(
		backboneKind === 'rgfa'
			? `Backbone from rGFA tags${rgfaContig ? ` · ${rgfaContig}` : ''} (not a chosen reference)`
			: backboneKind === 'synthetic'
				? 'Backbone: a computed longest path (this file has no reference)'
				: null
	);

	// ---- Simplify, run here on the file (the locus browser's own, in query.wasm) ----
	// Off until asked for: a file is first shown as it was loaded. It folds alleles by
	// comparing walks, so it needs walks or paths, and the reducer reads numeric ids.
	let simplifyOn = $state(false);
	let sitesThreshold = $state(SITES_DEFAULT);
	let sitesLoading = $state(false);
	let numericIds = $state(true);
	let reduced = $state.raw<{ gfa: Gfa; text: string; of: Gfa; ref: string; threshold: number } | null>(null);
	const simplifyNote = $derived<string | null>(
		!gfa
			? null
			: !hasReference
				? 'Not for this GFA: Simplify folds small variants by comparing walks, and this file has no walks or paths.'
				: !numericIds
					? 'Not for this GFA: Simplify reads numeric segment ids, and this file names its segments.'
					: /\s/.test(referenceSample)
						? 'Not for this GFA: the backbone\'s name has a space in it, which Simplify cannot read.'
						: null
	);
	const canSimplify = $derived(gfa != null && simplifyNote == null);
	// The simplified graph, when it is on and is of this file and this backbone. A
	// new threshold keeps the old one up until its own lands.
	const shownReduced = $derived(
		simplifyOn && reduced && reduced.of === gfa && reduced.ref === referenceSample ? reduced : null
	);
	const displayGfa = $derived(shownReduced ? shownReduced.gfa : gfa);

	let reducer: Worker | null = null;
	let reduceId = 0;
	const reducePending = new Map<number, (r: ReduceResult) => void>();
	function reduceText(gfaText: string, maxVariant: number): Promise<ReduceResult> {
		if (!reducer) {
			reducer = new Worker(new URL('$lib/gfaReduce.worker.ts', import.meta.url), { type: 'module' });
			reducer.onmessage = (ev: MessageEvent<ReduceResult>) => {
				const resolve = reducePending.get(ev.data.id);
				reducePending.delete(ev.data.id);
				resolve?.(ev.data);
			};
		}
		const id = ++reduceId;
		const req: ReduceRequest = { id, gfaText, maxVariant, wasmUrl: `${base}/query.wasm` };
		return new Promise((resolve) => {
			reducePending.set(id, resolve);
			reducer!.postMessage(req);
		});
	}
	/** The file in the form Simplify reads: every traversal a `W` line (a path
	 * becomes the walk saying the same thing) and the backbone declared as the
	 * reference. gRef paths are left out, as they are from the walks drawn. */
	function simplifyInput(g: Gfa, ref: string): string {
		const out: string[] = [`H\tVN:Z:1.1\tRS:Z:${ref}`];
		for (const line of fileText.split('\n')) {
			const c = line[0];
			if (!c || c === 'H' || c === 'P' || c === 'W') continue;
			out.push(line.endsWith('\r') ? line.slice(0, -1) : line);
		}
		for (const w of g.walks) {
			if (w.kind === 'synthetic') continue;
			const steps = w.steps.map((st) => (st.orient === '+' ? '>' : '<') + st.id).join('');
			out.push(`W\t${w.sample}\t${w.hapIndex}\t${w.seqId}\t${w.start}\t${w.end}\t${steps}`);
		}
		return out.join('\n') + '\n';
	}
	let simplifyRun = 0;
	/** Simplify `g` on backbone `ref`. A failure turns it off and says why. */
	async function runSimplify(g: Gfa, ref: string, threshold: number) {
		const run = ++simplifyRun;
		sitesLoading = true;
		try {
			const result = await reduceText(simplifyInput(g, ref), threshold);
			if (run !== simplifyRun) return;
			if (!result.ok) {
				simplifyOn = false;
				simplifyWarnings = [`Simplify failed, showing every node: ${result.stderr?.trim() || result.error}`];
				return;
			}
			simplifyWarnings = [];
			const text = result.gfa ?? '';
			reduced = { gfa: parseGfa(text), text, of: g, ref, threshold };
		} finally {
			if (run === simplifyRun) {
				sitesLoading = false;
				// The view's progress was held back while this ran.
				if (!loading && !error && view === 'graph') setAgentStatus(lastStage.stage, { layoutMs: lastStage.layoutMs });
			}
		}
	}
	// Simplify switched on, another threshold, or another backbone: run it again.
	$effect(() => {
		const g = gfa;
		const ref = referenceSample;
		const threshold = sitesThreshold;
		if (!simplifyOn || !g || !canSimplify || loading) return;
		untrack(() => {
			if (reduced && reduced.of === g && reduced.ref === ref && reduced.threshold === threshold) return;
			runSimplify(g, ref, threshold);
		});
	});
	function toggleSimplify() {
		if (!canSimplify) return;
		simplifyOn = !simplifyOn;
	}

	// The graph, or its GFA as text and tables.
	let view = $state<'graph' | 'data'>('graph');
	function downloadFile() {
		const url = URL.createObjectURL(new Blob([fileText], { type: 'text/plain' }));
		const a = document.createElement('a');
		a.href = url;
		a.download = fileName || 'graph.gfa';
		a.click();
		URL.revokeObjectURL(url);
	}

	const stats = $derived(displayGfa ? gfaStats(displayGfa, referenceSample) : null);
	// Structural / assembly metrics — only for reference-less graphs (the case the
	// locus-browser-style "walks / samples" readout says nothing useful about).
	const assembly = $derived<AssemblyStats | null>(
		gfa && referenceless ? computeAssemblyStats(gfa) : null
	);

	async function loadText(text: string, name: string) {
		error = null;
		loading = true;
		setAgentStatus('querying', { query: { file: name }, complexity: null, layoutMs: null });
		try {
			// A gRef graph's `gref_` paths repeat the reference and stretches of
			// haplotypes: keep them out of the walks, for coordinates only.
			const split = splitGref(parseGfa(text));
			const parsed = split.gfa;
			grefWalks = split.gref;
			linkWarnings = [];
			fileText = text;
			fileGfa = parsed;
			reduced = null;
			simplifyRun++;
			simplifyWarnings = [];
			numericIds = [...parsed.segments.keys()].every((id) => /^\d+$/.test(id));
			if (parsed.segments.size === 0) {
				error = 'No segments (S lines) found — is this a GFA file?';
				setAgentStatus('error', { error });
				return;
			}
			const hasW = parsed.walks.some((w) => w.kind === 'W' || w.kind === undefined);
			const hasP = parsed.walks.some((w) => w.kind === 'P');
			if (hasW || hasP) {
				// The file carries its own reference(s): use them directly.
				backboneKind = hasW ? 'walk' : 'path';
				gfa = parsed;
				referenceSample = parsed.referenceSamples[0] ?? parsed.walks[0].sample;
				defaultReference = referenceSample;
				if (linkedBackbone && parsed.walks.some((w) => w.sample === linkedBackbone)) referenceSample = linkedBackbone;
				else if (linkedBackbone) linkWarnings = [`Ignored backbone=${linkedBackbone}: no walk sample or path of that name in ${name}.`];
			} else {
				// No W- or P-lines. Best real reference first: rGFA SN/SO/SR tags give an
				// exact backbone with true coordinates. Failing that, a computed longest
				// path. Failing that (too big), a reference-free layout.
				rgfaContig = '';
				const rg = rgfaBackbone(parsed);
				const backbone = rg ?? computeLongestPath(parsed.segments, parsed.links);
				if (backbone) {
					const isRgfa = rg != null;
					const synthetic: Walk = {
						sample: isRgfa ? RGFA_BACKBONE : SYNTH_BACKBONE,
						hapIndex: 0,
						seqId: isRgfa ? rg!.contig : 'longest path',
						start: isRgfa ? rg!.start : 0,
						end: (isRgfa ? rg!.start : 0) + backbone.bp,
						steps: backbone.steps,
						tags: {},
						kind: 'synthetic'
					};
					backboneKind = isRgfa ? 'rgfa' : 'synthetic';
					if (isRgfa) rgfaContig = rg!.contig;
					gfa = { ...parsed, walks: [synthetic] };
					referenceSample = synthetic.sample;
				} else {
					backboneKind = 'none';
					gfa = parsed;
					referenceSample = '';
				}
			}
			if (linkedBackbone && !hasReference)
				linkWarnings = [`Ignored backbone=${linkedBackbone}: ${name} has no walks or paths to choose from.`];
			linkedBackbone = null;
			fileName = name;
			pickerOpen = false; // a graph is up — dismiss the picker
			if (simplifyOn && !canSimplify) {
				simplifyOn = false;
				simplifyWarnings = [`simplify: ${simplifyNote}`];
			}
			// Simplify already on (a link's `simplify=`, or left on from the last file):
			// simplify before the first drawing, so the whole file is never laid out.
			if (simplifyOn) await runSimplify(gfa!, referenceSample, sitesThreshold);
			setAgentStatus('layout', { complexity: { ...graphComplexity(displayGfa!, referenceSample || undefined) } });
		} catch (e) {
			error = e instanceof Error ? e.message : String(e);
			setAgentStatus('error', { error });
		} finally {
			loading = false;
		}
	}

	async function loadFile(file: File) {
		const text = await file.text();
		await loadText(text, file.name);
		syncSource({ example: null, url: null });
	}

	function onPick(e: Event) {
		const input = e.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		if (file) loadFile(file);
	}

	function onDrop(e: DragEvent) {
		e.preventDefault();
		dragOver = false;
		const file = e.dataTransfer?.files?.[0];
		if (file) loadFile(file);
	}

	// Example graphs, one per kind the viewer handles. The first two are bundled (the
	// hosted W-line examples); the rest are fetched on demand from the test-data of
	// well-known tools (odgi, gfatools, Bandage) so they don't bloat the app bundle.
	// raw.githubusercontent.com sends permissive CORS, so a client-side fetch works.
	interface Example {
		/** Short name for `?example=` links. */
		id: string;
		label: string;
		/** Short badge for what kind of graph it is. */
		kind: string;
		/** Downloaded filename / display name. */
		name: string;
		/** Bundled path under static/examples, or a full URL to fetch. */
		src: { bundle: string } | { url: string };
	}
	const RAW = 'https://raw.githubusercontent.com';
	const EXAMPLES: Example[] = [
		{
			id: 'mlph',
			label: 'MLPH pangenome',
			kind: 'W-line walks',
			name: 'MLPH.chm13.subset.gfa',
			src: { bundle: 'MLPH.chm13.subset.gfa' }
		},
		{
			id: 'fly',
			label: 'Fly Cyp6g1',
			kind: '16 fly genomes',
			name: 'fly.cyp6g1.gfa',
			src: { bundle: 'fly.cyp6g1.gfa' }
		},
		{
			id: 'gref',
			label: 'Insertion with gRef',
			kind: 'gRef coordinates',
			name: 'gref.insertion.gfa',
			src: { bundle: 'gref.insertion.gfa' }
		},
		{
			id: 'drb1',
			label: 'HLA-DRB1',
			kind: 'P-line paths',
			name: 'DRB1-3123.gfa',
			src: { url: `${RAW}/pangenome/odgi/master/test/DRB1-3123.gfa` }
		},
		{
			id: 'mt',
			label: 'Human/orang MT',
			kind: 'rGFA, no paths',
			name: 'MT.gfa',
			src: { url: `${RAW}/lh3/gfatools/master/test/MT.gfa` }
		},
		{
			id: 'plasmids',
			label: 'Bacterial plasmids',
			kind: 'assembly graph',
			name: 'test_plasmids.gfa',
			src: { url: `${RAW}/rrwick/Bandage/main/tests/test_plasmids.gfa` }
		},
		{
			id: 'tiny',
			label: 'Tiny path graph',
			kind: 'minimal',
			name: 't.gfa',
			src: { url: `${RAW}/pangenome/odgi/master/test/t.gfa` }
		}
	];

	async function loadExample(ex: Example) {
		error = null;
		loading = true;
		try {
			const url = 'bundle' in ex.src ? `${base}/examples/${ex.src.bundle}` : ex.src.url;
			const res = await fetch(url);
			if (!res.ok) throw new Error(`Failed to load example (${res.status})`);
			await loadText(await res.text(), ex.name);
			syncSource({ example: ex.id, url: null });
		} catch (e) {
			error =
				(e instanceof Error ? e.message : String(e)) +
				('url' in ex.src ? ' — this example is fetched from GitHub; check your connection.' : '');
			setAgentStatus('error', { error });
			loading = false;
		}
	}

	// A GFA from a link (`?url=`). Fetched by the browser, so the host must send
	// CORS headers (GitHub raw, S3 and Zenodo do).
	async function loadUrl(url: string) {
		error = null;
		loading = true;
		try {
			const res = await fetch(url);
			if (!res.ok) throw new Error(`Failed to load ${url} (${res.status})`);
			const name = decodeURIComponent(new URL(url).pathname.split('/').pop() || 'graph.gfa');
			await loadText(await res.text(), name);
		} catch (e) {
			error = `${e instanceof Error ? e.message : String(e)} — the server must allow cross-origin requests (CORS).`;
			setAgentStatus('error', { error });
			loading = false;
		}
	}

	// ---- Shareable URL (see $lib/urlState for the parameters) ----------------------
	let graphView = $state<GraphViewParams>({ marks: [] });
	let pageParams = $state<PageParams>({ chrome: true });
	let urlWarnings = $state<string[]>([]);
	let viewWarnings = $state<string[]>([]);
	let simplifyWarnings = $state<string[]>([]);
	let linkWarnings = $state<string[]>([]);
	const warnings = $derived([...urlWarnings, ...linkWarnings, ...simplifyWarnings, ...viewWarnings]);
	$effect(() => setAgentWarnings(warnings));

	function replaceUrl(p: URLSearchParams) {
		replaceUrlState(`${window.location.pathname}?${formatQuery(p)}`);
	}
	/** Which graph is open, when it came from somewhere a link can name. A dropped
	 * file can't be linked to, so it clears both. */
	function syncSource(src: { example: string | null; url: string | null }) {
		replaceUrl(applyPatch(new URLSearchParams(window.location.search), src));
	}
	let pendingPatch: ParamPatch = {};
	let patchTimer: ReturnType<typeof setTimeout> | null = null;
	function onGraphParams(patch: ParamPatch) {
		pendingPatch = { ...pendingPatch, ...patch };
		if (patchTimer) return;
		patchTimer = setTimeout(() => {
			patchTimer = null;
			replaceUrl(applyPatch(new URLSearchParams(window.location.search), pendingPatch));
			pendingPatch = {};
		}, 250);
	}
	let lastStage: { stage: 'querying' | 'layout' | 'drawing' | 'done'; layoutMs: number } = { stage: 'layout', layoutMs: 0 };
	function onRenderState(stage: 'querying' | 'layout' | 'drawing' | 'done', info: { layoutMs: number }) {
		lastStage = { stage, layoutMs: info.layoutMs };
		// Not done while Simplify runs: the graph it makes is still to be laid out.
		if (loading || error || sitesLoading) return;
		setAgentStatus(stage, { layoutMs: info.layoutMs });
	}
	// Page-owned settings: the open tab and Simplify (off unless the link turns it on).
	let urlRead = $state(false);
	$effect(() => {
		const patch: ParamPatch = {
			view: view === 'graph' ? null : view,
			simplify: simplifyOn ? String(sitesThreshold) : null,
			backbone: hasReference && referenceSample !== defaultReference ? referenceSample : null
		};
		// Not while a file loads: a link's backbone is still to be applied to it.
		if (!urlRead || loading || !gfa) return;
		untrack(() => onGraphParams(patch));
	});
	function showGraphTab() {
		if (view === 'graph') return;
		graphView = parseParams(new URLSearchParams(window.location.search), 'gfa').graph;
		view = 'graph';
	}
	// The GFA tab has no layout: it is done as soon as the file is parsed.
	$effect(() => {
		if (view === 'data' && gfa && !loading && !error) untrack(() => setAgentStatus('done'));
	});

	onMount(() => {
		initAgentStatus(pageTitle('Graphoscope · GFA viewer'));
		const p = new URLSearchParams(window.location.search);
		const parsed = parseParams(p, 'gfa');
		graphView = parsed.graph;
		pageParams = parsed.page;
		if (parsed.page.view) view = parsed.page.view;
		if (typeof parsed.page.simplify === 'number') {
			sitesThreshold = parsed.page.simplify;
			simplifyOn = true;
		}
		linkedBackbone = p.get('backbone')?.trim() || null;
		urlRead = true;
		const problems = [...parsed.warnings];
		const exampleId = p.get('example')?.trim().toLowerCase();
		const url = p.get('url')?.trim();
		// A linked graph is on its way: don't open the file picker over it.
		if (exampleId || url) pickerOpen = false;
		if (exampleId) {
			const ex = EXAMPLES.find((e) => e.id === exampleId || e.name.toLowerCase() === exampleId);
			if (ex) loadExample(ex);
			else problems.push(`Ignored example=${exampleId}: expected one of ${EXAMPLES.map((e) => e.id).join(', ')}.`);
		} else if (url) {
			if (/^https?:\/\//i.test(url)) loadUrl(url);
			else problems.push(`Ignored url=${url}: expected an http(s) URL.`);
		}
		urlWarnings = problems;
		if (!gfa && !loading)
			setAgentStatus('error', {
				error: `No graph loaded. Pass example=<${EXAMPLES.map((e) => e.id).join('|')}> or url=<GFA URL>.`
			});
		return () => reducer?.terminate();
	});

</script>

<svelte:head>
	<title>{pageTitle('Graphoscope · GFA viewer')}</title>
</svelte:head>

<div
	class="app"
	style={pageParams.size ? `width:${pageParams.size.width}px;height:${pageParams.size.height}px` : undefined}
>
	{#if pageParams.chrome}
	<AppBar tagline="Drop in any .gfa — with or without a reference path">
		{#snippet children()}
			<!-- File pill, mirroring the locus browser's query pill: it names the current
			     file and opens the picker (drop zone + examples) below it. -->
			<div class="filepill-wrap">
				<button
					class="filepill"
					class:open={pickerOpen}
					onclick={() => (pickerOpen = !pickerOpen)}
					title="Open a .gfa file"
				>
					{#if gfa}
						<span class="fp-name">{fileName}</span>
					{:else}
						<span class="fp-placeholder">Open a <code>.gfa</code> file</span>
					{/if}
					<span class="fp-caret" aria-hidden="true">▾</span>
				</button>

				{#if pickerOpen}
					<div class="gfa-pop" role="dialog" aria-label="Open a GFA graph">
						<div class="qp-block">
							<span class="qp-head">Open a file</span>
							<!-- svelte-ignore a11y_no_static_element_interactions -->
							<label
								class="dz-drop"
								class:over={dragOver}
								ondragover={(e) => {
									e.preventDefault();
									dragOver = true;
								}}
								ondragleave={() => (dragOver = false)}
								ondrop={onDrop}
							>
								<span class="dz-drop-icon">🧬</span>
								<span class="dz-drop-main"
									>Drag a <code>.gfa</code> here, or <span class="dz-choose">choose a file</span></span
								>
								<span class="dz-drop-sub"
									>{loading ? 'Loading…' : 'parsed in your browser — nothing uploaded'}</span
								>
								<input type="file" accept=".gfa,.txt" onchange={onPick} hidden />
							</label>
						</div>

						<div class="qp-block">
							<span class="qp-head">Or try an example</span>
							<div class="gfa-ex-grid">
								{#each EXAMPLES as ex (ex.name)}
									<button
										class="gfa-ex"
										onclick={() => loadExample(ex)}
										disabled={loading}
										title={'url' in ex.src ? `Fetched from GitHub: ${ex.src.url}` : ex.name}
									>
										<b>{ex.label}</b>
										<span class="gfa-ex-kind">{ex.kind}</span>
									</button>
								{/each}
							</div>
						</div>

						<div class="gfa-foot">
							<span>Want to query from the massive HPRC graphs?</span>
							<a href="{base}/" data-sveltekit-reload>Open the locus browser →</a>
						</div>
					</div>
				{/if}
			</div>
		{/snippet}
	</AppBar>
	{/if}

	{#if pickerOpen}
		<!-- svelte-ignore a11y_click_events_have_key_events a11y_no_static_element_interactions -->
		<div class="pick-scrim" role="presentation" onclick={() => (pickerOpen = false)}></div>
	{/if}

	{#if error}
		<div class="error-banner"><pre>{error}</pre></div>
	{/if}
	<ParamWarnings {warnings} />

	<div class="workspace">
		{#if gfa && displayGfa && stats}
			<section class="mainview">
				<!-- The node/link/bp counts that used to sit in a bar here now live in the
				     info box inside GraphLayoutView (shared with the locus browser), and the
				     backbone picker moved into that view’s reference-based layout options. -->
				{#snippet graphReport()}
					{#if assembly && gfa}<AssemblyReport {assembly} {gfa} embedded />{/if}
				{/snippet}
				<div class="tabbody">
					{#if view === 'data'}
						<div class="dataview">
						<button class="back-to-graph" onclick={showGraphTab}>← Back to the graph</button>
						<RawDataView
							gfa={shownReduced ? shownReduced.gfa : (fileGfa ?? gfa)}
							rawText={shownReduced ? shownReduced.text : fileText}
							downloadName={shownReduced ? fileName.replace(/(\.gfa)?$/i, '.simplified.gfa') : fileName}
							downloadRaw={shownReduced ? downloadFile : undefined}
							allWalksGfa={shownReduced ? gfa : null}
						/>
						</div>
					{:else}
					<GraphLayoutView
						gfa={displayGfa}
						bind:referenceSample
						discoAvailable={shownReduced != null}
						discoWalksGfa={shownReduced ? gfa : null}
						{sitesThreshold}
						{sitesLoading}
						onSitesThreshold={(t) => (sitesThreshold = t)}
						showingAllNodes={canSimplify && !shownReduced}
						allNodesCount={gfa.segments.size}
						onToggleSimplify={toggleSimplify}
						{simplifyNote}
						onShowRawData={() => (view = 'data')}
						{grefWalks}
						locusLabel={fileName}
						reportExtra={assembly ? graphReport : undefined}
						showHaplotypes={hasReference}
						{initialLayoutMode}
						{walkNoun}
						{backboneOptions}
						{backboneNote}
						hasTraversals={hasReference}
						bare={!pageParams.chrome}
						initialView={graphView}
						onParams={onGraphParams}
						{onRenderState}
						onWarnings={(w) => (viewWarnings = w)}
					/>
					{/if}
				</div>
			</section>
		{:else}
			<!-- No file yet: an empty frame with a hint. The picker opens over it. -->
			<!-- svelte-ignore a11y_no_static_element_interactions -->
			<section
				class="empty-stage"
				class:over={dragOver}
				ondragover={(e) => {
					e.preventDefault();
					dragOver = true;
				}}
				ondragleave={() => (dragOver = false)}
				ondrop={onDrop}
			>
				<div class="empty-hint">
					<div class="dz-icon">🧬</div>
					<p>
						No graph loaded — <button class="link-inline" onclick={() => (pickerOpen = true)}
							>open a <code>.gfa</code> file</button
						> to begin, or drop one here.
					</p>
				</div>
			</section>
		{/if}
	</div>
</div>

<style>
	:global(html),
	:global(body) {
		height: 100%;
		margin: 0;
		font-family: ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
		color: #1f2430;
		background: #eef1f5;
	}
	:global(*),
	:global(*::before),
	:global(*::after) {
		box-sizing: border-box;
	}

	.app {
		height: 100vh;
		display: flex;
		flex-direction: column;
		overflow: hidden;
		background: #eef1f5;
	}

	/* ---- file pill in the header + its picker popover (mirrors the locus browser) ---- */
	.filepill-wrap {
		position: relative;
		display: flex;
		justify-content: center;
	}
	.filepill {
		display: inline-flex;
		align-items: baseline;
		gap: 0.5rem;
		max-width: 46vw;
		padding: 0.3rem 0.9rem;
		border-radius: 999px;
		border: 1px solid rgba(255, 255, 255, 0.25);
		background: rgba(255, 255, 255, 0.12);
		color: #fff;
		font: inherit;
		cursor: pointer;
		white-space: nowrap;
		overflow: hidden;
	}
	.filepill:hover {
		background: rgba(255, 255, 255, 0.2);
		border-color: rgba(255, 255, 255, 0.4);
	}
	.filepill.open {
		background: #fff;
		border-color: #fff;
		color: #2e1065;
	}
	.fp-name {
		flex: 0 1 auto;
		min-width: 2.5rem;
		overflow: hidden;
		text-overflow: ellipsis;
		font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
		font-size: 0.85rem;
		font-weight: 700;
	}
	.fp-placeholder {
		flex: 0 1 auto;
		font-size: 0.85rem;
		font-weight: 600;
	}
	.fp-placeholder code {
		background: rgba(255, 255, 255, 0.16);
		color: inherit;
	}
	.filepill.open .fp-placeholder code {
		background: #eef1f5;
		color: #2e1065;
	}
	.fp-caret {
		flex: 0 0 auto;
		font-size: 0.6rem;
		opacity: 0.8;
	}

	/* Dim scrim over the page — under the header (z 100), so the strip and its picker
	   stay bright while everything below dims. */
	.pick-scrim {
		position: fixed;
		inset: 0;
		z-index: 90;
		background: rgba(16, 24, 40, 0.4);
	}
	.gfa-pop {
		position: absolute;
		top: calc(100% + 10px);
		left: 50%;
		transform: translateX(-50%);
		z-index: 101;
		width: min(540px, 92vw);
		display: flex;
		flex-direction: column;
		gap: 0.9rem;
		background: #fff;
		border: 1px solid #e3e7ee;
		border-radius: 12px;
		padding: 1rem 1.1rem;
		box-shadow: 0 18px 44px rgba(16, 24, 40, 0.28);
		color: #1f2430;
		text-align: left;
	}
	.qp-block {
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
	}
	.qp-block + .qp-block {
		border-top: 1px solid #f0f2f5;
		padding-top: 0.9rem;
	}
	.qp-head {
		font-size: 0.68rem;
		font-weight: 700;
		letter-spacing: 0.05em;
		text-transform: uppercase;
		color: #6b7280;
	}
	/* Drop zone / choose-file target inside the popover. */
	.dz-drop {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 0.2rem;
		text-align: center;
		padding: 1.1rem 1rem;
		border: 2px dashed #cbd2dd;
		border-radius: 10px;
		background: #fbfcfe;
		cursor: pointer;
		transition:
			border-color 0.15s ease,
			background 0.15s ease;
	}
	.dz-drop:hover {
		border-color: #9aa0aa;
		background: #f6f7f9;
	}
	.dz-drop.over {
		border-color: #7c3aed;
		background: #faf7ff;
	}
	.dz-drop-icon {
		font-size: 1.6rem;
	}
	.dz-drop-main {
		font-size: 0.9rem;
		color: #333;
	}
	.dz-choose {
		color: #6d28d9;
		font-weight: 600;
		text-decoration: underline;
	}
	.dz-drop-sub {
		font-size: 0.74rem;
		color: #9aa0aa;
	}
	.gfa-ex-grid {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 0.5rem;
	}
	.gfa-ex {
		display: flex;
		flex-direction: column;
		gap: 0.1rem;
		text-align: left;
		font: inherit;
		background: #f7f8fa;
		border: 1px solid #e3e7ee;
		border-radius: 9px;
		padding: 0.5rem 0.6rem;
		cursor: pointer;
	}
	.gfa-ex:hover:not(:disabled) {
		background: #f5f0ff;
		border-color: #c7b8ec;
	}
	.gfa-ex:disabled {
		opacity: 0.6;
		cursor: default;
	}
	.gfa-ex b {
		font-size: 0.82rem;
		color: #1f2430;
	}
	.gfa-ex-kind {
		font-size: 0.7rem;
		color: #7a828f;
	}
	/* Reverse of the locus picker's GFA-viewer pointer: back to the locus browser. */
	.gfa-foot {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 0.6rem;
		flex-wrap: wrap;
		font-size: 0.78rem;
		color: #8a94a6;
	}
	.gfa-foot a {
		color: #6d28d9;
		font-weight: 600;
		text-decoration: none;
		white-space: nowrap;
	}
	.gfa-foot a:hover {
		text-decoration: underline;
	}

	.error-banner {
		flex: 0 0 auto;
		margin: 0.6rem 1rem 0;
	}
	.error-banner pre {
		margin: 0;
		background: #fef2f2;
		border: 1px solid #fca5a5;
		color: #991b1b;
		padding: 0.7rem 0.9rem;
		border-radius: 8px;
		white-space: pre-wrap;
		font-size: 0.82rem;
	}

	.workspace {
		flex: 1;
		min-height: 0;
		display: flex;
		padding: 0.75rem 1rem 1rem;
		overflow: hidden;
	}
	.mainview {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		background: #fff;
		border: 1px solid #e3e7ee;
		border-radius: 10px;
		overflow: hidden;
		box-shadow: 0 1px 2px rgba(16, 24, 40, 0.04);
	}
	.tabbody {
		flex: 1;
		min-height: 0;
		overflow: auto;
	}
	.tabbody :global(.wrap) {
		height: 100%;
	}
	.dataview {
		padding: 0.75rem 1rem 1rem;
	}
	.back-to-graph {
		margin: 0 0 0.6rem;
		font: inherit;
		font-size: 0.82rem;
		font-weight: 600;
		color: #6d28d9;
		background: none;
		border: 0;
		padding: 0;
		cursor: pointer;
	}
	.back-to-graph:hover {
		text-decoration: underline;
	}

	/* Empty stage shown before a file is chosen (the picker opens over it). */
	.empty-stage {
		flex: 1;
		display: flex;
		align-items: center;
		justify-content: center;
		border: 2px dashed #cbd2dd;
		border-radius: 12px;
		background: #fff;
		transition:
			border-color 0.15s ease,
			background 0.15s ease;
	}
	.empty-stage.over {
		border-color: #7c3aed;
		background: #faf7ff;
	}
	.empty-hint {
		text-align: center;
		max-width: 28rem;
		padding: 2rem;
		color: #8a94a6;
	}
	.dz-icon {
		font-size: 2.5rem;
	}
	.empty-hint p {
		margin: 0.6rem 0 0;
		font-size: 0.95rem;
		line-height: 1.5;
	}
	.link-inline {
		font: inherit;
		font-size: inherit;
		font-weight: 600;
		color: #6d28d9;
		background: none;
		border: none;
		padding: 0;
		cursor: pointer;
		text-decoration: underline;
	}
	.link-inline:hover {
		color: #5b21b6;
	}
	code {
		background: #eef1f5;
		padding: 0 4px;
		border-radius: 4px;
		font-size: 0.9em;
	}
</style>
