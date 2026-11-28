<script lang="ts">
	// The locus browser with a sample's reads and variant calls laid over the graph
	// (beta). Formats and how to build them: /documentation/reads-and-variants.
	import LocusBrowser from '$lib/LocusBrowser.svelte';
</script>

<svelte:head>
	<meta
		name="description"
		content="Beta: lay a sample's sequencing reads and variant calls over an HPRC pangenome graph, in the browser."
	/>
</svelte:head>

<LocusBrowser experimental />
