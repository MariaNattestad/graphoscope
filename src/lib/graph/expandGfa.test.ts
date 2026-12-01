import { describe, it, expect } from 'vitest';
import { parseGfa, type Gfa } from '../gfa';
import { expandGfa } from './expandGfa';

// Unsimplified: reference a > b > c > d > e, with an SNV allele s beside b and
// another t beside d. Simplified: both bubbles folded away, a..c merged into
// u1 and d..e into u2.
const full = parseGfa(
	[
		'H\tVN:Z:1.1',
		'S\ta\tACGT',
		'S\tb\tT',
		'S\ts\tG',
		'S\tc\tCCAA',
		'S\td\tA',
		'S\tt\tC',
		'S\te\tTTGA',
		'L\ta\t+\tb\t+\t0M',
		'L\ta\t+\ts\t+\t0M',
		'L\tb\t+\tc\t+\t0M',
		'L\ts\t+\tc\t+\t0M',
		'L\tc\t+\td\t+\t0M',
		'L\tc\t+\tt\t+\t0M',
		'L\td\t+\te\t+\t0M',
		'L\tt\t+\te\t+\t0M',
		'W\tref\t0\tchr1\t100\t114\t>a>b>c>d>e',
		'W\th1\t0\tchr1\t0\t14\t>a>s>c>d>e',
		'W\th2\t0\tchr1\t0\t14\t>a>s>c>t>e'
	].join('\n')
);
const seg = (id: string, members: string[]) => {
	const seq = members.map((m) => full.segments.get(m)!.seq).join('');
	return { id, seq, length: seq.length, members, memberLengths: members.map((m) => full.segments.get(m)!.length) };
};
const shown: Gfa = {
	headers: [],
	segments: new Map([
		['u1', seg('u1', ['a', 'b', 'c'])],
		['u2', seg('u2', ['d', 'e'])]
	]),
	links: [{ from: 'u1', fromOrient: '+', to: 'u2', toOrient: '+' }],
	walks: [{ ...full.walks[0], steps: [{ id: 'u1', orient: '+' }, { id: 'u2', orient: '+' }] }],
	referenceSamples: ['ref']
};

describe('expandGfa', () => {
	// The reads show b and its allele: a is the one node left before them, so it opens too.
	const { gfa, raw } = expandGfa(shown, full, new Set(['b', 's', 'c']), 'ref');

	it('opens a drawn node into its own nodes and the allele folded away beside them', () => {
		expect([...raw].sort()).toEqual(['a', 'b', 'c', 's']);
		expect([...gfa.segments.keys()].sort()).toEqual(['a', 'b', 'c', 's', 'u2']);
	});

	it('joins the opened stretch to the rest by the unsimplified links', () => {
		const ls = gfa.links.map((l) => `${l.from}>${l.to}`).sort();
		// c > d arrives at u2, which still holds d. The allele t reaches into u2
		// (it rejoins at e), so it stays folded there.
		expect(ls).toEqual(['a>b', 'a>s', 'b>c', 'c>u2', 's>c']);
	});

	it('walks the reference node for node through it, and counts the haplotypes', () => {
		expect(gfa.walks[0].steps.map((s) => s.id)).toEqual(['a', 'b', 'c', 'u2']);
		expect(gfa.segments.get('s')!.coverage).toBe(2);
		expect(gfa.segments.get('b')!.coverage).toBe(0);
		expect(gfa.links.find((l) => l.from === 'a' && l.to === 's')!.coverage).toBe(2);
	});

	it('cuts a long drawn node at the stretch and keeps the rest of it as one node', () => {
		// One drawn node for the whole reference, a..e; the reads show c only.
		const one: Gfa = {
			...shown,
			segments: new Map([['u', seg('u', ['a', 'b', 'c', 'd', 'e'])]]),
			links: [],
			walks: [{ ...full.walks[0], steps: [{ id: 'u', orient: '+' }] }]
		};
		const cut = expandGfa(one, full, new Set(['c']), 'ref');
		expect([...cut.raw]).toEqual(['c']);
		expect([...cut.gfa.segments.keys()].sort()).toEqual(['c', 'u.a', 'u.b']);
		expect(cut.gfa.segments.get('u.a')!.members).toEqual(['a', 'b']);
		expect(cut.gfa.segments.get('u.a')!.seq).toBe('ACGTT');
		expect(cut.gfa.segments.get('u.b')!.seq).toBe('ATTGA');
		// Both alleles reach into a part left closed, so they stay folded.
		expect(cut.gfa.links.map((l) => `${l.from}>${l.to}`).sort()).toEqual(['c>u.b', 'u.a>c']);
		expect(cut.gfa.walks[0].steps.map((s) => s.id)).toEqual(['u.a', 'c', 'u.b']);
	});

	it('keeps reference coordinates when the unsimplified walk begins before the drawn graph', () => {
		// The drawn graph holds d and e only; the unsimplified reference starts at a, 9 bases earlier.
		const tail: Gfa = {
			...shown,
			segments: new Map([['u2', seg('u2', ['d', 'e'])]]),
			links: [],
			walks: [{ ...full.walks[0], start: 109, steps: [{ id: 'u2', orient: '+' }] }]
		};
		const cut = expandGfa(tail, full, new Set(['d', 'e']), 'ref');
		expect(cut.gfa.walks[0].steps.map((s) => s.id)).toEqual(['d', 'e']);
		expect([cut.gfa.walks[0].start, cut.gfa.walks[0].end]).toEqual([109, 114]);
	});

	it('leaves the graph as it is when nothing is wanted', () => {
		const same = expandGfa(shown, full, new Set(), 'ref');
		expect(same.raw.size).toBe(0);
		expect([...same.gfa.segments.keys()]).toEqual(['u1', 'u2']);
	});
});
