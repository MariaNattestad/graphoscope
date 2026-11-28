<script lang="ts">
	// /experimental was the locus browser with a sample; `/` now does both. Old
	// links keep working: the query string and #hash are carried over, and a link
	// with no sample in it opens on the HG003 example, as /experimental did.
	import { onMount } from 'svelte';
	import { base } from '$app/paths';
	import { EXAMPLES, exampleDatasetUrl } from '$lib/examples';

	const home = EXAMPLES.find((e) => e.id === 'hg003')!;
	const target = (search: string): string => {
		const q = new URLSearchParams(search);
		const named = ['dataset', 'db', 'reads', 'calls', 'coverage'].some((k) => q.has(k));
		if (q.get('dataset') === 'none') q.delete('dataset');
		else if (!named && (!q.get('ref') || q.get('ref') === home.graph)) {
			q.set('dataset', exampleDatasetUrl(home));
			q.set('sample', home.sampleName);
			q.set('ref', home.graph);
			if (!q.get('locus') && !q.get('gene') && !q.get('mark')) q.set('locus', home.locus);
		}
		const s = q.toString().replace(/%3A/g, ':').replace(/%2F/g, '/').replace(/%2C/g, ',');
		return `${base}/${s ? `?${s}` : ''}`;
	};
	// The same rule, inline in the prerendered head, so it runs before the app loads.
	const inline = `<script>(function(){var h=${JSON.stringify({ ds: exampleDatasetUrl(home), name: home.sampleName, graph: home.graph, locus: home.locus, base })};var q=new URLSearchParams(location.search);var named=['dataset','db','reads','calls','coverage'].some(function(k){return q.has(k)});if(q.get('dataset')==='none')q.delete('dataset');else if(!named&&(!q.get('ref')||q.get('ref')===h.graph)){q.set('dataset',h.ds);q.set('sample',h.name);q.set('ref',h.graph);if(!q.get('locus')&&!q.get('gene')&&!q.get('mark'))q.set('locus',h.locus)}var s=q.toString().replace(/%3A/g,':').replace(/%2F/g,'/').replace(/%2C/g,',');location.replace(h.base+'/'+(s?'?'+s:'')+location.hash)})()<\/script>`;

	onMount(() => location.replace(target(location.search) + location.hash));
</script>

<svelte:head>
	<!-- eslint-disable-next-line svelte/no-at-html-tags -->
	{@html inline}
	<meta name="robots" content="noindex" />
</svelte:head>

<main style="font-family: system-ui, sans-serif; max-width: 40rem; margin: 3rem auto; padding: 0 16px">
	<p>Reads and variants are now part of the main page: <a href="{base}/">Graphoscope</a>.</p>
</main>
