<script lang="ts">
	// How the HG003 example datasets were made: every read of one sample aligned
	// to a personal graph sampled from the full HPRC v2.1 pangenome and called
	// with vg call into a gRef VCF, beside pangenome-aware DeepVariant on chr20.
	// Was /experimental/hg003; also holds the example loci (the old
	// /experimental/examples gallery). This page owns the example and gRef;
	// formats and making your own files are on /documentation/reads-and-variants.
	// Keep the section ids (pipeline, gref, callsets, vgcall, deepvariant, loci):
	// the app links them.
	// Numbers are from the run of 23 November 2026 (pangenome-variant-caller,
	// cloud/hg003-vgcall).
	import { base } from '$app/paths';
	import { pageTitle } from '$lib/pageTitle';
	import { EXAMPLES, exampleHref, type ExampleLocus } from '$lib/examples';

	const both = EXAMPLES.find((e) => e.id === 'hg003')!;
	// Every hosted file, linked through 42basepairs (which browses and previews
	// public S3 objects) by its S3 path.
	const HG003 = 'https://42basepairs.com/browse/s3/graphoscope-data/hprc-v2.1/hg003';
	const READS = 'https://42basepairs.com/browse/gs/brain-genomics-public/research/sequencing/fastq/novaseq/wgs_pcr_free/40x';
	const HPRC = 'https://42basepairs.com/browse/s3/human-pangenomics/pangenomes/freeze/release2/minigraph-cactus/v2.1/hprc-v2.1-mc-grch38';

	const TAGS: Record<NonNullable<ExampleLocus['shows']>, string> = {
		nested: 'inside an insertion',
		phased: 'phased',
		sv: 'structural variant',
		dense: 'many calls'
	};
</script>

<svelte:head>
	<title>{pageTitle('HG003 on the whole pangenome: how the example was made · Graphoscope')}</title>
	<meta
		name="description"
		content="How the HG003 example for Graphoscope was made: haplotype sampling from the full HPRC v2.1 pangenome, Giraffe alignment to GAF, vg call into a gRef VCF, pangenome-aware DeepVariant beside it, and what each file and VCF tag means."
	/>
</svelte:head>

