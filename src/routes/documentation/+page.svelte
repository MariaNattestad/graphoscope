<script lang="ts">
	// The documentation hub (was /about): what Graphoscope is, with pictures, and
	// one line for every documentation page. The top bar's Documentation link
	// opens it in a new tab. Each page below owns one topic; link to it rather
	// than repeat it here.
	import { base } from '$app/paths';
	import { pageTitle } from '$lib/pageTitle';
	import { EXAMPLES, exampleHref } from '$lib/examples';

	const hg003 = EXAMPLES.find((e) => e.id === 'hg003')!;
</script>

<svelte:head>
	<title>{pageTitle('Graphoscope documentation: HPRC pangenome graph viewer')}</title>
	<meta
		name="description"
		content="Documentation for Graphoscope, a browser-based viewer for the HPRC human pangenome graph by Maria Nattestad: what it draws, how it works, a sample's reads and variant calls over the graph, and the parameters for links and agents."
	/>
</svelte:head>

<main>
	<p class="back"><a href="{base}/">← Back to Graphoscope</a></p>
	<h1>Graphoscope documentation</h1>
<p class="lead">
				<b>Graphoscope</b>, by <a href="https://github.com/MariaNattestad">Maria Nattestad</a>, is a visualization tool for pangenomes, built to make pangenome graphs accessible
				to everyone who works with human genomes. It uses a reference-anchored layout to show the pangenome graph
				structure, and has tons of features for exploring the graph and inspecting all the underlying data.
				In addition to the graph itself, Graphoscope can show read alignments (GAF) and variants (gRef VCF) in the
				graph's coordinates, showing full IGV-style read pileups with the graph's context and haplotype walks to
				compare against.
			</p>

			<p class="try">Try the <a href="{base}/tutorial">tutorial</a> →</p>

			<nav class="docs" aria-label="Documentation pages">
				<ul>
					<li>
						<a href="{base}/documentation/reads-and-variants">Reads and variants</a> <span class="beta">Beta</span>: lay
						a sample's reads and calls over the graph. Supported formats, which graph to align to, and how to make your
						own files.
						<ul>
							<li>
								<a href="{base}/documentation/hg003">The HG003 example</a>: how the hosted reads and call sets were
								made, what gRef coordinates are, and the example loci.
							</li>
						</ul>
					</li>
					<li>
						<a href="{base}/documentation/simplify">How Simplify works</a>: what is folded away, what is always kept,
						and where the folded detail still shows.
					</li>
					<li>
						<a href="{base}/documentation/gfaidx">gfaidx indexes</a> (experimental): build, host and open a gfaidx
						index on <a href="{base}/gfaidx">/gfaidx</a>.
					</li>
					<li>
						Automation and AI-friendly
						<ul>
							<li><a href="{base}/llms.txt">llms.txt</a>: every URL parameter, for links, scripts and AI agents.</li>
							<li><a href="{base}/api">/api</a>: the same query as JSON numbers, without drawing.</li>
						</ul>
					</li>
				</ul>
			</nav>

			<figure>
				<img src="{base}/about/lpa.png" alt="LPA on CHM13 across all 465 HPRC haplotypes, simplified from 27,534 nodes to 123" />
				<figcaption>
					LPA on CHM13 across all 465 HPRC haplotypes, simplified from 27,534 nodes to 123, in the
					browser. The loops and arcs are LPA's KIV-2 repeat: 5.5 kb units whose copy number varies
					widely between people (fewer copies mean higher Lp(a), a heart-disease risk factor).
				</figcaption>
			</figure>

			<h3>Simplify a tangle into its structure</h3>
			<div class="section">
				<p>
					Real loci are dense. Reference-guided simplification pops small variants and merges
					unbranching runs, so the large-scale structure shows. At C4A and C4B, 4,990 nodes become 29.
					<a href="{base}/documentation/simplify">How Simplify works →</a>
				</p>
				<div class="pair">
					<figure>
						<img src="{base}/about/c4-simplify-off.png" alt="C4A and C4B with simplification off" />
						<figcaption>Simplify off: 4,990 nodes</figcaption>
					</figure>
					<figure>
						<img src="{base}/about/c4-simplify-on.png" alt="C4A and C4B with simplification on" />
						<figcaption>Simplify on: 29 nodes</figcaption>
					</figure>
				</div>
				<p>
					C4A and C4B sit in tandem RCCX modules, and each C4 gene is long (L) or short (S) depending on
					a HERV-K(C4) retrovirus in intron 9 (Blanchong et al. 2000, <i>J Exp Med</i> 191:2183).
					Graphoscope recovers that known structure, and each walk reads as one of the published
					arrangements.
				</p>
			</div>

			<h3>Trace individual haplotypes</h3>
			<div class="section">
				<figure>
					<img src="{base}/about/trace-walk.png" alt="An insertion on chr20 with the 49 walks through it traced" />
				</figure>
				<p>
					Hover a node to trace every walk through it, each in its own color. This 689 bp insertion on chr20 is carried by 49 walks, traced here around its loop and along the reference (<code>hover=walks</code> in a link). The disco-walks button left of the
					graph flashes many haplotype walks in rapid succession.
				</p>
			</div>

			<h3>Inspect bubbles</h3>
			<div class="section">
				<figure>
					<img src="{base}/about/inspect-bubble.png" alt="A 6,233 bp LINE-1 insertion next to HLA-A, carried by 6 haplotypes" />
				</figure>
				<p>
					Click a bubble for its size: next to HLA-A, a 6,233 bp LINE-1 insertion carried by 6
					haplotypes. Each bubble shows its longest and shortest paths and its reference span, giving
					an overview of how much variation each locus has.
				</p>
			</div>

			<h3>Drop down to the bases</h3>
			<div class="section">
				<figure>
					<img src="{base}/about/msa.png" alt="Base-level multiple sequence alignment lined up with the graph" />
				</figure>
				<p>
					The pileup shows individual bases, lined up with the graph above, for detailed comparison
					of haplotypes: every distinct walk is a row, and a sample's reads and calls go under them.
				</p>
			</div>

			<h3>A sample's reads and variant calls <span class="beta">Beta</span></h3>
			<div class="section">
				<p>
					Give Graphoscope a sample's reads aligned to the graph (GAF) and its variant calls (a gRef VCF, or any VCF on
					the reference) and it draws them over the graph: read depth along every node, a dot per call under the graph
					for each caller, and below, an IGV-style pileup. The pileup runs along the graph's own sequence, inserted
					sequence included, with the haplotype walks above the reads to compare against. These are HG003's
					Illumina reads with calls from vg call and pangenome-aware DeepVariant.
				</p>
				<div class="pair">
					<figure>
						<a href="{base}/documentation/reads-deletion.webp"
							><img src="{base}/documentation/reads-deletion.webp" alt="A 2.7 kb deletion: the reads jump the deleted stretch and depth drops to zero" /></a
						>
						<figcaption>
							A 2.7 kb deletion on both copies. Depth drops to zero and every read jumps the deleted stretch, like
							the 52 walks that skip it. <a href={exampleHref(base, hg003, 'chr20:43643100-43646100')}>Open →</a>
						</figcaption>
					</figure>
					<figure>
						<a href="{base}/documentation/reads-ref-odd.webp"
							><img src="{base}/documentation/reads-ref-odd.webp" alt="A 1.3 kb insertion that every walk and both copies of HG003 carry, with reads running through it" /></a
						>
						<figcaption>
							Every walk carries 1.3 kb that GRCh38 lacks, and so does HG003: the reads run straight through it.
							vg call calls it, with a call inside; DeepVariant, on GRCh38 positions, cannot.
							<a href={exampleHref(base, hg003, 'chr20:38356095-38356215')}>Open →</a>
						</figcaption>
					</figure>
					<figure>
						<a href="{base}/documentation/reads-insertion.webp"
							><img src="{base}/documentation/reads-insertion.webp" alt="A 1.5 kb insertion in two versions, with the reads laid along the inserted sequence" /></a
						>
						<figcaption>
							A 1.5 kb insertion in two versions, one on each copy. The reads lie along the inserted sequence, under
							the walks that carry it. <a href={exampleHref(base, hg003, 'chr20:36396288-36396408')}>Open →</a>
						</figcaption>
					</figure>
					<figure>
						<a href="{base}/documentation/reads-grouped.webp"
							><img src="{base}/documentation/reads-grouped.webp" alt="The same reads grouped by two picked walks: 166 fit one, 193 the other, 247 either" /></a
						>
						<figcaption>
							The same place with two walks picked (a click on each): the reads sort by which one each fits, 166 and
							193, with 247 fitting both equally.
						</figcaption>
					</figure>
				</div>
				<p>
					Start with the <a href="{base}/tutorial">tutorial</a>; to bring your own files, see
					<a href="{base}/documentation/reads-and-variants">reads and variants</a>.
				</p>
			</div>

			<h3>Bring your own graph</h3>
			<div class="section">
				<p>
					Drop any GFA file on the <a href="{base}/gfa">GFA viewer</a>: GFA 1.1 walks, GFA 1.0 paths
					(vg, odgi), minigraph rGFA, or a bare assembly graph. It is parsed in your browser and never
					uploaded.
				</p>
				<div class="pair">
					<figure>
						<img src="{base}/about/fly.png" alt="Cyp6g1 in D. melanogaster across 16 strains" />
						<figcaption>Cyp6g1 across 16 fruit fly strains, with the dm6 reference as the axis.</figcaption>
					</figure>
					<figure>
						<img src="{base}/about/assembly-graph.png" alt="Bandage's plasmid test assembly" />
						<figcaption>Bandage's plasmid test assembly in a reference-free layout.</figcaption>
					</figure>
				</div>
			</div>

			<h3>How it works</h3>
			<div class="section">
				<p>
					The graphs are the Human Pangenome Reference Consortium's (HPRC) Release 2 pangenomes
					(v2.1 Minigraph-Cactus:
					<a href="https://42basepairs.com/browse/s3/human-pangenomics/pangenomes/freeze/release2/minigraph-cactus/v2.1/hprc-v2.1-mc-grch38">GRCh38-based</a>
					and
					<a href="https://42basepairs.com/browse/s3/human-pangenomics/pangenomes/freeze/release2/minigraph-cactus/v2.1/hprc-v2.1-mc-chm13">CHM13-based</a>,
					each read from its <code>.gbz.db</code> file), which are several gigabytes each. Rather than download one, Graphoscope uses
					<a href="https://github.com/jltsiren/gbz-base">GBZ-base</a>, which stores the graph in a
					database that can be searched by position. A small WebAssembly program runs in your browser
					and fetches only the few megabytes covering the region you asked for, straight from the
					public HPRC bucket. Before drawing, it simplifies the region against the reference path, folding
					small variants together so the larger structure is easy to see. Nothing is uploaded and there
					is no server.
				</p>
			</div>

			<h3>Acknowledgements</h3>
			<ul class="ack-list">
				<li>
					<b>The Human Pangenome Reference Consortium (HPRC)</b> and the
					<b>Minigraph-Cactus</b> team for building and openly releasing the pangenome graphs shown
					here.
				</li>
				<li>
					<b>GBZ-base</b> and the <b>vg</b> toolkit (Jouni Sirén and colleagues) for the
					<code>.gbz.db</code> format and the library that makes coordinate queries over a graph
					possible.
				</li>
				<li>
					<b>browser_wasi_shim</b> (@bjorn3) for running the WASI query binary in the browser.
				</li>
				<li>
					<b>Bandage</b> for the strand-like node rendering style that the reference-anchored graph
					layout draws inspiration from.
				</li>
				<li><b>42basepairs</b> for the range-request idea that this is modelled on.</li>
				<li>Gene coordinates from <b>GENCODE</b> (GRCh38) and the <b>T2T-CHM13v2.0</b> annotation.</li>
			</ul>
