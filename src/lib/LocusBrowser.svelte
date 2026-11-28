<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import { GbzClient, parseLocus, DEFAULT_CONTEXT, SITES_DEFAULT, type QuerySource } from '$lib/gbzClient';
	import { parseGfa, gfaStats, type Gfa } from '$lib/gfa';
	import RawDataView from '$lib/RawDataView.svelte';
	import AppBar from '$lib/AppBar.svelte';
	import GraphLayoutView from '$lib/graph/GraphLayoutView.svelte';
	import QueryReport from '$lib/graph/QueryReport.svelte';
	import { initAnalytics, trackEvent } from '$lib/analytics';
	import { searchGenes, resolveGene, geneToLocus, type GeneEntry } from '$lib/genes';
	import { GRAPHS, DEFAULT_GENE, MAX_GFA_BYTES, type GraphId } from '$lib/graphs';
	import { limits } from '$lib/limits.svelte';
	import { base } from '$app/paths';
	import ParamWarnings from '$lib/ParamWarnings.svelte';
	import { graphComplexity } from '$lib/apiReport';
	import {
		initAgentStatus,
		setAgentStatus,
		setAgentWarnings,
		setAgentSample,
		noteFetch,
		clearFetch
	} from '$lib/agentStatus';
	import { pageTitle } from '$lib/pageTitle';
	import { parseGaf, type ParsedGaf } from '$lib/reads/gaf';
	import { parseCalls, type GraphCall } from '$lib/reads/calls';
	import { LISTED_EXAMPLES, exampleByDataset, exampleDatasetUrl, type Example } from '$lib/examples';
	import { isVcfName } from '$lib/reads/vcf';
	import { loadGrefSegs, readVcfContigs, readVcfWindow, type VcfInput } from '$lib/reads/vcfReader';
	import { isAltContig, segsInWindow } from '$lib/gref';
	import { READS_MAX_BP, READS_QUALITY_MAX_BP, PILEUP_READS_CONTEXT_BP, type SampleData } from '$lib/reads/sample';
	import { parseTracks } from '$lib/reads/tracks';
	import { parseDataset, pickSample, readsUrlFor, type CallSetRef } from '$lib/reads/dataset';
	import { checkCoverageAgainstGraph, checkReadsAgainstGraph, mismatchMessage } from '$lib/reads/graphCheck';
	import {
		parseParams,
		applyPatch,
		formatQuery,
		type GraphViewParams,
		type PageParams,
		type ParamPatch
	} from '$lib/urlState';

	// The locus browser, on two routes: `/` (the graph alone) and `/experimental`
	// (the same, with a sample's reads and variant calls laid over it: beta).
	let { experimental = false }: { experimental?: boolean } = $props();
	const paramPage = $derived(experimental ? 'experimental' : 'locus');
	/** Parameters only /experimental reads: a link to `/` with any of them is
	 * forwarded there, so an old link to a sample still opens it. */
	const SAMPLE_PARAMS = ['dataset', 'db', 'reads', 'calls', 'coverage', 'sample', 'pileup', 'squish', 'readcolor', 'columns', 'call', 'callview', 'haps', 'depth'];

	let client: GbzClient | null = null;

	// The two hosted graphs (definitions in $lib/graphs, shared with the /api
	// route). Example loci are gene symbols, not raw coordinates — resolved through the
	// exact same gene → coordinate lookup as manual search (below), separately
	// per graph, so they're never out of sync with what search would actually
	// return. Deliberately NOT the old hardcoded "MHC core" coordinate range:
	// that number wasn't standardized anywhere except an odgi documentation
	// example. Chosen for a mix of real pangenome-relevant variation and to
	// stay comfortably under MAX_GFA_BYTES on both assemblies (tested directly
	// against both databases): HLA-A (immune/MHC hypervariability — closest to
	// the size ceiling of this set, since MHC class I is genuinely that
	// diverse even in a ~20kb window), AMY1A (salivary amylase copy-number
	// variation), SMN1 (spinal muscular atrophy locus, segmental duplication),
	// CYP2D6 (pharmacogenomics, common structural variation).
	// The last three are loci that used to be unrenderable: before the reduce
	// moved into the wasm query, LPA's ~50 MB of haplotype walks crashed the tab
	// outright, and the fallback that avoided the crash also left the graph
	// unsimplified. Measured now: LPA 9,406 → 635 nodes in ~6 s, MUC5B
	// 3,218 → 169, C4A 758 → 58. Keeping them visible is the point — they are
	// where the pangenome is actually interesting. MLPH is the same locus the /gfa
	// page ships as a bundled example, so the two entry points share a gene.
	const EXAMPLE_GENES = ['HLA-A', 'AMY1A', 'SMN1', 'CYP2D6', 'LPA', 'MUC5B', 'C4A', 'MLPH'];

	let graphId = $state<GraphId>('grch38');
	const graph = $derived(GRAPHS.find((g) => g.id === graphId)!);

	// ---- A sample over the graph ---------------------------------------------------
	// Optional: a graph database of your own (the one the reads were aligned to, or
	// any graph that contains it), a GAF-base of reads, and a table of variant
	// calls in graph coordinates. Each is a URL (kept in the link) or a local file
	// (read in place, never uploaded).
	/** `index`: a local VCF's .tbi or .csi, picked with it. */
	type Pick = { url: string; file: File | null; index?: File | null };
	let dbPick = $state<Pick>({ url: '', file: null });
	let readsPick = $state<Pick>({ url: '', file: null });
	let callsPick = $state<Pick>({ url: '', file: null });
	let covPick = $state<Pick>({ url: '', file: null });
	let sampleName = $state('');
	// The query menu's rows for a graph, reads and calls of your own: folded under
	// the step of the example flow they replace, one open at a time.
	let ownOpen = $state<'graph' | 'reads' | 'calls' | null>(null);
	// The query menu's Context row stays folded: few need it, and the menu reads
	// simpler without it.
	let contextShown = $state(false);
	// A dataset manifest names all of the above in one URL (src/lib/reads/dataset.ts).
	let datasetUrl = $state('');
	/** The hosted example now loaded, if the dataset is one: its own loci replace the gene chips. */
	const activeExample = $derived(exampleByDataset(datasetUrl));
	let datasetNote = $state('');
	let datasetKey = '';
	let readsContigs: string[] | undefined;
	/** The manifest's companion file of wide-spanning reads, if it has one. */
	let readsWideUrl = '';
	// A relative URL (a bundled example) is resolved here: the worker that fetches
	// it would resolve it against its own script.
	const sourceOf = (p: Pick): QuerySource | null =>
		p.file
			? { kind: 'file', file: p.file }
			: p.url.trim()
				? { kind: 'url', url: new URL(p.url.trim(), window.location.href).href }
				: null;
	const graphSource = (): QuerySource => sourceOf(dbPick) ?? { kind: 'url', url: graph.dbUrl };
	/** The alignments for one contig: a `{contig}` in the URL is filled in, so a
	 * genome's reads can be one file per chromosome. */
	const readsSourceFor = (contig: string): QuerySource | null => {
		if (readsPick.file) return { kind: 'file', file: readsPick.file };
		const template = readsPick.url.trim();
		const url = template ? readsUrlFor(template, contig, readsContigs) : null;
		return url ? { kind: 'url', url: new URL(url, window.location.href).href } : null;
	};
	const readsWideFor = (contig: string): QuerySource | null => {
		const url = readsWideUrl && !readsPick.file ? readsUrlFor(readsWideUrl, contig, readsContigs) : null;
		return url ? { kind: 'url', url: new URL(url, window.location.href).href } : null;
	};
	/** The examples drawn in the menu's flow: those on the graph now chosen. */
	const flowExamples = $derived(LISTED_EXAMPLES.filter((ex) => ex.graph === graphId));
	/** An example that loads several callers' calls side by side: the flow shows
	 * every one of them as an input, each with a switch. */
	const flowAll = $derived(flowExamples.find((ex) => ex.callers?.length) ?? null);
	/** Call sets switched off (by index in the manifest). */
	let hiddenSets = $state.raw<ReadonlySet<number>>(new Set());
	function toggleCaller(ex: Example, i: number) {
		if (activeExample?.id !== ex.id) {
			hiddenSets = new Set();
			loadExample(ex);
			return;
		}
		const next = new Set(hiddenSets);
		if (next.has(i)) next.delete(i);
		else next.add(i);
		hiddenSets = next;
	}
	/** Files given by hand (or a dataset that is not one of the examples). */
	const ownData = $derived(
		!activeExample &&
			(!!datasetUrl.trim() || [dbPick, readsPick, covPick, callsPick].some((p) => !!p.file || !!p.url.trim()))
	);
	function clearSample() {
		datasetUrl = '';
		datasetKey = '';
		dbPick = { url: '', file: null };
		readsPick = { url: '', file: null };
		covPick = { url: '', file: null };
		callsPick = { url: '', file: null };
		callSetRefs = [];
		readsContigs = undefined;
		readsWideUrl = '';
		sampleName = '';
	}
	/** A node-keyed track database (`graphoscope-index`), as opposed to a whole table. */
	const isTrackDb = (p: Pick) => /\.db$/i.test(p.file?.name ?? p.url.trim().split(/[?#]/)[0]);
	/** A VCF, as opposed to a table of calls by node and offset. */
	const isVcf = (p: Pick) => isVcfName(p.file?.name ?? p.url.trim());
	const vcfInputOf = (p: Pick): VcfInput | null =>
		p.file
			? { kind: 'file', file: p.file, index: p.index ?? null }
			: p.url.trim()
				? { kind: 'url', url: new URL(p.url.trim(), window.location.href).href }
				: null;

	async function ensureDataset() {
		const url = datasetUrl.trim();
		if (!url) {
			datasetKey = '';
			return;
		}
		if (`${url}|${sampleName.trim()}` === datasetKey) return;
		datasetNote = '';
		try {
			const abs = new URL(url, window.location.href).href;
			// The manifest names the files: always ask the server for the current one.
			const res = await fetch(abs, { cache: 'no-cache' });
			if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
			const ds = parseDataset(await res.text(), abs);
			const s = pickSample(ds, sampleName.trim());
			dbPick = { url: ds.graph?.url ?? '', file: null };
			if (ds.graph?.reference === 'grch38' || ds.graph?.reference === 'chm13') graphId = ds.graph.reference;
			covPick = { url: s?.coverage ?? '', file: null };
			callsPick = { url: s?.calls ?? '', file: null };
			callSetRefs = s?.callSets ?? [];
			readsPick = { url: s?.reads ?? '', file: null };
			readsContigs = s?.readsContigs;
			readsWideUrl = s?.readsWide ?? '';
			if (s) sampleName = s.name;
			datasetKey = `${url}|${sampleName.trim()}`;
		} catch (e) {
			datasetKey = '';
			datasetNote = `Couldn't load the dataset: ${e instanceof Error ? e.message : String(e)}`;
		}
	}
	/** A file row edited by hand: the link no longer describes the manifest. */
	function setPick(which: 'db' | 'reads' | 'calls' | 'cov', p: Pick) {
		if (which === 'db') dbPick = p;
		else if (which === 'reads') {
			readsPick = p;
			readsContigs = undefined;
			readsWideUrl = '';
		} else if (which === 'calls') {
			callsPick = p;
			callSetRefs = [];
		}
		else covPick = p;
		datasetUrl = '';
		datasetKey = '';
	}

	let readsData = $state.raw<ParsedGaf | null>(null);
	let readsStatus = $state<SampleData['readsStatus']>('none');
	let readsNote = $state('');
	let coverageData = $state.raw<SampleData['coverage']>(null);
	let coverageStatus = $state<SampleData['coverageStatus']>('none');
	let coverageNote = $state('');
	let callsData = $state.raw<GraphCall[] | null>(null);
	let callsNote = $state('');
	let callsKey = '';
	let vcfData = $state.raw<SampleData['vcf']>(null);
	/** Several callers' VCFs named by a dataset manifest, shown side by side. */
	let callSetRefs = $state.raw<CallSetRef[]>([]);
	const baseName = (s: string) =>
		(s.split(/[\\/]/).pop() ?? s).replace(/\.(gaf\.db|cov\.db|calls\.db|db|calls\.tsv|tsv|vcf\.b?gz|vcf)$/i, '');
	// Reads and coverage name nodes by id, which mean nothing in another graph:
	// say so when what loaded cannot have been aligned to the graph shown.
	const graphMismatch = $derived.by(() =>
		mismatchMessage([
			readsData
				? checkReadsAgainstGraph(readsData.reads, (id) => readsData!.nodeLengths.get(id))
				: null,
			coverageData ? checkCoverageAgainstGraph(coverageData.coverage, coverageData.nodeLengths) : null
		])
	);
	const sample = $derived.by((): SampleData | null => {
		if (!sourceOf(readsPick) && !sourceOf(callsPick) && !sourceOf(covPick)) return null;
		const from =
			readsPick.file?.name ||
			covPick.file?.name ||
			callsPick.file?.name ||
			covPick.url ||
			readsPick.url ||
			callsPick.url;
		return {
			label: sampleName.trim() || vcfData?.sample || baseName(from).split('.')[0] || 'sample',
			reads: readsData,
			readsStatus,
			readsNote,
			coverage: coverageData,
			coverageStatus,
			coverageNote,
			calls: callsData,
			callsNote,
			vcf: vcfData,
			graphMismatch
		};
	});

	// A hosted example (src/lib/examples.ts): a sample's reads and calls over one of
	// the HPRC graphs, opened on a locus picked to show something.
	function loadExample(ex: Example, locus: string = ex.locus) {
		if (datasetUrl !== exampleDatasetUrl(ex)) hiddenSets = new Set();
		datasetUrl = exampleDatasetUrl(ex);
		datasetKey = '';
		sampleName = ex.sampleName;
		graphId = ex.graph;
		locusText = locus;
		run('example');
	}

	/** The locus last queried: the pileup's reads are fetched inside it. */
	let queriedLocus: ReturnType<typeof parseLocus> | null = null;
	/** The stretch the last query asked for, for the pileup to start on. */
	let askedRange = $state<{ start: number; end: number } | null>(null);

	// Coverage and calls from track databases: only what lies on this window.
	let tracksRequest = 0;
	async function loadTracks(locus: ReturnType<typeof parseLocus>) {
		const id = ++tracksRequest;
		const coverage = sourceOf(covPick);
		const calls = isTrackDb(callsPick) ? sourceOf(callsPick) : null;
		coverageData = null;
		coverageNote = '';
		if (calls) {
			callsData = null;
			callsNote = '';
			callsKey = '';
		}
		if ((!coverage && !calls) || !client) {
			coverageStatus = 'none';
			return;
		}
		coverageStatus = coverage ? 'loading' : 'none';
		try {
			const result = await client.tracks(
				graphSource(),
				{ calls: calls ?? undefined, coverage: coverage ?? undefined },
				locus
			);
			if (id !== tracksRequest) return;
			noteFetch('tracks', result.stats);
			if (!result.ok) throw new Error((result.stderr || result.error || '').trim());
			const t = parseTracks(result.gfa ?? '', { calls: !!calls, coverage: !!coverage });
			if (t.calls) callsData = t.calls;
			if (t.coverage) {
				coverageData = { coverage: t.coverage, nodeLengths: t.nodeLengths };
				coverageStatus = 'ready';
			}
		} catch (e) {
			if (id !== tracksRequest) return;
			const why = e instanceof Error ? e.message : String(e);
			if (coverage) {
				coverageStatus = 'error';
				coverageNote = `Couldn't read the coverage track: ${why}`;
			}
			if (calls) callsNote = `Couldn't read the calls: ${why}`;
		}
	}

	let readsRequest = 0;
	let pileupReadsKey = '';
	async function fetchReads(source: QuerySource, locus: ReturnType<typeof parseLocus>, quality: boolean) {
		const id = ++readsRequest;
		readsStatus = 'loading';
		try {
			const result = await client!.reads(graphSource(), source, locus, quality, readsWideFor(locus.contig));
			if (id !== readsRequest) return;
			noteFetch('reads', result.stats);
			if (!result.ok) {
				readsStatus = 'error';
				readsNote = `Couldn't read the alignments: ${(result.stderr || result.error || '').trim()}`;
				return;
			}
			readsData = parseGaf(result.gfa ?? '');			readsStatus = 'ready';
		} catch (e) {
			if (id !== readsRequest) return;
			readsStatus = 'error';
			readsNote = `Couldn't read the alignments: ${e instanceof Error ? e.message : String(e)}`;
		}
	}
	async function loadReads(locus: ReturnType<typeof parseLocus>) {
		++readsRequest;
		pileupReadsKey = '';
		const source = readsSourceFor(locus.contig);
		readsData = null;
		readsNote = '';
		if (!source || !client) {
			readsStatus = 'none';
			if (sourceOf(readsPick)) readsNote = `This dataset has no alignments for ${locus.contig}.`;
			return;
		}
		// With a coverage track the depth needs no reads: they wait for the pileup.
		if (sourceOf(covPick)) {
			readsStatus = 'on-demand';
			return;
		}
		const span = locus.end - locus.start + 2 * (locus.context ?? 0);
		if (span > READS_MAX_BP) {
			readsStatus = 'too-wide';
			readsNote = `Without a coverage track, reads are shown for windows up to ${(READS_MAX_BP / 1000).toLocaleString()} kb; this one is ${Math.round(span / 1000).toLocaleString()} kb. Query a narrower locus to see them.`;
			return;
		}
		await fetchReads(source, locus, span <= READS_QUALITY_MAX_BP);
	}
	/** The pileup opened on (or moved to) a stretch of reference, or closed (null).
	 * Only with a coverage track: otherwise the window's reads are already here. */
	function loadPileupReads(region: { start: number; end: number } | null) {
		if (!sourceOf(covPick) || !queriedLocus || !client) return;
		const source = readsSourceFor(queriedLocus.contig);
		if (!source) return;
		if (!region) {
			++readsRequest;
			readsData = null;
			readsStatus = 'on-demand';
			pileupReadsKey = '';
			return;
		}
		// The view reports the same stretch again when anything about it re-renders.
		const key = `${queriedLocus.contig}:${Math.floor(region.start)}-${Math.ceil(region.end)}`;
		if (key === pileupReadsKey && (readsStatus === 'loading' || readsStatus === 'ready')) return;
		pileupReadsKey = key;
		void fetchReads(
			source,
			{
				...queriedLocus,
				start: Math.max(0, Math.floor(region.start)),
				end: Math.ceil(region.end),
				// A stretch narrowed for its depth gets less graph around it, too.
				context: Math.min(PILEUP_READS_CONTEXT_BP, Math.ceil((region.end - region.start) / 4))
			},
			true
		);
	}

	// A VCF: the window's variants, by range requests when it is indexed.
	let vcfRequest = 0;
	/** Sequence of gRef insertion contigs read per window, at most. */
	const GREF_MAX_BP = 4_000_000;
	type VcfData = NonNullable<SampleData['vcf']>;
	/** One VCF's variants on the window, with those inside insertions. Null when
	 * a newer query has started. */
	async function readOneVcf(
		input: VcfInput,
		locus: ReturnType<typeof parseLocus>,
		alive: () => boolean,
		partial?: (v: VcfData) => void
	): Promise<VcfData | null> {
		// The graph reaches past the locus by its context, and further where it was
		// widened to whole variant sites: the calls are read for all the reference
		// it shows, so none is missing at the window's edges.
		let from = Math.max(0, locus.start - contextBp);
		let to = locus.end + contextBp;
		for (const walk of gfa?.walks ?? []) {
			if (walk.sample !== graph.referenceSample || walk.seqId !== locus.contig) continue;
			if (walk.end <= from || walk.start >= to) continue;
			from = Math.min(from, walk.start);
			to = Math.max(to, walk.end);
		}
		const w = await readVcfWindow(input, locus.contig, from, to, sampleName.trim() || undefined);
		// A VCF may hold the same record twice (same place, same alleles). One is
		// kept: every list and lookup here is keyed by the record.
		const seen = new Set<string>();
		const all = w.variants.length;
		w.variants = w.variants.filter((v) => (seen.has(v.key) ? false : (seen.add(v.key), true)));
		const twice = all - w.variants.length;
		if (!alive()) return null;
		let note = !w.contig
			? w.contigs.length === 0
				? 'The VCF has no records.'
				: `The VCF has no variants on ${locus.contig}: it covers ${
						w.contigs.length <= 4 ? w.contigs.join(', ') : `${w.contigs.slice(0, 3).join(', ')} and ${w.contigs.length - 3} more`
					} only.`
			: !w.indexed
				? 'Read whole: no .tbi or .csi index was found beside it.'
				: '';
		let variants = w.variants;
		let gref: VcfData['gref'] = null;
		// A dataset may name one of the hosted graphs as its own: HPRC's segments table fits it too.
		const custom = sourceOf(dbPick);
		const hosted = !custom ? graph : custom.kind === 'url' ? GRAPHS.find((g) => g.dbUrl === custom.url) : undefined;
		if (w.hasAltContigs && w.contig && !hosted) {
			// The segments table is HPRC's, for the hosted graphs' node ids.
			note = `${note ? note + ' ' : ''}Variants inside insertions (gRef _alt contigs) are read on the hosted graphs only; the records on ${w.contig} are drawn.`;
		} else if (w.hasAltContigs && w.contig) {
			// A nested gRef VCF (vg deconstruct -a / vg call -A): variants inside
			// insertions sit on `_alt` contigs, in the insertion's own coordinates.
			// The graph's segments table says which hang off this window.
			partial?.({ variants: w.variants, status: 'loading', sample: w.sample, note: 'reading variants inside insertions…' });
			try {
				const segs = await loadGrefSegs(hosted!.grefSegsUrl);
				const near = segsInWindow(segs, w.contig, Math.max(0, locus.start - contextBp), locus.end + contextBp, GREF_MAX_BP);
				const r = await readVcfContigs(
					input,
					near.segs.map((s) => ({ contig: s.contig, length: s.sourceEnd - s.sourceStart })),
					sampleName.trim() || undefined
				);
				if (!alive()) return null;
				variants = [...w.variants, ...r.variants];
				gref = { segs: near.segs, anchors: r.anchors, skipped: near.dropped };
				if (near.dropped > 0)
					note = `${note ? note + ' ' : ''}${near.dropped} more insertion contig${near.dropped === 1 ? '' : 's'} here not read (over ${(GREF_MAX_BP / 1e6).toFixed(0)} Mb).`;
			} catch (e) {
				if (!alive()) return null;
				note = `${note ? note + ' ' : ''}Variants inside insertions not read: ${e instanceof Error ? e.message : String(e)}`;
			}
		}
		if (twice) note = `${note ? `${note} ` : ''}${twice} record${twice === 1 ? ' is' : 's are'} in the VCF twice here; one of each is shown.`;
		return { variants, status: 'ready', sample: w.sample, note, gref, onGraph: w.graphVcf };
	}
	async function loadVcf(locus: ReturnType<typeof parseLocus>) {
		const id = ++vcfRequest;
		const alive = () => id === vcfRequest;
		const input = isVcf(callsPick) ? vcfInputOf(callsPick) : null;
		if (!input) {
			vcfData = null;
			return;
		}
		vcfData = { variants: null, status: 'loading', sample: vcfData?.sample ?? null };
		const failed = (e: unknown) => `Couldn't read the VCF: ${e instanceof Error ? e.message : String(e)}`;
		if (callSetRefs.length < 2) {
			try {
				const v = await readOneVcf(input, locus, alive, (p) => (vcfData = p));
				if (v) vcfData = v;
			} catch (e) {
				if (alive()) vcfData = { variants: null, status: 'error', sample: null, note: failed(e) };
			}
			return;
		}
		// Several callers' VCFs of the sample, side by side: every one's records
		// on the window, each tagged with its set.
		const read = await Promise.all(
			callSetRefs.map(async (ref): Promise<VcfData | null> => {
				try {
					return await readOneVcf({ kind: 'url', url: ref.url }, locus, alive);
				} catch (e) {
					return { variants: null, status: 'error', sample: null, note: failed(e) };
				}
			})
		);
		if (!alive() || read.some((r) => !r)) return;
		const segs = new Map<string, NonNullable<VcfData['gref']>['segs'][number]>();
		const anchors: NonNullable<VcfData['gref']>['anchors'] = [];
		let skipped = 0;
		for (const r of read) {
			for (const g of r!.gref?.segs ?? []) segs.set(g.contig, g);
			anchors.push(...(r!.gref?.anchors ?? []));
			skipped = Math.max(skipped, r!.gref?.skipped ?? 0);
		}
		vcfData = {
			variants: read.flatMap((r, i) => (r!.variants ?? []).map((v) => ({ ...v, set: i, key: i ? `${i}|${v.key}` : v.key }))),
			status: 'ready',
			sample: read.find((r) => r!.sample)?.sample ?? null,
			gref: segs.size || anchors.length ? { segs: [...segs.values()], anchors, skipped } : null,
			onGraph: true,
			sets: read.map((r, i) => ({
				name: callSetRefs[i].name,
				variants: r!.variants?.length ?? 0,
				onGraph: !!r!.onGraph || (r!.variants ?? []).some((v) => v.at || v.graph),
				note: r!.note || undefined,
				error: r!.status === 'error'
			}))
		};
	}

	async function loadCalls() {
		if (isTrackDb(callsPick) || isVcf(callsPick)) return; // read per window, by loadTracks or loadVcf
		const source = sourceOf(callsPick);
		const key = !source ? '' : source.kind === 'url' ? source.url : `${source.file.name}:${source.file.size}`;
		if (key === callsKey) return;
		callsKey = key;
		callsData = null;
		callsNote = '';
		if (!source) return;
		try {
			let text: string;
			if (source.kind === 'file') text = await source.file.text();
			else {
				const res = await fetch(source.url);
				if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
				text = await res.text();
			}
			if (key !== callsKey) return;
			const parsed = parseCalls(text);
			if (parsed.length === 0) callsNote = 'No calls found: expected a VCF, or a table of calls by node and offset (.calls.tsv).';
			callsData = parsed;
		} catch (e) {
			if (key !== callsKey) return;
			callsNote = `Couldn't load the calls: ${e instanceof Error ? e.message : String(e)}`;
		}
	}

	// ---- Query state -----------------------------------------------------------
	let locusText = $state(DEFAULT_GENE);
	// Subgraph context radius in bp (GBZ-base's `--context`, default 10,000): how
	// far past the locus haplotypes are followed before they're cut off. Applied on
	// the next query, so changing it takes a Query click like the locus does.
	const DEFAULT_CONTEXT_BP = DEFAULT_CONTEXT;
	let contextBp = $state(DEFAULT_CONTEXT_BP);
	// Set to the resolved gene's symbol whenever the current results came from a
	// gene-name search (manual or an example chip) — kept alongside the
	// coordinates so a user can look back and remember what they searched for,
	// since `locusText` itself gets overwritten with the resolved coordinates.
	let queriedGene = $state<string | null>(null);

	// State
	let running = $state(false);
	let error = $state<string | null>(null);
	// Which visualization fills the main workspace, and whether the About/docs
	// overlay is open. UI-only, so plain local state. (The variant arcs, once their
	// own tab, are now an optional track inside the graph layout view.)
	let view = $state<'graph' | 'data'>('graph');
	// The query popover, opened from the header pill: reference graph, locus/gene,
	// examples, and context — everything needed to compose or change a query. The
	// graph stays visible behind a dim scrim. Closed by the pill, the scrim, Escape,
	// or running a query.
	let queryOpen = $state(false);
	// The locus field inside that popover, focused + selected when it opens.
	let queryInputEl = $state<HTMLInputElement | null>(null);
	// One-line explanation of each hosted graph, shown in that popover so the
	// choice isn't just two opaque labels.
	const GRAPH_BLURB: Record<GraphId, string> = {
		grch38: 'HPRCv2.1 Minigraph-Cactus graph with the standard human reference as backbone.',
		chm13: 'HPRCv2.1 Minigraph-Cactus graph with T2T-CHM13 as backbone.'
	};
	// The graph the widgets see. It arrives already simplified + walk-counted from
	// the wasm `query --format reduced` step (small-variant popping, unchop, and
	// per-node/edge coverage tags), so the browser never parses the full,
	// walk-dominated GFA — that server-side reduction is the whole memory win.
	//
	// `$state.raw`: the parsed GFA is large (segments, links, and walks with many
	// steps) and only ever reassigned wholesale, never mutated. Plain `$state`
	// would deep-proxy all of it, and then every read — including the deep clone
	// the layout worker needs — pays Svelte's proxy-trap cost per access, which was
	// blocking the main thread ~1s when re-laying-out the full graph. Raw keeps it
	// as plain objects: fast to read and to structured-clone across the worker.
	let gfa = $state.raw<Gfa | null>(null);
	// Simplify at a threshold other than the query's default: the same query re-run
	// with `--max-variant`, kept beside `gfa` so going back to the default is free.
	let sitesThreshold = $state(SITES_DEFAULT);
	let sitesGfa = $state.raw<Gfa | null>(null);
	let sitesLoading = $state(false);
	let rawGfa = $state<string>('');
	// Set only if the reduced GFA somehow still exceeds MAX_GFA_BYTES.
	let oversized = $state<{ bytes: number } | null>(null);
	let fetchInfo = $state<{
		requestCount: number;
		bytesFetched: number;
		dbSize: number;
		elapsedMs: number;
	} | null>(null);

	const stats = $derived(gfa ? gfaStats(gfa, graph.referenceSample) : null);

	// ---- Gene-name autocomplete for the Locus field ----------------------------
	let suggestions = $state<GeneEntry[]>([]);
	let showSuggest = $state(false);
	let activeSuggest = $state(0);
	let suggestSeq = 0;

	const looksLikeLocus = (s: string) => /:\s*[\d,]+\s*-\s*[\d,]+\s*$/.test(s);

	function onLocusInput() {
		const q = locusText.trim();
		if (q.length < 2 || looksLikeLocus(q)) {
			suggestions = [];
			showSuggest = false;
			return;
		}
		const seq = ++suggestSeq;
		searchGenes(graph.refKey, q).then((res) => {
			if (seq !== suggestSeq) return; // superseded
			suggestions = res;
			activeSuggest = 0;
			showSuggest = res.length > 0;
		});
	}

	function pickGene(gene: GeneEntry) {
		// Set the symbol, not pre-resolved coordinates, so this goes through the
		// same resolution path as typing a name and hitting Enter (run() sets
		// queriedGene there) rather than duplicating that logic here.
		locusText = gene.name;
		showSuggest = false;
		suggestions = [];
		run('gene');
	}

	function onLocusKey(e: KeyboardEvent) {
		if (showSuggest && suggestions.length > 0) {
			if (e.key === 'ArrowDown') {
				e.preventDefault();
				activeSuggest = (activeSuggest + 1) % suggestions.length;
				return;
			}
			if (e.key === 'ArrowUp') {
				e.preventDefault();
				activeSuggest = (activeSuggest - 1 + suggestions.length) % suggestions.length;
				return;
			}
			if (e.key === 'Enter') {
				e.preventDefault();
				pickGene(suggestions[activeSuggest]);
				return;
			}
			if (e.key === 'Escape') {
				showSuggest = false;
				return;
			}
		}
		if (e.key === 'Enter') run();
	}

	// ---- Shareable URL ----------------------------------------------------------
	// A link carries the query (?ref, ?locus, ?context) and every view setting
	// (layout, theme, zoom, marks, … — the full list is PARAMS in $lib/urlState),
	// so it's the thing an AI agent (or a colleague) can construct, open, and
	// reproduce. On load we adopt them; afterwards we write the current state back,
	// preferring the gene symbol over resolved coordinates so the link stays
	// legible (e.g. ?locus=SMN1, not chr5:709…).

	// View settings for the graph view, re-read from the address bar each time it
	// mounts (the Raw data tab unmounts it), so switching tabs keeps them.
	let graphView = $state<GraphViewParams>({ marks: [] });
	let pageParams = $state<PageParams>({ chrome: true });
	let urlWarnings = $state<string[]>([]);
	let viewWarnings = $state<string[]>([]);
	const warnings = $derived([...urlWarnings, ...viewWarnings]);
	// An agent reads the graph-mismatch warning too (the page shows it in the Sample box).
	$effect(() => setAgentWarnings(graphMismatch ? [...warnings, graphMismatch] : warnings));
	$effect(() =>
		setAgentSample(
			sample
				? {
						name: sample.label,
						reads: sample.reads ? sample.reads.reads.length : null,
						readsStatus: sample.readsStatus,
						coverage: sample.coverageStatus,
						graphCalls: sample.calls ? sample.calls.length : null,
						vcf: sample.vcf
							? {
									variants: sample.vcf.variants?.length ?? null,
									sample: sample.vcf.sample,
									status: sample.vcf.status,
									note: sample.vcf.note ?? '',
									// A nested gRef VCF: variants inside insertions, on `_alt` contigs.
									insideInsertions: sample.vcf.gref
										? (sample.vcf.variants ?? []).filter((v) => isAltContig(v.contig)).length
										: null,
									grefContigs: sample.vcf.gref ? sample.vcf.gref.segs.map((s) => s.contig) : null
								}
							: null,
						graphMismatch: sample.graphMismatch ?? null,
						notes: [sample.readsNote, sample.coverageNote, sample.callsNote].filter((n): n is string => !!n)
					}
				: null
		)
	);
	// simplify=off: show the unsimplified graph once the first query lands.
	let simplifyOffPending = $state(false);
	// Nothing is written back to the URL until it has been read.
	let urlRead = $state(false);

	function applyUrlParams() {
		const p = new URLSearchParams(window.location.search);
		const parsed = parseParams(p, paramPage);
		const problems = [...parsed.warnings];
		const ref = p.get('ref');
		if (ref === 'grch38' || ref === 'chm13') graphId = ref;
		else if (ref) problems.push(`Ignored ref=${ref}: expected grch38 or chm13.`);
		const ctxParam = p.get('context');
		if (ctxParam != null) {
			const ctx = Number(ctxParam.replace(/,/g, ''));
			if (Number.isFinite(ctx) && ctx >= 0) contextBp = ctx;
			else problems.push(`Ignored context=${ctxParam}: expected a non-negative number of bp.`);
		}
		if (experimental) {
			dbPick = { url: p.get('db') ?? '', file: null };
			readsPick = { url: p.get('reads') ?? '', file: null };
			callsPick = { url: p.get('calls') ?? '', file: null };
			covPick = { url: p.get('coverage') ?? '', file: null };
			datasetUrl = p.get('dataset') ?? '';
			sampleName = p.get('sample') ?? '';
			// With no sample named in the link, the page opens on the HG003 example:
			// its reads and both callers' calls, on its chr20 locus (vg call and
			// DeepVariant are chr20 only). `dataset=none` opens with no sample.
			const named = ['dataset', 'db', 'reads', 'calls', 'coverage'].some((k) => p.has(k));
			const home = LISTED_EXAMPLES.find((e) => e.id === 'hg003');
			if (datasetUrl === 'none') datasetUrl = '';
			else if (!named && home && (!ref || ref === home.graph)) {
				datasetUrl = exampleDatasetUrl(home);
				sampleName = home.sampleName;
				graphId = home.graph;
				if (!p.get('locus') && !p.get('gene') && parsed.graph.marks.length === 0) locusText = home.locus;
			}
		}
		const locus = p.get('locus') ?? p.get('gene');
		if (locus && locus.trim()) locusText = locus.trim();
		else if (parsed.graph.marks.length > 0) {
			// A mark alone is enough to know where to look: query its stretch (the
			// context margin adds the surroundings).
			const m = parsed.graph.marks[0];
			locusText = `${m.contig}:${m.start + 1}-${m.end}`;
		}
		if (typeof parsed.page.simplify === 'number') sitesThreshold = parsed.page.simplify;
		simplifyOffPending = parsed.page.simplify === 'off';
		if (parsed.page.view) view = parsed.page.view;
		graphView = parsed.graph;
		pageParams = parsed.page;
		urlWarnings = problems;
		urlRead = true;
	}

	function replaceUrl(p: URLSearchParams) {
		// replaceState (not a navigation) so this never reloads or adds history
		// entries — it just keeps the address bar reproducible.
		window.history.replaceState(window.history.state, '', `${window.location.pathname}?${formatQuery(p)}`);
	}

	function syncUrlParams() {
		const p = new URLSearchParams(window.location.search);
		p.set('ref', graphId);
		p.set('locus', queriedGene ?? locusText);
		p.delete('gene');
		if (contextBp !== DEFAULT_CONTEXT_BP) p.set('context', String(contextBp));
		else p.delete('context');
		// Only URLs go in the link; a local file can't be reopened from one. A
		// dataset manifest stands for the files it lists.
		const viaDataset = !!datasetUrl.trim();
		if (viaDataset) p.set('dataset', datasetUrl.trim());
		// No sample at all: say so, or the page would open on the HG003 example again.
		else if (experimental && ![dbPick, readsPick, callsPick, covPick].some((q) => q.file || q.url.trim())) p.set('dataset', 'none');
		else p.delete('dataset');
		for (const [name, pick] of [
			['db', dbPick],
			['reads', readsPick],
			['calls', callsPick],
			['coverage', covPick]
		] as const) {
			if (!viaDataset && !pick.file && pick.url.trim()) p.set(name, pick.url.trim());
			else p.delete(name);
		}
		if (sampleName.trim() && (sourceOf(readsPick) || sourceOf(callsPick) || sourceOf(covPick)))
			p.set('sample', sampleName.trim());
		else p.delete('sample');
		replaceUrl(p);
	}

	// Graph-view settings arrive on every change (a pan reports a new range per
	// frame), so they're batched: browsers throttle replaceState, and Safari throws
	// past ~100 calls in 30 s.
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

	// Page-owned settings: the open tab and the Simplify threshold.
	$effect(() => {
		const patch: ParamPatch = {
			view: view === 'graph' ? null : view,
			simplify: showUnsimplified ? 'off' : sitesThreshold === SITES_DEFAULT ? null : String(sitesThreshold)
		};
		// Not before the URL is read, nor over a simplify=off that hasn't applied yet.
		if (!urlRead || simplifyOffPending) return;
		untrack(() => onGraphParams(patch));
	});

	function showGraphTab() {
		if (view === 'graph') return;
		graphView = parseParams(new URLSearchParams(window.location.search), paramPage).graph;
		view = 'graph';
	}

	// The render's progress for agents (see $lib/agentStatus). The query stages are
	// set by run(); once a graph is up, the graph view reports layout → done.
	function onRenderState(stage: 'querying' | 'layout' | 'drawing' | 'done', info: { layoutMs: number }) {
		if (running || error || simplifyOffPending) return;
		setAgentStatus(stage, { layoutMs: info.layoutMs });
	}
	// The Raw data tab has no layout: it's done as soon as the graph is parsed.
	$effect(() => {
		if (view === 'data' && gfa && !running && !error) untrack(() => setAgentStatus('done'));
	});

	$effect(() => {
		if (!simplifyOffPending || !gfa || running) return;
		untrack(async () => {
			if (canShowUnsimplified) await toggleUnsimplified();
			else
				urlWarnings = [
					...urlWarnings,
					unsimplifiedNodes > 0
						? `simplify=off: the unsimplified graph (${unsimplifiedNodes.toLocaleString()} nodes) is too large to lay out here.`
						: 'simplify=off: this graph has no unsimplified form to show.'
				];
			simplifyOffPending = false;
		});
	});

	/** This view on the other route: the link carries the locus and view settings
	 * (read when clicked, since the address bar is rewritten as the view changes). */
	function otherPageHref(): string {
		const p = new URLSearchParams(window.location.search);
		if (experimental) for (const k of SAMPLE_PARAMS) p.delete(k);
		const q = formatQuery(p);
		return `${base}/${experimental ? '' : 'experimental'}${q ? `?${q}` : ''}`;
	}
	const setHref = (e: Event) => ((e.currentTarget as HTMLAnchorElement).href = otherPageHref());

	onMount(() => {
		if (!experimental) {
			const p = new URLSearchParams(window.location.search);
			if (SAMPLE_PARAMS.some((k) => p.has(k))) {
				window.location.replace(`${base}/experimental${window.location.search}`);
				return;
			}
		}
		initAgentStatus(pageTitle(experimental ? 'Graphoscope experimental' : 'Graphoscope'));
		initAnalytics();
		client = new GbzClient();
		applyUrlParams();
		run();
		return () => client?.terminate();
	});

	// Focus + select the locus field whenever the query popover opens, so the user
	// can immediately overtype what they're replacing.
	$effect(() => {
		if (queryOpen && queryInputEl) {
			queryInputEl.focus();
			queryInputEl.select();
		}
	});

	async function run(sourceKind: 'coords' | 'gene' | 'example' = 'coords', keepMenu = false) {
		error = null;
		oversized = null;
		queriedGene = null;
		showSuggest = false;
		// The menu closes on a query, except one it started itself by changing an
		// input (another graph): what the other inputs now offer is worth seeing.
		if (!keepMenu) queryOpen = false;
		await ensureDataset();
		const qsource: QuerySource = graphSource();
		let locus;
		const raw = locusText.trim();
		try {
			// If it isn't a coordinate string, try to resolve it as a gene name.
			if (!looksLikeLocus(raw)) {
				const gene = await resolveGene(graph.refKey, raw);
				if (gene) {
					locusText = geneToLocus(gene);
					queriedGene = gene.name;
					sourceKind = 'gene';
				}
			}
			locus = parseLocus(locusText, graph.referenceSample);
			locus.sample = graph.referenceSample;
			locus.context = contextBp;
			// The wasm query (crates/reduce) simplifies and walk-counts before it
			// ever returns, so the browser receives a graph sized by topology, not by
			// haplotype count. This is what keeps a large/repetitive locus from
			// blowing up the tab. The query runs at the reducer's default threshold;
			// Simplify's "variants under" control re-runs it at another one
			// (setSitesThreshold). Anyone who wants the uncollapsed graph can
			// download it instead (downloadRaw below).
		} catch (e) {
			// parseLocus's own message already gives a coordinate example; just add
			// the gene-symbol option rather than repeating the same example twice.
			error = e instanceof Error ? `${e.message.replace(/\.\s*$/, '')}, or give a gene symbol (e.g. HLA-A).` : String(e);
			setAgentStatus('error', { error });
			return;
		}
		const queryInfo = {
			graph: graph.id,
			referenceSample: graph.referenceSample,
			input: raw,
			gene: queriedGene,
			contig: locus.contig,
			start: locus.start,
			end: locus.end,
			context: contextBp
		};
		setAgentStatus('querying', { query: queryInfo, complexity: null, layoutMs: null });
		running = true;
		try {
			const result = await client!.query(qsource, locus);
			if (!result.ok) {
				error = `${result.error}\n${result.stderr ?? ''}`.trim();
				setAgentStatus('error', { error });
				return;
			}
			const gfaText = result.gfa ?? '';
			fetchInfo = result.stats ?? null;
			clearFetch();
			noteFetch('graph', result.stats);

			if (gfaText.length > MAX_GFA_BYTES) {
				// The walks are aggregated away before this point, so the reduced
				// graph is mostly segment sequence and grows with the window's width.
				// In practice this trips on windows of roughly 10 Mb and up, not on
				// complex loci (see MAX_GFA_BYTES). Refuse rather than try to render.
				oversized = { bytes: gfaText.length };
				gfa = null;
				rawGfa = '';
				setAgentStatus('error', {
					error: `The reduced graph is ${gfaText.length} bytes, over the ${MAX_GFA_BYTES}-byte ceiling: the window is too wide.`
				});
				trackEvent('query', {
					graph: graph.id,
					contig: locus.contig,
					start: locus.start,
					end: locus.end,
					span: locus.end - locus.start,
					input: sourceKind,
					oversized: true
				});
				return;
			}

			rawGfa = gfaText;
			gfa = parseGfa(gfaText);
			// The sample's tracks follow the graph, which draws meanwhile.
			queriedLocus = locus;
			askedRange = { start: locus.start, end: locus.end };
			void loadTracks(locus);
			void loadReads(locus);
			void loadCalls();
			void loadVcf(locus);
			setAgentStatus('layout', { complexity: { ...graphComplexity(gfa, graph.referenceSample) } });
			trackEvent('query', {
				graph: graph.id,
				contig: locus.contig,
				start: locus.start,
				end: locus.end,
				span: locus.end - locus.start,
				input: sourceKind,
				oversized: false
			});
		} catch (e) {
			error = e instanceof Error ? e.message : String(e);
			setAgentStatus('error', { error });
		} finally {
			running = false;
			// Reflect the query in the address bar so the link reproduces it. Runs
			// on success and failure alike — a link to a bad locus is still worth
			// being able to share.
			syncUrlParams();
		}
	}


	function selectGraph(id: GraphId) {
		if (id === graphId) return;
		// A dataset names its own graph: an example or files loaded for the other
		// graph would be queried at this one's coordinates.
		if (experimental) clearSample();
		graphId = id;
		locusText = DEFAULT_GENE;
		suggestions = [];
		showSuggest = false;
		trackEvent('select_graph', { graph: id });
		run('coords', queryOpen);
	}

	function runExampleGene(gene: string) {
		locusText = gene;
		run('example');
	}

	// Widen the context and re-query the current locus. Offered from the off-locus
	// exit inspector in the graph, where "there's more past the edge" is the whole
	// point; doubling is a meaningful jump without a fiddly guess (100 → 200 → 400).
	function requestMoreContext() {
		contextBp = contextBp > 0 ? contextBp * 2 : 200;
		trackEvent('widget_interact', { widget: 'graph_layout', action: 'increase_context' });
		run();
	}

	// ---- Break-glass: view the unsimplified graph -------------------------------
	// Simplification is what makes a locus renderable, but sometimes you want to
	// see the whole thing — the workaround was downloading the GFA and opening it
	// in Bandage. This loads it into the layout instead.
	//
	// Guarded rather than offered unconditionally: the unsimplified graph is what
	// the reduce exists to avoid, so it has to be a deliberate choice, and a big one
	// is slow to lay out and heavy to hold. The ceiling (and its much lower mobile
	// value, where holding every walk can crash the tab) lives in the shared `limits`
	// module. `walkLoadTier === 'risky'` folds in both the node cap and the memory
	// cap; on a memory-constrained device that means we don't offer it at all.
	// Raw for the same reason as `gfa` above: large, reassigned wholesale, and deep
	// cloned to the layout worker — proxying it would tax every read.
	let unsimplified = $state.raw<Gfa | null>(null);
	let loadingUnsimplified = $state(false);
	let showUnsimplified = $state(false);
	/** Nodes the unsimplified graph would have, known from the reduced X line. */
	const unsimplifiedNodes = $derived(gfa?.reduced?.segmentsBefore ?? 0);
	const unsimplifiedTier = $derived(limits.walkLoadTier(gfa?.reduced));
	// Refuse to draw the full graph when it has too many nodes to lay out, or too
	// many walk records to hold (an OOM risk); the message names which.
	const canShowUnsimplified = $derived(
		unsimplifiedNodes > 0 && unsimplifiedNodes <= limits.maxUnsimplifiedNodes && unsimplifiedTier !== 'risky'
	);
	// Risky *and* memory-constrained: parsing every walk would likely crash the tab,
	// so the Raw-data Walks tab shows an info note instead of a load button (same
	// call the Haplotypes box makes).
	const unsimplifiedBlocked = $derived(
		unsimplifiedNodes > 0 && unsimplifiedTier === 'risky' && limits.lowMemory
	);
	// Loading the walks (haplotypes, disco-walks, walk hover, the Raw-data Walks tab)
	// parses the full graph but draws only the simplified one, so only the memory
	// risk blocks it, not the node count.
	const walksAvailable = $derived(unsimplifiedNodes > 0 && !unsimplifiedBlocked);
	/** What the layout is actually drawing. */
	const displayGfa = $derived(
		showUnsimplified && unsimplified ? unsimplified : sitesThreshold !== SITES_DEFAULT && sitesGfa ? sitesGfa : gfa
	);

	// Re-runs the query at another Simplify threshold. Only the newest request may
	// write its result, so changing the threshold twice quickly can't land the
	// older one last.
	let sitesRequest = 0;
	async function setSitesThreshold(t: number) {
		sitesThreshold = t;
		const id = ++sitesRequest;
		if (t === SITES_DEFAULT || !client) {
			sitesGfa = null;
			sitesLoading = false;
			return;
		}
		sitesLoading = true;
		try {
			const locus = parseLocus(locusText, graph.referenceSample);
			locus.sample = graph.referenceSample;
			locus.context = contextBp;
			locus.maxVariant = t;
			const result = await client.query(graphSource(), locus);
			if (id !== sitesRequest) return;
			if (!result.ok) {
				error = `${result.error}\n${result.stderr ?? ''}`.trim();
				return;
			}
			sitesGfa = parseGfa(result.gfa ?? '');
		} catch (e) {
			if (id === sitesRequest) error = e instanceof Error ? e.message : String(e);
		} finally {
			if (id === sitesRequest) sitesLoading = false;
		}
	}

	// One in-browser cache of the full (unsimplified) subgraph for the current
	// locus, shared by everything that needs it — the "show all nodes" toggle,
	// disco-walks, and the raw download — so the range round-trips (and the
	// tens-of-MB response they pull) happen at most once, whichever feature asks
	// first. Two layers, because the consumers want different forms of it:
	//   • `unsimplifiedGfaText` — the raw GFA text, what the download writes to a file.
	//   • `unsimplified`        — that text parsed into a `Gfa`, what the layout draws.
	// Both are cleared together when a new query invalidates the locus (below).
	let unsimplifiedGfaText = $state<string | null>(null);
	// Dedupes concurrent fetches (e.g. clicking disco-walks while a download is
	// already in flight) onto a single request instead of firing the range
	// fetches twice. Not reactive — purely a concurrency guard.
	let unsimplifiedFetch: Promise<string | null> | null = null;

	// Fetch the unsimplified subgraph's GFA text once and cache it. Returns the
	// cached text on any later call for the same locus.
	async function fetchUnsimplifiedGfa(): Promise<string | null> {
		if (unsimplifiedGfaText !== null) return unsimplifiedGfaText;
		if (unsimplifiedFetch) return unsimplifiedFetch;
		if (!client) return null;
		unsimplifiedFetch = (async () => {
			try {
				const locus = parseLocus(locusText, graph.referenceSample);
				locus.sample = graph.referenceSample;
				locus.context = contextBp;
				locus.raw = true;
				const result = await client!.query(graphSource(), locus);
				if (!result.ok) {
					error = `${result.error}\n${result.stderr ?? ''}`.trim();
					return null;
				}
				unsimplifiedGfaText = result.gfa ?? '';
				return unsimplifiedGfaText;
			} catch (e) {
				error = e instanceof Error ? e.message : String(e);
				return null;
			} finally {
				unsimplifiedFetch = null;
			}
		})();
		return unsimplifiedFetch;
	}

	// Load + parse the unsimplified subgraph (every haplotype walk) and switch the
	// layout to it. Shared by the "show all nodes" toggle and disco-walks, which
	// both need the full graph; the fetch itself goes through the shared cache
	// above, so a prior download (or vice-versa) means no second round-trip.
	// `showUnsimplified` is flipped together with the parsed graph (not by the
	// caller after the await) so there's never a frame where loading has finished
	// but the layout is still the reduced graph — disco's pending-start effect keys
	// off exactly that transition and would otherwise be dropped in the gap.
	// Returns whether the full graph is now showing.
	// Fetch + parse the full graph into `unsimplified` without switching the view to
	// it. Used both by the "show all nodes" toggle (which then shows it) and by
	// disco-walks (which hands it off for background layout, showing it only once
	// laid out).
	// A second caller while a load is in flight (Off clicked during a background
	// load for the MSA or walk list, or a simplify=off link) waits on that load
	// rather than getting null and silently doing nothing.
	let parsingUnsimplified: Promise<Gfa | null> | null = null;
	function ensureUnsimplifiedParsed(): Promise<Gfa | null> {
		if (unsimplified) return Promise.resolve(unsimplified);
		if (parsingUnsimplified) return parsingUnsimplified;
		loadingUnsimplified = true;
		parsingUnsimplified = (async () => {
			try {
				const text = await fetchUnsimplifiedGfa();
				if (text === null) return null;
				unsimplified = parseGfa(text);
				return unsimplified;
			} finally {
				loadingUnsimplified = false;
				parsingUnsimplified = null;
			}
		})();
		return parsingUnsimplified;
	}

	async function toggleUnsimplified() {
		if (showUnsimplified) {
			showUnsimplified = false;
			return;
		}
		if (!unsimplified) {
			trackEvent('widget_interact', { widget: 'graph_layout', action: 'view_unsimplified' });
		}
		if (await ensureUnsimplifiedParsed()) showUnsimplified = true;
	}

	// disco-walks asked for the full-walk graph. Load it, then hand it to the layout
	// view as `discoPrewarmGfa` to lay out *in the background* — the reduced graph
	// stays on screen and interactive meanwhile — disco animates over the displayed
	// (simplified) graph, mapping the loaded walks onto it, so no swap is needed.
	async function requestDiscoGraph() {
		await ensureUnsimplifiedParsed(); // populates `unsimplified` (passed as discoWalksGfa)
	}

	// A new query invalidates every cached form of the previous locus's full graph.
	$effect(() => {
		gfa;
		unsimplifiedGfaText = null;
		unsimplified = null;
		parsingUnsimplified = null;
		showUnsimplified = false;
		untrack(() => {
			sitesGfa = null;
			// Only for a real graph: this also runs once at mount, before the first query
			// has resolved a gene symbol to coordinates, and re-querying then fails to
			// parse the symbol (a simplify= link would leave that error up).
			if (gfa && sitesThreshold !== SITES_DEFAULT) setSitesThreshold(sitesThreshold);
		});
	});

	// Hands the user the unsimplified subgraph — every haplotype walk — as a file.
	// Fetches through the shared cache, so if the full graph was already pulled for
	// the layout (show-all-nodes / disco-walks) this reuses it with no round-trip;
	// and if the download comes first, it seeds the cache for those in turn. On a
	// repetitive locus this is the tens-of-megabytes response the reduced pipeline
	// avoids parsing — held once here, and dropped as soon as the locus changes.
	let downloadingRaw = $state(false);
	async function downloadRaw() {
		if (downloadingRaw) return;
		downloadingRaw = true;
		try {
			const text = await fetchUnsimplifiedGfa();
			if (text === null) return;
			trackEvent('widget_interact', { widget: 'raw_data', action: 'download_unsimplified_gfa' });
			const locus = parseLocus(locusText, graph.referenceSample);
			const blob = new Blob([text], { type: 'text/plain' });
			const url = URL.createObjectURL(blob);
			const a = document.createElement('a');
			a.href = url;
			a.download = `${locus.contig}_${locus.start + 1}-${locus.end}.unsimplified.gfa`;
			a.click();
			URL.revokeObjectURL(url);
		} catch (e) {
			error = e instanceof Error ? e.message : String(e);
		} finally {
			downloadingRaw = false;
		}
	}

	function fmtBytes(n: number): string {
		if (n < 1024) return `${n} B`;
		if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KiB`;
		if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MiB`;
		return `${(n / 1024 / 1024 / 1024).toFixed(2)} GiB`;
	}
</script>

<svelte:window
	onkeydown={(e) => {
		if (e.key === 'Escape') queryOpen = false;
	}}
/>

<div
	class="app"
	class:fixed-size={!!pageParams.size}
	style={pageParams.size ? `width:${pageParams.size.width}px;height:${pageParams.size.height}px` : undefined}
>
	{#if pageParams.chrome}
	<AppBar
		tagline={experimental ? 'Reads and variant calls over HPRC graphs' : 'HPRC pangenome graphs, queried by locus'}
	>
		{#snippet links()}
			{#if experimental}
				<a class="beta-badge" href="{base}/experimental/guide" title="Reads and variant calls are in beta: what is supported">Beta</a>
			{/if}
		{/snippet}
		{#snippet children()}
		<div class="querypill-wrap">
			<button
				class="querypill"
				class:open={queryOpen}
				onclick={() => (queryOpen = !queryOpen)}
				title="Change the query: reference graph, locus/gene, and context"
			>
				<span class="qp-ref">{graph.referenceSample}</span>
				<span class="qp-slash">/</span>
				<span class="qp-main">{queriedGene ?? locusText}</span>
				{#if queriedGene}<span class="qp-coord">{locusText}</span>{/if}
				<span class="qp-caret" aria-hidden="true">▾</span>
			</button>

			{#if queryOpen}
				<div class="query-pop" role="dialog" aria-label="Query">
					{#if !experimental}
					<div class="qp-block">
						<span class="qp-head">Reference graph</span>
						<div class="qp-graphs" role="group" aria-label="Choose pangenome graph">
							{#each GRAPHS as g (g.id)}
								<button
									class="qp-graph"
									class:active={g.id === graphId}
									onclick={() => selectGraph(g.id)}
									disabled={running}
								>
									<b>{g.label}</b>
									<span class="qp-desc">{GRAPH_BLURB[g.id]}</span>
								</button>
							{/each}
						</div>
					</div>
					{:else}
						{@render sampleFlow()}
					{/if}

					<div class="qp-block">
						<span class="qp-head">Locus or gene</span>
						<div class="qp-locus-row">
							<div class="locus-input">
								<input
									bind:this={queryInputEl}
									type="text"
									bind:value={locusText}
									oninput={onLocusInput}
									onkeydown={onLocusKey}
									onblur={() => setTimeout(() => (showSuggest = false), 120)}
									onfocus={onLocusInput}
									placeholder="chr6:31972046-32055647 or HLA-A"
									autocomplete="off"
								/>
								{#if showSuggest && suggestions.length > 0}
									<ul class="suggest" role="listbox">
										{#each suggestions as s, i (s.name)}
											<!-- svelte-ignore a11y_click_events_have_key_events a11y_no_noninteractive_element_interactions -->
											<li
												role="option"
												aria-selected={i === activeSuggest}
												class:active={i === activeSuggest}
												onmousedown={(e) => {
													e.preventDefault();
													pickGene(s);
												}}
											>
												<b>{s.name}</b>
												<span class="scoord"
													>{s.contig}:{(s.start + 1).toLocaleString()}-{s.end.toLocaleString()}</span
												>
											</li>
										{/each}
									</ul>
								{/if}
							</div>
							<button class="go" onclick={() => run()} disabled={running}>
								{running ? 'Querying…' : 'Query'}
							</button>
						</div>
						<div class="qp-examples">
							{#if activeExample?.scope}
								<span class="ex-lbl">This example has {activeExample.scope}; the reads cover the whole genome.</span>
							{:else}
								<span class="ex-lbl">e.g.</span>
								{#each EXAMPLE_GENES as gene (gene)}
									<button class="chip" onclick={() => runExampleGene(gene)} disabled={running}>
										{gene}
									</button>
								{/each}
							{/if}
						</div>
					</div>

					<div class="qp-block">
						<button class="qp-disclose" aria-expanded={contextShown} onclick={() => (contextShown = !contextShown)}>
							<span class="qp-caret">{contextShown ? '▾' : '▸'}</span>
							<span class="qp-head"
								>Context <span class="qp-unit">{contextBp.toLocaleString()} bp{contextShown ? '' : ' · optional'}</span></span
							>
						</button>
						{#if contextShown}
						<div class="qp-ctx-row">
							<input
								class="qp-ctx-input"
								type="number"
								min="0"
								step="50"
								bind:value={contextBp}
								onkeydown={(e) => e.key === 'Enter' && run()}
							/>
							<span class="qp-ctx-help"
								>bp past the locus each haplotype is followed before it is cut off</span
							>
						</div>
						{/if}
					</div>

					<div class="qp-foot">
						<span>Have your own graph, not an HPRC locus?</span>
						<a href="{base}/gfa" data-sveltekit-reload>Open the GFA viewer →</a>
					</div>
					<div class="qp-foot qp-foot-next">
						{#if experimental}
							<span>Just the graph, no reads?</span>
							<a href="{base}/" data-sveltekit-reload onclick={setHref} onauxclick={setHref}>Back to Graphoscope →</a>
						{:else}
							<span>Want to show reads and variant calls?</span>
							<a href="{base}/experimental" data-sveltekit-reload onclick={setHref} onauxclick={setHref}
								>Open Graphoscope experimental →</a
							>
						{/if}
					</div>
				</div>
			{/if}
		</div>
		{/snippet}
	</AppBar>
	{#if experimental}
		<div class="beta-strip" role="note">
			<b>Beta</b>
			<span
				>Reads and variant calls over the graph are in active development: variant calling within a pangenome
				graph is new, and its file formats and standards are still shifting.</span
			>
			<a href="{base}/experimental/examples">Example datasets →</a>
			<a href="{base}/experimental/guide">Supported formats and the software we use →</a>
		</div>
	{/if}
	{/if}

{#snippet sampleFlow()}
	<div class="qp-block">
		<span class="qp-head"
			>Example data <span class="qp-unit">{flowAll ? 'two callers on the same reads, side by side' : 'pick a set of variant calls'}</span></span
		>
		<div class="flow" role="group" aria-label="Example data: graph, reads, then the variant call sets">
			<div class="flow-col">
				<div class="flow-box">
					<span class="flow-step">Graph</span>
					<b>HPRC v2.1</b>
					<span class="flow-sub">{graph.label}</span>
				</div>
				<button class="flow-own" aria-expanded={ownOpen === 'graph'} onclick={() => (ownOpen = ownOpen === 'graph' ? null : 'graph')}
					>{ownOpen === 'graph' ? '▾' : '▸'} another graph</button
				>
			</div>
			<span class="flow-arrow" aria-hidden="true">→</span>
			<div class="flow-col">
				<div class="flow-box" class:flow-none={!flowExamples.length}>
					<span class="flow-step">Reads</span>
					{#if flowExamples.length}
						<b>{flowExamples[0].sampleName}</b>
						<span class="flow-sub">{flowExamples[0].sample.replace(/^[^,]*,\s*/, '')}, whole genome</span>
					{:else}
						<b>No example</b>
						<span class="flow-sub">bring your own</span>
					{/if}
				</div>
				{#if flowExamples.length}
					<a class="flow-own" href="{base}/experimental/hg003#pipeline" target="_blank" rel="noopener">How we aligned HG003 →</a>
				{/if}
				<button class="flow-own" aria-expanded={ownOpen === 'reads'} onclick={() => (ownOpen = ownOpen === 'reads' ? null : 'reads')}
					>{ownOpen === 'reads' ? '▾' : '▸'} your own reads</button
				>
			</div>
			{#if flowExamples.length}
				<svg class="flow-fork" viewBox="0 0 24 100" preserveAspectRatio="none" aria-hidden="true">
					{#if flowAll && (flowAll.callers?.length ?? 0) >= 3}
						<path d="M0 50 H6 C16 50 10 17 24 17" />
						<path d="M0 50 H24" />
						<path d="M0 50 H6 C16 50 10 83 24 83" />
					{:else}
						<path d="M0 50 H6 C16 50 10 24 24 24" />
						<path d="M0 50 H6 C16 50 10 76 24 76" />
					{/if}
				</svg>
			{:else}
				<span class="flow-arrow" aria-hidden="true">→</span>
			{/if}
			<div class="flow-col flow-calls">
				<div class="flow-pair">
					{#if flowAll}
						{#each flowAll.callers ?? [] as c, i (c.name)}
							{@const loaded = activeExample?.id === flowAll.id}
							{@const on = loaded && !hiddenSets.has(i)}
							<button
								class="flow-box flow-pick flow-set"
								class:on
								aria-pressed={on}
								title={loaded ? (on ? 'Shown. Click to hide this caller’s calls.' : 'Hidden. Click to show this caller’s calls.') : 'Click to load both call sets with the reads.'}
								onclick={() => toggleCaller(flowAll, i)}
								disabled={running}
							>
								<span class="flow-step"><span class="flow-check" aria-hidden="true">{on ? '✓' : ''}</span>Variant calls</span>
								<b>{c.name}</b>
								<span class="flow-sub">{c.scope}</span>
							</button>
						{/each}
					{:else}
						{#each flowExamples as ex (ex.id)}
							<button
								class="flow-box flow-pick"
								class:on={activeExample?.id === ex.id}
								aria-pressed={activeExample?.id === ex.id}
								onclick={() => loadExample(ex)}
								disabled={running}
							>
								<span class="flow-step">Variant calls</span>
								<b>{ex.caller.name}</b>
								<span class="flow-sub">{ex.scope ?? 'whole genome'}</span>
							</button>
						{:else}
							<div class="flow-box flow-none">
								<span class="flow-step">Variant calls</span>
								<b>No example</b>
								<span class="flow-sub">bring your own</span>
							</div>
						{/each}
					{/if}
				</div>
				{#if flowExamples.length}
					<a class="flow-own" href="{base}/experimental/hg003#vgcall" target="_blank" rel="noopener">How we made these call sets →</a>
				{/if}
				<button class="flow-own" aria-expanded={ownOpen === 'calls'} onclick={() => (ownOpen = ownOpen === 'calls' ? null : 'calls')}
					>{ownOpen === 'calls' ? '▾' : '▸'} your own calls</button
				>
			</div>
		</div>

		{#if ownData}
			<span class="qp-own-note"
				>Your own files are loaded, in place of the example data.
				<button class="qp-more" onclick={() => (clearSample(), run())}>Clear them</button></span
			>
		{/if}

		{#if ownOpen === 'graph'}
			<div class="qp-own">
				<span class="qp-own-head">Another graph</span>
				<div class="qp-examples">
					{#each GRAPHS as g (g.id)}
						<button class="chip" class:chip-on={g.id === graphId && !sourceOf(dbPick)} onclick={() => selectGraph(g.id)} disabled={running}
							>HPRC v2.1, {g.label}</button
						>
					{/each}
				</div>
				{@render fileRow({ pick: dbPick, set: (p: Pick) => setPick('db', p), label: 'Graph', hint: 'or the .gbz.db your reads were aligned to', accept: '.db' })}
				<span class="qp-ctx-help"
					>The example data is on the GRCh38-based graph only. Reads must be aligned to the graph you query;
					Graphoscope warns when they are not.
					<a class="qp-doc" href="{base}/experimental/guide#match" target="_blank" rel="noopener">Which graph to use →</a></span
				>
			</div>
		{:else if ownOpen === 'reads'}
			<div class="qp-own">
				<span class="qp-own-head">Your own reads</span>
				{@render fileRow({ pick: readsPick, set: (p: Pick) => setPick('reads', p), label: 'Reads', hint: 'GAF-base .gaf.db: the pileup', accept: '.db' })}
				{@render fileRow({ pick: covPick, set: (p: Pick) => setPick('cov', p), label: 'Coverage', hint: '.cov.db: depth at any zoom', accept: '.db' })}
				<div class="qp-sample-row">
					<span class="qp-sample-label">Name</span>
					<input type="text" placeholder="the sample's name, such as HG002" bind:value={sampleName} autocomplete="off" />
				</div>
				<div class="qp-sample-row">
					<span class="qp-sample-label">Dataset</span>
					<input
						type="text"
						placeholder="or one dataset.json URL that names every file"
						bind:value={datasetUrl}
						onkeydown={(e) => e.key === 'Enter' && run()}
						autocomplete="off"
						spellcheck="false"
					/>
				</div>
				{#if datasetNote}<span class="qp-ctx-help">{datasetNote}</span>{/if}
				<span class="qp-ctx-help"
					>Files are read a window at a time, local ones in place and never uploaded. Applied on Query.
					<a class="qp-doc" href="{base}/experimental/guide#files" target="_blank" rel="noopener">How to make these files →</a></span
				>
			</div>
		{:else if ownOpen === 'calls'}
			<div class="qp-own">
				<span class="qp-own-head">Your own calls</span>
				{@render fileRow({ pick: callsPick, set: (p: Pick) => setPick('calls', p), label: 'Calls', hint: 'VCF (.vcf.gz with .tbi beside it)', accept: '.vcf,.gz,.bgz,.tbi,.csi,.db,.tsv,.txt', multiple: true })}
				<span class="qp-ctx-help"
					>A VCF on gRef coordinates is drawn on the graph itself, inside insertions too; any other VCF along the
					reference. Applied on Query.
					<a class="qp-doc" href="{base}/experimental/hg003#gref" target="_blank" rel="noopener">What gRef coordinates are →</a>
					<a class="qp-doc" href="{base}/experimental/guide#formats" target="_blank" rel="noopener">Supported formats →</a></span
				>
			</div>
		{/if}

		{#if activeExample?.loci.length}
			<div class="flow-loci">
				<span class="ex-lbl">Places to look in {activeExample.sampleName}{activeExample.callers ? '' : ` with ${activeExample.caller.name}`}:</span>
				<div class="qp-examples">
					{#each activeExample.loci as l (l.label)}
						<button class="chip" title={l.note} onclick={() => runExampleGene(l.locus)} disabled={running}>
							{l.label}
						</button>
					{/each}
				</div>
				<span class="qp-ctx-help"
					><a class="qp-doc" href="{base}/experimental/examples#{activeExample.id}" target="_blank" rel="noopener">What each one shows →</a>
					{#if activeExample.about}<a class="qp-doc" href="{base}{activeExample.about}" target="_blank" rel="noopener"
							>How this data was made →</a
						>{/if}</span
				>
			</div>
		{:else if flowExamples.length && !ownData}
			<span class="qp-ctx-help">{flowAll ? 'Click a call set to load both with the reads and see places worth a look.' : 'Pick a call set to load it with the reads and see places worth a look.'}</span>
		{/if}
	</div>
{/snippet}

{#snippet fileRow(row: { pick: Pick; set: (p: Pick) => void; label: string; hint: string; accept: string; multiple?: boolean })}
	<div class="qp-sample-row">
		<span class="qp-sample-label">{row.label}</span>
		{#if row.pick.file}
			<span class="qp-sample-file" title={row.pick.file.name}
				>{row.pick.file.name}{row.pick.index ? ` + ${row.pick.index.name.split('.').pop()}` : ''}</span
			>
			<button class="chip" onclick={() => row.set({ url: '', file: null })}>clear</button>
		{:else}
			<input
				type="text"
				placeholder={row.hint}
				value={row.pick.url}
				oninput={(e) => row.set({ url: e.currentTarget.value, file: null })}
				onkeydown={(e) => e.key === 'Enter' && run()}
				autocomplete="off"
				spellcheck="false"
			/>
			<label class="chip qp-file">
				file…
				<input
					type="file"
					accept={row.accept}
					multiple={row.multiple}
					onchange={(e) => {
						// A VCF can come with its index, picked together.
						const files = [...(e.currentTarget.files ?? [])];
						const isIndex = (x: File) => /\.(tbi|csi)$/i.test(x.name);
						const f = files.find((x) => !isIndex(x));
						if (f) row.set({ url: '', file: f, index: files.find(isIndex) ?? null });
					}}
				/>
			</label>
		{/if}
	</div>
{/snippet}

	{#if queryOpen}
		<!-- svelte-ignore a11y_click_events_have_key_events a11y_no_static_element_interactions -->
		<div class="query-scrim" role="presentation" onclick={() => (queryOpen = false)}></div>
	{/if}

	{#if error}
		<div class="error-banner"><pre>{error}</pre></div>
	{/if}
	<ParamWarnings {warnings} />

	<div class="workspace">
		{#if stats && gfa}
			<section class="mainview">

				<div class="tabbody" class:pad={view !== 'graph'}>
					{#if view === 'graph' && displayGfa}
						<GraphLayoutView
							gfa={displayGfa}
							referenceSample={graph.referenceSample}
							refKey={graph.refKey}
							discoAvailable={walksAvailable}
							discoLoading={loadingUnsimplified}
							onRequestDiscoGraph={requestDiscoGraph}
							discoWalksGfa={unsimplified}
							{sitesThreshold}
							{sitesLoading}
							onSitesThreshold={setSitesThreshold}
							showingAllNodes={showUnsimplified}
							allNodesCount={unsimplifiedNodes}
							allNodesTooMany={unsimplifiedNodes > 0 && !canShowUnsimplified}
							onToggleSimplify={toggleUnsimplified}
							onRequestMoreContext={requestMoreContext}
							context={contextBp}
							locusLabel={queriedGene ?? locusText}
							showHaplotypes={true}
							windowedSubgraph={true}
							{fetchInfo}
							querying={running || simplifyOffPending}
							bare={!pageParams.chrome}
							initialView={graphView}
							bind:hiddenSets
							{sample}
							onAddSample={experimental
								? () => {
										ownOpen = 'reads';
										queryOpen = true;
									}
								: undefined}
							samplePageHref={experimental ? undefined : otherPageHref}
							onPileupReads={loadPileupReads}
							askedRange={askedRange}
							onParams={onGraphParams}
							{onRenderState}
							onWarnings={(w) => (viewWarnings = w)}
							onShowRawData={() => (view = 'data')}
						/>
					{:else if view === 'data'}
						<button class="back-to-graph" onclick={showGraphTab}>← Back to the graph</button>
						<RawDataView
							{gfa}
							rawText={rawGfa}
							{downloadRaw}
							{downloadingRaw}
							allWalksGfa={unsimplified}
							loadingAllWalks={loadingUnsimplified}
							canLoadAllWalks={walksAvailable}
							allWalksBlocked={unsimplifiedBlocked}
							onLoadAllWalks={ensureUnsimplifiedParsed}
						/>
					{/if}
				</div>
			</section>
		{:else}
			<!-- Before the first graph exists, still show the whole shell (tabs, options
			     panel with the live report, canvas frame) rather than a bare message. -->
			<section class="mainview">
				<div class="tabbody">
					<div class="shell">
						<aside class="shell-side">
							<QueryReport locusLabel={queriedGene ?? locusText} querying={running} />
						</aside>
						<div class="shell-stage">
							{#if running}
								<div class="ph-inner light">
									<span class="ph-spinner"></span> Querying <code>{locusText}</code>…
								</div>
							{:else if oversized}
								<div class="ph-inner warn">
									<b>This region is too large to render.</b> Even after simplification its graph came
									back at ~{fmtBytes(oversized.bytes)}, mostly the sequence of a very wide window — try a
									window of a few Mb or less, or a specific gene.
								</div>
							{:else}
								<div class="ph-inner light">Open the query menu at the top to choose a locus.</div>
							{/if}
						</div>
					</div>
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

	/* The top bar (wordmark, GitHub / About links, About modal) now lives in the
	   shared AppBar component. Only the query pill it hosts stays here. */

	/* ---- query pill in the header + its popover ---- */
	.querypill-wrap {
		position: relative;
		display: flex;
		justify-content: center;
	}
	.querypill {
		display: inline-flex;
		align-items: baseline;
		gap: 0.45rem;
		max-width: 46vw;
		padding: 0.3rem 0.85rem;
		border-radius: 999px;
		border: 1px solid rgba(255, 255, 255, 0.25);
		background: rgba(255, 255, 255, 0.12);
		color: #fff;
		font: inherit;
		cursor: pointer;
		white-space: nowrap;
		overflow: hidden;
	}
	.querypill:hover {
		background: rgba(255, 255, 255, 0.2);
		border-color: rgba(255, 255, 255, 0.4);
	}
	.querypill.open {
		background: #fff;
		border-color: #fff;
		color: #2e1065;
	}
	.qp-ref {
		flex: 0 0 auto;
		font-size: 0.82rem;
		opacity: 0.75;
	}
	.qp-slash {
		flex: 0 0 auto;
		opacity: 0.5;
	}
	/* The user's input can be a long coordinate; let it ellipsize so the caret
	   (and reference) stay visible rather than being pushed out of the pill. */
	.qp-main {
		flex: 0 1 auto;
		min-width: 2.5rem;
		overflow: hidden;
		text-overflow: ellipsis;
		font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
		font-size: 0.85rem;
		font-weight: 700;
	}
	.qp-coord {
		flex: 0 1 auto;
		min-width: 0;
		font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
		font-size: 0.72rem;
		opacity: 0.65;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.qp-caret {
		flex: 0 0 auto;
		font-size: 0.6rem;
		opacity: 0.8;
	}

	.qp-disclose {
		all: unset;
		cursor: pointer;
		display: inline-flex;
		align-items: baseline;
		gap: 0.35rem;
	}
	.qp-doc,
	.qp-more {
		font: inherit;
		font-size: 0.74rem;
		color: #6d28d9;
		text-decoration: none;
	}
	.qp-more {
		all: unset;
		cursor: pointer;
		font-size: 0.74rem;
		color: #6d28d9;
		margin-top: 0.35rem;
	}
	.qp-sample-row {
		display: flex;
		align-items: center;
		gap: 0.4rem;
		margin-top: 0.3rem;
	}
	.qp-sample-label {
		flex: 0 0 3.2rem;
		font-size: 0.78rem;
		color: #4b5563;
	}
	.qp-sample-row input[type='text'] {
		flex: 1 1 auto;
		min-width: 0;
		font: inherit;
		font-size: 0.78rem;
		padding: 0.25rem 0.4rem;
		border: 1px solid #d1d5db;
		border-radius: 6px;
	}
	.qp-sample-file {
		flex: 1 1 auto;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
		font-size: 0.74rem;
	}
	.qp-file {
		cursor: pointer;
	}
	.qp-file input {
		display: none;
	}

	/* Dim scrim over the page — under the header (z 100), so the strip and its
	   popover stay bright while everything below dims. */
	.query-scrim {
		position: fixed;
		inset: 0;
		z-index: 90;
		background: rgba(16, 24, 40, 0.4);
	}
	.query-pop {
		position: absolute;
		top: calc(100% + 10px);
		left: 50%;
		transform: translateX(-50%);
		z-index: 101;
		width: min(540px, 90vw);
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
	.qp-unit {
		font-weight: 500;
		letter-spacing: 0;
		text-transform: none;
		color: #b0b6c0;
	}
	.qp-graphs {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 0.5rem;
	}
	.qp-graph {
		display: flex;
		flex-direction: column;
		gap: 0.15rem;
		text-align: left;
		font: inherit;
		background: #f7f8fa;
		border: 1px solid #e3e7ee;
		border-radius: 9px;
		padding: 0.5rem 0.6rem;
		cursor: pointer;
	}
	.qp-graph:hover:not(:disabled) {
		background: #eef2ff;
		border-color: #c7d2fe;
	}
	.qp-graph.active {
		background: #f5f0ff;
		border-color: #9333ea;
		box-shadow: inset 0 0 0 1px rgba(147, 51, 234, 0.35);
	}
	.qp-graph b {
		font-size: 0.85rem;
		color: #1f2430;
	}
	.qp-graph.active b {
		color: #6d28d9;
	}
	.qp-desc {
		font-size: 0.72rem;
		line-height: 1.35;
		color: #7a828f;
	}
	.qp-graph:disabled {
		opacity: 0.6;
		cursor: default;
	}
	.qp-locus-row {
		display: flex;
		gap: 0.5rem;
	}
	.qp-locus-row .locus-input {
		flex: 1;
	}
	.qp-locus-row input[type='text'] {
		width: 100%;
		font: inherit;
		font-size: 0.95rem;
		padding: 0.45rem 0.6rem;
		border: 1px solid #d3d9e2;
		border-radius: 8px;
		background: #eef4ff;
		color: #1f2430;
	}
	.qp-locus-row input[type='text']:focus {
		outline: 2px solid #2563eb;
		outline-offset: -1px;
		border-color: #2563eb;
		background: #fff;
	}
	.qp-examples {
		display: flex;
		align-items: center;
		gap: 0.3rem;
		flex-wrap: wrap;
	}
	.qp-ctx-row {
		display: flex;
		align-items: center;
		gap: 0.6rem;
	}
	.qp-ctx-input {
		width: 5rem;
		font: inherit;
		font-size: 0.9rem;
		padding: 0.4rem 0.5rem;
		border: 1px solid #d3d9e2;
		border-radius: 8px;
		background: #fff;
		color: #1f2430;
	}
	.qp-ctx-input:focus {
		outline: 2px solid #2563eb;
		outline-offset: -1px;
		border-color: #2563eb;
	}
	.qp-ctx-help {
		font-size: 0.76rem;
		line-height: 1.4;
		color: #6b7280;
	}
	/* A quiet pointer to the standalone GFA viewer, tucked at the foot of the query
	   popover — seen only when someone opens the picker wondering what they can load. */
	.qp-foot {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 0.6rem;
		flex-wrap: wrap;
		margin-top: 0.9rem;
		padding-top: 0.7rem;
		border-top: 1px solid #eceff4;
		font-size: 0.78rem;
		color: #8a94a6;
	}
	.qp-foot a {
		color: #6d28d9;
		font-weight: 600;
		text-decoration: none;
		white-space: nowrap;
	}
	.qp-foot a:hover {
		text-decoration: underline;
	}
	.qp-foot-next {
		margin-top: 0.4rem;
		padding-top: 0;
		border-top: none;
	}
	/* The example data as a flow: graph, reads, then a choice of call sets. */
	.flow {
		display: flex;
		align-items: stretch;
		gap: 0.35rem;
	}
	.flow-col {
		flex: 1 1 0;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 0.3rem;
	}
	.flow-calls {
		flex: 1.5 1 0;
	}
	.back-to-graph {
		all: unset;
		cursor: pointer;
		color: #6d28d9;
		font-size: 0.85rem;
		margin-bottom: 0.6rem;
		display: inline-block;
	}
	.back-to-graph:hover {
		text-decoration: underline;
	}
	.flow-pair {
		flex: 1;
		display: flex;
		flex-direction: column;
		gap: 0.35rem;
	}
	.flow-box {
		flex: 1;
		display: flex;
		flex-direction: column;
		justify-content: center;
		gap: 0.05rem;
		font: inherit;
		text-align: left;
		background: #f6f7fb;
		border: 1px solid #e3e7ee;
		border-radius: 9px;
		padding: 0.4rem 0.55rem;
		color: #1f2430;
		line-height: 1.3;
	}
	.flow-box b {
		font-size: 0.84rem;
	}
	.flow-step {
		font-size: 0.62rem;
		font-weight: 700;
		letter-spacing: 0.05em;
		text-transform: uppercase;
		color: #8a94a6;
	}
	.flow-sub {
		font-size: 0.72rem;
		color: #6b7280;
	}
	.flow-none {
		background: transparent;
		border-style: dashed;
		color: #8a94a6;
	}
	.flow-pick {
		cursor: pointer;
		background: #eef2ff;
		border-color: #c7d2fe;
	}
	.flow-pick:hover:not(:disabled):not(.on) {
		background: #e0e7ff;
	}
	.flow-pick.on {
		background: #4338ca;
		border-color: #4338ca;
		color: #fff;
	}
	.flow-pick.on .flow-step,
	.flow-pick.on .flow-sub {
		color: #c7d2fe;
	}
	.flow-check {
		display: inline-block;
		width: 0.8em;
		height: 0.8em;
		margin-right: 0.35em;
		border: 1px solid currentColor;
		border-radius: 2px;
		font-size: 0.85em;
		line-height: 0.8em;
		text-align: center;
		vertical-align: -0.05em;
	}
	.flow-pick:disabled {
		opacity: 0.6;
		cursor: default;
	}
	.flow-arrow {
		align-self: center;
		margin-bottom: 1.2rem;
		color: #98a0ac;
		font-size: 0.95rem;
	}
	.flow-fork {
		flex: 0 0 18px;
		width: 18px;
		height: auto;
		margin-bottom: 1.2rem;
	}
	.flow-fork path {
		fill: none;
		stroke: #98a0ac;
		stroke-width: 1.5;
		vector-effect: non-scaling-stroke;
	}
	.flow-own {
		all: unset;
		cursor: pointer;
		font-size: 0.72rem;
		color: #6d28d9;
		white-space: nowrap;
	}
	.flow-own:hover {
		text-decoration: underline;
	}
	.flow-loci {
		display: flex;
		flex-direction: column;
		gap: 0.3rem;
	}
	.qp-own {
		display: flex;
		flex-direction: column;
		gap: 0.15rem;
		background: #faf9fe;
		border: 1px solid #ebe7fb;
		border-radius: 9px;
		padding: 0.5rem 0.6rem;
	}
	.qp-own-head {
		font-size: 0.74rem;
		font-weight: 700;
		color: #4b5563;
	}
	.qp-own .qp-ctx-help {
		margin-top: 0.3rem;
	}
	.qp-own .qp-doc,
	.flow-loci .qp-doc {
		margin-right: 0.6rem;
		white-space: nowrap;
	}
	.qp-own-note {
		font-size: 0.76rem;
		color: #92400e;
	}
	.beta-strip {
		flex: 0 0 auto;
		padding: 0.3rem 1rem;
		font-size: 0.78rem;
		line-height: 1.4;
		color: #78350f;
		background: #fffbeb;
		border-bottom: 1px solid #fde68a;
	}
	.beta-strip b {
		margin-right: 0.4rem;
		text-transform: uppercase;
		letter-spacing: 0.06em;
		font-size: 0.7rem;
	}
	.beta-strip a {
		margin-left: 0.4rem;
		color: #6d28d9;
		font-weight: 600;
		text-decoration: none;
		white-space: nowrap;
	}
	.beta-badge {
		font-size: 0.7rem;
		font-weight: 700;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		color: #4c1d95;
		background: #fde68a;
		border-radius: 999px;
		padding: 0.15rem 0.55rem;
		text-decoration: none;
	}
	.locus-input {
		position: relative;
	}
	.go {
		font: inherit;
		font-weight: 600;
		font-size: 0.9rem;
		padding: 0.42rem 1.1rem;
		border: none;
		border-radius: 7px;
		background: #2563eb;
		color: #fff;
		cursor: pointer;
	}
	.go:hover:not(:disabled) {
		background: #1d4ed8;
	}
	.go:disabled {
		background: #9db8ef;
		cursor: default;
	}

	.ex-lbl {
		font-size: 0.72rem;
		color: #98a0ac;
	}
	.chip {
		font: inherit;
		font-size: 0.8rem;
		font-weight: 600;
		cursor: pointer;
		background: #eef2ff;
		color: #3730a3;
		border: 1px solid #e0e7ff;
		border-radius: 999px;
		padding: 0.2rem 0.6rem;
	}
	.chip-on {
		background: #4338ca;
		color: #fff;
		border-color: #4338ca;
	}
	.chip:hover:not(:disabled):not(.chip-on) {
		background: #e0e7ff;
	}
	.chip:disabled {
		opacity: 0.5;
		cursor: default;
	}

	/* suggest dropdown */
	.suggest {
		position: absolute;
		top: calc(100% + 3px);
		left: 0;
		right: 0;
		z-index: 30;
		margin: 0;
		padding: 4px;
		list-style: none;
		background: #fff;
		border: 1px solid #e2e5ea;
		border-radius: 8px;
		box-shadow: 0 8px 24px rgba(16, 24, 40, 0.12);
		max-height: 300px;
		overflow-y: auto;
	}
	.suggest li {
		display: flex;
		justify-content: space-between;
		align-items: baseline;
		gap: 0.8rem;
		padding: 0.3rem 0.5rem;
		border-radius: 5px;
		cursor: pointer;
		font-size: 0.85rem;
	}
	.suggest li.active,
	.suggest li:hover {
		background: #eef2ff;
	}
	.suggest .scoord {
		font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
		font-size: 0.74rem;
		color: #6b7280;
		white-space: nowrap;
	}

	/* ---- error banner ---- */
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

	/* ---- workspace ---- */
	.workspace {
		flex: 1;
		min-height: 0;
		display: flex;
		gap: 0.75rem;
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
	.tabbody.pad {
		padding: 0.9rem;
	}
	/* the graph view fills the whole tab body */
	.tabbody :global(.wrap) {
		height: 100%;
	}

	/* Arrow linking the query controls to their result box on the right. */

	/* ---- placeholder (empty / loading / oversized) ---- */
	/* Pre-first-query shell: the options panel beside an empty canvas frame. */
	.shell {
		display: flex;
		gap: 0.75rem;
		height: 100%;
		padding: 0.6rem;
	}
	.shell-side {
		flex: 0 0 224px;
	}
	.shell-stage {
		flex: 1;
		min-width: 0;
		display: flex;
		align-items: center;
		justify-content: center;
		border: 1px solid #eee;
		border-radius: 8px;
		background: #0b0d12;
	}
	.ph-inner {
		color: #7a828f;
		font-size: 0.95rem;
		display: flex;
		align-items: center;
		gap: 0.6rem;
		max-width: 34rem;
		padding: 1.5rem;
		text-align: center;
		line-height: 1.5;
	}
	.ph-inner.light {
		color: #9aa3b2;
	}
	.ph-inner.warn {
		color: #fbbf6b;
	}
	.ph-spinner {
		flex: 0 0 auto;
		width: 18px;
		height: 18px;
		border-radius: 50%;
		border: 2px solid #d3d9e2;
		border-top-color: #2563eb;
		animation: spin 0.7s linear infinite;
	}
	@keyframes spin {
		to {
			transform: rotate(360deg);
		}
	}

	code {
		background: #eef1f5;
		padding: 0 4px;
		border-radius: 4px;
		font-size: 0.9em;
	}

	@media (max-width: 860px) {
		.locus-input input {
			width: 11rem;
		}
	}

	/* Phone header: the tagline, a full-width query pill, and two text links don't
	   fit on one row at ~375px, so "About" used to overflow off the edge. Drop the
	   tagline, shrink the wordmark, and — the real fix — let the pill be the one
	   flexible item, shrinking into whatever space brand + links leave (it already
	   truncates its contents), so the row can never overflow. */
	@media (max-width: 640px) {
		/* The query pill is the flexible middle item in the shared AppBar header —
		   let it shrink into whatever space the wordmark and links leave. */
		.querypill-wrap {
			flex: 1 1 auto;
			min-width: 0;
		}
		.querypill {
			max-width: 100%;
			padding: 0.28rem 0.6rem;
			gap: 0.3rem;
		}

		/* Tighter frame around the workspace so the graph gets the width. */
		.workspace {
			padding: 0.5rem;
			gap: 0.5rem;
		}

		/* Pre-first-query shell: stack the report above the canvas frame instead of
		   sitting beside it, where it squeezed the canvas into a thin vertical strip
		   (matches how the loaded graph view already stacks at this width). */
		.shell {
			flex-direction: column;
		}
		.shell-side {
			flex: 0 0 auto;
		}
		.shell-stage {
			min-height: 240px;
		}
	}
</style>
