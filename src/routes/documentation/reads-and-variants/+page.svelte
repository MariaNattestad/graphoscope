<script lang="ts">
	// Reads and variants (was /experimental/guide): how to bring a sample's reads
	// and variant calls, the supported formats, how to make them and the software
	// we use, and the one rule that matters (the graph the reads were aligned to is
	// the graph you view). This page owns formats and making your own files; the
	// HG003 example and gRef are on /documentation/hg003, URL parameters in
	// llms.txt. Linked from the beta badge and query menu, the Sample and Reads
	// tabs, the pileup and call card (#walks), and the graph-mismatch warning
	// (#match). Keep the section ids: the app links them.
	import { base } from '$app/paths';
	import { pageTitle } from '$lib/pageTitle';
	import { EXAMPLES, exampleHref } from '$lib/examples';

	const hg003 = EXAMPLES.find((e) => e.id === 'hg003')!;
	const example = exampleHref(base, hg003);
	const MANIFEST = `{
  "name": "SAMPLE on HPRC v2.1",
  "graph": { "url": "graph.gbz.db", "reference": "grch38" },
  "samples": [
    { "name": "SAMPLE",
      "coverage": "SAMPLE.cov.db",
      "calls": "SAMPLE.vcf.gz",
      "reads": "SAMPLE.{contig}.gaf.db",
      "readsWide": "SAMPLE.{contig}.wide.gaf.db",
      "readsContigs": ["chr20", "chr21"] }
  ]
}`;
</script>

<svelte:head>
	<title>{pageTitle('Reads and variant calls over a pangenome graph: what to bring · Graphoscope')}</title>
	<meta
		name="description"
		content="What Graphoscope needs to lay a sample's sequencing reads and variant calls over an HPRC pangenome graph: which files, how to build them, and why the reads must be aligned to the graph you view."
	/>
</svelte:head>

