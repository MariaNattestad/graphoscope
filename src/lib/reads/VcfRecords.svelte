<script lang="ts">
	// The details of a selected variant call: its record(s) as the VCF has them,
	// one box per call set with a record at the site, each column under its name.
	// Hovering a key says what the VCF's own header says it means; a value that
	// is a node walk (vg's ID and INFO AT) is spelled out in full, and hovering
	// it lights its nodes in the views.
	import type { VcfFieldDocs, VcfVariant } from './vcf';

	let {
		records,
		hasReads,
		onShowReads,
		onHoverNodes
	}: {
		/** `caller` is the call set's name when several are loaded; `sample` the
		 * name of the sample column read; `docs` its header's field descriptions. */
		records: { caller: string | null; color: string | null; sample: string | null; docs: VcfFieldDocs | null; v: VcfVariant }[];
		/** There are reads to show (a pileup can open). */
		hasReads: boolean;
		onShowReads: () => void;
		/** Node ids (of the full graph) under the pointer in a walk, or null. */
		onHoverNodes?: (ids: string[] | null) => void;
	} = $props();

	const FIXED: [string, string][] = [
		['CHROM', 'The contig the record is on: the reference, or a gRef alt contig for a call inside an insertion'],
		['POS', 'Position of the first base of REF on that contig, counted from 1'],
		['ID', 'The record’s name. From vg: the site’s first and last node, each with the strand it is read on (> forward, < reverse)'],
		['REF', 'The bases the contig has here'],
		['ALT', 'The other alleles, comma-separated; GT numbers them from 1 (0 is REF)'],
		['QUAL', 'The caller’s phred-scaled confidence that the site varies'],
		['FILTER', 'PASS, or the filters the record failed']
	];
	/** A long allele, cut in the middle: the whole of it is in the copied line. */
	const short = (s: string) => (s.length > 28 ? `${s.slice(0, 12)}…${s.slice(-10)} (${s.length.toLocaleString()} chars)` : s);
	const line = (v: VcfVariant) => [...v.raw.fixed, ...(v.raw.format != null ? [v.raw.format, v.raw.sample ?? ''] : [])].join('\t');
	const info = (v: VcfVariant) =>
		(v.raw.fixed[7] ?? '.').split(';').map((kv) => {
			const i = kv.indexOf('=');
			return i < 0 ? { k: kv, val: null } : { k: kv.slice(0, i), val: kv.slice(i + 1) };
		});
	const format = (v: VcfVariant) => {
		if (v.raw.format == null) return [];
		const vals = (v.raw.sample ?? '').split(':');
		return v.raw.format.split(':').map((k, i) => ({ k, val: vals[i] ?? '.' }));
	};
	/** A value that is node walks (`>1>2>3`, several comma-separated): its steps, else null. */
	const WALK = /^(?:[<>]\d+)+(?:,(?:[<>]\d+)+)*$/;
	const walks = (val: string | null | undefined) =>
		val && WALK.test(val) ? val.split(',').map((w) => [...w.matchAll(/([<>])(\d+)/g)].map((m) => ({ orient: m[1], id: m[2] }))) : null;
	const nodesOf = (val: string) => [...new Set([...val.matchAll(/[<>](\d+)/g)].map((m) => m[1]))];
	const hint = (doc: string | undefined, kind: string, k: string) => doc || `${k}: the VCF's header does not describe this ${kind} key`;

	let copied = $state<string | null>(null);
	async function copy(v: VcfVariant) {
		try {
			await navigator.clipboard.writeText(line(v));
			copied = v.key;
			setTimeout(() => (copied = null), 1500);
		} catch {
			// No clipboard here: the line can still be read off the card.
		}
	}
</script>

