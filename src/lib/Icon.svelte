<script lang="ts" module>
	/** Line icons on a 24-unit grid, drawn in the text color. */
	const PATHS = {
		disco: [
			'M12 2v3',
			'M12 5a8 8 0 1 0 0 16a8 8 0 1 0 0-16z',
			'M4 13h16',
			'M5.5 9h13',
			'M5.5 17h13',
			'M12 5c-2.6 2.2-3.6 5-3.6 8s1 5.8 3.6 8',
			'M12 5c2.6 2.2 3.6 5 3.6 8s-1 5.8-3.6 8'
		],
		reset: ['M3 12a9 9 0 1 0 3-6.7L3 8', 'M3 3v5h5'],
		help: ['M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18z', 'M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3', 'M12 17h.01'],
		link: [
			'M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7',
			'M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7'
		],
		check: ['M20 6 9 17l-5-5'],
		sun: [
			'M12 8a4 4 0 1 0 0 8a4 4 0 1 0 0-8z',
			'M12 2v2',
			'M12 20v2',
			'M4.9 4.9l1.4 1.4',
			'M17.7 17.7l1.4 1.4',
			'M2 12h2',
			'M20 12h2',
			'M6.3 17.7l-1.4 1.4',
			'M19.1 4.9l-1.4 1.4'
		],
		moon: ['M12 3a6 6 0 0 0 9 9a9 9 0 1 1-9-9z'],
		camera: [
			'M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z',
			'M12 10a3 3 0 1 0 0 6a3 3 0 1 0 0-6z'
		],
		gear: [
			'M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z',
			'M12 9a3 3 0 1 0 0 6a3 3 0 1 0 0-6z'
		],
		maximize: ['M8 3H5a2 2 0 0 0-2 2v3', 'M21 8V5a2 2 0 0 0-2-2h-3', 'M3 16v3a2 2 0 0 0 2 2h3', 'M16 21h3a2 2 0 0 0 2-2v-3'],
		minimize: ['M8 3v3a2 2 0 0 1-2 2H3', 'M21 8h-3a2 2 0 0 1-2-2V3', 'M3 16h3a2 2 0 0 1 2 2v3', 'M16 21v-3a2 2 0 0 1 2-2h3'],
		close: ['M18 6 6 18', 'M6 6l12 12'],
		straighten: ['M3 17 17 3l4 4L7 21z', 'M7.5 12.5l2 2', 'M10.5 9.5l2 2', 'M13.5 6.5l2 2'],
		target: ['M12 4a8 8 0 1 0 0 16a8 8 0 1 0 0-16z', 'M12 2v4', 'M12 18v4', 'M2 12h4', 'M18 12h4'],
		rows: ['M4 6h16', 'M4 12h16', 'M4 18h16']
	} as const;
	export type IconName = keyof typeof PATHS;
</script>

<script lang="ts">
	let { name, size = 16 }: { name: IconName; size?: number } = $props();
</script>

<svg
	class="icon"
	width={size}
	height={size}
	viewBox="0 0 24 24"
	fill="none"
	stroke="currentColor"
	stroke-width="2"
	stroke-linecap="round"
	stroke-linejoin="round"
	aria-hidden="true"
>
	{#each PATHS[name] as d (d)}<path {d} />{/each}
</svg>

<style>
	.icon {
		display: block;
		flex: 0 0 auto;
	}
</style>
