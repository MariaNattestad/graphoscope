import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { test, expect, exerciseGraphView, waitForLayout, waitForDone } from './helpers';
import { readPngText } from '../src/lib/pngText';

// Offline smoke tests: nothing here leaves localhost (the locus browser's live
// queries are in live.spec.ts), so a failure means the app broke, not the network.

const fixture = (name: string) =>
	readFileSync(new URL(`../src/lib/graph/fixtures/${name}`, import.meta.url), 'utf8');

/** Open a GFA in the /gfa viewer through its file picker, as a user would. */
async function openGfa(page: Page, name: string, text: string) {
	await page.goto('/gfa');
	await page
		.locator('input[type="file"]')
		.setInputFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(text) });
	await expect(page.getByRole('button', { name, exact: true })).toBeVisible();
}

// Tiny graphs for the /gfa page's other backbone paths (no W-lines).
const P_LINES = [
	'H\tVN:Z:1.0',
	'S\t1\tACGTACGTAC',
	'S\t2\tG',
	'S\t3\tT',
	'S\t4\tACGTACGTAC',
	'L\t1\t+\t2\t+\t0M',
	'L\t1\t+\t3\t+\t0M',
	'L\t2\t+\t4\t+\t0M',
	'L\t3\t+\t4\t+\t0M',
	'P\tref\t1+,2+,4+\t*',
	'P\talt\t1+,3+,4+\t*'
].join('\n');
const RGFA = [
	'S\ts1\tACGTACGTAC\tSN:Z:chr1\tSO:i:0\tSR:i:0',
	'S\ts2\tGGGG\tSN:Z:chr1\tSO:i:10\tSR:i:0',
	'S\ts3\tTTTTTTTT\tSN:Z:alt1\tSO:i:0\tSR:i:1',
	'S\ts4\tACGTACGTAC\tSN:Z:chr1\tSO:i:14\tSR:i:0',
	'L\ts1\t+\ts2\t+\t0M',
	'L\ts2\t+\ts4\t+\t0M',
	'L\ts1\t+\ts3\t+\t0M',
	'L\ts3\t+\ts4\t+\t0M'
].join('\n');
const NO_PATHS = [
	'S\ta\tACGTACGTACGTACGTACGT',
	'S\tb\tCCCC',
	'S\tc\tGGGGGGGG',
	'S\td\tACGTACGTACGTACGTACGT',
	'L\ta\t+\tb\t+\t0M',
	'L\ta\t+\tc\t+\t0M',
	'L\tb\t+\td\t+\t0M',
	'L\tc\t+\td\t-\t0M'
].join('\n');

test.describe('every page loads', () => {
	for (const path of ['/gfa', '/playground', '/msa-dev']) {
		test(path, async ({ page }) => {
			await page.goto(path);
			await expect(page.locator('body')).not.toBeEmpty();
		});
	}
});

test.describe('documentation pages', () => {
	const pages: [string, RegExp][] = [
		['/documentation', /Graphoscope documentation/],
		['/documentation/reads-and-variants', /Reads and variants/],
		['/documentation/hg003', /HG003 on the whole pangenome/],
		['/documentation/simplify', /How Simplify works/],
		['/documentation/gfaidx', /Open a gfaidx index/]
	];
	for (const [path, heading] of pages) {
		test(path, async ({ page }) => {
			await page.goto(path);
			await expect(page.getByRole('heading', { level: 1 })).toHaveText(heading);
		});
	}

	test('the hub links every documentation page', async ({ page }) => {
		await page.goto('/documentation');
		for (const href of ['/api', '/llms.txt', ...pages.slice(1).map(([p]) => p)]) {
			await expect(page.locator(`nav a[href="${href}"]`)).toHaveCount(1);
		}
		// The tutorial sits under the first paragraph, not in the list of pages.
		await expect(page.locator('main p.try a[href="/tutorial"]')).toHaveCount(1);
	});

	// Old doc URLs are linked from outside (and from older builds of the app), so
	// each is a redirect that keeps the #anchor.
	const moved: [string, string][] = [
		['/about', '/documentation'],
		['/experimental/guide#walks', '/documentation/reads-and-variants#walks'],
		['/experimental/hg003#gref', '/documentation/hg003#gref'],
		['/experimental/examples', '/documentation/hg003'],
		['/gfaidx-docs#graphs', '/documentation/gfaidx#graphs']
	];
	for (const [from, to] of moved) {
		test(`${from} redirects to ${to}`, async ({ page }) => {
			await page.goto(from);
			await expect(page).toHaveURL((u) => u.pathname + u.hash === to);
			await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
		});
	}
});

