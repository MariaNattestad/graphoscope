<script lang="ts">
	// A page that moved: sends the visitor on to its new path, keeping the #hash
	// (the app and old links point at anchors). The site is static, so this is
	// done in the page: an inline script in the prerendered head (the route
	// turns ssr on for it), onMount as a second try, a meta refresh for no JS,
	// and a plain link.
	import { onMount } from 'svelte';
	import { base } from '$app/paths';

	let { to, title }: { to: string; title: string } = $props();

	const href = $derived(`${base}${to}`);
	const inline = $derived(`<script>location.replace(${JSON.stringify(href)} + location.hash)<\/script>`);

	onMount(() => location.replace(href + location.hash));
</script>

<svelte:head>
	<!-- eslint-disable-next-line svelte/no-at-html-tags -->
	{@html inline}
	<meta http-equiv="refresh" content="0; url={href}" />
	<meta name="robots" content="noindex" />
</svelte:head>

<main style="font-family: system-ui, sans-serif; max-width: 40rem; margin: 3rem auto; padding: 0 16px">
	<p>This page has moved: <a {href}>{title}</a>.</p>
</main>
