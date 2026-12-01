import { describe, expect, it } from 'vitest';
import { parseGfa, type Gfa } from '../gfa';
import { computeBubbles } from './bubbles';
import smn1 from './fixtures/smn1.gfa?raw';
import chr20 from './fixtures/chr20_200kb.gfa?raw';

// Build a small reduced GFA by hand: a reference path 1→2→3 (100 bp each), a
// diamond bubble between 1 and 2 (two alternate alleles that share an exit node),
// and a skip edge from 1 to 3 (a deletion of the whole of node 2).
function seq(n: number): string {
	return 'A'.repeat(n);
}
const REDUCED = [
	'H\tVN:Z:1.1\tRS:Z:REF',
	`S\t1\t${seq(100)}\tWC:i:0`,
	`S\t2\t${seq(100)}\tWC:i:0`,
	`S\t3\t${seq(100)}\tWC:i:0`,
	// Diamond alt alleles: 10 (50 bp) and 11 (30 bp) both flow into 12 (20 bp).
	`S\t10\t${seq(50)}\tWC:i:5`,
	`S\t11\t${seq(30)}\tWC:i:3`,
	`S\t12\t${seq(20)}\tWC:i:8`,
	'W\tREF\t0\tchr1\t1000\t1300\t>1>2>3',
	'L\t1\t+\t2\t+\t0M',
	'L\t2\t+\t3\t+\t0M',
	'L\t1\t+\t10\t+\t0M',
	'L\t1\t+\t11\t+\t0M',
	'L\t10\t+\t12\t+\t0M',
	'L\t11\t+\t12\t+\t0M',
	'L\t12\t+\t2\t+\t0M',
	'L\t1\t+\t3\t+\t0M' // skip edge: deletes node 2
].join('\n');

