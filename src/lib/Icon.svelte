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
		rows: ['M4 6h16', 'M4 12h16', 'M4 18h16'],
		pointer: ['M5 3l14 8-6 2-2 6z'],
		download: ['M12 4v11', 'M7 11l5 5 5-5', 'M5 20h14'],
		reads: ['M4 7h10', 'M8 12h12', 'M4 17h9'],
		columns: ['M6 4v16', 'M12 4v16', 'M18 4v16'],
		// A window with its upper half filled (the graph view), and its lower half (the pileup).
		viewGraph: ['M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z', 'M5 6.5h14', 'M5 8.5h14', 'M5 10.5h14'],
		viewPileup: ['M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z', 'M5 13.5h14', 'M5 15.5h14', 'M5 17.5h14'],
		plus: ['M12 5v14', 'M5 12h14'],
		minus: ['M5 12h14'],
		fit: ['M4 12h16', 'M8 8l-4 4 4 4', 'M16 8l4 4-4 4'],
		clear: ['M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18z', 'M15 9l-6 6', 'M9 9l6 6'],
		// A walk leaving the reference line and coming back to it.
		backbone: ['M3 13h18', 'M3 10v6', 'M21 10v6', 'M9 13V7h6v6'],
		walks: ['M3 16h18', 'M4 16c4 0 4-9 8-9s4 9 8 9'],
		// Simplify on: one bubble left on the line. Off: every small bubble drawn.
		simplified: ['M2 12h6', 'M8 12c2-6 6-6 8 0', 'M8 12c2 6 6 6 8 0', 'M16 12h6'],
		// Auto: one bubble, opening into small ones.
		simplifyAuto: ['M2 12h3', 'M5 12c1.5-5 5.5-5 7 0', 'M5 12c1.5 5 5.5 5 7 0', 'M12 12h1', 'M13 12c.8-3 3.2-3 4 0', 'M13 12c.8 3 3.2 3 4 0', 'M17 12c.8-3 3.2-3 4 0', 'M17 12c.8 3 3.2 3 4 0', 'M21 12h1'],
		detailed: ['M2 12h2', 'M4 12c1-4 4-4 5 0', 'M4 12c1 4 4 4 5 0', 'M9 12h1.5', 'M10.5 12c1-4 3-4 4 0', 'M10.5 12c1 4 3 4 4 0', 'M14.5 12h1', 'M15.5 12c1-4 4-4 5 0', 'M15.5 12c1 4 4 4 5 0', 'M20.5 12h1.5'],
		play: ['M7 5l12 7-12 7z'],
		stop: ['M7 7h10v10H7z'],
		pen: ['M4 20l1-4L16 5l3 3L8 19z', 'M14 7l3 3'],
		arrowUp: ['M12 19V5', 'M6 11l6-6 6 6'],
		arrowDown: ['M12 5v14', 'M6 13l6 6 6-6'],
		chevronLeft: ['M15 6l-6 6 6 6'],
		chevronRight: ['M9 6l6 6-6 6'],
		copy: ['M9 9h10a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V10a1 1 0 0 1 1-1z', 'M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1']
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
