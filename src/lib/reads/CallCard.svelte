<script lang="ts">
	import { base } from '$app/paths';
	// The inspector's readout for one variant call: the sample's two alleles over
	// the site, what each does to the reference, and how many of the pangenome's
	// haplotypes carry each one.
	import { callPosition, type SiteCall } from './calls';
	import { fmtGref, fmtStep, type GrefSeg } from '../gref';

	let {
		site,
		gref = null,
		contig,
		sampleLabel,
		caller = null,
		walksLoading,
		walksUnavailable,
		hasReads = true,
		onShowReads
	}: {
		site: SiteCall;
		/** gRef coordinate of a call off the reference (VCF-style POS on the
		 * insertion's contig), and where that contig hangs off the reference. */
		gref?: { contig: string; pos: number; seg: GrefSeg | null } | null;
		contig: string | null;
		sampleLabel: string;
		/** Which caller's call this is, when several are shown. */
		caller?: string | null;
		walksLoading: boolean;
		walksUnavailable: boolean;
		/** There are reads to show (a pileup can open). */
		hasReads?: boolean;
		onShowReads: () => void;
	} = $props();

	const distinct = $derived(site.alleles[0].seq === site.alleles[1].seq ? [site.alleles[0]] : site.alleles);
	const zygosity = $derived(
		site.call.vcf?.oneCopy
			? 'on one copy'
			: !site.hom ? 'heterozygous' : distinct.length === 1 ? 'homozygous' : 'two different non-reference alleles'
	);
	const vcf = $derived(site.call.vcf ?? null);
	/** The site in vg's graph coordinates: its boundary nodes. */
	const graphSite = $derived(
		fmtStep({ id: site.call.startNode, orient: site.call.startOrient }) +
			fmtStep({ id: site.call.endNode, orient: site.call.endOrient })
	);
	// A call from a VCF has its own CHROM:POS; otherwise, off the reference, the
	// one its nodes have on a gRef contig.
	const grefPos = $derived(
		vcf && vcf.contig !== contig ? { contig: vcf.contig, pos: vcf.pos } : site.refStart == null ? gref : null
	);
	const anchor = $derived(
		vcf?.anchor ??
			(gref?.seg ? { contig: gref.seg.refContig, start: gref.seg.refStart + 1, end: gref.seg.refEnd } : null)
	);
	const depth = $derived(vcf?.ch ?? gref?.seg?.level ?? null);
	// The assembly an alt contig's sequence comes from: `HG00126#2#CM090124.1`.
	const source = $derived((vcf?.source ?? gref?.seg?.sourcePath ?? '').split('#').slice(0, 2).join(' haplotype ') || null);
	/** What the record says of an allele: its PH, when the caller wrote one. */
	const recordPh = (a: { seq: string }) => {
		const k = site.alleles.findIndex((x) => x.seq === a.seq);
		return k >= 0 ? (vcf?.ph?.[k] ?? null) : null;
	};
	const short = (s: string) => (s.length > 34 ? `${s.slice(0, 16)}…${s.slice(-14)} (${s.length} bp)` : s || '(empty)');
</script>

