<script lang="ts" generics="T extends string | number | boolean">
	// A choice of two to four in a settings menu: a segmented control, with a line
	// under it saying what the one chosen does.
	let {
		options,
		value = $bindable(),
		label,
		onchange
	}: {
		options: { value: T; label: string; sub?: string; title?: string; disabled?: boolean }[];
		value: T;
		/** The control's name for a screen reader. */
		label: string;
		onchange?: (v: T) => void;
	} = $props();

	const current = $derived(options.find((o) => o.value === value));
</script>

<div class="sc">
	<div class="sc-seg" role="radiogroup" aria-label={label}>
		{#each options as o (String(o.value))}
			<button
				type="button"
				role="radio"
				aria-checked={o.value === value}
				class:active={o.value === value}
				disabled={o.disabled}
				title={o.title ?? o.sub}
				onclick={() => {
					value = o.value;
					onchange?.(o.value);
				}}>{o.label}</button
			>
		{/each}
	</div>
	{#if current?.sub}<span class="sm-sub">{current.sub}</span>{/if}
</div>

<style>
	.sc {
		display: flex;
		flex-direction: column;
		gap: 0.25rem;
	}
	.sc-seg {
		display: flex;
		gap: 2px;
		background: #eef0f4;
		border: 1px solid #e6e8ec;
		border-radius: 8px;
		padding: 2px;
	}
	.sc-seg button {
		flex: 1;
		font: inherit;
		font-size: 0.72rem;
		font-weight: 600;
		cursor: pointer;
		background: transparent;
		border: none;
		color: #6b7280;
		padding: 0.3rem 0.2rem;
		border-radius: 6px;
		white-space: nowrap;
	}
	.sc-seg button:hover:not(:disabled) {
		color: #333;
	}
	.sc-seg button:disabled {
		opacity: 0.45;
		cursor: not-allowed;
	}
	.sc-seg button.active {
		background: #fff;
		color: #0e7490;
		box-shadow: 0 1px 2px rgba(16, 24, 40, 0.1);
	}
	.sc-seg button:focus-visible {
		outline: 2px solid #2563eb;
		outline-offset: 1px;
	}
</style>
