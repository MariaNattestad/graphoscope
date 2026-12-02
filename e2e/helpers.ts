import { test as base, expect, type Page } from '@playwright/test';

// Every test fails on anything that means "the app broke": an uncaught exception
// (including from a worker's error event surfacing on the page), a console error
// from our own code (Svelte reports effect/render errors there), or one of our own
// files failing to load (a missing query.wasm, a broken chunk). Network errors for
// third-party hosts are left to the individual tests — the live data source is
// checked by what the page ends up showing.
/** Graph pages: the ones with a gene track. */
const GENE_PAGES = /^\/(experimental|gfa|gfaidx)?\/?$/;

/** The same URL with the gene track off, unless it says otherwise. */
export function genesOff(url: string): string {
	const u = new URL(url, 'http://x');
	if (!GENE_PAGES.test(u.pathname) || u.searchParams.has('genes')) return url;
	return url + (url.includes('?') ? '&' : '?') + 'genes=0';
}

// The gene track is read live from UCSC's servers. The tests leave it off, so
// they don't load those servers or wait on them; a test that needs genes is
// tagged '@genes' and gets the track as the page would draw it.
export const test = base.extend<{ appErrors: string[] }>({
	page: async ({ page }, use, testInfo) => {
		if (!testInfo.tags.includes('@genes')) {
			const goto = page.goto.bind(page);
			page.goto = (url, options) => goto(genesOff(url), options);
		}
		await use(page);
	},
	appErrors: [
		async ({ page, baseURL }, use) => {
			const errors: string[] = [];
			const ownOrigin = new URL(baseURL!).origin;
			page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
			page.on('console', (msg) => {
				if (msg.type() !== 'error') return;
				// The browser logs every failed fetch as "Failed to load resource" —
				// own-origin ones are caught below with their URL; the rest are third
				// party (analytics, UCSC gene tracks, aborted S3 range reads).
				if (msg.text().startsWith('Failed to load resource')) return;
				// A third-party host that drops its CORS headers (UCSC does, for
				// GitHub's runners) is reported as a CORS block rather than a failed
				// load; it is the same third-party failure.
				const cors = msg.text().match(/^Access to fetch at '([^']+)' from origin .* blocked by CORS policy/);
				if (cors && !cors[1].startsWith(ownOrigin)) return;
				errors.push(`console.error: ${msg.text()}`);
			});
			page.on('response', (r) => {
				if (r.url().startsWith(ownOrigin) && r.status() >= 400)
					errors.push(`HTTP ${r.status()}: ${r.url()}`);
			});
			page.on('requestfailed', (r) => {
				if (r.url().startsWith(ownOrigin))
					errors.push(`request failed: ${r.url()} (${r.failure()?.errorText})`);
			});
			// Keep analytics out of the tests (and out of the site's numbers).
			await page.route(/googletagmanager\.com|google-analytics\.com/, (route) => route.abort());
			await use(errors);
			expect(errors, 'errors raised while the page was in use').toEqual([]);
		},
		{ auto: true }
	]
});
export { expect };

/** Wait for the graph view to finish laying out: a canvas is up and no layout
 * progress indicator is showing. */
export async function waitForLayout(page: Page, timeout = 90_000) {
	await expect(page.locator('canvas').first()).toBeVisible({ timeout });
	await expect(page.getByText(/computing layout…|laying out the graph…/)).toHaveCount(0, {
		timeout
	});
}

/** Wait for the page's own ready signal: html[data-status] reaches done or error
 * (see src/lib/agentStatus.ts). */
export async function waitForDone(page: Page, timeout = 120_000) {
	await page.waitForSelector('html[data-status="done"], html[data-status="error"]', { timeout });
}

/** Sweep the pointer across the graph canvas and click its middle, so hover hit
 * testing, tooltips and the inspector all run against the current layout. */
async function sweepCanvas(page: Page) {
	const canvas = page.locator('canvas').first();
	const box = await canvas.boundingBox();
	if (!box) return;
	for (let fy = 0.2; fy <= 0.8; fy += 0.3) {
		for (let fx = 0.1; fx <= 0.9; fx += 0.2) {
			await page.mouse.move(box.x + box.width * fx, box.y + box.height * fy);
		}
	}
	await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}

/** Drive the graph view's main controls: each hover mode with a canvas sweep,
 * the reference-free layout and back, and the pileup. */
export async function exerciseGraphView(page: Page) {
	await waitForLayout(page);
	// The hover modes are in the graph view's ⚙ menu, which lies over the graph: shut
	// it before sweeping.
	const settings = page.getByRole('button', { name: 'Graph view settings' });
	const hover = page.getByRole('radiogroup', { name: 'Hovering a node lights up' });
	for (const mode of [/^Its bubble/, /^The node/]) {
		await settings.click();
		await hover.getByRole('radio', { name: mode }).click();
		await page.keyboard.press('Escape');
		await expect(hover).toBeHidden();
		await sweepCanvas(page);
	}
	// Walks: its panel lists the paths (loading every walk first on a simplified
	// graph), and its switch traces the walks through a hovered node.
	const walks = page.getByRole('button', { name: 'Walks', exact: true });
	if (await walks.isVisible()) {
		await walks.click();
		const trace = page.getByRole('dialog', { name: 'Walks' }).getByText('Trace the walks through a hovered node');
		if (await trace.isVisible({ timeout: 120_000 }).catch(() => false)) {
			await trace.click();
			await page.keyboard.press('Escape');
			await sweepCanvas(page);
			await walks.click();
			await trace.click();
		}
		await page.keyboard.press('Escape');
	}

	// The layout picker lives in the graph view's ⚙ menu (a click on the graph closes it).
	const gear = page.getByRole('button', { name: 'Graph view settings' });
	await gear.click();
	const family = page.getByRole('radiogroup', { name: 'Layout family' });
	if (await family.isVisible()) {
		await family.getByRole('radio', { name: 'Reference-free' }).click();
		await waitForLayout(page);
		await page.keyboard.press('Escape');
		await sweepCanvas(page);
		await gear.click();
		await family.getByRole('radio', { name: 'Reference-based' }).click();
		await waitForLayout(page);
	}
	await page.keyboard.press('Escape');

	// The pileup's switch is on the global rail.
	const pileup = page.getByRole('button', { name: 'Pileup', exact: true });
	if ((await pileup.isVisible()) && (await pileup.getAttribute('aria-pressed')) !== 'true') {
		await pileup.click();
		await expect(page.getByLabel('Resize the pileup')).toBeVisible({ timeout: 120_000 });
		// With the panel open, a node click rebuilds its grid.
		await sweepCanvas(page);
	}
}
