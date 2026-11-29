<script lang="ts">
	// A section of a settings menu: its title over its controls, a rule under it.
	import type { Snippet } from 'svelte';

	let { title, children }: { title: string; children: Snippet } = $props();
</script>

<section class="ss">
	<span class="ss-title">{title}</span>
	{@render children()}
</section>

<style>
	.ss {
		display: flex;
		flex-direction: column;
		gap: 0.45rem;
		padding: 0.55rem 0 0.6rem;
		border-bottom: 1px solid #eee;
	}
	.ss:last-child {
		border-bottom: 0;
	}
	.ss-title {
		font-size: 0.74rem;
		font-weight: 700;
		color: #374151;
	}
</style>
