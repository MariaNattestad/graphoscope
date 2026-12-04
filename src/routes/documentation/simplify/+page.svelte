<script lang="ts">
	// What Simplify does to a locus graph, for someone deciding whether to trust
	// the simplified picture: the rule, the two stages, what is never lost, and
	// where the folded detail can still be seen. The Simplify menu in the app
	// links here. Keep the section ids (rule, stages, kept, detail, link): the app
	// and llms.txt link them. The algorithm itself is crates/reduce (simplify.rs,
	// alleles.rs); docs/dev/architecture.md ("The locus query") is the longer account.
	import { base } from '$app/paths';
	import { pageTitle } from '$lib/pageTitle';
</script>

<svelte:head>
	<title>{pageTitle('How Simplify works · Graphoscope')}</title>
	<meta
		name="description"
		content="How Graphoscope's Simplify reduces a pangenome locus graph: variants under a threshold (50 bp by default) are folded into the nearest allele that is kept, so large structure stays and every haplotype is still a path through the graph."
	/>
</svelte:head>

<main>
	<p class="back"><a href="{base}/documentation">← Documentation</a> · <a href="{base}/tutorial">Tutorial</a></p>
	<h1>How Simplify works</h1>
	<p class="lead">
		A pangenome locus is mostly small variants: SNPs and short indels, each one a bubble of a few nodes. Simplify
		folds those away and keeps the structure that is 50 bp or larger, so a locus of thousands of nodes reads as a
		handful. It is on by default, and the Simplify button on the graph's rail switches it.
	</p>

	<figure>
		<svg viewBox="0 0 760 330" role="img" aria-labelledby="sf-t sf-d">
			<title id="sf-t">A made-up locus before and after Simplify</title>
			<desc id="sf-d">
				Before: a reference line with a SNP bubble, a 30 bp deletion arc, and a 2.8 kb insertion loop that has a SNP
				bubble inside it. After: the reference line with only the insertion loop.
			</desc>
			<!-- before -->
			<text x="14" y="22" class="cap">Simplify off: every node</text>
			<line x1="20" y1="130" x2="740" y2="130" class="ref" />
			<!-- SNP bubble -->
			<line x1="118" y1="130" x2="132" y2="130" class="gap" />
			<path d="M112 130 C 116 112, 134 112, 138 130" class="alt" />
			<text x="125" y="102" class="lab">SNP</text>
			<!-- 30 bp deletion -->
			<path d="M230 130 C 240 96, 290 96, 300 130" class="del" />
			<text x="265" y="92" class="lab">30 bp deletion</text>
			<!-- insertion with a SNP inside -->
			<path d="M470 130 C 400 20, 620 20, 550 130" class="alt" />
			<path d="M496 51 C 502 36, 520 36, 526 51" class="alt thin" />
			<text x="510" y="28" class="lab">SNP inside it</text>
			<text x="640" y="72" class="lab">2.8 kb insertion</text>
			<!-- another SNP -->
			<path d="M650 130 C 654 112, 672 112, 676 130" class="alt" />
			<text x="663" y="102" class="lab">SNP</text>
			<text x="20" y="150" class="axis">reference</text>

			<!-- after -->
			<text x="14" y="200" class="cap">Simplify on: variants under 50 bp folded away</text>
			<line x1="20" y1="300" x2="740" y2="300" class="ref" />
			<path d="M470 300 C 400 200, 620 200, 550 300" class="alt" />
			<text x="640" y="246" class="lab">2.8 kb insertion</text>
			<text x="125" y="286" class="gone">folded</text>
			<text x="265" y="286" class="gone">folded</text>
			<text x="510" y="212" class="gone">folded</text>
			<text x="663" y="286" class="gone">folded</text>
			<text x="20" y="320" class="axis">reference</text>
		</svg>
		<figcaption>
			A made-up locus. The three SNPs and the 30 bp deletion are under the threshold and fold into the allele beside
			them; the 2.8 kb insertion stays, as one node.
		</figcaption>
	</figure>

	<div class="pair">
		<figure>
			<img src="{base}/about/c4-simplify-off.png" alt="C4A and C4B with Simplify off" />
			<figcaption>C4A and C4B, Simplify off: 4,990 nodes</figcaption>
		</figure>
		<figure>
			<img src="{base}/about/c4-simplify-on.png" alt="C4A and C4B with Simplify on" />
			<figcaption>Simplify on: 29 nodes</figcaption>
		</figure>
	</div>

	<h2 id="rule">The rule</h2>
	<p>
		Two alleles at a site are drawn as one when they differ only by variants under the threshold. The threshold is
		50 bp by default, the usual line between small variants and structural variants, and it is set under Simplify
		in the graph's settings (changing it runs the query again).
	</p>
	<p>
		A site is measured by its longest path, not its shortest. A deletion of 3 kb is large, although the allele
		that carries it has no bases there at all.
	</p>

	<h2 id="stages">The two stages</h2>
	<ol class="steps">
		<li>
			<b>Small bubbles on the reference collapse onto it.</b> A bubble (a place where the graph leaves the
			reference and comes back) collapses when its longest path from entry to exit is under the threshold. The
			deletion of a long reference stretch is therefore kept: its longest path is the reference's. So is a bubble
			with a node that a walk starts or ends on.
		</li>
		<li>
			<b>Each haplotype's allele is folded into one that is kept.</b> The graph is cut into sites along the
			reference, and each haplotype's allele at a site is read from its walk. The reference allele is kept first,
			then the most carried. Every other allele folds into the first kept allele it differs from by no variant
			of the threshold or more; an allele with no such match is kept itself. The site then keeps only the kept
			alleles' nodes and links, and each walk is rewritten to go through its kept allele.
		</li>
		<li>
			<b>Unbranching runs are merged.</b> Nodes left in a row with nothing branching between them become one node,
			which is why a simplified node can stand for many nodes of the full graph.
		</li>
	</ol>
	<p>
		The reference is the anchor throughout: its sequence is unchanged, and it is never folded into another allele.
	</p>

	<h2 id="kept">What is never lost</h2>
	<ul>
		<li>Every link drawn is one that at least one haplotype uses.</li>
		<li>Every haplotype is still a path through the simplified graph.</li>
		<li>No haplotype is moved onto an allele that differs from its own by a variant of the threshold or more.</li>
		<li>
			A node that a walk starts or ends on is kept, however small. A walk's end is evidence (an assembly broke
			there), so it is not folded away.
		</li>
		<li>
			An allele that leaves the window, or stops inside a site, only folds into alleles that start and stop at the
			same place, so no exit from the locus disappears.
		</li>
		<li>
			Node colors still count walks. The number on a simplified node is the walks that pass through it after
			folding, so the walks of a folded SNP are counted on the allele they were folded into.
		</li>
	</ul>
	<p class="note">
		What is lost is the small variants themselves, in the graph view only. A haplotype drawn on the reference
		allele may differ from the reference by SNPs and short indels there.
	</p>

	<h2 id="detail">Where the folded detail still shows</h2>
	<ul>
		<li>
			<b>The pileup</b> always reads the full graph: every node and every base, whatever Simplify is set to. While
			it is open, the stretch it shows is also drawn unsimplified in the graph view (by itself where that is 50 nodes
			or fewer).
		</li>
		<li>
			<b>Simplify: Off, in this view</b>: zoom in on a stretch and choose Off. Every node of that stretch is
			drawn, and the rest of the graph stays simplified. It stays as it is while you move about the graph, until
			you choose On again.
		</li>
		<li>
			<b>Simplify: Off</b> with the whole locus in view draws every node of the locus, where the locus is small
			enough to draw.
		</li>
		<li>
			<b>The counts button</b> at the top of the global rail gives nodes and links both as shown and unsimplified.
		</li>
	</ul>
	<p>
		A variant call that sits on a folded node has no node of its own to be drawn on. Calls on the reference are
		drawn in the band under the graph either way; a call inside an insertion needs Simplify off, or the pileup, to
		be seen on its own node.
	</p>

	<h2 id="link">In a link</h2>
	<table>
		<thead>
			<tr><th>Parameter</th><th>What it does</th></tr>
		</thead>
		<tbody>
			<tr><td><code>simplify=50</code></td><td>The threshold in bp (50 is the default).</td></tr>
			<tr><td><code>simplify=off</code></td><td>The full graph.</td></tr>
			<tr><td><code>expand=chr5:70,925,000-70,926,000</code></td><td>With Simplify on, this stretch alone is drawn in full.</td></tr>
		</tbody>
	</table>

	<h2>The code</h2>
	<p>
		Simplify runs inside the query, in WebAssembly, before the graph reaches the page: the Rust crate
		<code>crates/reduce</code> in the
		<a href="https://github.com/MariaNattestad/graphoscope" target="_blank" rel="noopener">Graphoscope repository</a>
		(<code>simplify.rs</code> for the first stage, <code>alleles.rs</code> for the second). The
		<a href="{base}/playground">playground</a> runs it on small made-up graphs, each with the result it is expected
		to give.
	</p>
