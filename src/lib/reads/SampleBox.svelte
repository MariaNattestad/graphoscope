<script lang="ts">
	// Sidebar box for a sample laid over the graph: what was loaded, the switch for
	// the depth ribbons, the door to the pileup, and the list of calls.
	import { base } from '$app/paths';
	import { callSetColor, type SampleData } from './sample';
	import { LOW_MAPQ, type ReadTrack } from './model';
	import { callPosition, type SiteCall } from './calls';
	import { fmtGref, isAltContig } from '../gref';

	let {
		sample,
		track,
		calls,
		walksLoaded,
		showDepth = $bindable(true),
		hiddenSets = $bindable(new Set<number>()),
		pileupOpen,
		selectedCallKey,
		selectedVariantKey = null,
		onPileup,
		onCall,
		onVariant = () => {},
		simplified = false
	}: {
		sample: SampleData;
		track: ReadTrack | null;
		calls: SiteCall[];
		/** The pangenome's haplotype walks are loaded, so calls are classified. */
		walksLoaded: boolean;
		showDepth: boolean;
		/** Call sets (by index) switched off, when several are laid side by side. */
		hiddenSets?: ReadonlySet<number>;
		pileupOpen: boolean;
		selectedCallKey: string | null;
		onPileup: () => void;
		onCall: (key: string) => void;
		/** A VCF variant, by its key. */
		selectedVariantKey?: string | null;
		onVariant?: (key: string) => void;
		/** The graph shown is simplified, so small variants' nodes may be folded away. */
		simplified?: boolean;
	} = $props();

	const novel = $derived(calls.filter((c) => c.novel === true).length);
	const known = $derived(calls.filter((c) => c.novel === false).length);
	let filter = $state<'all' | 'novel'>('all');
	const listed = $derived(filter === 'novel' ? calls.filter((c) => c.novel === true) : calls);
	const sorted = $derived([...listed].sort((a, b) => (a.refStart ?? 0) - (b.refStart ?? 0)));
	const SHOWN = 200;
	function toggleSet(i: number) {
		const next = new Set(hiddenSets);
		if (!next.delete(i)) next.add(i);
		hiddenSets = next;
	}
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
			<a href="{base}/experimental/guide#match" target="_blank" rel="noopener">Which graph to use →</a>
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
		<label class="check">
			<input type="checkbox" bind:checked={showDepth} />
			<span>Read depth on the graph</span>
		</label>
		{#if showDepth}
			<div class="legend">
				<svg viewBox="0 0 200 30" class="legend-art" aria-hidden="true">
					<path d="M2 15 L46 15" stroke="#22d3ee" stroke-opacity="0.45" stroke-width="16" />
					<path d="M2 15 L46 15" stroke="#6b7280" stroke-width="3" stroke-linecap="round" />
					<path d="M52 15 L96 15" stroke="#22d3ee" stroke-opacity="0.45" stroke-width="8" />
					<path d="M52 15 L96 15" stroke="#6b7280" stroke-width="3" stroke-linecap="round" />
					<path d="M102 15 L146 15" stroke="#22d3ee" stroke-opacity="0.45" stroke-width="16" />
					<path d="M102 15 L146 15" stroke="#fb923c" stroke-opacity="0.7" stroke-width="9" />
					<path d="M102 15 L146 15" stroke="#6b7280" stroke-width="3" stroke-linecap="round" />
					<path d="M152 15 L198 15" stroke="#6b7280" stroke-width="3" stroke-linecap="round" />
				</svg>
				<div class="legend-labels wide"><span>typical</span><span>half</span><span>MAPQ&lt;{LOW_MAPQ}</span><span>none</span></div>
			</div>
			<p class="hint">
				The ribbon is as thick as the read depth there; a link is as thick as the reads that cross it.
				The orange core is depth from reads the aligner placed by a guess (mapping quality below {LOW_MAPQ}),
				as in a duplicated sequence.
			</p>
		{/if}
		{#if sample.readsStatus !== 'none' && sample.readsStatus !== 'too-wide'}
			<button class="primary" class:on={pileupOpen} onclick={onPileup}>
				{pileupOpen ? 'Close the read pileup' : 'Open the read pileup'}
			</button>
			{#if track.source === 'coverage'}
				<p class="hint">
					{#if sample.readsStatus === 'loading'}<span class="spin"></span> fetching the reads for the pileup…
					{:else if pileupOpen && sample.readsStatus === 'ready'}<b>{track.placed.length.toLocaleString()}</b> reads
						loaded for the stretch the pileup shows.
					{:else}Depth comes from the coverage track; reads are fetched only for the stretch the pileup shows.{/if}
				</p>
			{/if}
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
		<div class="calls-head">
			<span><b>{calls.length.toLocaleString()}</b> variant call{calls.length === 1 ? '' : 's'} here</span>
		</div>
		{#if calls.length > 0}
			{#if walksLoaded}
				<div class="split" role="group" aria-label="Which calls to list">
					<button class:active={filter === 'all'} onclick={() => (filter = 'all')}>
						<i class="dot known"></i>{known.toLocaleString()} in the pangenome
					</button>
					<button class:active={filter === 'novel'} onclick={() => (filter = filter === 'novel' ? 'all' : 'novel')}>
						<i class="dot novel"></i>{novel.toLocaleString()} new to it
					</button>
				</div>
			{:else}
				<p class="hint">Select a call to compare it with the pangenome's haplotypes.</p>
			{/if}
			<ul class="calls">
				{#each sorted.slice(0, SHOWN) as c (c.call.key)}
					<li>
						<button class:active={c.call.key === selectedCallKey} onclick={() => onCall(c.call.key)}>
							<i
								class="dot"
								class:known={c.novel === false}
								class:novel={c.novel === true}
								class:het={!c.hom}
							></i>
							<span class="pos" title={c.refStart != null ? 'VCF POS' : undefined}
								>{c.refStart != null ? (c.call.vcf?.pos ?? callPosition(c) ?? 0).toLocaleString() : c.call.startNode}</span
							>
							<span class="what"
								>{[...new Set(c.alleles.filter((a) => a.change.kind !== 'ref').map((a) => a.change.label))].join(
									' / '
								)}</span
							>
						</button>
					</li>
				{/each}
			</ul>
			{#if sorted.length > SHOWN}
				<p class="hint">{(sorted.length - SHOWN).toLocaleString()} more: zoom the query in to list them.</p>
			{/if}
		{/if}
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
				<div class="calls-head"><span><b>{vcf.sets.length}</b> call sets, side by side</span></div>
				<ul class="sets">
					{#each vcf.sets as cs, i (i)}
						{@const n = calls.filter((c) => (c.call.set ?? 0) === i).length}
						<li>
							<label title={cs.note ?? ''}>
								<input type="checkbox" checked={!hiddenSets.has(i)} onchange={() => toggleSet(i)} />
								<i class="swatch" style="background:{callSetColor(i)}"></i>
								<span class="set-name">{cs.name}</span>
								<span class="set-n"
									>{#if cs.error}could not be read{:else if hiddenSets.has(i)}hidden{:else}{n.toLocaleString()} here{/if}</span
								>
							</label>
							<span class="set-how"
								>{cs.error
									? (cs.note ?? '')
									: cs.onGraph
										? 'records name their place in the graph'
										: 'records have a reference position only'}</span
							>
						</li>
					{/each}
				</ul>
				<p class="hint">
					Each caller's calls have their own pair of rows in the read pileup, and a tag in the list below.
				</p>
			{/if}
			{#if onGraph.length > 0}
				<div class="calls-head">
					<span
						><b>{onGraph.length.toLocaleString()}</b> variant{onGraph.length === 1 ? '' : 's'} from the VCF here, on
						the graph</span
					>
				</div>
				<p class="hint" hidden={!!vcf.sets}>
					A graph caller's VCF{vcf.sample ? `, for ${vcf.sample}` : ''}: each record is placed on the graph's own
					alleles (by its ID and AT, or by its position on the reference) and compared with the pangenome's
					haplotypes.{#if vcf.note && inBand.length === 0}{' '}{vcf.note}{/if}
				</p>
				<ul class="calls">
					{#each onGraph.slice(0, SHOWN) as c (c.call.key)}
						{@render callItem(c, (c.call.vcf?.pos ?? 0).toLocaleString(), 'VCF POS')}
					{/each}
				</ul>
				{#if onGraph.length > SHOWN}
					<p class="hint">{(onGraph.length - SHOWN).toLocaleString()} more: zoom the query in to list them.</p>
				{/if}
			{/if}
			{#if inBand.length > 0 || onGraph.length === 0}
			<div class="calls-head">
				<span
					><b>{inBand.length.toLocaleString()}</b> variant{inBand.length === 1 ? '' : 's'} from the VCF
					here{onGraph.length > 0 ? ' not on the graph' : ''}</span
				>
			</div>
			<p class="hint">
				Drawn in the band along the reference, above the genes{vcf.sample ? `, for ${vcf.sample}` : ''}: in reference
				coordinates only, not placed on the graph's alleles.{#if vcf.note}{' '}{vcf.note}{/if}
			</p>
			{#if inBand.length > 0}
				<ul class="calls">
					{#each inBand.slice(0, SHOWN) as v (v.key)}
						<li>
							<button class:active={v.key === selectedVariantKey} onclick={() => onVariant(v.key)}>
								<i class="dot vcf" class:het={v.zygosity === 'het'}></i>
								<span class="pos" title="VCF POS"
									>{v.pos.toLocaleString()}</span
								>
								<span class="what">{v.alleles.map((a) => a.label).join(' / ')}</span>
							</button>
						</li>
					{/each}
				</ul>
				{#if inBand.length > SHOWN}
					<p class="hint">{(inBand.length - SHOWN).toLocaleString()} more: zoom the query in to list them.</p>
				{/if}
			{/if}
			{/if}
			{#if vcf.gref && (nested > 0 || vcf.gref.segs.length > 0)}
				<div class="calls-head">
					<span
						><b>{nested.toLocaleString()}</b> inside insertion{vcf.gref.segs.length === 1 ? '' : 's'}</span
					>
				</div>
				<p class="hint">
					On the {vcf.gref.segs.length.toLocaleString()} gRef contig{vcf.gref.segs.length === 1 ? '' : 's'} covering
					inserted sequence here, in each insertion's own coordinates. Placed on the graph's nodes by their
					node walks{nested > placed.length
						? `; ${(nested - placed.length).toLocaleString()} on nodes not drawn${simplified ? ' (Simplify folded them: turn it off to see every one)' : ''}`
						: ''}.
				</p>
				{#if placed.length > 0}
					<ul class="calls">
						{#each placed.slice(0, SHOWN) as c (c.call.key)}
							{@render callItem(c, fmtGref(c.call.vcf!.contig, c.call.vcf!.pos), 'gRef coordinate (VCF CHROM:POS)')}
						{/each}
					</ul>
					{#if placed.length > SHOWN}
						<p class="hint">{(placed.length - SHOWN).toLocaleString()} more: zoom the query in to list them.</p>
					{/if}
				{/if}
			{/if}
		{/if}
	{/if}
</section>

{#snippet callItem(c: SiteCall, pos: string, title: string)}
	<li>
		<button class:active={c.call.key === selectedCallKey} onclick={() => onCall(c.call.key)}>
			<i class="dot" class:known={c.novel === false} class:novel={c.novel === true} class:het={!c.hom}></i>
			{#if sample.vcf?.sets}<i
					class="swatch"
					style="background:{callSetColor(c.call.set ?? 0)}"
					title={sample.vcf.sets[c.call.set ?? 0]?.name}
				></i>{/if}
			<span class="pos" {title}>{pos}</span>
			<span class="what"
				>{[...new Set(c.alleles.filter((a) => a.change.kind !== 'ref').map((a) => a.change.label))].join(' / ')}</span
			>
		</button>
	</li>
{/snippet}

<style>
	.box {
		display: flex;
		flex-direction: column;
		gap: 0.4rem;
		padding: 0.5rem 0.6rem;
		background: #f0fbfd;
		border: 1px solid #b6e6ef;
		border-radius: 8px;
		flex: 0 0 auto;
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
	.check {
		display: flex;
		align-items: center;
		gap: 0.35rem;
		cursor: pointer;
	}
	.legend {
		display: flex;
		flex-direction: column;
		background: #0b0d12;
		border-radius: 6px;
		padding: 0.15rem 0.35rem 0.25rem;
	}
	.legend-labels {
		display: grid;
		grid-template-columns: 50px 52px 1fr;
		font-size: 0.62rem;
		color: #cbd5e1;
	}
	/* Scales to the box: each of the four samples is a quarter of it, and so is
	   each label under it. */
	.legend-art {
		display: block;
		width: 100%;
		max-width: 240px;
		height: auto;
	}
	.legend-labels.wide {
		grid-template-columns: repeat(4, 1fr);
		max-width: 240px;
	}
	.hint {
		margin: 0;
		font-size: 0.68rem;
		line-height: 1.35;
		color: #6b7280;
	}
	.primary {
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
	.primary.on {
		background: #fff;
		color: #0e7490;
	}
	.sets {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 0.3rem;
		font-size: 0.74rem;
	}
	.sets label {
		display: flex;
		align-items: center;
		gap: 0.35rem;
		cursor: pointer;
	}
	.sets input {
		margin: 0;
	}
	.set-name {
		font-weight: 600;
	}
	.set-n {
		margin-left: auto;
		color: #6b7280;
		font-size: 0.68rem;
	}
	.set-how {
		display: block;
		padding-left: 1.2rem;
		color: #6b7280;
		font-size: 0.66rem;
		line-height: 1.3;
	}
	.swatch {
		flex: none;
		width: 8px;
		height: 8px;
		border-radius: 2px;
	}
	.calls-head {
		margin-top: 0.2rem;
		padding-top: 0.4rem;
		border-top: 1px solid #b6e6ef;
		font-size: 0.76rem;
	}
	.split {
		display: flex;
		flex-direction: column;
		gap: 0.2rem;
	}
	.split button {
		display: flex;
		align-items: center;
		gap: 0.35rem;
		font: inherit;
		font-size: 0.72rem;
		text-align: left;
		background: #fff;
		border: 1px solid #d7dbe2;
		border-radius: 6px;
		padding: 0.2rem 0.4rem;
		cursor: pointer;
	}
	.split button.active {
		border-color: #0e7490;
	}
	.dot {
		flex: 0 0 auto;
		width: 9px;
		height: 9px;
		border-radius: 50%;
		background: #a3a3a3;
		border: 1.5px solid #a3a3a3;
		display: inline-block;
	}
	.dot.known {
		background: #a3e635;
		border-color: #65a30d;
	}
	.dot.novel {
		background: #f472b6;
		border-color: #db2777;
	}
	.dot.het {
		background: linear-gradient(90deg, currentColor 50%, #fff 50%);
		color: #a3a3a3;
	}
	.dot.het.known {
		color: #a3e635;
	}
	.dot.het.novel {
		color: #f472b6;
	}
	.dot.vcf {
		background: #38bdf8;
		border-color: #0284c7;
	}
	.dot.het.vcf {
		background: linear-gradient(90deg, currentColor 50%, #fff 50%);
		color: #38bdf8;
	}
	.calls {
		list-style: none;
		margin: 0;
		padding: 0;
		max-height: 220px;
		overflow-y: auto;
		display: flex;
		flex-direction: column;
		gap: 1px;
		background: #fff;
		border: 1px solid #d7dbe2;
		border-radius: 6px;
	}
	.calls button {
		width: 100%;
		display: flex;
		align-items: center;
		gap: 0.35rem;
		font: inherit;
		font-size: 0.7rem;
		text-align: left;
		background: none;
		border: none;
		padding: 0.16rem 0.35rem;
		cursor: pointer;
	}
	.calls button:hover,
	.calls button.active {
		background: #e0f7fb;
	}
	.pos {
		font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
		color: #4b5563;
	}
	.what {
		font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
		font-weight: 600;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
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