<main>
	<p class="back"><a href="{base}/documentation">← Documentation</a> · <a href="{base}/tutorial">Tutorial</a></p>
	<h1>HG003 on the whole pangenome <span class="beta">Beta</span></h1>
	<p class="lead">
		One person's short reads, aligned to the HPRC v2.1 pangenome and called with
		<a href={exampleHref(base, both)}>vg call, beside pangenome-aware DeepVariant</a>.
		Both call sets are drawn on the same GRCh38-based graph as Graphoscope's main page. The reads cover the whole
		genome; the call sets cover chr20. This
		page says how the files were made, what is in them, and whose work they rest on.
	</p>

	<h2 id="pipeline">From reads to a call set</h2>
	<div class="diagram-wrap">
		<svg viewBox="0 0 760 470" role="img" aria-labelledby="pl-title pl-desc" class="diagram">
			<title id="pl-title">The pipeline behind the HG003 example</title>
			<desc id="pl-desc"
				>HG003's reads give k-mers. The k-mers pick 32 haplotypes out of the full pangenome, making a personal
				graph. Giraffe aligns every read to that graph. The sorted alignments go two ways: to Graphoscope's
				reads and coverage files, and to vg call, which writes a VCF on gRef paths. Pangenome-aware DeepVariant
				is run separately, on HPRC's own Giraffe alignments of the same reads surjected to GRCh38.</desc
			>
			<defs>
				<marker id="ar2" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto">
					<path d="M0 1 L9 5 L0 9 z" class="arrowhead" />
				</marker>
			</defs>

			<rect x="20" y="16" width="220" height="74" rx="10" class="box" />
			<text x="130" y="40" class="t b">HG003 reads</text>
			<text x="130" y="58" class="t s">Illumina NovaSeq, PCR-free, 40×</text>
			<text x="130" y="74" class="t s">2 × 150 bp, every read pair</text>

			<rect x="270" y="16" width="220" height="74" rx="10" class="box" />
			<text x="380" y="40" class="t b">k-mers</text>
			<text x="380" y="58" class="t s">KMC, k = 29</text>
			<text x="380" y="74" class="t s">which sequences the sample has</text>

			<rect x="520" y="16" width="220" height="74" rx="10" class="box graph" />
			<text x="630" y="40" class="t b">Full pangenome</text>
			<text x="630" y="58" class="t s">HPRC v2.1, GRCh38-based</text>
			<text x="630" y="74" class="t s">with gRef paths (.gref.gbz)</text>

			<path d="M240 53 H268" class="line" marker-end="url(#ar2)" />
			<path d="M380 90 V122" class="line" marker-end="url(#ar2)" />
			<path d="M630 90 V106 H470 V122" class="line" marker-end="url(#ar2)" />

			<rect x="250" y="124" width="260" height="74" rx="10" class="box graph" />
			<text x="380" y="148" class="t b">Personal graph</text>
			<text x="380" y="166" class="t s">vg haplotypes: 32 that fit the k-mers</text>
			<text x="380" y="182" class="t s">a subgraph: same node IDs as the full graph</text>

			<path d="M130 90 V250 H248" class="line" marker-end="url(#ar2)" />
			<path d="M380 198 V230" class="line" marker-end="url(#ar2)" />

			<rect x="250" y="232" width="260" height="62" rx="10" class="box" />
			<text x="380" y="256" class="t b">Align: vg giraffe → GAF</text>
			<text x="380" y="274" class="t s">sorted by node, bgzipped, tabix-indexed</text>

			<path d="M380 294 V322" class="line" />
			<path d="M130 322 H380" class="line" />
			<path d="M130 322 V346" class="line" marker-end="url(#ar2)" />
			<path d="M380 322 V346" class="line" marker-end="url(#ar2)" />

			<rect x="20" y="348" width="220" height="104" rx="10" class="box opt" />
			<text x="130" y="372" class="t b">Reads and coverage</text>
			<text x="130" y="390" class="t s">gaf2db · graphoscope-index</text>
			<text x="130" y="412" class="t get">.gaf.db: the pileup</text>
			<text x="130" y="428" class="t get">.cov.db: depth on nodes and links</text>

			<rect x="270" y="348" width="220" height="104" rx="10" class="box opt" />
			<text x="380" y="372" class="t b">vg call</text>
			<text x="380" y="390" class="t s">read-likelihood model, phased</text>
			<text x="380" y="412" class="t get">gRef VCF: genotypes of the</text>
			<text x="380" y="428" class="t get">graph's sites, nested ones too</text>

			<rect x="520" y="348" width="220" height="104" rx="10" class="box opt" />
			<text x="630" y="372" class="t b">DeepVariant</text>
			<text x="630" y="390" class="t s">pangenome-aware, on HPRC's BAM</text>
			<text x="630" y="412" class="t get">GRCh38 VCF, chr20,</text>
			<text x="630" y="428" class="t get">for comparison</text>
		</svg>
	</div>

	<ol class="steps">
		<li>
			<b>Index the full graph for sampling.</b> HPRC publishes a haplotype index (<code>.hapl</code>) for the plain
			graph only, and an index belongs to one graph file. So we built the distance index, r-index and haplotype
			index for <code>hprc-v2.1-mc-grch38.gref.gbz</code>. They are reusable for any sample.
		</li>
		<li>
			<b>Sample a personal graph.</b> <code>vg haplotypes</code> picks the 32 haplotypes whose k-mers best match
			the reads, and keeps the reference paths. The result is a subgraph of the full graph with the same node IDs,
			which is why everything below can be drawn on the full graph.
		</li>
		<li>
			<b>Align every read pair</b> with <code>vg giraffe</code>, written as GAF. Unplaced reads are aligned too,
			not only those a linear-reference pipeline had mapped.
		</li>
		<li>
			<b>Call</b> with vg call, which genotypes the sites of the graph. For comparison, pangenome-aware DeepVariant
			calls chr20 from HPRC's own Giraffe alignments of the same reads, surjected to GRCh38.
		</li>
	</ol>

	<h2 id="gref">Why the VCFs are on gRef</h2>
	<p>
		A VCF needs a coordinate system. On a linear reference, a variant inside inserted sequence has none: the
		insertion is one long ALT allele, and a difference within it can only be written as a second, nearly
		identical ALT. HPRC's <b>gRef</b> gives every insertion of 50 bp or more a contig of its own, named after its
		chromosome (<code>chr20_622_alt</code>), cut from one of the assemblies. A call inside the insertion is then
		an ordinary record on that contig.
	</p>
	<div class="diagram-wrap">
		<svg viewBox="0 0 760 250" role="img" aria-labelledby="gr-title gr-desc" class="diagram">
			<title id="gr-title">A variant inside an insertion, on a linear reference and on gRef</title>
			<desc id="gr-desc"
				>Left: on GRCh38 alone the insertion is one ALT allele at one position, and the SNV inside it has no
				position. Right: on gRef the insertion is a contig, chr20_622_alt, and the SNV is a record at position
				3 of that contig.</desc
			>
			<text x="190" y="24" class="t b">GRCh38 only</text>
			<text x="570" y="24" class="t b">gRef</text>
			<path d="M380 10 V240" class="divider" />

			<!-- left -->
			<path d="M30 150 H350" class="ref-line" />
			<path d="M150 150 C170 70, 230 70, 250 150" class="ins-line" />
			<circle cx="186" cy="97" r="6" class="snv" />
			<text x="186" y="80" class="t s w">no coordinate</text>
			<text x="60" y="172" class="t s">chr20</text>
			<text x="150" y="172" class="t s">36,396,347</text>
			<rect x="60" y="192" width="260" height="42" rx="8" class="box bad" />
			<text x="190" y="210" class="t s">one record: ALT = the whole insertion,</text>
			<text x="190" y="226" class="t s">or two ALTs that differ by one base</text>

			<!-- right -->
			<path d="M410 150 H730" class="ref-line" />
			<path d="M530 150 C550 70, 610 70, 630 150" class="ins-line named" />
			<circle cx="566" cy="97" r="6" class="snv" />
			<text x="640" y="84" class="t s get-t">chr20_622_alt</text>
			<text x="548" y="80" class="t s">3</text>
			<text x="440" y="172" class="t s">chr20</text>
			<rect x="440" y="192" width="260" height="42" rx="8" class="box ok" />
			<text x="570" y="210" class="t s">chr20_622_alt &#160; 3 &#160; G &#160; A &#160; 0/1</text>
			<text x="570" y="226" class="t s">an ordinary record on the insertion's contig</text>
		</svg>
	</div>
	<p>
		gRef paths are in HPRC's <code>.gref.gbz</code> graphs. They add paths to the graph and change none of its
		nodes or edges, which we checked node by node against the plain graph. Graphoscope finds where each
		<code>_alt</code> contig hangs off the reference in HPRC's gRef segments table.
	</p>

	<h2 id="callsets">The two call sets</h2>
	<div class="pair">
		<div class="col">
			<h3 id="vgcall">vg call</h3>
			<p>
				vg's caller with the read-likelihood genotyper of
				<a href="https://github.com/vgteam/vg/pull/4990" target="_blank" rel="noopener">vg pull request 4990</a>
				(Benedict Paten), run the way that work describes for short reads:
				<code>--read-likelihood --mismap-max 0.95 --read-phasing --regenotype</code>, on a 32-haplotype personal
				graph, calling on every gRef path.
			</p>
			<ul>
				<li><code>ID</code> and <code>INFO/AT</code>: the snarl and each allele's walk through the graph. Graphoscope places the record with these.</li>
				<li><code>LV</code>, <code>CH</code>, <code>PS</code>, <code>RC</code>/<code>RS</code>/<code>RD</code>: how deeply the site is nested, its parent site, and the top-level site that contains it.</li>
				<li><code>GT</code> is phased, with <code>FORMAT/PS</code> phase sets that span a chromosome.</li>
				<li><code>OP</code>: an off-panel call, an allele recurring in the reads that no walk of the graph spells.</li>
			</ul>
		</div>
		<div class="col">
			<h3 id="deepvariant">Pangenome-aware DeepVariant</h3>
			<p>
				<a href="https://doi.org/10.1101/2025.06.05.657102" target="_blank" rel="noopener">DeepVariant's pangenome-aware
				mode</a>, release 1.10.0 with its default WGS model and the <code>hprc-v1.1-mc-grch38</code> pangenome, as in
				DeepVariant's own case study. Its reads are chr20 of HPRC's Giraffe alignments of the same 40× reads,
				surjected to GRCh38: the input this caller is built for.
			</p>
			<ul>
				<li>An ordinary GRCh38 VCF: Graphoscope places each record by its position on the reference walk and draws it outlined in the pileup, since the caller named no nodes.</li>
				<li>In the graph view its calls are in its own row of the band under the graph.</li>
				<li>Kept: <code>PASS</code> records with an alternate allele (<code>bcftools view -f PASS -i 'GT="alt"'</code>).</li>
			</ul>
		</div>
	</div>
	<div class="note">
		<p><b>An example, not a benchmark.</b> The two callers did not see the same graph:</p>
		<table>
			<thead>
				<tr><th></th><th>vg call</th><th>DeepVariant</th></tr>
			</thead>
			<tbody>
				<tr>
					<td>Reads aligned to</td>
					<td>a 32-haplotype personal graph sampled from the full v2.1 graph</td>
					<td>the v2.1 evaluation graph (HPRC's own alignments, HG002 held out)</td>
				</tr>
				<tr>
					<td>Pangenome the caller used</td>
					<td>that personal graph</td>
					<td><code>hprc-v1.1</code>, as in DeepVariant's case study</td>
				</tr>
				<tr>
					<td>Has HG002 (HG003's son)</td>
					<td>yes</td>
					<td>no</td>
				</tr>
			</tbody>
		</table>
		<p>
			vg call used the full v2.1 graph so that its gRef coordinates match the graph Graphoscope draws. So this dataset
			shows how Graphoscope draws variants and reads; it should not be used to compare the callers.
		</p>
	</div>
	<p class="note">
		<b>No reads on a node does not always mean HG003 lacks it.</b> The reads were aligned to the 32-haplotype personal
		graph and are drawn on the full graph. A node of the full graph that the sampling did not keep had nowhere for
		reads to go, so it shows no depth whatever HG003 carries; reads with that allele were aligned to a sampled allele
		or the reference, with mismatches.
	</p>

	<h2>What we had to adjust</h2>
	<table>
		<thead>
			<tr><th>Step</th><th>What we did</th><th>Why</th></tr>
		</thead>
		<tbody>
			<tr>
				<td><b>Distance index</b></td>
				<td><code>vg index -j --no-nested-distance</code>: 11 minutes, 105 GB</td>
				<td>The full index for this graph did not fit in 256 GB. Haplotype sampling needs only the top-level
					chains, and Giraffe builds its own full index for the much smaller personal graph.</td>
			</tr>
			<tr>
				<td><b>Haplotype index</b></td>
				<td><code>vg gbwt -r</code> (13 minutes), then <code>vg haplotypes -H</code> (1 h 46 min, 62 GB)</td>
				<td>None is published for the gRef graph, and one made for the plain graph cannot be used with it.</td>
			</tr>
			<tr>
				<td><b>Sampling</b></td>
				<td>32 haplotypes with <code>--include-reference</code>, GRCh38 and gRef paths kept as references (39 minutes)</td>
				<td>The panel size vg call's linkage model was tuned on. Each gRef contig is clipped to the nodes the
					sampled haplotypes use, and keeps its HPRC coordinates.</td>
			</tr>
			<tr>
				<td><b>Calling</b></td>
				<td><code>vg call</code> on chr20 only: its gRef path and that chromosome's alt contigs</td>
				<td>Each run loads the whole personal graph and needs 100 to 160 GB of memory, so chromosomes run one
					at a time: about 15 hours for the genome. chr20 took 18 minutes and shows what the caller writes.</td>
			</tr>
			<tr>
				<td><b>DeepVariant</b></td>
				<td>Run on HPRC's Giraffe BAM (vg 1.71, surjected to GRCh38), not on our GAF</td>
				<td>It needs a BAM on GRCh38 with read pairs kept; our alignments are a GAF on a sampled graph.</td>
			</tr>
			<tr>
				<td><b>Graphoscope</b></td>
				<td>Places a record by <code>ID</code>/<code>AT</code> or by its position, and reads <code>_alt</code> contigs for datasets on a built-in graph</td>
				<td>So a call set made on a personal subgraph draws on the full graph, with no graph file of its own.</td>
			</tr>
		</tbody>
	</table>

	<h2>The files</h2>
	<table>
		<thead>
			<tr><th>File</th><th>Made with</th><th>Drawn as</th></tr>
		</thead>
		<tbody>
			<tr>
				<td>
					<a href="{HG003}/HG003.illumina40x.gaf.db"><code>HG003.illumina40x.gaf.db</code></a> (31 GB),
					<a href="{HG003}/HG003.illumina40x.wide.gaf.db"><code>HG003.illumina40x.wide.gaf.db</code></a> (22 MB)
				</td>
				<td><code>gaf2db --ref-free</code> (gbz-base), after <code>graphoscope-index split</code></td>
				<td>The read pileup</td>
			</tr>
			<tr>
				<td><a href="{HG003}/HG003.cov.db"><code>HG003.cov.db</code></a> (433 MB)</td>
				<td><code>graphoscope-index coverage</code></td>
				<td>Depth ribbons on nodes, read counts on links</td>
			</tr>
			<tr>
				<td>
					<a href="{HG003}/HG003.vgcall.chr20.gref.vcf.gz"><code>HG003.vgcall.chr20.gref.vcf.gz</code></a> (8.8 MB), with its
					<a href="{HG003}/HG003.vgcall.chr20.gref.vcf.gz.tbi"><code>.tbi</code></a>
				</td>
				<td><code>vg call</code>, <code>bgzip</code>, <code>tabix</code></td>
				<td rowspan="2">Calls in the pileup and the call list; in the graph view, a row of the band under the graph (dots on the graph for records on <code>_alt</code> contigs). Graphoscope reads only the records in the window.</td>
			</tr>
			<tr>
				<td>
					<a href="{HG003}/HG003.chr20.pangenome_dv.pass.vcf.gz"><code>HG003.chr20.pangenome_dv.pass.vcf.gz</code></a> (1.5 MB), with its
					<a href="{HG003}/HG003.chr20.pangenome_dv.pass.vcf.gz.tbi"><code>.tbi</code></a>
				</td>
				<td>pangenome-aware DeepVariant 1.10.0, <code>bcftools view -f PASS</code>, <code>tabix</code></td>
			</tr>
			<tr>
				<td><a href="{HG003}/dataset.json"><code>dataset.json</code></a></td>
				<td>Written by hand</td>
				<td>The manifest that names the files above: what <code>dataset=</code> in a link points at</td>
			</tr>
			<tr>
				<td>The graph: <a href="{HPRC}/hprc-v2.1-mc-grch38.gbz.db"><code>hprc-v2.1-mc-grch38.gbz.db</code></a> (10 GB)</td>
				<td>HPRC's own, read from <a href={HPRC}>the HPRC bucket</a></td>
				<td>The picture everything is drawn on</td>
			</tr>
			<tr>
				<td>
					<a href="{HPRC}/gref/hprc-v2.1-mc-grch38.gref-segs.tsv.gz"><code>hprc-v2.1-mc-grch38.gref-segs.tsv.gz</code></a>
				</td>
				<td>HPRC's own gRef segments table</td>
				<td>Where each <code>_alt</code> contig hangs off the reference, for calls inside insertions</td>
			</tr>
		</tbody>
	</table>
	<p>
		The links open each file on <a href="https://42basepairs.com">42basepairs</a>, by its S3 path
		(<a href={HG003}><code>s3://graphoscope-data/hprc-v2.1/hg003/</code></a> and HPRC's
		<code>s3://human-pangenomics/pangenomes/freeze/release2/minigraph-cactus/v2.1/</code>).
	</p>
	<p>
		The formats, and how to build them for your own sample, are in
		<a href="{base}/documentation/reads-and-variants">reads and variants</a>.
	</p>

	<h2 id="loci">Example loci</h2>
	<p>
		Each opens the example at one place on chr20 picked to show something; the
		<a href="{base}/tutorial">tutorial</a> walks through them with what to look at.
	</p>
	<ul class="loci">
		{#each both.loci as l (l.label)}
			<li>
				<a href={exampleHref(base, both, l.locus)}><b>{l.label}</b></a>
				{#if l.shows}<span class="tag">{TAGS[l.shows]}</span>{/if}
				<span class="l-locus">{l.locus}</span><br />
				<span class="l-note">{l.note}</span>
			</li>
		{/each}
	</ul>

	<h2>The work this rests on</h2>
	<ul class="credits">
		<li>
			<b>The pangenome</b>: the Human Pangenome Reference Consortium's
			<a href="https://humanpangenome.org/" target="_blank" rel="noopener">release 2 graphs</a>, built with
			<a href="https://doi.org/10.1038/s41587-023-01793-w" target="_blank" rel="noopener">Minigraph-Cactus</a>,
			including the gRef paths and segments table.
		</li>
		<li>
			<b>Alignment and sampling</b>: <a href="https://github.com/vgteam/vg" target="_blank" rel="noopener">vg</a>.
			Giraffe (<a href="https://doi.org/10.1126/science.abg8871" target="_blank" rel="noopener">Sirén et al. 2021</a>)
			and haplotype sampling
			(<a href="https://doi.org/10.1038/s41592-024-02407-2" target="_blank" rel="noopener">Sirén et al. 2024</a>).
		</li>
		<li>
			<b>vg call's read-likelihood genotyper</b>:
			<a href="https://github.com/vgteam/vg/pull/4990" target="_blank" rel="noopener">vgteam/vg pull request 4990</a>.
		</li>
		<li>
			<b>k-mer counting</b>: <a href="https://github.com/refresh-bio/KMC" target="_blank" rel="noopener">KMC</a>.
		</li>
		<li>
			<b>Graph and alignment databases</b>:
			<a href="https://github.com/jltsiren/gbz-base" target="_blank" rel="noopener">gbz-base</a> (Jouni Sirén).
		</li>
		<li>
			<b>The reads</b>: Google's public NovaSeq PCR-free set of the Genome in a Bottle samples
			(<a href="https://doi.org/10.1101/2020.12.11.422022" target="_blank" rel="noopener">Baid et al. 2020</a>):
			<a href="{READS}/HG003.novaseq.pcr-free.40x.R1.fastq.gz"><code>HG003.novaseq.pcr-free.40x.R1.fastq.gz</code></a>
			and
			<a href="{READS}/HG003.novaseq.pcr-free.40x.R2.fastq.gz"><code>R2</code></a>, in
			<a href={READS}><code>gs://brain-genomics-public/research/sequencing/fastq/novaseq/wgs_pcr_free/40x/</code></a>.
		</li>
		<li>
			<b>The truth set</b>:
			<a href="https://www.nist.gov/programs-projects/genome-bottle" target="_blank" rel="noopener">Genome in a Bottle</a>
			v4.2.1 for HG003.
		</li>
	</ul>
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
	h3 {
		margin: 0 0 0.3rem;
		font-size: 1rem;
		color: #1f2430;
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
	.loci {
		padding-left: 1.1rem;
	}
	.loci li {
		margin-bottom: 0.5rem;
	}
	.tag {
		font-size: 0.7rem;
		font-weight: 700;
		border-radius: 999px;
		padding: 0.05rem 0.5rem;
		background: #ccfbf1;
		color: #115e59;
	}
	.l-locus {
		font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
		font-size: 0.78rem;
		color: #6b7280;
	}
	.l-note {
		font-size: 0.88rem;
		color: #4b5563;
	}
	.steps li,
	.credits li {
		margin-bottom: 0.6rem;
	}
	.pair {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 1rem;
	}
	.col {
		border: 1px solid #e5e7eb;
		border-radius: 10px;
		padding: 0.8rem 0.9rem 0.4rem;
	}
	.col ul {
		padding-left: 1.1rem;
		margin: 0.4rem 0;
	}
	.col li {
		margin-bottom: 0.4rem;
		font-size: 0.88rem;
	}
	@media (max-width: 640px) {
		.pair {
			grid-template-columns: 1fr;
		}
	}

	/* the diagrams (same vocabulary as the guide's) */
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
	}
	.box.ok {
		fill: #f7fee7;
		stroke: #84cc16;
	}
	.box.bad {
		fill: #fef2f2;
		stroke: #ef4444;
	}
	.line {
		stroke: #6b7280;
		stroke-width: 1.5;
		fill: none;
	}
	.arrowhead {
		fill: #6b7280;
	}
	.divider {
		stroke: #e5e7eb;
		stroke-width: 1;
	}
	.ref-line {
		stroke: #94a3b8;
		stroke-width: 6;
		stroke-linecap: round;
		fill: none;
	}
	.ins-line {
		stroke: #cbd5e1;
		stroke-width: 6;
		stroke-linecap: round;
		fill: none;
	}
	.ins-line.named {
		stroke: #14b8a6;
	}
	.snv {
		fill: #f472b6;
		stroke: #fff;
		stroke-width: 2;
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
	.t.get-t {
		fill: #0f766e;
		font-weight: 700;
	}
	.t.w {
		fill: #991b1b;
	}

</style>