</main>

<style>
	main {
		max-width: 760px;
		margin: 0 auto;
		padding: 1.5rem 16px 4rem;
		font-family: system-ui, sans-serif;
		color: #444;
	}
	h1 {
		font-size: 1.5rem;
		color: #1f2430;
	}
	h3 {
		margin: 1.6rem 0 0.5rem;
		font-size: 1.05rem;
		color: #1f2430;
	}
	.back {
		margin: 0 0 1rem;
		font-size: 0.9rem;
	}
	.lead {
		margin: 0;
		font-size: 1rem;
		line-height: 1.6;
		color: #1f2430;
	}
	.section p {
		margin: 0 0 0.8rem;
		font-size: 0.95rem;
		line-height: 1.6;
	}
	.docs {
		margin: 1.2rem 0 0.5rem;
		padding: 0.7rem 1rem;
		border: 1px solid #e3e7ee;
		border-radius: 8px;
		background: #f8f9fc;
	}
	.try {
		margin: 1rem 0 0;
		font-size: 1rem;
		font-weight: 600;
	}
	.docs ul ul {
		padding-left: 1.2rem;
		list-style: circle;
	}
	.docs ul {
		margin: 0;
		padding-left: 1.1rem;
		font-size: 0.93rem;
		line-height: 1.7;
	}
	.beta {
		vertical-align: middle;
		font-size: 0.65rem;
		font-weight: 700;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		color: #4c1d95;
		background: #fde68a;
		border-radius: 999px;
		padding: 0.1rem 0.5rem;
	}
	.ack-list {
		margin: 0.4rem 0 0;
		padding-left: 1.1rem;
		font-size: 0.9rem;
		line-height: 1.7;
	}
	figure {
		margin: 1rem 0;
	}
	figure img {
		width: 100%;
		height: auto;
		display: block;
		border: 1px solid #e3e7ee;
		border-radius: 8px;
	}
	figcaption {
		margin-top: 0.4rem;
		font-size: 0.85rem;
		line-height: 1.5;
		color: #666;
	}
	.pair {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 1rem;
	}
	.pair figure {
		margin: 0.5rem 0;
	}
	@media (max-width: 560px) {
		.pair {
			grid-template-columns: 1fr;
		}
	}
	code {
		overflow-wrap: anywhere;
		background: #eef1f5;
		padding: 0 4px;
		border-radius: 4px;
		font-size: 0.9em;
	}
</style>