test.describe('/gfa viewer', () => {
	test('bundled MLPH example', async ({ page }) => {
		await page.goto('/gfa');
		await page.getByRole('button', { name: /MLPH pangenome/ }).click();
		await exerciseGraphView(page);
	});

	const files: [string, () => string][] = [
		['c4a.gfa', () => fixture('c4a.gfa')], // a real HPRC locus, W-lines
		['nested.gfa', () => fixture('nested.gfa')],
		['cyclic.gfa', () => fixture('cyclic.gfa')],
		['p-lines.gfa', () => P_LINES],
		['rgfa.gfa', () => RGFA],
		['no-paths.gfa', () => NO_PATHS]
	];
	for (const [name, text] of files) {
		test(name, async ({ page }) => {
			await openGfa(page, name, text());
			await exerciseGraphView(page);
		});
	}

	test('a node inside an insertion gets its gRef coordinate', async ({ page }) => {
		await page.goto('/gfa?example=gref&select=11');
		await waitForDone(page);
		// The bar under the graph names the selected node, with its gRef coordinate.
		const bar = page.locator('.selbar');
		await expect(bar).toContainText('chr1_1_alt:112–171');
		await expect(bar).toContainText('off the reference');
		// The gRef paths are coordinates, not haplotypes: 6 walks, not 9.
		expect(await page.evaluate(() => window.graphoscope?.complexity?.walks)).toBe(6);
	});

	test('rejects a file that is not a GFA', async ({ page }) => {
		await page.goto('/gfa');
		await page
			.locator('input[type="file"]')
			.setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') });
		await expect(page.getByText(/No segments \(S lines\) found/)).toBeVisible();
	});
});

test.describe('/playground', () => {
	test('query.wasm reduces every synthetic fixture, matching the pinned expectations', async ({ page }) => {
		await page.goto('/playground');
		// Each row only reduces once it scrolls near the viewport.
		const rows = page.locator('section.example:not(.real)');
		await expect(rows.first()).toBeAttached();
		const ids = await rows.evaluateAll((els) => els.map((e) => e.id));
		expect(ids.length).toBeGreaterThan(0);
		for (const id of ids) {
			const row = page.locator(`section#${id}`);
			await row.scrollIntoViewIfNeeded();
			await expect(row.locator('.pass'), `${id} matches its expectation`).toBeVisible({ timeout: 30_000 });
			await expect(row.locator('.fail')).toHaveCount(0);
		}
		await waitForLayout(page);
	});
});

