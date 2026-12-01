<script lang="ts">
	// The query report that sits at the top of the graph's options panel. While a
	// query/layout is running it stays expanded and fills in progressively (with the
	// numbers blank until the fresh graph arrives); once the layout settles it
	// collapses to a single line (the three counts you'd quote in a caption), which
	// the user can click to re-expand for the full breakdown. Collapsed is the
	// default on every subsequent render.
	import type { GfaStats, ReducedStats } from '../gfa';
	import { untrack } from 'svelte';

	interface FetchInfo {
		requestCount: number;
		bytesFetched: number;
		dbSize: number;
		elapsedMs: number;
	}

	let {
		locusLabel,
		stats = null,
		reduced = null,
		fullNodes = 0,
		fetchInfo = null,
		querying = false,
		computing = false,
		layoutMs = 0,
		walkNoun = 'haplotype walks',
		onRawData,
		expanded = false
	}: {
		/** Always the full report (it is in a popover of its own): no one-line state. */
		expanded?: boolean;
		/** Open the graph as GFA text and tables. */
		onRawData?: () => void;
		locusLabel: string;
		stats?: GfaStats | null;
		reduced?: ReducedStats | null;
		/** Simplify off: how many nodes the graph has in full (what is shown). */
		fullNodes?: number;
		fetchInfo?: FetchInfo | null;
		/** A query round-trip is in flight (fetch + parse). */
		querying?: boolean;
		/** The layout worker is computing (excludes quick in-place recomputes). */
		computing?: boolean;
		layoutMs?: number;
		/** Label for the traversal-count row ("haplotype walks" / "paths"). `null`
		 * hides the row — used for a computed-backbone graph with no real traversals. */
		walkNoun?: string | null;
	} = $props();

	// User's manual expand/collapse for the idle state. Reset to collapsed whenever
	// a new query starts (and after it settles) so collapsed is the default render.
	let open = $state(false);
	const busy = $derived(querying || computing);
	const showFull = $derived(busy || open || expanded);
	$effect(() => {
		querying;
		untrack(() => (open = false));
	});

	// While a query is fetching, the numbers on hand are stale — blank them until the
	// fresh graph lands (which flips `querying` off).
	const pending = $derived(querying);

	// Live elapsed while busy, for the "…1.2 s" readout next to the progress bar.
	let elapsedMs = $state(0);
	$effect(() => {
		if (!busy) return;
		const t0 = performance.now();
		elapsedMs = 0;
		const id = setInterval(() => (elapsedMs = performance.now() - t0), 100);
		return () => clearInterval(id);
	});

	function fmtBytes(n: number): string {
		if (n < 1024) return `${n} B`;
		if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KiB`;
		if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MiB`;
		return `${(n / 1024 / 1024 / 1024).toFixed(1)} GiB`;
	}
	const elapsed = $derived(`${(elapsedMs / 1000).toFixed(1)} s`);
	const num = (v: number) => v.toLocaleString();
</script>

