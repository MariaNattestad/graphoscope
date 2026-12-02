<script lang="ts">
	// A guided tour of Graphoscope. It starts on the graph alone, then adds the
	// HG003 example's reads and variant calls. Each step is the real app in a
	// frame, so everything stays clickable; the card says what to look at and
	// lists things to try, which tick themselves off as the visitor does them
	// (read from the frame's URL and page, which share this origin).
	import { onMount } from 'svelte';
	import { base } from '$app/paths';
	import { pageTitle } from '$lib/pageTitle';
	import { EXAMPLES, exampleDatasetUrl } from '$lib/examples';

	const ex = EXAMPLES.find((e) => e.id === 'hg003')!;
	const FIRST = 'chr20:61390000-61390900';
	const DELETION = 'chr20:43643100-43646100';
	const NESTED = 'chr20:2241100-2241500';
	const TANGLE = 'SMN1';

	type Check = 'node' | 'zoom' | 'hoverwalk' | 'walk' | 'detail' | 'off' | 'example' | 'call' | 'record' | 'group';
	interface Step {
		title: string;
		/** Where the frame goes when the step opens; none keeps it where it is. */
		src?: string;
		look: string[];
		todo?: { id: Check; text: string }[];
	}

	const graphOnly = (locus: string) => `${base}/?ref=grch38&locus=${locus}&genes=0&legendside=left`;
	const withSample = (locus: string, extra = '') =>
		`${base}/?dataset=${exampleDatasetUrl(ex)}&sample=HG003&ref=grch38&locus=${locus}&genes=0&legendside=left${extra}`;

	// Written for someone who knows genomes, reads and VCFs but has not used a
	// pangenome: each step says what the picture means before what to click.
	const STEPS: Step[] = [
		{
			title: 'A pangenome is a graph',
			src: graphOnly(FIRST),
			look: [
				'A reference genome is one sequence. A pangenome holds many genomes at once: here, 462 haplotypes from 231 people, with the GRCh38 and CHM13 references (the Human Pangenome Reference Consortium’s v2.1 graph).',
				'The white line is the GRCh38 reference. Where other genomes differ from it, the graph branches: each loop is sequence that some haplotypes carry and GRCh38 lacks.'
			],
			todo: [
				{ id: 'node', text: 'Click a node (any piece of the graph): the bar under the graph describes it' },
				{ id: 'zoom', text: 'Zoom with scroll or a pinch; drag to pan' },
				{ id: 'hoverwalk', text: 'Hover a row in the panel below: that haplotype’s route lights up in the graph' }
			]
		},
		{
			title: 'Every genome is a walk',
			look: [
				'Each genome follows its own route through the graph, called a walk. The panel below lays the walks out base by base: one row per distinct route, labelled with how many walks take it.',
				'Gray is sequence shared with the reference and gold is sequence off it. The long gold blocks are the big insertion, so the rows show how many genomes carry it, which a single reference cannot.'
			],
			todo: [{ id: 'walk', text: 'Click a row to keep its route traced in the graph; click a second one to compare them' }]
		},
		{
			title: 'A complicated region, simplified',
			src: graphOnly(TANGLE),
			look: [
				'This is SMN1, the gene behind spinal muscular atrophy, in a duplicated part of chromosome 5 where genomes differ a great deal. The full graph here has 658 nodes.',
				'Graphoscope draws 6. Simplify folds variants under 50 bp into the nearest larger allele, so the large structure is easy to read and every haplotype is still a path through the graph.',
				'The Simplify button, left of the graph, switches it On or Off. Zoomed in, Off brings back every node of the stretch in view alone, and the rest stays simplified.'
			],
			todo: [
				{ id: 'off', text: 'Open Simplify and choose Off: all 658 nodes are drawn' },
				{ id: 'detail', text: 'Choose On again, zoom in on the bubble, then choose Off, in this view: its small variants appear' }
			]
		},
		{
			title: 'Add a person’s sequencing data',
			look: [
				'So far this was the pangenome alone. Its main use is as a better reference for one person’s data: a read aligned to the graph can lie on the allele that person carries, where a linear reference offers only GRCh38.',
				'Open the menu at the top (in the middle of the purple banner) and choose HG003 under Reads and variants: 40× Illumina reads of a Genome in a Bottle sample, with calls from two variant callers.'
			],
			todo: [{ id: 'example', text: 'Load the HG003 example from the menu at the top' }]
		},
		{
			title: 'One deletion, three kinds of evidence',
			src: withSample(DELETION),
			look: [
				'This is HG003 at a 2,724 bp deletion, with three kinds of evidence in one picture.',
				'The graph: the arc that skips the reference is a route 52 pangenome walks take, so the deletion is known and common.',
				'The reads: the teal ribbon is read depth. It follows the arc and is empty over the deleted stretch, so HG003 has the deletion on both copies.',
				'The calls: the dots under the graph, one row per caller. A whole dot is homozygous, a half dot heterozygous.'
			],
			todo: [
				{ id: 'call', text: 'Click a call under the graph: the bar names it and the panel goes to it' },
				{ id: 'record', text: 'Click Details in the bar to read its VCF record from each caller' }
			]
		},
		{
			title: 'Which version does each read fit?',
			src: withSample(NESTED, '&bases=0'),
			look: [
				'Here one insertion sits inside another, so the pangenome has several versions of this stretch: the rows at the top of the panel, most common first.',
				'A person carries at most two. With two rows picked, the reads are sorted by the version each one matches best, which shows which of them HG003 has.'
			],
			todo: [{ id: 'group', text: 'Click two of the rows at the top of the panel to sort the reads' }]
		},
		{
			title: 'Next: any locus, any sample',
			look: [
				'Type a gene or a region in the box at the top. The pangenome and the HG003 reads cover the whole genome; the HG003 calls cover chr20.',
				'For another sample, choose Your own files in the same menu: reads aligned to the graph, and one or more VCFs of calls.'
			]
		}
	];

	let i = $state(0);
	const step = $derived(STEPS[i]);
	let src = $state(STEPS[0].src!);
	let collapsed = $state(false);
	let done = $state<Record<Check, boolean>>({ node: false, zoom: false, hoverwalk: false, walk: false, detail: false, off: false, example: false, call: false, record: false, group: false });
	let frame: HTMLIFrameElement | undefined = $state();

	function goto(k: number) {
		i = Math.max(0, Math.min(STEPS.length - 1, k));
		if (STEPS[i].src) src = STEPS[i].src!;
		collapsed = false;
	}
	function onkey(e: KeyboardEvent) {
		const t = e.target as HTMLElement | null;
		if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
		if (e.key === 'ArrowRight') goto(i + 1);
		else if (e.key === 'ArrowLeft') goto(i - 1);
	}

	// What the visitor has done, from the app's own URL (it keeps the view in its
	// query string) and, for what isn't in the URL, from the page.
	function look() {
		const w = frame?.contentWindow;
		if (!w) return;
		let url: URL;
		let doc: Document;
		try {
			url = new URL(w.location.href);
			doc = w.document;
		} catch {
			return;
		}
		const q = url.searchParams;
		const next = { ...done };
		if (q.get('select')) next.node = true;
		if (q.get('range')) next.zoom = true;
		if (q.get('pin') || (q.get('haps') ?? '').split(',').some((k) => k && k !== '#ref')) next.walk = true;
		// A walk row was hovered in the panel (the app marks its page once it has been).
		if (doc.documentElement.dataset.walkHover) next.hoverwalk = true;
		// Off, in this view, has opened a stretch: more nodes are drawn than the simplified graph has.
		const drawn = Number((doc.querySelector('.gr-counts b')?.textContent ?? '').replace(/\D/g, ''));
		if (q.get('locus') === TANGLE && q.get('simplify') !== 'off' && q.get('expand') && drawn > 20) next.detail = true;
		if (q.get('locus') === TANGLE && q.get('simplify') === 'off') next.off = true;
		if ((q.get('dataset') ?? '').includes('/hg003/')) next.example = true;
		if ([...doc.querySelectorAll('.sb-k')].some((t) => t.textContent?.trim() === 'call')) next.call = true;
		if (doc.querySelector('.sb-details .rec')) next.record = true;
		if ((q.get('haps') ?? '').split(',').filter((k) => k && k !== '#ref').length >= 2) next.group = true;
		if (Object.keys(next).some((k) => next[k as Check] !== done[k as Check])) done = next;
	}
	// Progress is kept in this browser, so a reload comes back to the same step with
	// the same things ticked. (Private windows and blocked storage: it starts over.)
	const STORE = 'graphoscope-tutorial';
	let restored = $state(false);
	onMount(() => {
		try {
			const saved = JSON.parse(localStorage.getItem(STORE) ?? 'null') as { step?: number; done?: Partial<Record<Check, boolean>> } | null;
			if (saved) {
				const next = { ...done };
				for (const k of Object.keys(next) as Check[]) if (saved.done?.[k]) next[k] = true;
				done = next;
				if (Number.isInteger(saved.step) && saved.step! > 0) goto(saved.step!);
			}
		} catch {
			// Nothing saved that can be read: start from the first step.
		}
		restored = true;
		const t = setInterval(look, 700);
		return () => clearInterval(t);
	});
	$effect(() => {
		const state = JSON.stringify({ step: i, done });
		if (!restored) return;
		try {
			localStorage.setItem(STORE, state);
		} catch {
			// Storage is full or blocked: progress lasts until the page is closed.
		}
	});
	function startOver() {
		done = { node: false, zoom: false, hoverwalk: false, walk: false, detail: false, off: false, example: false, call: false, record: false, group: false };
		goto(0);
	}

	const todos = $derived(STEPS.flatMap((s) => s.todo ?? []));
	const doneCount = $derived(todos.filter((t) => done[t.id]).length);