<main>
	<p class="back"><a href="{base}/documentation">← Documentation</a> · <a href="{base}/">Open Graphoscope</a></p>
	<h1>Reads and variants <span class="beta">Beta</span></h1>
	<p class="beta-note">
		<b>This is in beta.</b> Variant calling within a pangenome graph is still being actively developed, and so
		are the formats for it: there is no settled standard yet for a call in graph coordinates, so what is
		supported here may change. Below is what works today and the software we have been using to make it.
	</p>
	<p class="lead">
		Graphoscope draws a sample's reads and calls on the pangenome itself: a ribbon of read depth along every
		node, every link as thick as the reads that cross it, a pileup of reads base by base, and the sample's
		variant calls as dots. None of it is needed to view the graph. <b>Bring only what you have</b>; each
		file adds one thing, and the rest simply isn't drawn.
	</p>

	<h2 id="formats">What you need</h2>
	<div class="diagram-wrap">
		<svg viewBox="0 0 760 452" role="img" aria-labelledby="dg-title dg-desc" class="diagram">
			<title id="dg-title">What Graphoscope needs, from sequencing reads to a link</title>
			<desc id="dg-desc"
				>Reads are aligned to a graph. The same alignments become up to three optional files: reads,
				coverage and calls. They sit on a static host, a dataset manifest names them, and a Graphoscope
				link opens them. The graph the reads were aligned to must be the graph you view.</desc
			>
			<defs>
				<marker id="ar" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto">
					<path d="M0 1 L9 5 L0 9 z" class="arrowhead" />
				</marker>
			</defs>

			<!-- Row 1: graph, aligner, reads -->
			<rect x="20" y="20" width="220" height="74" rx="10" class="box graph" />
			<text x="130" y="44" class="t b">Graph</text>
			<text x="130" y="62" class="t s">HPRC GRCh38 or CHM13: built in</text>
			<text x="130" y="78" class="t s">or your own .gbz → .gbz.db</text>

			<rect x="270" y="20" width="220" height="74" rx="10" class="box" />
			<text x="380" y="44" class="t b">Align the reads</text>
			<text x="380" y="62" class="t s">vg giraffe -Z graph.gbz</text>
			<text x="380" y="78" class="t s">→ alignments (GAF or GAM)</text>

			<rect x="520" y="20" width="220" height="74" rx="10" class="box" />
			<text x="630" y="44" class="t b">Sequencing reads</text>
			<text x="630" y="62" class="t s">FASTQ, short or long</text>
			<text x="630" y="78" class="t s">of one sample</text>

			<path d="M240 57 H268" class="line same" marker-end="url(#ar)" />
			<path d="M520 57 H492" class="line" marker-end="url(#ar)" />
			<rect x="196" y="100" width="170" height="24" rx="12" class="pill-warn" />
			<text x="281" y="116" class="t s w">same graph, same node IDs</text>
			<path d="M130 94 V112 H196" class="line same" fill="none" />
			<path d="M366 112 H380 V94" class="line same" fill="none" />

			<!-- Row 2: the three outputs -->
			<path d="M380 94 V134" class="line hid" />
			<path d="M130 146 H630" class="line" fill="none" />
			<path d="M380 126 V146" class="line" />
			<path d="M130 146 V160" class="line" marker-end="url(#ar)" />
			<path d="M380 146 V160" class="line" marker-end="url(#ar)" />
			<path d="M630 146 V160" class="line" marker-end="url(#ar)" />

			<rect x="20" y="162" width="220" height="92" rx="10" class="box opt" />
			<text x="130" y="186" class="t b">reads.gaf.db</text>
			<text x="130" y="204" class="t s">gafsort · gaf2db --ref-free</text>
			<text x="130" y="224" class="t get">Pileup: every read,</text>
			<text x="130" y="240" class="t get">base by base</text>

			<rect x="270" y="162" width="220" height="92" rx="10" class="box opt" />
			<text x="380" y="186" class="t b">sample.cov.db</text>
			<text x="380" y="204" class="t s">graphoscope-index coverage</text>
			<text x="380" y="224" class="t get">Depth ribbons and read counts</text>
			<text x="380" y="240" class="t get">on links, at any zoom</text>

			<rect x="520" y="162" width="220" height="92" rx="10" class="box opt" />
			<text x="630" y="186" class="t b">calls.vcf.gz (gRef)</text>
			<text x="630" y="204" class="t s">vg call · bgzip · tabix</text>
			<text x="630" y="224" class="t get">Variant dots and the call list,</text>
			<text x="630" y="240" class="t get">one color per caller</text>

			<text x="20" y="152" class="t tag" text-anchor="start">each one optional</text>

			<!-- Row 3: host -->
			<path d="M130 254 V286" class="line" marker-end="url(#ar)" />
			<path d="M380 254 V286" class="line" marker-end="url(#ar)" />
			<path d="M630 254 V286" class="line" marker-end="url(#ar)" />
			<rect x="20" y="288" width="720" height="50" rx="10" class="box host" />
			<text x="380" y="311" class="t b">A static file host</text>
			<text x="380" y="328" class="t s">S3, GitHub Pages, any server that allows CORS and Range requests: no backend, nothing uploaded to us</text>

			<!-- Row 4: manifest and link -->
			<path d="M200 338 V368" class="line" marker-end="url(#ar)" />
			<rect x="20" y="370" width="360" height="64" rx="10" class="box" />
			<text x="200" y="394" class="t b">dataset.json</text>
			<text x="200" y="412" class="t s">one small file that names all of the above</text>
			<path d="M380 402 H408" class="line" marker-end="url(#ar)" />
			<rect x="410" y="370" width="330" height="64" rx="10" class="box link" />
			<text x="575" y="394" class="t b link-t">Graphoscope link</text>
			<text x="575" y="412" class="t s link-t">/?dataset=…/dataset.json&amp;locus=…</text>
		</svg>
	</div>

	<table>
		<thead>
			<tr><th>File</th><th>Needed?</th><th>What you get</th></tr>
		</thead>
		<tbody>
			<tr>
				<td><b>Graph</b></td>
				<td>Always, but the two HPRC graphs are built in</td>
				<td>The picture the rest is drawn on. It must be the graph the reads were aligned to
					(<a href="#match">more below</a>).</td>
			</tr>
			<tr>
				<td><b>Reads</b> <code>.gaf.db</code></td>
				<td>Optional</td>
				<td>The pileup. Alone, it also gives depth for windows up to 500 kb.</td>
			</tr>
			<tr>
				<td><b>Coverage</b> <code>.cov.db</code></td>
				<td>Optional, recommended</td>
				<td>Depth ribbons at any width, in a few requests. Reads are then fetched only when the pileup opens.</td>
			</tr>
			<tr>
				<td><b>Calls</b> <code>.vcf.gz</code></td>
				<td>Optional</td>
				<td>
					A <b>gRef VCF</b> from vg: every record names its graph site, so its calls are dots on the graph's own
					alleles, inside insertions too. Any other caller's VCF works as well: its variants are drawn in its
					caller's row of the band under the graph, along the reference.
				</td>
			</tr>
		</tbody>
	</table>

	<div class="figure-one">
		<figure>
			<img
				src="{base}/data/reads-small-indels.png"
				alt="HG003's reads at a 29 bp insertion and a 44 bp deletion on chr20, with each caller's calls in a row above them"
			/>
			<figcaption>
				<b>Reads.</b> The pileup at a 29 bp insertion and a 44 bp deletion in HG003: reads lying on an allele off
				the reference are gold, a deletion is a white line across the read, and each caller's calls have a row
				above the reads.
			</figcaption>
		</figure>
	</div>

	<p>
		Try one that is built: <a href={example}>HG003, 40× Illumina, at a 2.7 kb deletion on chr20</a> (reads,
		coverage and calls, streamed by range request: a few hundred kB for the window). Its calls come from two
		callers side by side: vg call's gRef VCF, drawn on the graph, and pangenome-aware DeepVariant on GRCh38
		positions, in its own row of the band under the graph. <a href="{base}/documentation/hg003">How the HG003
		example was made</a>; <a href="{base}/documentation/hg003#loci">its example loci</a>; the
		<a href="{base}/tutorial">tutorial</a>.
	</p>

	<h2 id="dots">Call dots</h2>
	<p>
		Each call is a dot on the node its allele sits on, in its call set's color: every caller has its own color,
		the same as its row in the band and in the pileup, so two callers' calls at one site can be told apart. A half
		disc is one copy (heterozygous), a whole disc both copies. Graphoscope does not judge whether a called allele
		is new: it draws what the VCF says, and the bar's Details row counts the walks that spell each allele.
	</p>
	<div class="diagram-wrap">
		<svg viewBox="0 0 760 90" role="img" aria-label="Two callers' dots on one node: a half disc for one copy and a whole disc for both, one color per caller" class="diagram small">
			<rect x="230" y="34" width="300" height="24" rx="5" class="seg" />
			<path d="M330 22 a12 12 0 0 1 0 24 z" class="dot c1" />
			<circle cx="330" cy="34" r="12" class="dot-ring c1s" />
			<circle cx="430" cy="34" r="12" class="dot c2" />
			<text x="330" y="80" class="t s">caller A · one copy (0/1)</text>
			<text x="430" y="80" class="t s">caller B · both copies (1/1)</text>
		</svg>
	</div>

	<h2 id="walks">Walks, not haplotypes</h2>
	<div class="diagram-wrap">
		<svg viewBox="0 0 760 150" role="img" aria-label="One haplotype from an assembly is two contigs, so in the window it is stored as two walks" class="diagram">
			<text x="20" y="24" class="t b" text-anchor="start">One haplotype (one assembly copy)</text>
			<rect x="20" y="36" width="300" height="14" rx="4" class="read" />
			<rect x="340" y="36" width="400" height="14" rx="4" class="read" />
			<text x="170" y="68" class="t s">contig 1</text>
			<text x="540" y="68" class="t s">contig 2</text>
			<rect x="230" y="82" width="300" height="56" rx="8" class="box" />
			<text x="380" y="100" class="t s">the window shown</text>
			<path d="M230 120 H320" class="line same" />
			<path d="M340 120 H530" class="line same" />
			<text x="275" y="134" class="t s w">walk 1</text>
			<text x="435" y="134" class="t s w">walk 2</text>
		</svg>
	</div>
	<p>
		A haplotype is one copy of a genome, from one assembly. In the graph it is stored as one or more walks
		(W-lines), because an assembly comes in contigs and a contig can leave a window and come back into it. The
		hosted locus extracts (made with gbz-base) do not say which haplotype each walk belongs to, so Graphoscope
		counts walks: “N of M walks”, “M pangenome walks” over the pileup, and a group of unnamed walks by its count
		(“140 walks”). A count of walks can be higher than the number of haplotypes. The GRCh38 reference walk is not
		counted.
	</p>

	<h2 id="match">Use the graph the reads were aligned to</h2>
	<p>
		Reads, coverage and calls say <i>where</i> by node number, and a node number means nothing in another
		graph: the same number is a different stretch of sequence in another build, another release, or the
		same release rebuilt without a sample. So whatever you view them on has to be the graph the aligner
		used, down to the node IDs.
	</p>

	<div class="diagram-wrap">
		<svg viewBox="0 0 760 150" role="img" aria-label="The same reads over two graphs: node 7 is 104 bp in one and 112 bp in the other" class="diagram">
			<rect x="20" y="14" width="350" height="122" rx="10" class="box ok" />
			<text x="195" y="36" class="t b">Aligned to this graph: it fits</text>
			<rect x="40" y="52" width="60" height="22" rx="4" class="seg" />
			<rect x="104" y="52" width="104" height="22" rx="4" class="seg hot" />
			<rect x="212" y="52" width="60" height="22" rx="4" class="seg" />
			<text x="70" y="68" class="t s">6</text>
			<text x="156" y="68" class="t s">7 · 104 bp</text>
			<text x="242" y="68" class="t s">8</text>
			<rect x="104" y="84" width="104" height="8" rx="3" class="read" />
			<text x="195" y="116" class="t s">the read says its walk is 104 bp;</text>
			<text x="195" y="130" class="t s">node 7 is 104 bp. Drawn.</text>

			<rect x="390" y="14" width="350" height="122" rx="10" class="box bad" />
			<text x="565" y="36" class="t b w">Another graph: flagged</text>
			<rect x="410" y="52" width="60" height="22" rx="4" class="seg" />
			<rect x="474" y="52" width="112" height="22" rx="4" class="seg hot" />
			<rect x="590" y="52" width="60" height="22" rx="4" class="seg" />
			<text x="440" y="68" class="t s">6</text>
			<text x="530" y="68" class="t s">7 · 112 bp</text>
			<text x="620" y="68" class="t s">8</text>
			<rect x="474" y="84" width="104" height="8" rx="3" class="read" />
			<text x="565" y="116" class="t s w">the read says 104 bp; node 7 here is 112 bp.</text>
			<text x="565" y="130" class="t s w">The read cannot have come from this node.</text>
		</svg>
	</div>

	<p>
		Graphoscope checks this itself. Every alignment records the length of the walk it was aligned to, and in
		the right graph that is exactly the sum of the nodes' lengths. If the reads on a window disagree with the
		graph shown, a warning opens from the rail at the far left and says so in red, with one read as the example, instead of drawing a picture
		that looks right and is not. Coverage is checked the same way, against the bases its reads left
		uncovered on each node.
	</p>

	<table>
		<thead>
			<tr><th>Graph</th><th>Reads aligned to it fit</th></tr>
		</thead>
		<tbody>
			<tr>
				<td><b>GRCh38-based</b> (built in)<br /><code>hprc-v2.1-mc-grch38.gbz</code></td>
				<td>Align to this file (<a href="https://42basepairs.com/browse/s3/human-pangenomics/pangenomes/freeze/release2/minigraph-cactus/v2.1/hprc-v2.1-mc-grch38/hprc-v2.1-mc-grch38.gbz">in the HPRC bucket, on 42basepairs</a>).
					The release also publishes a <code>.d46</code> build with ready-made giraffe indexes: reads aligned to
					that one fit only if its node IDs are this graph's. Graphoscope will tell you; if not, make its
					database too (<code>gbz2db</code>) and give it as the Graph.</td>
			</tr>
			<tr>
				<td><b>CHM13-based</b> (built in)<br /><code>hprc-v2.1-mc-chm13.gbz</code></td>
				<td>Likewise, from <a href="https://42basepairs.com/browse/s3/human-pangenomics/pangenomes/freeze/release2/minigraph-cactus/v2.1/hprc-v2.1-mc-chm13"><code>hprc-v2.1-mc-chm13/</code></a>. Choose <i>CHM13-based</i> in the query menu.</td>
			</tr>
			<tr>
				<td><b>Any other GBZ</b>: a benchmark build, a haplotype-sampled graph, your own</td>
				<td>Make its database with <code>gbz2db graph.gbz</code>, host it, and give its URL as the
					<b>Graph</b> (or in the manifest). Alignments to the same GBZ fit; the stock HPRC graph does not.</td>
			</tr>
		</tbody>
	</table>
	<p class="note">
		How the HG003 example's reads were aligned and its calls placed on the stock GRCh38-based graph is on
		<a href="{base}/documentation/hg003">its own page</a>.
	</p>

	<h2 id="software">The software we use</h2>
	<p>
		The hosted examples were made with these. Other tools that write the same formats should work, but these
		are the ones we have tested.
	</p>
	<table>
		<thead>
			<tr><th>Step</th><th>Software</th><th>Makes</th></tr>
		</thead>
		<tbody>
			<tr>
				<td>Align reads to the graph</td>
				<td><a href="https://github.com/vgteam/vg">vg giraffe</a></td>
				<td><a href="https://github.com/vgteam/vg/blob/master/doc/static/GAF.md">GAF</a> (or GAM; convert with
					<code>vg convert --gam-to-gaf</code>, or <code>gam2gaf</code> from this project's
					<code>crates/tracks</code>)</td>
			</tr>
			<tr>
				<td>Index the graph and the reads</td>
				<td><a href="https://github.com/jltsiren/gbz-base">GBZ-base</a>: <code>gbz2db</code>, <code>gafsort</code>,
					<code>gaf2db</code></td>
				<td><code>.gbz.db</code> and the reads' <code>.gaf.db</code>, read by range request</td>
			</tr>
			<tr>
				<td>Coverage track</td>
				<td><code>graphoscope-index</code> (<a href="https://github.com/MariaNattestad/graphoscope/tree/main/crates/tracks"
						>this project's <code>crates/tracks</code></a>)</td>
				<td><code>.cov.db</code> (<code>graphoscope-index coverage</code>); <code>split</code> and
					<code>compact</code> prepare a <code>.gaf.db</code> for remote use</td>
			</tr>
			<tr>
				<td>Variant calls on the reference</td>
				<td><a href="https://github.com/google/deepvariant">DeepVariant</a> 1.10, pangenome-aware, on the same
					alignments surjected to GRCh38; any caller's VCF works</td>
				<td><code>.vcf.gz</code> with its <code>.tbi</code> (<code>bgzip</code>, <code>tabix</code>)</td>
			</tr>
			<tr>
				<td>Variant calls in graph coordinates</td>
				<td><a href="https://github.com/vgteam/vg">vg</a> (<code>vg call</code>, <code>vg deconstruct</code>) on a
					graph with <a href="https://github.com/vgteam/vg/wiki/Graph-Coordinates-(gRef)">gRef</a> paths</td>
				<td>A gRef VCF: ordinary VCF, with the graph site in <code>ID</code> (<code>&gt;start&gt;end</code>), each
					allele's node walk in <code>AT</code>, and variants inside insertions on <code>_alt</code> contigs
					(<code>chr20_278_alt:26</code>). <a href="{base}/documentation/hg003#gref">What gRef coordinates are, with a
					picture</a>, and <a href="{base}/documentation/hg003#vgcall">how we ran vg call for the HG003 example</a></td>
			</tr>
		</tbody>
	</table>

	<h2 id="files">Make the files</h2>
	<p>
		The tools are GBZ-base's <code>gafsort</code>, <code>gaf2db</code> and <code>gbz2db</code>
		(<code>cargo install gbz-base</code>), and <code>graphoscope-index</code> from this project's
		<code>crates/tracks</code> (<code>cargo build --release</code>). One script runs the whole chain for a
		sample and writes the manifest.
	</p>
	<ol class="steps">
		<li>
			<b>Align</b> to the GBZ you will view. Skip this if you already have alignments (GAF or GAM).
			<pre>vg giraffe -Z graph.gbz -m graph.min -d graph.dist -f r1.fq.gz -f r2.fq.gz -o gaf | gzip &gt; SAMPLE.gaf.gz</pre>
		</li>
		<li>
			<b>Bring variant calls</b>, if you want them, as a VCF: bgzip it and index it
			(<code>tabix -p vcf calls.vcf.gz</code>), put the <code>.tbi</code> beside it, and give the
			<code>.vcf.gz</code> as the calls. A gRef VCF from vg goes on the graph itself: it declares vg's
			<code>AT</code> field, and each record is placed on the graph's own alleles (by its <code>ID</code> and
			<code>AT</code>, or by its position on the reference), and the bar's Details row counts the walks that spell each allele; a variant inside
			an insertion has a coordinate of its own on an <code>_alt</code> contig. A VCF from any other caller is drawn along the reference. Variants on
			<code>_alt</code> contigs are found with HPRC's gRef segments table, so they are read on the two hosted
			graphs; on a graph of your own, the records on the reference contigs are drawn.
		</li>
		<li>
			<b>Build the tracks.</b> <code>--gbz</code> stores node sequences inside the reads database, which
			makes the pileup fast from a remote host. Leave out what you do not have:
			<pre>scripts/index-sample.sh --sample SAMPLE --out out/ \
    --graph https://example.org/graph.gbz.db --reference grch38 \
    --gbz graph.gbz \
    --reads all=SAMPLE.gaf.gz \
    --calls SAMPLE.vcf.gz</pre>
			One file per chromosome works too: <code>--reads chr20=…gaf.gz --reads chr21=…</code>.
		</li>
		<li>
			<b>Host them.</b> Any static host works if it allows CORS, answers Range requests and does not
			compress <code>.db</code> files. For S3, <code>scripts/publish-dataset.sh BUCKET out/ PREFIX --public</code> sets
			that up and prints the manifest's URL. Check a file by hand:
			<pre>curl -sI -H 'Range: bytes=0-99' -H 'Origin: https://graphoscope.omgenomics.com' URL \
  | grep -iE '^HTTP|content-range|access-control-allow-origin'</pre>
			Expect <code>206</code>, a <code>content-range</code> and an <code>access-control-allow-origin</code>.
		</li>
		<li>
			<b>Open it.</b> In the query menu, under <i>Reads and variants</i>, choose <i>Your own files</i> and paste the manifest's URL in the last row, or link to it:
			<pre>{base}/?dataset=https://example.org/dataset.json&amp;locus=chr20:1559000-1562000</pre>
		</li>
	</ol>

	<h2 id="manifest">The manifest</h2>
	<p>
		<code>index-sample.sh</code> writes it for you. Every URL in it is relative to the manifest, and every key but
		<code>samples</code> is optional. Leave out <code>graph</code> to use the hosted HPRC graph that
		<code>ref</code> picks (right for reads aligned to the stock release graph, and for a VCF alone).
	</p>
	<pre>{MANIFEST}</pre>
	<p>
		To compare callers on one sample, make <code>calls</code> a list:
		<code>[{'{'} "name": "vg call", "url": "a.vcf.gz" {'}'}, {'{'} "name": "DeepVariant", "url": "b.vcf.gz" {'}'}]</code>.
		Each set gets its own color, its own row in the pileup and a switch in the calls menu of the bar between the two views. Short names fit best.
	</p>

	<h2>Files you already have, not a manifest</h2>
	<p>
		Under <i>Your own files</i>, the query menu also takes each file by itself, as a URL or a file picked from your computer (read in place,
		never uploaded). For a local VCF, pick the <code>.vcf.gz</code> and its <code>.tbi</code> together. The same files
		can be linked with <code>reads=</code>, <code>coverage=</code>, <code>calls=</code>, <code>db=</code>
		and <code>sample=</code>; <a href="{base}/llms.txt">llms.txt</a> lists every parameter.
	</p>
