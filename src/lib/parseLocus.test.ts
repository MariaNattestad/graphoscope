import { describe, expect, it } from 'vitest';
import { parseLocus } from './locus';
import { parseRange } from './urlState';

describe('parseLocus', () => {
	it('takes any dash, and commas or spaces in numbers', () => {
		const want = { sample: 'GRCh38', contig: 'chr20', start: 63692469, end: 63694470 };
		for (const t of [
			'chr20:63692470-63694470',
			'chr20:63,692,470-63,694,470',
			'chr20:63,692,470–63,694,470',
			'chr20:63,692,470 — 63,694,470',
			'chr20:63 692 470-63 694 470',
			'chr20:63692470..63694470',
			' chr20: 63692470 - 63694470 '
		])
			expect(parseLocus(t)).toEqual(want);
	});
	it('still rejects what is not a range', () => {
		expect(() => parseLocus('chr20:100')).toThrow();
		expect(() => parseLocus('chr20:200-100')).toThrow();
	});
});

describe('parseRange', () => {
	it('takes an en dash', () => {
		expect(parseRange('chr20:1,001–2,000')).toEqual({ contig: 'chr20', start: 1000, end: 2000 });
	});
});