{#snippet field(k: string, val: string, title: string)}
	{@const w = walks(val)}
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<span class="col" class:walk={!!w}>
		<span class="k" {title} onpointerenter={() => w && onHoverNodes?.(nodesOf(val))} onpointerleave={() => w && onHoverNodes?.(null)}>{k}</span>
		{#if w}
			<span class="val steps" title="Node walks: each step is a node of the graph and the strand it is read on. Hover a step to light that node, or the key to light them all.">
				{#each w as steps, wi (wi)}{#if wi > 0}<span class="comma">,</span>{/if}<span class="onewalk"
						>{#each steps as st, si (si)}<span class="step" onpointerenter={() => onHoverNodes?.([st.id])} onpointerleave={() => onHoverNodes?.(null)}
								>{st.orient}{st.id}</span
							>{/each}</span
					>{/each}
			</span>
		{:else}
			<span class="val" title={val}>{short(val)}</span>
		{/if}
	</span>
{/snippet}

<div class="recs">
	{#each records as r (r.v.key)}
		<div class="rec" style="--set:{r.color ?? '#94a3b8'}">
			<div class="rec-head">
				<span class="who">{r.caller ?? 'VCF record'}</span>
				<button class="copy" onclick={() => copy(r.v)} title="Copy the record as a tab-separated VCF line, alleles in full">{copied === r.v.key ? 'Copied' : 'Copy line'}</button>
			</div>
			<div class="grid">
				<span class="rowk"></span>
				<div class="cols">
					{#each FIXED as [name, doc], i (name)}
						{@render field(name, r.v.raw.fixed[i] ?? '.', doc)}
					{/each}
				</div>
				<span class="rowk" title="The INFO column: facts about the site, as key=value pairs">INFO</span>
				<div class="cols">
					{#each info(r.v) as f (f.k)}
						{#if f.val == null}
							{#if f.k === '.'}
								<span class="col"><span class="k"></span><span class="val" title="No INFO fields">.</span></span>
							{:else}
								<span class="col"><span class="k" title={hint(r.docs?.info[f.k], 'INFO', f.k)}>{f.k}</span><span class="val" title="A flag: present, with no value">✓</span></span>
							{/if}
						{:else}
							{@render field(f.k, f.val, hint(r.docs?.info[f.k], 'INFO', f.k))}
						{/if}
					{/each}
				</div>
				{#if r.v.raw.format != null}
					<span class="rowk" title="The sample's column: the FORMAT column names these fields, and the values are this sample's">{r.sample ?? 'SAMPLE'}</span>
					<div class="cols">
						{#each format(r.v) as f (f.k)}
							{@render field(f.k, f.val, hint(r.docs?.format[f.k], 'FORMAT', f.k))}
						{/each}
					</div>
				{/if}
			</div>
		</div>
	{/each}
</div>
{#if hasReads}<button class="go" onclick={onShowReads}>Show the reads here</button>{/if}

<style>
	/* One box per call set, one under the other: side by side their columns ran together. */
	.recs {
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
		flex: 1 1 520px !important;
		max-width: none !important;
		min-width: 0;
	}
	.rec {
		border: 1px solid #e5e7eb;
		border-left: 4px solid var(--set);
		border-radius: 7px;
		background: #fafbfc;
		padding: 0.3rem 0.6rem 0.4rem;
		min-width: 0;
	}
	.rec-head {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		margin-bottom: 0.15rem;
	}
	.who {
		font-weight: 700;
		font-size: 0.78rem;
		color: #111827;
	}
	.grid {
		display: grid;
		grid-template-columns: max-content minmax(0, 1fr);
		align-items: start;
		gap: 0.3rem 0.9rem;
	}
	.k {
		font-size: 0.62rem;
		text-transform: uppercase;
		letter-spacing: 0.04em;
		color: #6b7280;
		min-height: 0.8rem;
	}
	.k[title],
	.rowk[title] {
		cursor: help;
		text-decoration: underline dotted #b6bcc8;
		text-underline-offset: 2px;
	}
	.cols {
		display: flex;
		flex-wrap: wrap;
		align-items: flex-start;
		gap: 0.2rem 0.9rem;
	}
	.rowk {
		font-weight: 700;
		color: #374151;
		font-size: 0.72rem;
		/* Level with the values, which sit under their column names. */
		margin-top: 0.82rem;
		max-width: 11rem;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.col {
		display: inline-flex;
		flex-direction: column;
		min-width: 0;
	}
	.val {
		font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
		font-size: 0.74rem;
		color: #111827;
		white-space: nowrap;
	}
	/* A node walk is shown whole, and wraps between steps. */
	.col.walk {
		max-width: 100%;
	}
	.steps {
		white-space: normal;
		overflow-wrap: anywhere;
	}
	.step {
		border-radius: 3px;
		cursor: default;
	}
	.step:hover,
	.col.walk .k:hover + .steps .step {
		background: #cffafe;
		box-shadow: 0 0 0 1px #67e8f9;
	}
	.comma {
		color: #6b7280;
		margin-right: 0.35rem;
	}
	.copy {
		margin-left: auto;
		font: inherit;
		font-size: 0.68rem;
		cursor: pointer;
		border: 1px solid #d1d5db;
		background: #fff;
		color: #374151;
		padding: 0.1rem 0.45rem;
		border-radius: 6px;
	}
	.copy:hover {
		background: #f3f4f6;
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
		align-self: flex-start;
	}
</style>