<div class="fields">
	<span class="zyg">{zygosity} in {sampleLabel}</span>
	{#if caller}<span class="f"><span class="k">called by</span> {caller}</span>{/if}
	{#if site.call.vcf?.oneCopy}<span class="f sub">the other copy doesn't pass through this site{vcf?.ch ? ': it lacks the insertion' : ''}</span>{/if}
	{#if site.refStart != null && contig}
		<span class="f"><span class="k">site</span>
			<span class="mono">{contig}:{(site.refStart + 1).toLocaleString()}{site.refEnd != null ? `–${site.refEnd.toLocaleString()}` : ''}</span></span>
		<span class="f"><span class="k">VCF POS</span>
			<span class="mono">{(site.call.vcf?.pos ?? callPosition(site))?.toLocaleString()}</span></span>
	{/if}
	{#if grefPos}
		<span class="f" title="Graph Reference (gRef) coordinate: the position on the gRef contig covering this inserted sequence, as vg's nested VCFs and surjected BAMs name it">
			<span class="k">gRef</span> <span class="mono">{fmtGref(grefPos.contig, grefPos.pos)}</span></span>
		{#if anchor}
			<span class="f" title={depth != null && depth > 1 ? `Nested ${depth} insertions deep` : 'Inside an insertion at this place on the reference'}>
				<span class="k">{depth != null && depth > 1 ? `nested ×${depth} at` : 'insertion at'}</span>
				<span class="mono">{fmtGref(anchor.contig, anchor.start, anchor.end)}</span></span>
		{/if}
		{#if source}
			<span class="f" title="A gRef alt contig is sequence cut from one assembled haplotype, for bases the reference lacks. REF is what that haplotype has; the call is a difference from it, not from the reference genome."
				><span class="k">REF is</span> <span class="mono">{source}</span></span>
		{/if}
	{:else if site.refStart == null}
		<span class="f"><span class="k">site</span> <span class="dim">off the reference</span></span>
	{/if}
	<span class="f" title="The site in graph coordinates: its first and last node, as vg names a site (VCF ID)"
		><span class="k">graph</span> <span class="mono">{vcf?.id && vcf.id !== '.' ? vcf.id : graphSite}</span></span>
	{#if vcf}
		<span class="f"><span class="k">quality</span> {[site.call.gq ? `GQ ${site.call.gq}` : '', site.call.qual ? `QUAL ${site.call.qual}` : '', site.call.depth ? `DP ${site.call.depth}` : ''].filter(Boolean).join(' · ') || '—'}</span>
	{:else}
		<span class="f"><span class="k">quality</span> GQ {site.call.gq} · QUAL {site.call.qual} · {site.call.depth} fragments</span>
	{/if}
</div>

{#snippet walksWord()}<a
		class="walks-link"
		href="{base}/documentation/reads-and-variants#walks"
		target="_blank"
		rel="noopener"
		title="A walk is one stretch of a haplotype through the graph; one haplotype can be several walks. Click for more.">walks</a
	>{/snippet}

{#if site.refSeq}
	<div class="allele ref">
		<div class="a-head"><span class="tag">reference</span></div>
		<div class="seq">{short(site.refSeq)}</div>
	</div>
{/if}
{#each distinct as a, i (i)}
	<div class="allele">
		<div class="a-head">
			<span class="tag">{site.call.vcf?.oneCopy ? 'the copy' : distinct.length === 1 ? 'both copies' : `copy ${i + 1}`}</span>
			<b>{a.change.label}</b>
		</div>
		<div class="seq">{short(a.seq)}</div>
		{#if a.change.kind !== 'ref' && recordPh(a) != null}
			<div class="carry" title="The record's own INFO PH: pangenome haplotypes the caller found carrying this allele.">
				<b>{caller ?? 'caller'}:</b> PH {recordPh(a)!.toLocaleString()} (haplotypes it found carrying it)
			</div>
		{/if}
		{#if a.carriers != null && site.haplotypes != null}
			{#if a.change.kind === 'ref'}
				<div class="carry">{a.carriers.toLocaleString()} of {site.haplotypes.toLocaleString()} {@render walksWord()}</div>
			{:else if a.carriers > 0}
				<div class="carry">
					<span class="bar"><i style="width:{Math.max(4, (a.carriers / Math.max(1, site.haplotypes)) * 100)}%"></i></span>
					<b>{a.carriers.toLocaleString()}</b> of {site.haplotypes.toLocaleString()} {@render walksWord()}
				</div>
			{:else}
				<div class="carry" title="Counted by Graphoscope between the site's two ends. A haplotype that spells the same sequence through nodes outside them is not counted.">
					0 of {site.haplotypes.toLocaleString()} {@render walksWord()} spell it at this site
				</div>
			{/if}
		{/if}
	</div>
{/each}
{#if site.bypass}
	<p class="note" title="They reach one end of this site and not the other: a larger variant in the graph spans it, so they aren't compared here.">
		{site.bypass.toLocaleString()} more not compared (a larger variant spans the site)
	</p>
{/if}
{#if site.haplotypes == null}
	<p class="note">
		{#if walksLoading}Loading haplotypes…{:else if walksUnavailable}Not compared with the pangenome: no
			haplotype walks here.{:else}Not compared with the pangenome yet.{/if}
	</p>
{/if}
{#if hasReads}<button class="go" onclick={onShowReads}>Show reads</button>{/if}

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
	.sub {
		color: #6b7280;
		font-size: 0.7rem;
		padding-left: 0.6rem;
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
	.walks-link {
		color: inherit;
		text-decoration: underline dotted;
		text-underline-offset: 2px;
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
