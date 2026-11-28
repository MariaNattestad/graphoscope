<script lang="ts">
	// The inspector's readout for one variant from a VCF: where it sits on the
	// reference, the sample's genotype, and what each allele it carries does.
	import { vcfPassed, type VcfVariant } from './vcf';

	let {
		variant,
		contig,
		sampleLabel,
		hasReads,
		onShowReads
	}: {
		variant: VcfVariant;
		contig: string | null;
		sampleLabel: string;
		/** There are reads to show (a pileup can open). */
		hasReads: boolean;
		onShowReads: () => void;
	} = $props();

	const zygosity = $derived(
		{
			het: 'heterozygous',
			hom: variant.alleles.length > 1 ? 'two different non-reference alleles' : 'homozygous',
			hemi: 'hemizygous',
			one: 'on one copy (the other allele is missing)',
			site: 'a site'
		}[variant.zygosity]
	);
	const start = $derived(Math.min(...variant.alleles.map((a) => a.start)));
	const end = $derived(Math.max(...variant.alleles.map((a) => a.end)));
	const gtText = $derived(variant.gt ? variant.gt.map((a) => (a < 0 ? '.' : a)).join(variant.phased ? '|' : '/') : null);
	const short = (s: string) => (s.length > 34 ? `${s.slice(0, 16)}…${s.slice(-14)} (${s.length} bp)` : s || '(empty)');
</script>

<div class="fields">
	<span class="zyg">{variant.zygosity === 'site' ? 'Variant site (no genotype)' : `${zygosity} in ${sampleLabel}`}</span>
	{#if contig}
		<span class="f"><span class="k">ref</span>
			<span class="mono">{contig}:{(end > start ? start + 1 : start).toLocaleString()}{end > start + 1 ? `–${end.toLocaleString()}` : ''}</span></span>
	{/if}
	<span class="f"><span class="k">VCF POS</span> <span class="mono">{variant.pos.toLocaleString()}</span>
		{#if variant.id && variant.id !== '.'}<span class="dim">· {variant.id}</span>{/if}</span>
	<span class="f"
		><span class="k">quality</span>
		{[
			gtText ? `GT ${gtText}` : '',
			variant.gq != null ? `GQ ${variant.gq}` : '',
			variant.qual != null ? `QUAL ${Math.round(variant.qual)}` : '',
			variant.dp != null ? `DP ${variant.dp}` : ''
		]
			.filter(Boolean)
			.join(' · ') || '—'}</span
	>
	{#if !vcfPassed(variant)}<span class="f filtered"><span class="k">filter</span> {variant.filter}</span>{/if}
</div>

<div class="allele ref">
	<div class="a-head"><span class="tag">reference</span></div>
	<div class="seq">{short(variant.ref)}</div>
</div>
{#each variant.alleles as a (a.alt)}
	<div class="allele alt">
		<div class="a-head">
			<span class="tag">{variant.zygosity === 'hom' && variant.alleles.length === 1 ? 'both copies' : 'alt'}</span>
			<b>{a.label}</b>
		</div>
		<div class="seq">{short(a.alt)}</div>
	</div>
{/each}
<p class="note">From a VCF, so placed on the reference only: it is not compared with the pangenome's haplotypes.</p>
{#if hasReads}<button class="go" onclick={onShowReads}>Show the reads here</button>{/if}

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
	.filtered {
		color: #b45309;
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
	.allele.alt {
		border-left-color: #38bdf8;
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