// The contract an AI agent (or any script) relies on: a link sets the whole view,
// html[data-status] says when it's safe to screenshot, problems with the link are
// reported, and an exported PNG names the link that made it.
test.describe('links for agents', () => {
	test('a link sets the view and reports done', async ({ page }) => {
		await page.goto(
			'/gfa?example=mlph&theme=light&layout=strands&labels=none&mark=chr2:238,000,000-238,001,000,test&pin=HG00438%231&bogus=1'
		);
		await waitForDone(page);
		const state = await page.evaluate(() => {
			const g = (window as unknown as { graphoscope: { status: string; warnings: string[] } }).graphoscope;
			return { status: g.status, warnings: g.warnings };
		});
		expect(state.status).toBe('done');
		expect(state.warnings).toEqual(['Ignored unknown parameter "bogus". See llms.txt for the list.']);
		await expect(page.getByTestId('param-warnings')).toContainText('bogus');
		await expect(page).toHaveTitle(/· done$/);
		// The address bar keeps every setting (layout is the default, so it's dropped).
		await expect.poll(() => new URL(page.url()).searchParams.getAll('pin')).toEqual(['HG00438#1']);
		expect(new URL(page.url()).searchParams.get('theme')).toBe('light');
		expect(new URL(page.url()).searchParams.get('mark')).toBe('chr2:238,000,000-238,001,000,test');
		expect(new URL(page.url()).searchParams.get('labels')).toBe('none');
		// The Length labels slider (the graph view's ⚙ menu) shows the linked stop, and moving it rewrites the link.
		await page.getByRole('button', { name: 'Graph view settings' }).click();
		const slider = page.getByRole('slider', { name: 'Length labels' });
		await expect(slider).toHaveAttribute('aria-valuetext', 'none');
		// 1 kb is the default (left out of the link), so move to 100 bp.
		await slider.fill('1');
		await expect.poll(() => new URL(page.url()).searchParams.get('labels')).toBe('100');

		await page.keyboard.press('Escape');
		const download = page.waitForEvent('download');
		await page.getByRole('button', { name: 'Export PNG' }).click();
		const png = readFileSync((await (await download).path())!);
		const meta = readPngText(new Uint8Array(png));
		expect(meta.Software).toBe('Graphoscope');
		expect(meta.Source).toContain('example=mlph');
		expect(meta.Source).toContain('mark=chr2:238,000,000-238,001,000,test');
	});

	test('/gfa keeps the locus browser\'s buttons: Simplify and the GFA tab on a file with walks', async ({ page }) => {
		await page.goto('/gfa?example=mlph&simplify=50');
		await waitForDone(page);
		const full = await page.evaluate(() => fetch('/examples/MLPH.chm13.subset.gfa').then((r) => r.text()));
		const fullNodes = full.split('\n').filter((l) => l.startsWith('S\t')).length;
		const drawn = await page.evaluate(
			() => (window as unknown as { graphoscope: { complexity: { nodes: number } } }).graphoscope.complexity.nodes
		);
		expect(drawn).toBeLessThan(fullNodes);
		expect(new URL(page.url()).searchParams.get('simplify')).toBe('50');
		// The Walks list groups walks by path and names the ones the file names.
		await page.getByRole('button', { name: 'Walks', exact: true }).click();
		await expect(page.getByRole('dialog', { name: 'Walks' }).locator('.wp-names').first()).toContainText(/#\d/);
		await page.keyboard.press('Escape');
		// Off again: the file as loaded, and the parameter leaves the link.
		await page.getByRole('button', { name: 'Simplify', exact: true }).click();
		await page.getByRole('menuitemradio', { name: /^Off/ }).click();
		await expect.poll(() => new URL(page.url()).searchParams.get('simplify')).toBeNull();
		await page.getByRole('button', { name: 'GFA', exact: true }).click();
		await expect.poll(() => new URL(page.url()).searchParams.get('view')).toBe('data');
		await expect(page.getByRole('button', { name: 'Download .gfa' })).toBeVisible();
		await page.getByRole('button', { name: '← Back to the graph' }).click();
		await expect.poll(() => new URL(page.url()).searchParams.get('view')).toBeNull();
	});

	test('/gfa: a link chooses the backbone, and the Backbone button changes it', async ({ page }) => {
		await page.goto('/gfa?example=mlph&simplify=50&backbone=HG00438');
		await waitForDone(page);
		const button = page.getByRole('button', { name: 'Backbone', exact: true });
		// The rail's tooltips are its own (tips.ts): the title is kept as data-tip.
		await expect(button).toHaveAttribute('data-tip', /^Backbone: HG00438\./);
		expect(new URL(page.url()).searchParams.get('backbone')).toBe('HG00438');
		// Back to the file's own reference: the parameter leaves the link.
		await button.click();
		const menu = page.getByRole('menu', { name: 'Backbone' });
		await expect(menu.getByRole('menuitemradio', { name: 'HG00438', exact: true })).toHaveAttribute('aria-checked', 'true');
		await menu.getByRole('menuitemradio').first().click();
		await expect.poll(() => new URL(page.url()).searchParams.get('backbone')).toBeNull();
		await waitForDone(page);

		await page.goto('/gfa?example=mlph&simplify=50&backbone=nobody');
		await waitForDone(page);
		await expect(page.getByTestId('param-warnings')).toContainText('backbone=nobody');
	});

	test('/gfa says what a file with no walks or paths cannot do', async ({ page }) => {
		await page.goto('/gfa');
		const gfa = 'H\tVN:Z:1.0\nS\t1\tACGTACGT\nS\t2\tG\nS\t3\tT\nS\t4\tCCGGAACC\nL\t1\t+\t2\t+\t0M\nL\t1\t+\t3\t+\t0M\nL\t2\t+\t4\t+\t0M\nL\t3\t+\t4\t+\t0M\n';
		await page.locator('input[type=file]').setInputFiles({ name: 'bare.gfa', mimeType: 'text/plain', buffer: Buffer.from(gfa) });
		await waitForDone(page);
		const walks = page.getByRole('button', { name: 'Walks (no walks or paths in this GFA)' });
		await expect(walks).toBeVisible();
		await walks.click();
		await expect(page.getByRole('dialog', { name: 'Walks' })).toContainText('No walks or paths in this GFA');
		await page.keyboard.press('Escape');
		await page.getByRole('button', { name: 'Graph view settings' }).click();
		await expect(page.getByRole('button', { name: /^Backbone \(no walks or paths/ })).toBeVisible();
		await expect(page.getByText('this file has no walks or paths')).toBeVisible();
		await expect(page.getByText('No gene annotations for this graph')).toBeVisible();
		await page.keyboard.press('Escape');
		// Simplify's own menu, on the rail: On cannot be chosen.
		await page.getByRole('button', { name: 'Simplify (not for this GFA)' }).click();
		await expect(page.getByRole('menuitemradio', { name: /^On/ })).toBeDisabled();
	});

	test('a link with no graph says so', async ({ page }) => {
		await page.goto('/gfa?example=nope');
		await waitForDone(page);
		await expect(page.locator('html')).toHaveAttribute('data-status', 'error');
		await expect(page.getByTestId('param-warnings')).toContainText('example=nope');
	});
});

// A sample over the graph, on the bundled example: GBZ-base's MICB test graph and
// HG003 short reads, both read by range request from this server.
test.describe('reads over the graph', () => {
	const link =
		'/?ref=grch38&db=/examples/micb-kir3dl1.gbz.db&reads=/examples/micb-kir3dl1_HG003.gaf.db&sample=HG003&locus=chr6:31500000-31506000';

	test('reads load, and the page is done only once they are in', async ({ page }) => {
		await page.goto(link);
		await waitForDone(page);
		expect(await page.evaluate(() => window.graphoscope?.sample?.reads)).toBeGreaterThan(0);
		expect(await page.evaluate(() => window.graphoscope?.warnings)).toEqual([]);
	});

	test('pileup=1 opens the pileup on the zoomed stretch', async ({ page }) => {
		await page.goto(`${link}&range=chr6:31502000-31502600&pileup=1`);
		await waitForDone(page);
		await expect(page.locator('.pile .pile-status')).toContainText(/\d+ reads/);
		await expect(page.locator('.pile .pile-status')).toContainText('HG003');
	});

	test('depth=0 hides the ribbons and stays in the link', async ({ page }) => {
		await page.goto(`${link}&depth=0`);
		await waitForDone(page);
		// The depth switch is in the graph view's ⚙ menu.
		await page.getByRole('button', { name: 'Graph view settings' }).click();
		await expect(page.getByLabel('Read depth on the graph')).not.toBeChecked();
		expect(new URL(page.url()).searchParams.get('depth')).toBe('0');
	});
});

// A VCF that declares vg's AT: placed on the graph's alleles in the pileup.
// Its records are on the reference, so the graph view draws them in the band.
test('a graph caller\'s VCF is drawn on the graph', async ({ page }) => {
	await page.goto(
		'/?ref=grch38&db=/examples/micb-kir3dl1.gbz.db&coverage=/examples/micb-kir3dl1_HG003.cov.db&calls=/examples/micb-kir3dl1_HG003.vcf.bgz&sample=HG003&locus=chr6:31500000-31506000'
	);
	await waitForDone(page);
	// Three records; the third's only ALT is `*`, which the VCF reader leaves out.
	expect(await page.evaluate(() => window.graphoscope?.sample?.vcf?.variants)).toBe(2);
	expect(await page.evaluate(() => window.graphoscope?.calls)).toEqual({ onGraph: 0, inBand: 2 });
});

// Bring your own: a graph, reads, coverage and a VCF picked as local files in the
// query menu, read in place (never uploaded), replace whatever was loaded.
test.describe('your own graph, reads and calls', () => {
	const EX = 'static/examples';
	// 3 kb: both VCF records, and narrow enough for the pileup.
	const start = '/?ref=grch38&db=/examples/micb-kir3dl1.gbz.db&locus=chr6:31500000-31503000';
	const openMenu = async (page: Page) => {
		await page.locator('.querypill').click();
		await expect(page.getByRole('dialog', { name: 'Query' })).toBeVisible();
	};
	/** The file picker on one row of the menu's Your own files panel. */
	const fileInput = (page: Page, label: string) =>
		page.locator('.qp-own .qp-sample-row', { has: page.locator('.qp-sample-label', { hasText: new RegExp(`^${label}$`) }) }).locator('input[type="file"]');

	test('local files picked in the query menu load the graph, the reads and the calls', async ({ page }) => {
		await page.goto(start);
		await waitForDone(page);
		expect(await page.evaluate(() => window.graphoscope?.sample)).toBeNull();
		await openMenu(page);
		// A graph given in the link already counts as your own files.
		await expect(page.getByRole('radio', { name: /Your own files/ })).toHaveAttribute('aria-checked', 'true');
		await fileInput(page, 'Graph').setInputFiles(`${EX}/micb-kir3dl1.gbz.db`);
		await expect(page.locator('.qp-sample-file')).toHaveText('micb-kir3dl1.gbz.db');
		await fileInput(page, 'Reads').setInputFiles(`${EX}/micb-kir3dl1_HG003.gaf.db`);
		await fileInput(page, 'Coverage').setInputFiles(`${EX}/micb-kir3dl1_HG003.cov.db`);
		await page.getByPlaceholder("the sample's name, such as HG002").fill('HG003');
		await fileInput(page, 'Calls').setInputFiles([`${EX}/micb-kir3dl1_HG003.vcf.bgz`, `${EX}/micb-kir3dl1_HG003.vcf.bgz.tbi`]);
		await page.getByRole('button', { name: 'Query', exact: true }).click();
		await waitForDone(page);
		const sample = await page.evaluate(() => window.graphoscope?.sample);
		expect(sample?.name).toBe('HG003');
		expect(sample?.coverage).toBe('ready');
		expect(sample?.vcf?.variants).toBe(2);
		expect(sample?.graphMismatch).toBeNull();
		expect(await page.evaluate(() => window.graphoscope?.sample?.coverage)).toBe('ready');
		// The pileup reads the reads file in place.
		const pileup = page.getByRole('button', { name: 'Pileup', exact: true });
		if ((await pileup.getAttribute('aria-pressed')) !== 'true') await pileup.click();
		await expect(page.locator('.pile .pile-status')).toContainText(/\d+ reads/, { timeout: 60_000 });
		// The menu says the files are the user's own, and offers to clear them.
		await openMenu(page);
		await expect(page.getByText(/Your own files are loaded/)).toBeVisible();
	});

	test('Reads and variants in the menu: None drops the sample, Your own files opens the panel, all on /', async ({ page }) => {
		// With no sample the hosted graph is queried; it is not fetched here, and the menu works either way.
		await page.route(/human-pangenomics/, (route) => route.abort());
		await page.goto('/?ref=grch38&db=/examples/micb-kir3dl1.gbz.db&reads=/examples/micb-kir3dl1_HG003.gaf.db&sample=HG003&locus=chr6:31500000-31503000');
		await waitForDone(page);
		expect(await page.evaluate(() => window.graphoscope?.sample?.name)).toBe('HG003');
		await openMenu(page);
		await expect(page.getByRole('radio', { name: /Your own files/ })).toHaveAttribute('aria-checked', 'true');
		await page.getByRole('radio', { name: /^None/ }).click();
		await expect(page).toHaveURL((u) => u.pathname === '/' && !u.searchParams.has('reads') && !u.searchParams.has('db') && u.searchParams.get('locus') === 'chr6:31500000-31503000');
		await expect(page.locator('html[data-status=done], html[data-status=error]')).toHaveCount(1, { timeout: 60_000 });
		expect(await page.evaluate(() => window.graphoscope?.sample)).toBeNull();
		await expect(page.getByRole('radio', { name: /^None/ })).toHaveAttribute('aria-checked', 'true');
		await page.getByRole('radio', { name: /Your own files/ }).click();
		await expect(fileInput(page, 'Reads')).toHaveCount(1);
		expect(new URL(page.url()).pathname).toBe('/');
	});

	test('a VCF on reference positions goes in the band under the graph', async ({ page }) => {
		// The same records with no AT declared: an ordinary VCF, placed by position.
		const { gunzipSync } = await import('node:zlib');
		const vcf = gunzipSync(readFileSync(`${EX}/micb-kir3dl1_HG003.vcf.bgz`))
			.toString()
			.split('\n')
			.filter((l) => !l.startsWith('##INFO=<ID=AT'))
			.join('\n');
		await page.goto(start);
		await waitForDone(page);
		await openMenu(page);
		await fileInput(page, 'Calls').setInputFiles({ name: 'linear.vcf', mimeType: 'text/plain', buffer: Buffer.from(vcf) });
		await page.getByRole('button', { name: 'Query', exact: true }).click();
		await waitForDone(page);
		expect(await page.evaluate(() => window.graphoscope?.sample?.vcf?.variants)).toBe(2);
		expect(await page.evaluate(() => window.graphoscope?.calls)).toEqual({ onGraph: 0, inBand: 2 });
	});
});

// The same sample as a dataset: one manifest, a coverage track for the depth,
// and reads fetched only when the pileup opens. Everything is a static file read
// by range request from the production build, which is what GitHub Pages serves.
test.describe('a dataset from static files', () => {
	const link = '/?dataset=/examples/micb-kir3dl1.json&locus=chr6:31500000-31506000';
	type Cost = { requests: number; bytes: number; diskBlocks: number };
	const fetchCost = (page: import('@playwright/test').Page) =>
		page.evaluate(() => (window.graphoscope as unknown as { fetch: Record<string, Cost> }).fetch);

	test('an old /experimental link redirects to / with its parameters', async ({ page }) => {
		await page.goto(link.replace('/?', '/experimental?'));
		await waitForDone(page);
		expect(new URL(page.url()).pathname).toBe('/');
		expect(new URL(page.url()).searchParams.get('dataset')).toBe('/examples/micb-kir3dl1.json');
		expect(await page.evaluate(() => window.graphoscope?.sample)).not.toBeNull();
	});

	test('depth comes from the coverage track, with no reads loaded', async ({ page }) => {
		await page.goto(link);
		await waitForDone(page);
		expect(await page.evaluate(() => window.graphoscope?.sample?.coverage)).toBe('ready');
		await page.getByRole('button', { name: 'Graph view settings' }).click();
		await expect(page.getByLabel('Read depth on the graph')).toBeChecked();
		await page.keyboard.press('Escape');
		const cost = await fetchCost(page);
		expect(cost.reads).toBeUndefined();
		// The budget: a window's tracks are a few blocks, not the file.
		expect(cost.tracks.requests).toBeLessThanOrEqual(6);
		expect(cost.tracks.bytes).toBeLessThanOrEqual(512 * 1024);
		// The manifest stands for its files in the link.
		const params = new URL(page.url()).searchParams;
		expect(params.get('dataset')).toBe('/examples/micb-kir3dl1.json');
		expect(params.get('sample')).toBe('HG003');
		expect(params.has('db')).toBe(false);
		expect(params.has('reads')).toBe(false);
		expect(await page.evaluate(() => window.graphoscope?.warnings)).toEqual([]);
	});

	test('the pileup fetches the reads for the stretch it shows', async ({ page }) => {
		await page.goto(`${link}&range=chr6:31502000-31502600&pileup=1`);
		await waitForDone(page);
		await expect(page.locator('.pile .pile-status')).toContainText(/\d+ reads/);
		const cost = await fetchCost(page);
		expect(cost.reads.requests).toBeGreaterThan(0);
		// A 600 bp stretch at 40x is a few hundred reads, not the window's thousands.
		const shown = Number((await page.locator('.pile .pile-status').innerText()).match(/([\d,]+) reads/)![1].replace(/,/g, ''));
		expect(shown).toBeGreaterThan(50);
		expect(shown).toBeLessThan(2000);
	});

	test('with no range, the pileup starts on the locus asked for', async ({ page }) => {
		// The graph shows more than the 2 kb asked for (its context), too much for
		// the pileup: it shows the 2 kb.
		await page.goto('/?dataset=/examples/micb-kir3dl1.json&locus=chr6:31502000-31504000&context=10000&pileup=1');
		await waitForDone(page);
		await expect(page.locator('.pile .pile-status')).toContainText(/chr6:31,50[12],\d+–31,50[34],\d+ · [\d,]+ reads/);
	});

	test('zoomed out, a selected node gets its reads', async ({ page }) => {
		// The window is too wide for the pileup, so it lays out the stretch around
		// the selected node: the reads for that stretch are fetched too.
		await page.goto(
			'/?dataset=/examples/micb-kir3dl1.json&locus=chr6:31502000-31504000&context=10000&pileup=1&select=u59'
		);
		await waitForDone(page);
		const header = await page.locator('.pile .pile-status').innerText();
		expect(Number(header.match(/([\d,]+) reads/)![1].replace(/,/g, ''))).toBeGreaterThan(50);
	});

	test('a second visit reads its blocks from disk', async ({ page }) => {
		await page.goto(link);
		await waitForDone(page);
		const first = await fetchCost(page);
		await page.goto('about:blank');
		await page.goto(link);
		await waitForDone(page);
		const second = await fetchCost(page);
		expect(second.graph.diskBlocks + second.tracks.diskBlocks).toBeGreaterThan(0);
		expect(second.graph.bytes + second.tracks.bytes).toBeLessThan(first.graph.bytes + first.tracks.bytes);
	});
});

// The gfaidx page: gfaidx.wasm reading a small bundled index (a test fixture,
// not one of the page's examples) by range request from this server, its
// haplotypes named.
const MLPH_INDEX = '/examples/gfaidx/mlph.gfaidx';
test.describe('a gfaidx index', () => {
	test('a region comes back with named haplotypes', async ({ page }) => {
		// genes=0: the CHM13 gene track comes from UCSC, which CI can't rely on.
		await page.goto(`/gfaidx?index=${MLPH_INDEX}&locus=chr2:238,030,000-238,040,000&pin=HG00621&genes=0`);
		await waitForDone(page);
		const state = await page.evaluate(() => {
			const g = (
				window as unknown as {
					graphoscope: {
						status: string;
						error: string | null;
						warnings: string[];
						query: { path: string; start: number; end: number };
						complexity: { namedWalks: number; nodes: number; nodesBeforeSimplification: number };
					};
				}
			).graphoscope;
			return { status: g.status, error: g.error, warnings: g.warnings, query: g.query, complexity: g.complexity };
		});
		expect(state.error).toBeNull();
		expect(state.status).toBe('done');
		expect(state.warnings).toEqual([]);
		// The region, on the index's CHM13 walk (picked as the reference).
		expect(state.query.path).toBe('CHM13#0#chr2');
		// 238,030,000-238,040,000 is 1-based and inclusive, as everywhere in the app: 10,001 bp.
		expect(state.query.end - state.query.start).toBe(10_001);
		expect(state.complexity.namedWalks).toBeGreaterThan(30);
		// Simplified for drawing, from the full region gfaidx returned.
		expect(state.complexity.nodes).toBeLessThan(state.complexity.nodesBeforeSimplification);
		// The walks have real sample names, and the link's pin traced one's two haplotypes (named in the bar under the graph).
		await expect(page.getByText(/HG00621 · hap 1/)).toBeVisible();
		await expect(page.getByText(/HG00621 · hap 2/)).toBeVisible();
		// The address bar names the index, path and region that are on screen.
		const url = new URL(page.url());
		expect(new URL(url.searchParams.get('index')!).pathname).toBe(MLPH_INDEX);
		expect(url.searchParams.get('path')).toBe('CHM13#0#chr2');
		expect(url.searchParams.get('locus')).toBe('chr2:238,030,000-238,040,000');
	});

	test('a region off the path says so', async ({ page }) => {
		await page.goto(`/gfaidx?index=${MLPH_INDEX}&locus=chr2:1-1000`);
		await waitForDone(page);
		await expect(page.locator('html')).toHaveAttribute('data-status', 'error');
		await expect(page.locator('.error-banner')).toContainText('overlaps the requested interval');
	});
});