<div class="report" class:busy>
	{#if showFull}
		<div class="rep-full">
			<div class="rep-head">
				<span class="rep-name">{locusLabel}</span>
				{#if !busy && !expanded}
					<button class="rep-collapse" onclick={() => (open = false)} aria-label="Collapse report"
						>▴</button
					>
				{/if}
			</div>

			<!-- Each row is its own flex line (label left, number right), so a long label
			     and a long value never collide the way shared grid columns would — every
			     row fits the narrow panel on its own, with all values flush to the right. -->
			<div class="rep-grid">
				<!-- The "fetched" row is about the network round-trip, which only the hosted
				     locus browser has. The /gfa viewer parses a local file (no fetchInfo,
				     not querying), so the row is dropped entirely rather than left blank. -->
				{#if fetchInfo || querying}
					<div class="rep-row">
						<span class="rk">fetched</span>
						<span class="rv">{pending || !fetchInfo
								? ''
								: `${fmtBytes(fetchInfo.bytesFetched)} in ${fetchInfo.requestCount} blocks`}</span>
					</div>
				{/if}

				<!-- Counts of the graph on screen and, beside them, of the same graph
				     unsimplified: the two are often orders of magnitude apart. -->
				{#if reduced}
					<div class="rep-row rep-cols">
						<span class="rk"></span>
						<span class="rh">shown</span>
						<span class="rh">unsimplified</span>
					</div>
					<div class="rep-row rep-cols">
						<span class="rk">nodes</span>
						<span class="rv">{pending || !stats ? '' : num(stats.segments)}</span>
						<span class="rv">{pending ? '' : num(reduced.segmentsBefore)}</span>
					</div>
					<div class="rep-row rep-cols">
						<span class="rk">links</span>
						<span class="rv">{pending || !stats ? '' : num(stats.links)}</span>
						<span class="rv">{pending ? '' : num(reduced.linksBefore)}</span>
					</div>
				{:else}
					<div class="rep-row">
						<span class="rk">nodes</span>
						<span class="rv">{pending || !stats ? '' : num(stats.segments)}{fullNodes && stats && !pending ? ' (unsimplified)' : ''}</span>
					</div>

					<div class="rep-row">
						<span class="rk">links</span>
						<span class="rv">{pending || !stats ? '' : num(stats.links)}</span>
					</div>
				{/if}

				{#if walkNoun}
					<div class="rep-row">
						<span class="rk">{walkNoun}</span>
						<span class="rv">{pending || !stats ? '' : num(stats.walks)}</span>
					</div>
				{/if}

				{#if reduced}
					<div class="rep-row">
						<span class="rk">sites collapsed</span>
						<span class="rv">{pending ? '' : num(reduced.sites)}</span>
					</div>
				{/if}

				<div class="rep-row">
					<span class="rk">reference span</span>
					<span class="rv"
						>{pending || !stats || stats.referencePathBp == null
							? ''
							: `${num(stats.referencePathBp)} bp`}</span
					>
				</div>

				{#if (open || expanded) && !busy && stats}
					<div class="rep-sep"></div>
					{#if reduced}
						<div class="rep-row">
							<span class="rk">chains merged</span>
							<span class="rv">{num(reduced.unchopMerges)}</span>
						</div>
					{/if}
					<div class="rep-row">
						<span class="rk">sequence shown</span>
						<span class="rv">{num(stats.totalSequenceBp)} bp</span>
					</div>
					{#if fetchInfo}
						<div class="rep-row">
							<span class="rk">fetch time</span>
							<span class="rv">{num(fetchInfo.elapsedMs)} ms</span>
						</div>
					{/if}
					{#if layoutMs}
						<div class="rep-row">
							<span class="rk">layout</span>
							<span class="rv">{num(layoutMs)} ms</span>
						</div>
					{/if}
				{/if}
			</div>

			{#if busy}
				<div class="rep-progress">
					<span class="rep-status">{querying ? 'fetching…' : 'laying out…'}</span>
					<span class="rep-elapsed">{elapsed}</span>
				</div>
				<div class="rep-bar"><div class="rep-bar-fill"></div></div>
			{/if}
		</div>
	{:else}
		<div class="rep-line-wrap">
		<button class="rep-line" onclick={() => (open = true)} title="Show the full query report">
			<span class="rep-name">{locusLabel}</span>
			{#if stats}
				<span class="rep-mini"><b>{num(stats.segments)}</b> n</span>
				<span class="rep-mini"><b>{num(stats.links)}</b> l</span>
				{#if walkNoun}
					<span class="rep-mini"><b>{num(stats.walks)}</b> w</span>
				{/if}
			{/if}
			<span class="rep-caret" aria-hidden="true">▾</span>
		</button>
		{#if onRawData}
			<button class="rep-raw" onclick={onRawData} title="The graph as GFA text and tables: segments, links and walks, with a download">GFA</button>
		{/if}
		</div>
	{/if}
</div>

<style>
	.rep-line-wrap {
		display: flex;
		align-items: stretch;
	}
	.rep-line-wrap .rep-line {
		flex: 1 1 auto;
		min-width: 0;
	}
	.rep-raw {
		flex: 0 0 auto;
		font: inherit;
		font-size: 0.68rem;
		font-weight: 700;
		color: #6d28d9;
		background: transparent;
		border: 0;
		border-left: 1px solid #e6e8ec;
		padding: 0 0.55rem;
		cursor: pointer;
	}
	.rep-raw:hover {
		background: #f5f3ff;
	}
	.report {
		background: #fff;
		border: 1px solid #e6e8ec;
		border-radius: 8px;
		font-size: 0.78rem;
		color: #333;
	}
	.report.busy {
		border-color: #d1c4f0;
		box-shadow: 0 0 0 1px rgba(124, 58, 237, 0.12);
	}

	/* Collapsed one-liner. */
	.rep-line {
		display: flex;
		align-items: baseline;
		flex-wrap: wrap;
		gap: 0.2rem 0.45rem;
		width: 100%;
		font: inherit;
		text-align: left;
		background: none;
		border: none;
		cursor: pointer;
		padding: 0.4rem 0.55rem;
		border-radius: 8px;
		color: inherit;
	}
	.rep-line:hover {
		background: #faf5ff;
	}
	.rep-mini {
		flex: 0 0 auto;
		color: #6b7280;
		font-variant-numeric: tabular-nums;
	}
	.rep-mini b {
		color: #1f2430;
	}
	.rep-caret {
		margin-left: auto;
		font-size: 0.85rem;
		line-height: 1;
		color: #6b7280;
	}

	/* Expanded block. */
	.rep-full {
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
		padding: 0.55rem 0.6rem;
	}
	.rep-head {
		display: flex;
		align-items: baseline;
		gap: 0.45rem;
	}
	.rep-name {
		font-weight: 700;
		font-size: 0.9rem;
		letter-spacing: -0.01em;
		color: #1f2430;
		/* A raw coordinate is one long unbreakable token — let it wrap within the
		   panel instead of overflowing it. */
		min-width: 0;
		overflow-wrap: anywhere;
	}
	.rep-line .rep-name,
	.rep-head .rep-name {
		flex: 1 1 auto;
	}
	.rep-collapse {
		margin-left: auto;
		background: none;
		border: none;
		color: #9aa0aa;
		cursor: pointer;
		font-size: 0.8rem;
		line-height: 1;
		padding: 0 0.15rem;
	}
	.rep-collapse:hover {
		color: #1f2430;
	}

	/* Rows: each a flex line (label left, number right). Per-row so a long label and a
	   long value share the panel width independently, never colliding across columns. */
	.rep-grid {
		display: flex;
		flex-direction: column;
		gap: 0.24rem;
		font-variant-numeric: tabular-nums;
	}
	.rep-row {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 0.5rem;
	}
	.rk {
		color: #6b7280;
		/* The label yields first when a row is tight (values must stay legible). */
		min-width: 0;
	}
	.rv {
		text-align: right;
		color: #1f2430;
		white-space: nowrap;
		flex: 0 0 auto;
	}
	/* Two counts side by side: what is drawn, and the graph in full. */
	.rep-cols {
		display: grid;
		grid-template-columns: minmax(0, 1fr) 4.2rem 5.6rem;
	}
	.rh {
		text-align: right;
		font-size: 0.86em;
		color: #9aa0aa;
	}
	.rep-sep {
		border-top: 1px solid #f2f2f5;
		margin: 0.1rem 0;
	}

	/* Progress. */
	.rep-progress {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		font-size: 0.74rem;
		color: #7c3aed;
	}
	.rep-elapsed {
		color: #9aa0aa;
		font-variant-numeric: tabular-nums;
	}
	.rep-bar {
		height: 4px;
		border-radius: 999px;
		background: #eee6fb;
		overflow: hidden;
	}
	.rep-bar-fill {
		height: 100%;
		width: 40%;
		border-radius: 999px;
		background: linear-gradient(90deg, #7c3aed, #db2777);
		animation: rep-slide 1.1s ease-in-out infinite;
	}
	@keyframes rep-slide {
		0% {
			transform: translateX(-100%);
		}
		100% {
			transform: translateX(350%);
		}
	}
</style>
