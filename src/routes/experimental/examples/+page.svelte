<script lang="ts">
	// The gallery of hosted example datasets for /experimental: what each one is,
	// and a few loci in each picked to show one thing the page can draw. The list
	// itself is src/lib/examples.ts, shared with the query menu's chips.
	import { base } from '$app/paths';
	import { pageTitle } from '$lib/pageTitle';
	import { LISTED_EXAMPLES as EXAMPLES, exampleHref, type ExampleLocus } from '$lib/examples';

	const TAGS: Record<NonNullable<ExampleLocus['shows']>, string> = {
		nested: 'inside an insertion',
		novel: 'not in the pangenome',
		phased: 'phased',
		sv: 'structural variant',
		dense: 'many calls'
	};
</script>

<svelte:head>
	<title>{pageTitle('Example datasets: reads and variant calls on the pangenome · Graphoscope')}</title>
	<meta
		name="description"
		content="Whole-genome example datasets for Graphoscope: HG003 short reads aligned to the HPRC pangenome graph, with variant calls from vg call and from our variant caller prototype, and loci that show calls inside insertions and variants the pangenome does not have."
	/>
</svelte:head>

<main>
	<p class="back"><a href="{base}/experimental">← Back to Graphoscope experimental</a></p>
	<h1>Example datasets <span class="beta">Beta</span></h1>
	<p class="lead">
		Each example is one sample's sequencing reads aligned to an HPRC pangenome graph, with variant calls made
		from those alignments. Open one anywhere in the genome, or start from a locus picked to show something a
		linear reference cannot.
	</p>

	<div class="what">
		<div class="what-item">
			<svg viewBox="0 0 120 54" aria-hidden="true">
				<path d="M6 40 H114" class="ref" />
				<path d="M40 40 C48 8, 72 8, 80 40" class="alt" />
				<circle cx="60" cy="16" r="5" class="dot" />
			</svg>
			<div>
				<b>Calls inside insertions</b>
				<span
					>A variant within sequence the reference lacks has no reference coordinate. A gRef VCF gives the
					insertion a contig of its own, and the call sits on the inserted nodes.</span
				>
			</div>
		</div>
		<div class="what-item">
			<svg viewBox="0 0 120 54" aria-hidden="true">
				<path d="M6 30 H114" class="ref" />
				<path d="M30 30 C38 14, 52 14, 60 30" class="alt faint" />
				<circle cx="84" cy="30" r="5" class="dot new" />
			</svg>
			<div>
				<b>Variants the pangenome lacks</b>
				<span
					>Most of a person's variants are already in a graph of more than 230 people. The ones that are not are
					drawn apart: an allele the reads carry and no haplotype does.</span
				>
			</div>
		</div>
		<div class="what-item">
			<svg viewBox="0 0 120 54" aria-hidden="true">
				<path d="M6 36 H114" class="ref" />
				<path d="M6 30 H44 C52 30, 52 14, 60 14 H76 C84 14, 84 30, 92 30 H114" class="reads" />
				<path d="M40 36 C48 20, 80 20, 88 36" class="alt" />
			</svg>
			<div>
				<b>The reads themselves</b>
				<span
					>Read depth on every node and link, and a pileup of each read against the graph, so a call can be
					checked against the evidence for it.</span
				>
			</div>
		</div>
	</div>

	{#each EXAMPLES as ex (ex.id)}
		<section class="card" id={ex.id}>
			<header>
				<h2>{ex.title}</h2>
				<a class="open" href={exampleHref(base, ex)}>Open →</a>
			</header>
			<p class="meta">
				<span class="pill">{ex.sample}</span>
				<span class="pill"
					>{#if ex.caller.href}<a href={ex.caller.href} target="_blank" rel="noopener">{ex.caller.name}</a
						>{:else}{ex.caller.name}{/if}</span
				>
				{#if ex.scope}<span class="pill warn">{ex.scope}</span>{/if}
			</p>
			<p>{ex.blurb}</p>
			<p class="graph">Graph: {ex.graphLabel}.</p>
			{#if ex.loci.length}
				<ul class="loci">
					{#each ex.loci as l (l.label)}
						<li>
							<a href={exampleHref(base, ex, l.locus)}>
								<span class="l-top">
									<b>{l.label}</b>
									{#if l.shows}<span class="tag {l.shows}">{TAGS[l.shows]}</span>{/if}
								</span>
								<span class="l-note">{l.note}</span>
								<span class="l-locus">{l.locus}</span>
							</a>
						</li>
					{/each}
				</ul>
			{/if}
			{#if ex.about}
				<p class="about"><a href="{base}{ex.about}">How this dataset was made, and what the files are →</a></p>
			{/if}
		</section>
	{/each}

	<p class="note">
		To open your own sample this way, see <a href="{base}/experimental/guide">the supported formats and how to build
		them</a>. Every example is a small <code>dataset.json</code> naming files on a static host: nothing here needs a
		server.
	</p>
</main>

<style>
	main {
		max-width: 860px;
		margin: 0 auto;
		padding: 1.5rem 16px 4rem;
		font-family: system-ui, sans-serif;
		color: #444;
		line-height: 1.6;
	}
	h1 {
		font-size: 1.5rem;
		color: #1f2430;
		margin: 0.2rem 0 0.8rem;
	}
	.beta {
		vertical-align: middle;
		font-size: 0.7rem;
		font-weight: 700;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		color: #4c1d95;
		background: #fde68a;
		border-radius: 999px;
		padding: 0.15rem 0.55rem;
	}
	.back {
		margin: 0 0 1rem;
		font-size: 0.9rem;
	}
	.lead {
		font-size: 1rem;
		color: #1f2430;
		margin: 0 0 1.2rem;
	}
	p,
	li {
		font-size: 0.93rem;
	}
	a {
		color: #4338ca;
	}
	.what {
		display: grid;
		grid-template-columns: repeat(3, 1fr);
		gap: 0.8rem;
		margin: 0 0 1.6rem;
	}
	.what-item {
		background: #14171f;
		border-radius: 10px;
		padding: 0.7rem 0.8rem 0.8rem;
		display: flex;
		flex-direction: column;
		gap: 0.4rem;
	}
	.what-item svg {
		width: 100%;
		height: 54px;
	}
	.what-item b {
		display: block;
		color: #f3f4f6;
		font-size: 0.9rem;
	}
	.what-item span {
		color: #aab2c0;
		font-size: 0.8rem;
		line-height: 1.45;
	}
	.ref {
		stroke: #e5e7eb;
		stroke-width: 4;
		stroke-linecap: round;
		fill: none;
	}
	.alt {
		stroke: #5eead4;
		stroke-width: 4;
		stroke-linecap: round;
		fill: none;
	}
	.alt.faint {
		stroke: #3f4a5a;
	}
	.reads {
		stroke: #f59e0b;
		stroke-width: 2;
		fill: none;
		stroke-dasharray: 5 3;
	}
	.dot {
		fill: #a3e635;
		stroke: #14171f;
		stroke-width: 2;
	}
	.dot.new {
		fill: #f472b6;
	}
	.card {
		border: 1px solid #e5e7eb;
		border-radius: 12px;
		padding: 1rem 1.1rem 0.9rem;
		margin: 0 0 1.1rem;
		background: #fff;
	}
	.card header {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 1rem;
	}
	h2 {
		margin: 0;
		font-size: 1.12rem;
		color: #1f2430;
	}
	.open {
		flex: none;
		font-weight: 700;
		font-size: 0.88rem;
		text-decoration: none;
		background: #4338ca;
		color: #fff;
		border-radius: 999px;
		padding: 0.25rem 0.8rem;
	}
	.open:hover {
		background: #3730a3;
	}
	.meta {
		margin: 0.45rem 0 0.5rem;
		display: flex;
		flex-wrap: wrap;
		gap: 0.35rem;
	}
	.pill {
		font-size: 0.76rem;
		font-weight: 600;
		background: #eef2ff;
		color: #3730a3;
		border-radius: 999px;
		padding: 0.1rem 0.6rem;
	}
	.pill.warn {
		background: #fffbeb;
		color: #92400e;
	}
	.card p {
		margin: 0.4rem 0;
	}
	.graph {
		color: #6b7280;
		font-size: 0.84rem;
	}
	.loci {
		list-style: none;
		margin: 0.8rem 0 0.4rem;
		padding: 0;
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 0.6rem;
	}
	.loci a {
		display: flex;
		flex-direction: column;
		gap: 0.2rem;
		height: 100%;
		box-sizing: border-box;
		text-decoration: none;
		color: inherit;
		border: 1px solid #e0e7ff;
		background: #f8f9ff;
		border-radius: 10px;
		padding: 0.6rem 0.7rem;
	}
	.loci a:hover {
		border-color: #4338ca;
		background: #eef2ff;
	}
	.l-top {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.4rem;
	}
	.l-top b {
		color: #1f2430;
		font-size: 0.92rem;
	}
	.tag {
		font-size: 0.68rem;
		font-weight: 700;
		letter-spacing: 0.02em;
		border-radius: 999px;
		padding: 0.05rem 0.5rem;
		background: #e5e7eb;
		color: #374151;
	}
	.tag.nested {
		background: #ccfbf1;
		color: #115e59;
	}
	.tag.novel {
		background: #fce7f3;
		color: #9d174d;
	}
	.tag.sv {
		background: #fef3c7;
		color: #92400e;
	}
	.l-note {
		font-size: 0.84rem;
		line-height: 1.45;
		color: #4b5563;
	}
	.l-locus {
		margin-top: auto;
		font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
		font-size: 0.76rem;
		color: #6b7280;
	}
	.about {
		font-size: 0.88rem;
	}
	.note {
		color: #5b6270;
		background: #f6f4fb;
		border-left: 3px solid #a78bfa;
		padding: 0.5rem 0.75rem;
		border-radius: 0 6px 6px 0;
	}
	code {
		font-size: 0.85em;
		background: #f1f2f5;
		padding: 0.05em 0.3em;
		border-radius: 4px;
	}
	@media (max-width: 640px) {
		.what,
		.loci {
			grid-template-columns: 1fr;
		}
	}
	@media (prefers-color-scheme: dark) {
		main {
			color: #cbd5e1;
		}
		h1,
		h2,
		.lead,
		.l-top b {
			color: #f1f5f9;
		}
		a {
			color: #a5b4fc;
		}
		.card {
			background: #171b25;
			border-color: #2a3140;
		}
		.pill {
			background: #262a4a;
			color: #c7d2fe;
		}
		.pill.warn {
			background: #33280f;
			color: #fcd34d;
		}
		.graph,
		.l-locus {
			color: #94a3b8;
		}
		.loci a {
			background: #1b2030;
			border-color: #2f3653;
		}
		.loci a:hover {
			background: #232a40;
			border-color: #818cf8;
		}
		.l-note {
			color: #cbd5e1;
		}
		.note {
			background: #1b1730;
			color: #cbd5e1;
		}
		code {
			background: #1e2430;
		}
	}
</style>
