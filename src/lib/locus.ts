// Parsing the locus box's text. Pure (no Svelte, no DOM), so it is unit-tested directly.

import type { LocusQuery } from './gbzClient';

/** Parse "chr6:31,972,046-32,055,647" (or with a sample prefix) into a LocusQuery.
 * The text is 1-based and inclusive, as in a genome browser; the query is 0-based, half-open. */
export function parseLocus(input: string, defaultSample = 'GRCh38'): LocusQuery {
	let sample = defaultSample;
	let rest = input.trim();
	// Optional "SAMPLE#..#contig:.." or "SAMPLE contig:.." prefix.
	const hashParts = rest.split('#');
	if (hashParts.length === 3) {
		sample = hashParts[0];
		rest = hashParts[2];
	}
	// Lenient on what people paste: any dash (– — − ‑) or "..", and commas, spaces
	// or underscores as thousands separators.
	rest = rest
		.replace(/[\u2010-\u2015\u2212\uFE63\uFF0D]/g, '-')
		.replace(/\.\./g, '-')
		.replace(/(\d)[\s_](?=\d{3}\b)/g, '$1');
	const m = rest.match(/^([\w.]+):\s*([\d,]+)\s*-\s*([\d,]+)$/);
	if (!m) {
		throw new Error(`Could not parse locus "${input}". Expected e.g. chr6:31972046-32055647`);
	}
	const contig = m[1];
	const start = Math.max(0, Number(m[2].replace(/,/g, '')) - 1);
	const end = Number(m[3].replace(/,/g, ''));
	if (!(end > start)) throw new Error('End coordinate must not be before start.');
	return { sample, contig, start, end };
}
