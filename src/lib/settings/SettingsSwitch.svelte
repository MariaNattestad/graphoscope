<script lang="ts">
	// An on/off setting in a settings menu: a switch, its name, and a line under it.
	let {
		label,
		sub = '',
		note = false,
		title,
		checked = $bindable(false),
		disabled = false,
		onchange
	}: {
		label: string;
		sub?: string;
		/** The line under it is a warning. */
		note?: boolean;
		title?: string;
		checked?: boolean;
		disabled?: boolean;
		onchange?: (on: boolean) => void;
	} = $props();
</script>

<label class="sw" class:disabled {title}>
	<input
		type="checkbox"
		bind:checked
		{disabled}
		onchange={(e) => onchange?.(e.currentTarget.checked)}
	/>
	<span class="track"><span class="thumb"></span></span>
	<span class="text">
		<span class="label">{label}</span>
		{#if sub}<span class="sm-sub" class:note>{sub}</span>{/if}
	</span>
</label>

<style>
	.sw {
		display: flex;
		align-items: flex-start;
		gap: 0.55rem;
		cursor: pointer;
	}
	.sw.disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}
	input {
		position: absolute;
		opacity: 0;
		width: 0;
		height: 0;
	}
	.track {
		flex: 0 0 auto;
		position: relative;
		width: 32px;
		height: 18px;
		margin-top: 1px;
		border-radius: 999px;
		background: #d3d6dd;
		transition: background 0.15s ease;
	}
	.thumb {
		position: absolute;
		top: 2px;
		left: 2px;
		width: 14px;
		height: 14px;
		border-radius: 50%;
		background: #fff;
		box-shadow: 0 1px 2px rgba(0, 0, 0, 0.25);
		transition: transform 0.15s ease;
	}
	input:checked + .track {
		background: #2563eb;
	}
	input:checked + .track .thumb {
		transform: translateX(14px);
	}
	input:focus-visible + .track {
		outline: 2px solid #2563eb;
		outline-offset: 2px;
	}
	.text {
		display: flex;
		flex-direction: column;
		line-height: 1.25;
	}
	.label {
		color: #333;
	}
</style>
