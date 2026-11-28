import { describe, expect, it } from 'vitest';
import { EXAMPLES, EXAMPLES_BASE, exampleByDataset, exampleDatasetUrl, exampleHref } from './examples';

describe('examples', () => {
	it('has unique ids and chips', () => {
		expect(new Set(EXAMPLES.map((e) => e.id)).size).toBe(EXAMPLES.length);
		expect(new Set(EXAMPLES.map((e) => e.chip)).size).toBe(EXAMPLES.length);
	});

	it('finds an example by its dataset URL, ignoring a query string', () => {
		for (const ex of EXAMPLES) {
			expect(exampleByDataset(exampleDatasetUrl(ex))?.id).toBe(ex.id);
			expect(exampleByDataset(`${exampleDatasetUrl(ex)}?v=2`)?.id).toBe(ex.id);
		}
		expect(exampleByDataset('')).toBeUndefined();
		expect(exampleByDataset(`${EXAMPLES_BASE}/other.json`)).toBeUndefined();
	});

	it('links to /experimental with the dataset, sample, graph and locus', () => {
		const ex = EXAMPLES[0];
		const href = exampleHref('', ex, 'chr20:100-200');
		expect(href.startsWith('/experimental?dataset=')).toBe(true);
		const q = new URLSearchParams(href.split('?')[1]);
		expect(q.get('dataset')).toBe(exampleDatasetUrl(ex));
		expect(q.get('sample')).toBe(ex.sampleName);
		expect(q.get('ref')).toBe(ex.graph);
		expect(q.get('locus')).toBe('chr20:100-200');
		expect(q.get('pileup')).toBe('1');
	});

	it('gives every coordinate locus a valid range', () => {
		for (const ex of EXAMPLES) {
			for (const locus of [ex.locus, ...ex.loci.map((l) => l.locus)]) {
				if (!locus.includes(':')) continue; // a gene symbol
				const m = /^chr[0-9XY]+:(\d+)-(\d+)$/.exec(locus);
				expect(m, locus).not.toBeNull();
				expect(Number(m![2])).toBeGreaterThan(Number(m![1]));
			}
		}
	});

	it('offers up to four loci with a diagram in the menu, the opening one among them', () => {
		for (const ex of EXAMPLES.filter((e) => e.listed !== false)) {
			const drawn = ex.loci.filter((l) => l.diagram);
			expect(drawn.length).toBeGreaterThan(0);
			expect(drawn.length).toBeLessThanOrEqual(4);
			expect(drawn.map((l) => l.locus)).toContain(ex.locus);
		}
	});
});
