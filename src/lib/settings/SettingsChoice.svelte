<script lang="ts" generics="T extends string | number | boolean">
	// A choice of two to four in a settings menu: radio buttons, one option to a
	// line, each with what it does beside it, so every option reads at once.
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

</script>

<div class="sc" role="radiogroup" aria-label={label}>
	{#each options as o (String(o.value))}
		<button
			type="button"
			role="radio"
			aria-checked={o.value === value}
			class:active={o.value === value}
			disabled={o.disabled}
			title={o.title}
			onclick={() => {
				value = o.value;
				onchange?.(o.value);
			}}
		>
			<i class="sc-dot" aria-hidden="true"></i>
			<span class="sc-text"><span class="sc-label">{o.label}</span>{#if o.sub}<span class="sm-sub">{o.sub}</span>{/if}</span>
		</button>
	{/each}
</div>

<style>
	.sc {
		display: flex;
		flex-direction: column;
		gap: 1px;
	}
	.sc button {
		display: flex;
		align-items: flex-start;
		gap: 0.45rem;
		text-align: left;
		font: inherit;
		color: inherit;
		background: transparent;
		border: 0;
		border-radius: 6px;
		padding: 0.16rem 0.25rem;
		cursor: pointer;
	}
	.sc button:hover:not(:disabled) {
		background: #f3f4f6;
	}
	.sc button:disabled {
		opacity: 0.45;
		cursor: not-allowed;
	}
	/* The radio's dot: a ring, filled when chosen. */
	.sc-dot {
		flex: 0 0 auto;
		width: 13px;
		height: 13px;
		box-sizing: border-box;
		margin-top: 0.12rem;
		border-radius: 50%;
		border: 1.5px solid #9ca3af;
		background: #fff;
	}
	.sc button.active .sc-dot {
		border: 4px solid #0e7490;
	}
	.sc-text {
		display: flex;
		flex-direction: column;
		min-width: 0;
	}
	.sc-label {
		font-size: 0.78rem;
		font-weight: 500;
		color: #374151;
	}
	.sc button.active .sc-label {
		font-weight: 700;
		color: #111827;
	}
	.sc button:focus-visible {
		outline: 2px solid #2563eb;
		outline-offset: 1px;
	}
</style>
