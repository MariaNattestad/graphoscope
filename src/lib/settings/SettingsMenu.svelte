<script lang="ts">
	// The one settings menu every ⚙ button opens (the graph view's and the pileup's):
	// a single column of sections, each a title over its controls (SettingsChoice for
	// two to four choices, SettingsSwitch for on and off), a line of description under
	// each. Where it sits is up to the caller (`style`).
	import type { Snippet } from 'svelte';

	let {
		title,
		style = '',
		el = $bindable(),
		wide = false,
		children
	}: {
		/** Two columns of sections side by side, so a long menu shows whole with no scrolling. */
		wide?: boolean;
		title: string;
		style?: string;
		el?: HTMLElement;
		children: Snippet;
	} = $props();
</script>

<div class="sm" class:wide role="dialog" aria-label={title} {style} bind:this={el}>
	<div class="sm-title">{title}</div>
	{@render children()}
</div>

<style>
	.sm {
		width: 320px;
		max-width: 92vw;
		overflow-y: auto;
		overscroll-behavior: contain;
		background: #fff;
		color: #1f2937;
		border: 1px solid #e5e7eb;
		border-radius: 9px;
		padding: 0.5rem 0.75rem 0.4rem;
		box-shadow: 0 8px 26px rgba(0, 0, 0, 0.25);
		font-size: 0.8rem;
		line-height: 1.3;
		text-align: left;
		display: flex;
		flex-direction: column;
	}
	/* Two columns: the sections flow down the first, then the second, none split. */
	.sm.wide {
		display: block;
		width: 640px;
		column-count: 2;
		column-gap: 1.4rem;
		column-rule: 1px solid #eef0f3;
	}
	.sm.wide .sm-title {
		column-span: all;
	}
	.sm.wide :global(.ss) {
		break-inside: avoid;
	}
	@media (max-width: 720px) {
		.sm.wide {
			width: 320px;
			column-count: 1;
		}
	}
	.sm-title {
		font-size: 0.72rem;
		font-weight: 700;
		letter-spacing: 0.04em;
		text-transform: uppercase;
		color: #9aa0aa;
		padding-bottom: 0.15rem;
	}
	/* Shared by the sections and controls inside (their own components). */
	.sm :global(.sm-sub) {
		font-size: 0.7rem;
		color: #8a909a;
	}
	.sm :global(.sm-sub.note) {
		color: #b45309;
	}
	.sm :global(select) {
		font: inherit;
		font-size: 0.76rem;
		padding: 0.1rem 0.25rem;
		border: 1px solid #d1d5db;
		border-radius: 5px;
		background: #fff;
		color: #1f2937;
	}
	.sm :global(.sm-row) {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem;
	}
	.sm :global(.sm-btn) {
		font: inherit;
		font-size: 0.74rem;
		font-weight: 600;
		align-self: flex-start;
		cursor: pointer;
		border: 1px solid #d1d5db;
		background: #f9fafb;
		color: #1f2937;
		padding: 0.2rem 0.55rem;
		border-radius: 6px;
	}
	.sm :global(.sm-btn:hover) {
		background: #eef2f7;
	}
</style>