describe('computeBubbles', () => {
	it('catalogues each non-reference component with its path extremes', () => {
		const model = computeBubbles(parseGfa(REDUCED), 'REF');
		expect(model).not.toBeNull();
		const m = model!;
		expect(m.contig).toBe('chr1');
		expect(m.genomicStart).toBe(1000);
		expect(m.refLen).toBe(300);

		const comp = m.bubbles.find((b) => !b.isSkip)!;
		// Attaches where node 1 ends (bp 100) and node 2 starts (bp 100) — a pure
		// insertion, so entry == exit and it spans no reference.
		expect(comp.entryBp).toBe(100);
		expect(comp.exitBp).toBe(100);
		expect(comp.refSpan).toBe(0);
		// Longest allele is 10→12 (50+20), shortest is 11→12 (30+20).
		expect(comp.longest).toBe(70);
		expect(comp.shortest).toBe(50);
		expect(comp.nodeCount).toBe(3);
		expect([...comp.nodeIds].sort()).toEqual(['10', '11', '12']);
		expect(comp.coverage).toBe(8); // max WC over its segments

		const skip = m.bubbles.find((b) => b.isSkip)!;
		// Jumps from the end of node 1 (100) to the start of node 3 (200): the
		// alternate path (the skip) takes no bases, so both path lengths are 0; the
		// reference span it replaces (100 bp) is the extent.
		expect(skip.entryBp).toBe(100);
		expect(skip.exitBp).toBe(200);
		expect(skip.refSpan).toBe(100);
		expect(skip.shortest).toBe(0);
		expect(skip.longest).toBe(0);
		// Records the reference segments the skip link connects (1 → 3).
		expect(skip.linkFrom).toBe('1');
		expect(skip.linkTo).toBe('3');
	});

	it('returns null when there is no reference walk', () => {
		expect(computeBubbles(parseGfa('H\tVN:Z:1.1'), 'REF')).toBeNull();
	});

	// The full/unsimplified graph carries no WC tags, but it does carry the walks —
	// so coverage (node walk counts and a skip's walk count) is counted from them,
	// rather than defaulting to a misleading 0.
	const FULL = [
		'H\tVN:Z:1.1\tRS:Z:REF',
		`S\t1\t${seq(100)}`,
		`S\t2\t${seq(100)}`,
		`S\t3\t${seq(100)}`,
		`S\t10\t${seq(40)}`, // an alternate allele of node 2
		'W\tREF\t0\tchr1\t1000\t1300\t>1>2>3',
		'W\tsampleA\t0\tchr1\t0\t200\t>1>3', // takes the deletion (skips node 2)
		'W\tsampleB\t0\tchr1\t0\t200\t>1>3', // takes the deletion
		'W\tsampleC\t0\tchr1\t0\t240\t>1>10>3', // takes the alt allele
		'L\t1\t+\t2\t+\t0M',
		'L\t2\t+\t3\t+\t0M',
		'L\t1\t+\t10\t+\t0M',
		'L\t10\t+\t3\t+\t0M',
		'L\t1\t+\t3\t+\t0M' // skip edge: deletes node 2
	].join('\n');

	it('counts skip and node walk coverage from the walks when WC tags are absent', () => {
		const model = computeBubbles(parseGfa(FULL), 'REF');
		expect(model).not.toBeNull();
		const m = model!;
		const skip = m.bubbles.find((b) => b.isSkip)!;
		// Two walks (sampleA, sampleB) route 1→3 directly, so the deletion reports 2 —
		// not 0, which is what a raw `l.coverage ?? 0` would have shown on this graph.
		expect(skip.coverage).toBe(2);
		const comp = m.bubbles.find((b) => !b.isSkip)!;
		expect([...comp.nodeIds]).toEqual(['10']);
		expect(comp.coverage).toBe(1); // only sampleC traverses node 10
	});

	// The diamond again, with the same edges spelled the other way round — `a+ → b+`
	// as `b- → a-` — the way a file is free to write them (and Minigraph-Cactus
	// output often does).
	const flip = (o: '+' | '-') => (o === '+' ? '-' : '+');
	const respelled = (g: Gfa): Gfa => ({
		...g,
		links: g.links.map((l) => ({
			...l,
			from: l.to,
			fromOrient: flip(l.toOrient),
			to: l.from,
			toOrient: flip(l.fromOrient)
		}))
	});

	it('reads the same path lengths however the links are spelled', () => {
		const g = parseGfa(REDUCED);
		const one = respelled(g);
		const mixed = { ...g, links: g.links.map((l, i) => (i % 2 ? one.links[i] : l)) };
		for (const v of [one, mixed]) {
			const comp = computeBubbles(v, 'REF')!.bubbles.find((b) => !b.isSkip)!;
			expect([comp.shortest, comp.longest]).toEqual([50, 70]);
		}
	});

	it("brackets every real haplotype's path through a bubble on real loci", () => {
		for (const text of [smn1, chr20]) {
			const g = parseGfa(text);
			const ref = new Set(g.walks.find((w) => w.sample === 'GRCh38')!.steps.map((s) => s.id));
			const bubbleOf = new Map<string, { shortest: number; longest: number }>();
			for (const b of computeBubbles(g, 'GRCh38')!.bubbles) for (const id of b.nodeIds) bubbleOf.set(id, b);
			for (const w of g.walks) {
				// Each stretch off the reference between two reference steps, within one bubble.
				let open = false;
				let alt = 0;
				let bubble: { shortest: number; longest: number } | undefined;
				for (const s of w.steps) {
					if (ref.has(s.id)) {
						if (open && bubble && alt > 0) {
							expect(alt).toBeGreaterThanOrEqual(bubble.shortest);
							expect(alt).toBeLessThanOrEqual(bubble.longest);
						}
						open = true;
						alt = 0;
						bubble = undefined;
					} else {
						alt += g.segments.get(s.id)!.length;
						bubble = bubbleOf.get(s.id);
					}
				}
			}
		}
	});
});

describe('skip edges', () => {
	const graph = (link: string) =>
		[
			'H\tVN:Z:1.1\tRS:Z:REF',
			`S\t1\t${seq(10)}`,
			`S\t2\t${seq(4)}`,
			`S\t3\t${seq(10)}`,
			'W\tREF\t0\tchr1\t0\t24\t>1>2>3',
			'L\t1\t+\t2\t+\t0M',
			'L\t2\t+\t3\t+\t0M',
			link
		].join('\n');
	const skips = (link: string) => computeBubbles(parseGfa(graph(link)), 'REF')!.bubbles.filter((b) => b.isSkip);
	it('reads a forward jump along the reference as a deletion, either way the link is written', () => {
		expect(skips('L\t1\t+\t3\t+\t0M')).toHaveLength(1);
		expect(skips('L\t3\t-\t1\t-\t0M')).toHaveLength(1);
	});
	it('does not read a tandem-duplication back edge or an inversion edge as a deletion', () => {
		expect(skips('L\t3\t+\t1\t+\t0M')).toHaveLength(0);
		expect(skips('L\t1\t+\t3\t-\t0M')).toHaveLength(0);
	});
});