</main>

<style>
	main {
		max-width: 820px;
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
	h2 {
		margin: 2rem 0 0.6rem;
		font-size: 1.15rem;
		color: #1f2430;
	}
	.back {
		margin: 0 0 1rem;
		font-size: 0.9rem;
	}
	.lead {
		font-size: 1rem;
		color: #1f2430;
		margin: 0;
	}
	p,
	td,
	li {
		font-size: 0.93rem;
	}
	a {
		color: #4338ca;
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
	figure {
		margin: 1.2rem 0;
	}
	figure svg,
	figure img {
		display: block;
		width: 100%;
		height: auto;
		background: #0b0d12;
		border-radius: 10px;
	}
	figcaption {
		font-size: 0.82rem;
		color: #6b7280;
		margin-top: 0.35rem;
	}
	.cap {
		fill: #e5e7eb;
		font: 600 13px system-ui, sans-serif;
	}
	.lab {
		fill: #cbd5e1;
		font: 11px system-ui, sans-serif;
		text-anchor: middle;
	}
	.gone {
		fill: #64748b;
		font: italic 11px system-ui, sans-serif;
		text-anchor: middle;
	}
	.axis {
		fill: #94a3b8;
		font: 10px ui-monospace, Menlo, monospace;
	}
	.ref {
		stroke: #f8fafc;
		stroke-width: 4;
		stroke-linecap: round;
	}
	.gap {
		stroke: #0b0d12;
		stroke-width: 0;
	}
	.alt {
		fill: none;
		stroke: #f5b82e;
		stroke-width: 4;
		stroke-linecap: round;
	}
	.alt.thin {
		stroke-width: 3;
	}
	.del {
		fill: none;
		stroke: #94a3b8;
		stroke-width: 1.5;
	}
	.pair {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 1rem;
	}
	.steps li {
		margin-bottom: 0.6rem;
	}
	table {
		width: 100%;
		border-collapse: collapse;
		margin: 1rem 0;
	}
	th {
		text-align: left;
		font-size: 0.78rem;
		text-transform: uppercase;
		letter-spacing: 0.04em;
		color: #6b7280;
	}
	th,
	td {
		padding: 0.5rem 0.6rem;
		border-bottom: 1px solid #e5e7eb;
		vertical-align: top;
	}
	@media (max-width: 640px) {
		.pair {
			grid-template-columns: 1fr;
		}
	}
</style>
