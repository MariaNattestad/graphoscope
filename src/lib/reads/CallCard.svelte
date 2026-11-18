<script lang="ts">
	// The inspector's readout for one variant call: the sample's two alleles over
	// the site, what each does to the reference, and how many of the pangenome's
	// haplotypes carry each one.
	import { callPosition, type SiteCall } from './calls';

	let {
		site,
		contig,
		sampleLabel,
		walksLoading,
		walksUnavailable,
		onShowReads
	}: {
		site: SiteCall;
		contig: string | null;
		sampleLabel: string;
		walksLoading: boolean;
		walksUnavailable: boolean;
		onShowReads: () => void;
	} = $props();

	const distinct = $derived(site.alleles[0].seq === site.alleles[1].seq ? [site.alleles[0]] : site.alleles);
	const zygosity = $derived(
		!site.hom ? 'heterozygous' : distinct.length === 1 ? 'homozygous' : 'two different non-reference alleles'
	);
	const short = (s: string) => (s.length > 34 ? `${s.slice(0, 16)}…${s.slice(-14)} (${s.length} bp)` : s || '(empty)');
</script>

<div class="fields">
	<span class="zyg">{zygosity} in {sampleLabel}</span>
	{#if site.refStart != null && contig}
		<span class="f"><span class="k">site</span>
			<span class="mono">{contig}:{site.refStart.toLocaleString()}{site.refEnd != null ? `–${site.refEnd.toLocaleString()}` : ''}</span></span>
		<span class="f"><span class="k">VCF POS</span>
			<span class="mono">{callPosition(site)?.toLocaleString()}</span></span>
	{/if}
	<span class="f"><span class="k">node</span>
		<span class="mono">{site.call.startNode}{site.call.startOrient} : {site.call.startOffset}</span>
		{#if site.call.endNode !== site.call.startNode}<span class="dim">to</span> <span class="mono">{site.call.endNode}{site.call.endOrient} : {site.call.endOffset}</span>{/if}
	</span>
	<span class="f"><span class="k">quality</span> GQ {site.call.gq} · QUAL {site.call.qual} · {site.call.depth} fragments</span>
</div>

{#if site.refSeq}
	<div class="allele ref">
		<div class="a-head"><span class="tag">reference</span></div>
		<div class="seq">{short(site.refSeq)}</div>
	</div>
{/if}
{#each distinct as a, i (i)}
	<div class="allele" class:novel={a.carriers === 0 && a.change.kind !== 'ref'} class:known={(a.carriers ?? 0) > 0 && a.change.kind !== 'ref'}>
		<div class="a-head">
			<span class="tag">{distinct.length === 1 ? 'both copies' : `copy ${i + 1}`}</span>
			<b>{a.change.label}</b>
		</div>
		<div class="seq">{short(a.seq)}</div>
		{#if a.carriers != null && site.haplotypes != null}
			{#if a.change.kind === 'ref'}
				<div class="carry">the reference allele · carried by {a.carriers.toLocaleString()} of {site.haplotypes.toLocaleString()} haplotypes</div>
			{:else if a.carriers > 0}
				<div class="carry">
					<span class="bar"><i style="width:{Math.max(4, (a.carriers / Math.max(1, site.haplotypes)) * 100)}%"></i></span>
					in the pangenome: <b>{a.carriers.toLocaleString()}</b> of {site.haplotypes.toLocaleString()} haplotypes spell it
				</div>
			{:else}
				<div class="carry"><b>New to the pangenome:</b> none of the {site.haplotypes.toLocaleString()} haplotypes crossing this site spells it.</div>
			{/if}
		{/if}
	</div>
{/each}
{#if site.bypass}
	<p class="note">
		{site.bypass.toLocaleString()} more haplotype{site.bypass === 1 ? '' : 's'} reach the end of this site without
		passing its start: a larger variant in the graph spans it, so they aren't compared here.
	</p>
{/if}
{#if site.haplotypes == null}
	<p class="note">
		{#if walksLoading}Loading the pangenome's haplotypes to compare with…{:else if walksUnavailable}The
			haplotype walks can't be loaded here, so the call isn't compared with the pangenome.{:else}Comparing with the
			pangenome's haplotypes needs the full graph.{/if}
	</p>
{/if}
<button class="go" onclick={onShowReads}>Show the reads here</button>

<style>
	.fields {
		display: flex;
		flex-direction: column;
		gap: 0.15rem;
	}
	.zyg {
		font-weight: 700;
	}
	.k {
		color: #9aa0aa;
		font-size: 0.64rem;
		text-transform: uppercase;
		letter-spacing: 0.04em;
		margin-right: 0.15rem;
	}
	.mono,
	.seq {
		font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
	}
	.dim {
		color: #9aa0aa;
	}
	.allele {
		border: 1px solid #e3e7ee;
		border-left: 3px solid #a3a3a3;
		border-radius: 6px;
		padding: 0.3rem 0.4rem;
		display: flex;
		flex-direction: column;
		gap: 0.15rem;
		background: #fafbfc;
	}
	.allele.known {
		border-left-color: #65a30d;
	}
	.allele.novel {
		border-left-color: #db2777;
		background: #fdf2f8;
	}
	.a-head {
		display: flex;
		align-items: baseline;
		gap: 0.4rem;
	}
	.tag {
		font-size: 0.62rem;
		text-transform: uppercase;
		letter-spacing: 0.04em;
		color: #6b7280;
	}
	.seq {
		font-size: 0.68rem;
		word-break: break-all;
		color: #374151;
	}
	.carry {
		font-size: 0.68rem;
		color: #4b5563;
	}
	.bar {
		display: block;
		height: 4px;
		background: #e5e7eb;
		border-radius: 2px;
		margin-bottom: 0.15rem;
		overflow: hidden;
	}
	.bar i {
		display: block;
		height: 100%;
		background: #65a30d;
	}
	.note {
		margin: 0;
		font-size: 0.68rem;
		color: #6b7280;
	}
	.go {
		font: inherit;
		font-size: 0.76rem;
		font-weight: 600;
		cursor: pointer;
		border: 1px solid #0e7490;
		background: #0e7490;
		color: #fff;
		padding: 0.3rem 0.5rem;
		border-radius: 7px;
	}
</style>