</script>

<svelte:head>
	<title>{pageTitle('Tutorial · Graphoscope')}</title>
	<meta
		name="description"
		content="A guided tour of Graphoscope for people new to pangenomes: what the graph and its haplotype walks show, how a complicated region is simplified, then one person's reads and variant calls on a deletion, and sorting reads by the version they fit."
	/>
</svelte:head>

<svelte:window onkeydown={onkey} />

<div class="tour" class:collapsed>
	<iframe bind:this={frame} title="Graphoscope: {step.title}" {src}></iframe>

	<aside class="card" aria-live="polite">
		<header>
			<span class="count">{i + 1} / {STEPS.length}</span>
			<h1>{step.title}</h1>
			<button class="icon" onclick={() => (collapsed = !collapsed)} aria-label={collapsed ? 'Show the step' : 'Hide the step'}
				>{collapsed ? '▴' : '▾'}</button
			>
		</header>
		{#if !collapsed}
			{#each step.look as l (l)}<p>{l}</p>{/each}
			{#if step.todo}
				<ul class="todo">
					{#each step.todo as t (t.id)}
						<li class:done={done[t.id]}>
							<span class="box" aria-hidden="true">{done[t.id] ? '✓' : ''}</span>
							<span>{t.text}</span>
							<span class="sr">{done[t.id] ? '(done)' : '(not yet)'}</span>
						</li>
					{/each}
				</ul>
			{/if}
			{#if i === STEPS.length - 1}
				<p class="score">{doneCount} of {todos.length} tried. <button class="again" onclick={startOver}>Start over</button></p>
				<p class="links">
					<a href="{base}/documentation" target="_blank" rel="noopener">Documentation →</a>
				</p>
			{/if}
		{/if}
		<nav>
			<button onclick={() => goto(i - 1)} disabled={i === 0}>← Back</button>
			<span class="dots">
				{#each STEPS as s, k (k)}<button
						class="dot"
						class:on={k === i}
						class:complete={(s.todo ?? []).length > 0 && (s.todo ?? []).every((t) => done[t.id])}
						aria-label="Step {k + 1}: {s.title}"
						onclick={() => goto(k)}
					></button>{/each}
			</span>
			{#if i < STEPS.length - 1}
				<button class="next" onclick={() => goto(i + 1)}>Next →</button>
			{:else}
				<a class="next" href={withSample(DELETION).replace('&genes=0', '')}>Open Graphoscope →</a>
			{/if}
		</nav>
	</aside>
</div>

<style>
	:global(body) {
		margin: 0;
		background: #0b0d12;
	}
	.tour {
		position: fixed;
		inset: 0;
	}
	iframe {
		width: 100%;
		height: 100%;
		border: 0;
		display: block;
	}
	/* The card sits in the top right corner, over the graph view's right end: clear
	   of every rail of buttons and of the bar and pileup below. Folded (▾), it is
	   one line. */
	.tour.collapsed .card nav {
		display: none;
	}
	.tour.collapsed .card {
		width: auto;
		max-width: 330px;
		padding: 0.3rem 0.6rem;
	}
	.card {
		position: absolute;
		right: 12px;
		top: 54px;
		width: 340px;
		box-sizing: border-box;
		background: #ffffff;
		color: #1f2430;
		border-radius: 12px;
		box-shadow: 0 10px 30px rgba(0, 0, 0, 0.45);
		padding: 0.8rem 0.95rem 0.7rem;
		font: 14px/1.45 ui-sans-serif, system-ui, sans-serif;
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
	}
	header {
		display: flex;
		align-items: baseline;
		gap: 0.55rem;
	}
	.count {
		font: 600 11px ui-monospace, Menlo, monospace;
		color: #6b7280;
		font-variant-numeric: tabular-nums;
	}
	h1 {
		font-size: 1rem;
		margin: 0;
		flex: 1;
	}
	p {
		margin: 0;
	}
	.icon {
		all: unset;
		cursor: pointer;
		color: #6b7280;
		padding: 0 0.2rem;
	}
	.again {
		all: unset;
		cursor: pointer;
		color: #4338ca;
		text-decoration: underline;
	}
	.todo {
		list-style: none;
		margin: 0;
		padding: 0.45rem 0.55rem;
		background: #eef2ff;
		border-radius: 8px;
		display: flex;
		flex-direction: column;
		gap: 0.3rem;
		color: #312e81;
	}
	.todo li {
		display: flex;
		align-items: flex-start;
		gap: 0.5rem;
	}
	.box {
		flex: 0 0 auto;
		width: 1rem;
		height: 1rem;
		margin-top: 0.1rem;
		border: 1.5px solid #6366f1;
		border-radius: 4px;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		font-size: 0.75rem;
		font-weight: 700;
		color: #fff;
	}
	.todo li.done .box {
		background: #4338ca;
		border-color: #4338ca;
	}
	.todo li.done {
		color: #6b7280;
	}
	.sr {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip: rect(0 0 0 0);
	}
	.score {
		color: #4b5563;
	}
	.links {
		display: flex;
		flex-direction: column;
		gap: 0.15rem;
	}
	a {
		color: #4338ca;
	}
	nav {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem;
	}
	nav > button,
	.next {
		font: inherit;
		font-size: 0.85rem;
		border: 1px solid #d7dbe2;
		background: #fff;
		color: #1f2430;
		border-radius: 999px;
		padding: 0.25rem 0.8rem;
		cursor: pointer;
		text-decoration: none;
	}
	.next {
		background: #4338ca;
		border-color: #4338ca;
		color: #fff;
	}
	nav > button:disabled {
		opacity: 0.4;
		cursor: default;
	}
	.dots {
		display: flex;
		gap: 5px;
	}
	.dot {
		all: unset;
		width: 7px;
		height: 7px;
		border-radius: 50%;
		background: #d1d5db;
		cursor: pointer;
	}
	.dot.complete {
		background: #a5b4fc;
	}
	.dot.on {
		background: #4338ca;
	}
	.dot:focus-visible,
	.icon:focus-visible {
		outline: 2px solid #4338ca;
		outline-offset: 2px;
	}
	/* No room for a column beside the app: the card lies over its foot, as before. */
	@media (max-width: 760px) {
		.card,
		.tour.collapsed .card {
			top: auto;
			left: 8px;
			right: 8px;
			bottom: 8px;
			width: auto;
			max-width: none;
		}
	}
</style>