</main>

<style>
	main {
		max-width: 800px;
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
	.beta-note {
		color: #78350f;
		background: #fffbeb;
		border: 1px solid #fde68a;
		border-radius: 8px;
		padding: 0.6rem 0.8rem;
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
	pre {
		margin: 0.5rem 0;
		padding: 0.6rem 0.75rem;
		background: #14171f;
		color: #e5e7eb;
		border-radius: 8px;
		overflow-x: auto;
		font-size: 0.8rem;
		line-height: 1.5;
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
	.steps li {
		margin-bottom: 0.9rem;
	}
	.figure-one {
		max-width: 420px;
	}
	figure {
		margin: 0.6rem 0;
	}
	figure img {
		width: 100%;
		border: 1px solid #e5e7eb;
		border-radius: 8px;
	}
	figcaption {
		font-size: 0.8rem;
		color: #6b7280;
		margin-top: 0.3rem;
		line-height: 1.45;
	}

	/* the diagrams */
	.diagram-wrap {
		margin: 1rem 0;
		overflow-x: auto;
	}
	.diagram {
		width: 100%;
		min-width: 560px;
		height: auto;
		font-family: system-ui, sans-serif;
	}
	.box {
		fill: #fff;
		stroke: #c4b5fd;
		stroke-width: 1.5;
	}
	.box.graph {
		fill: #f5f3ff;
		stroke: #7c3aed;
		stroke-width: 2;
	}
	.box.opt {
		fill: #f0fbfd;
		stroke: #0e7490;
		stroke-dasharray: 5 3;
	}
	.box.host {
		fill: #f8fafc;
		stroke: #94a3b8;
	}
	.box.link {
		fill: #6d28d9;
		stroke: #4c1d95;
	}
	.box.ok {
		fill: #f7fee7;
		stroke: #84cc16;
	}
	.box.bad {
		fill: #fef2f2;
		stroke: #ef4444;
	}
	.seg {
		fill: #cbd5e1;
	}
	.seg.hot {
		fill: #a5b4fc;
	}
	.read {
		fill: #22d3ee;
	}
	.line {
		stroke: #6b7280;
		stroke-width: 1.5;
		fill: none;
	}
	.line.same {
		stroke: #dc2626;
		stroke-width: 2;
	}
	.line.hid {
		stroke: none;
	}
	.arrowhead {
		fill: #6b7280;
	}
	.pill-warn {
		fill: #fef2f2;
		stroke: #dc2626;
	}
	.t {
		text-anchor: middle;
		fill: #374151;
		font-size: 13px;
	}
	.t.b {
		font-weight: 700;
		font-size: 14px;
		fill: #1f2430;
	}
	.t.s {
		font-size: 12px;
		fill: #4b5563;
	}
	.t.get {
		font-size: 12px;
		fill: #0e7490;
		font-weight: 600;
	}
	.t.w {
		fill: #991b1b;
	}
	.t.tag {
		text-anchor: start;
		font-size: 11px;
		fill: #0e7490;
		font-style: italic;
	}
	.t.link-t {
		fill: #fff;
	}
	.diagram.small {
		max-width: 760px;
	}
	.dot.c1 {
		fill: #2563eb;
	}
	.dot-ring.c1s {
		fill: none;
		stroke: #2563eb;
		stroke-width: 1.5;
	}
	.dot.c2 {
		fill: #d97706;
	}

</style>
