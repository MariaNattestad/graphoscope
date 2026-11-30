<script lang="ts">
	// The sample popover on the global rail: what was loaded over the graph, how
	// deep it is here, how many calls it has, and anything that went wrong. The
	// calls themselves are on the tracks; stepping and filtering them is in the bar
	// between the two views, and the pileup has its own switch on the rail.
	import { base } from '$app/paths';
	import type { SampleData } from './sample';
	import type { ReadTrack } from './model';
	import type { SiteCall } from './calls';
	import { isAltContig } from '../gref';

	let {
		sample,
		track,
		calls,
		simplified = false
	}: {
		sample: SampleData;
		track: ReadTrack | null;
		calls: SiteCall[];
		/** The graph shown is simplified, so small variants' nodes may be folded away. */
		simplified?: boolean;
	} = $props();
</script>

<section class="box">
	<div class="head">
		<span class="title">Sample</span>
		<span class="name" title={sample.label}>{sample.label}</span>
	</div>

	{#if sample.graphMismatch}
		<div class="line warn mismatch" role="alert">
			<b>Not the graph these were aligned to.</b>
			{sample.graphMismatch}
			<a href="{base}/documentation/reads-and-variants#match" target="_blank" rel="noopener">Which graph to use →</a>
		</div>
	{/if}

	{#if sample.coverageStatus === 'loading' || (sample.readsStatus === 'loading' && !track)}
		<div class="line"><span class="spin"></span> fetching {sample.coverageStatus === 'loading' ? 'coverage' : 'reads'} on this window…</div>
	{:else if track && track.source === 'coverage' && track.baseline <= 0}
		<div class="line">No read coverage on this window in the coverage track.</div>
	{:else if track}
		<div class="line">
			{#if track.source === 'reads'}<b>{track.placed.length.toLocaleString()}</b> reads ·{/if}
			<b>{Math.round(track.baseline).toLocaleString()}×</b> typical depth{track.source === 'coverage' ? ' in this window' : ''}
		</div>
		{#if track.source === 'coverage' && sample.readsStatus === 'loading'}
			<div class="line"><span class="spin"></span> fetching the reads for the pileup…</div>
		{/if}
	{/if}
	{#if sample.coverageStatus === 'error'}
		<div class="line warn">{sample.coverageNote}</div>
	{/if}
	{#if sample.readsNote && (sample.readsStatus === 'too-wide' || sample.readsStatus === 'error' || sample.readsStatus === 'none')}
		<div class="line warn">{sample.readsNote}</div>
	{/if}

	{#if sample.callsNote}
		<div class="line warn">{sample.callsNote}</div>
	{/if}
	{#if sample.calls}
		<div class="line"><b>{calls.length.toLocaleString()}</b> variant call{calls.length === 1 ? '' : 's'} here</div>
	{/if}

	{#if sample.vcf}
		{@const vcf = sample.vcf}
		{#if vcf.status === 'loading'}
			<div class="line"><span class="spin"></span> reading the VCF on this window…</div>
		{:else if vcf.status === 'error'}
			<div class="line warn">{vcf.note}</div>
		{:else if vcf.variants}
			{@const placedKeys = new Set(calls.filter((c) => c.call.vcf).map((c) => c.call.key))}
			{@const onRef = vcf.variants.filter((v) => !isAltContig(v.contig))}
			{@const inBand = onRef.filter((v) => !placedKeys.has(`vcf:${v.key}`))}
			{@const nested = vcf.variants.length - onRef.length}
			{@const onGraph = calls.filter((c) => c.call.vcf && !isAltContig(c.call.vcf.contig))}
			{@const placed = calls.filter((c) => c.call.vcf && isAltContig(c.call.vcf.contig))}
			{#if vcf.sets}
				<ul class="sets">
					{#each vcf.sets as cs, i (i)}
						{@const n = calls.filter((c) => (c.call.set ?? 0) === i).length}
						<li title={cs.note ?? ''}>
							<span class="set-name">{cs.name}</span>
							<span class="set-how"
								>{cs.error ? `could not be read${cs.note ? `: ${cs.note}` : ''}` : `${n.toLocaleString()} here, ${cs.onGraph ? 'on graph nodes' : 'reference positions only'}`}</span
							>
						</li>
					{/each}
				</ul>
			{/if}
			{#if onGraph.length > 0}
				<div class="line">
					<b>{onGraph.length.toLocaleString()}</b> call{onGraph.length === 1 ? '' : 's'} here, placed on the graph's alleles
				</div>
			{/if}
			{#if inBand.length > 0 || onGraph.length === 0}
				<div class="line" title="Records with reference coordinates only are not placed on the graph's alleles: they are drawn in the band under the graph, above the genes.">
					<b>{inBand.length.toLocaleString()}</b> call{inBand.length === 1 ? '' : 's'}
					here{onGraph.length > 0 ? ' with no place on the graph' : ''}, in the band under the graph.{#if vcf.note}{' '}{vcf.note}{/if}
				</div>
			{:else if vcf.note}
				<div class="line">{vcf.note}</div>
			{/if}
			{#if vcf.gref && nested > 0}
				<div class="line">
					<b>{nested.toLocaleString()}</b> call{nested === 1 ? '' : 's'} inside {vcf.gref.segs.length === 1
						? 'an insertion'
						: `${vcf.gref.segs.length.toLocaleString()} insertions`}{#if nested > placed.length}, {(nested - placed.length).toLocaleString()} of them on nodes not
						drawn{simplified ? ' (turn Simplify off to see them)' : ''}{/if}
				</div>
			{/if}
		{/if}
	{/if}
	<p class="hint">Step through the calls, filter them and hide a call set in the bar under the graph.</p>
</section>

<style>
	.box {
		display: flex;
		flex-direction: column;
		gap: 0.4rem;
	}
	.head {
		display: flex;
		align-items: baseline;
		gap: 0.4rem;
		min-width: 0;
	}
	.title {
		font-size: 0.68rem;
		font-weight: 700;
		letter-spacing: 0.04em;
		text-transform: uppercase;
		color: #0e7490;
	}
	.name {
		font-weight: 700;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.line {
		font-size: 0.76rem;
		color: #374151;
	}
	.line.warn {
		color: #92400e;
		background: #fffbeb;
		border: 1px solid #fde68a;
		border-radius: 6px;
		padding: 0.3rem 0.4rem;
	}
	.line.mismatch {
		color: #7f1d1d;
		background: #fef2f2;
		border-color: #fca5a5;
	}
	.line.mismatch a {
		color: inherit;
		font-weight: 600;
	}
	.hint {
		margin: 0;
		font-size: 0.68rem;
		line-height: 1.35;
		color: #6b7280;
	}
	.sets {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 0.2rem;
		font-size: 0.74rem;
	}
	.set-name {
		font-weight: 600;
	}
	.set-how {
		color: #6b7280;
		font-size: 0.68rem;
	}
	.spin {
		display: inline-block;
		width: 10px;
		height: 10px;
		border: 2px solid #b6e6ef;
		border-top-color: #0e7490;
		border-radius: 50%;
		animation: spin 0.8s linear infinite;
		vertical-align: -1px;
	}
	@keyframes spin {
		to {
			transform: rotate(360deg);
		}
	}
</style>
