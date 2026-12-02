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
		/** Columns of sections side by side (true: two), so a long menu shows whole with no scrolling. */
		wide?: boolean | number;
		title: string;
		style?: string;
		el?: HTMLElement;
		children: Snippet;
	} = $props();
</script>

<div class="sm" class:wide={!!wide} class:three={wide === 3} role="dialog" aria-label={title} {style} bind:this={el}>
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
	/* Columns side by side. The caller says which sections go in which column
	   (a .sm-col each), so nothing changes column when a setting changes. */
	.sm.wide {
		display: grid;
		width: 640px;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		column-gap: 0;
		align-items: start;
	}
	.sm.wide.three {
		width: 900px;
		grid-template-columns: repeat(3, minmax(0, 1fr));
	}
	.sm.wide .sm-title {
		grid-column: 1 / -1;
	}
	.sm.wide :global(.sm-col) {
		min-width: 0;
	}
	.sm.wide :global(.sm-col) {
		padding-right: 0.8rem;
	}
	.sm.wide :global(.sm-col + .sm-col) {
		border-left: 1px solid #e5e7eb;
		padding-left: 0.8rem;
	}
	.sm.wide :global(.sm-col:last-child) {
		padding-right: 0;
	}
	@media (max-width: 1040px) {
		.sm.wide.three {
			width: 640px;
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
		/* The second column goes under the first, the third beside both: left to
		   wrap, the third would start a row under the taller of the two. */
		.sm.wide.three :global(.sm-col:nth-child(2)) {
			grid-column: 1;
			grid-row: 2;
		}
		.sm.wide.three :global(.sm-col:nth-child(3)) {
			grid-column: 1;
			grid-row: 3;
			border-left: 0;
			padding-left: 0;
		}
		.sm.wide.three :global(.sm-col:nth-child(4)) {
			grid-column: 2;
			grid-row: 2 / span 2;
		}
	}
	@media (max-width: 720px) {
		.sm.wide,
		.sm.wide.three {
			width: 320px;
			grid-template-columns: minmax(0, 1fr);
		}
		.sm.wide :global(.sm-col) {
			border-left: 0;
			padding-left: 0;
			padding-right: 0;
		}
		.sm.wide.three :global(.sm-col:nth-child(n)) {
			grid-column: 1;
			grid-row: auto;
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
