import { describe, it, expect } from 'vitest';
import { parseGfa } from '../gfa';
import { buildMsaGrid, type MsaGrid } from '../graph/msa';
import { foldSmallAlleles } from './fold';
import { buildPileup, relevantRows, type PileRead } from './pileup';
import type { PlacedRead } from './model';

// Reference a > r1 > b > c > d, with:
//   s   a SNV beside r1 (G for T)
//   i   a 2 bp insertion between b and c
//   big a 14 bp insertion between c and d: too long to be a mark
//   and a deletion of r1 as the link a > b.
const gfa = parseGfa(
	[
		'H\tVN:Z:1.1',
		'S\ta\tACGT',
		'S\tr1\tT',
		'S\ts\tG',
		'S\tb\tCCAA',
		'S\ti\tTT',
		'S\tc\tGGCC',
		'S\tbig\tACACACACACACAC',
		'S\td\tTTGA',
		'L\ta\t+\tr1\t+\t0M',
		'L\ta\t+\ts\t+\t0M',
		'L\ta\t+\tb\t+\t0M',
		'L\tr1\t+\tb\t+\t0M',
		'L\ts\t+\tb\t+\t0M',
		'L\tb\t+\tc\t+\t0M',
		'L\tb\t+\ti\t+\t0M',
		'L\ti\t+\tc\t+\t0M',
		'L\tc\t+\td\t+\t0M',
		'L\tc\t+\tbig\t+\t0M',
		'L\tbig\t+\td\t+\t0M',
		'W\tref\t0\tchr1\t0\t17\t>a>r1>b>c>d',
		'W\th1\t0\tchr1\t0\t17\t>a>s>b>c>d',
		'W\th2\t0\tchr1\t0\t19\t>a>r1>b>i>c>d',
		'W\th3\t0\tchr1\t0\t31\t>a>r1>b>c>big>d',
		'W\th4\t0\tchr1\t0\t16\t>a>b>c>d'
	].join('\n')
);
const grid = buildMsaGrid(gfa, { referenceSample: 'ref', window: { start: 0, end: 17 }, windowBp: 100 });
const seqs = (g: MsaGrid) => g.blocks.map((b, i) => g.rows[0]?.cells[i] || (gfa.segments.get(b.segId)?.seq ?? ''));
const out = foldSmallAlleles(grid, seqs(grid), gfa.links, { maxBp: 10 });
const colOf = (id: string) => out.grid.blocks.find((b) => b.segId === id)!.colStart;

describe('foldSmallAlleles', () => {
	it('takes the columns of small alleles away and keeps a long one', () => {
		expect(grid.blocks.map((b) => b.segId)).toContain('s');
		expect(out.grid.blocks.map((b) => b.segId)).toEqual(['a', 'r1', 'b', 'c', 'big', 'd']);
		expect(out.grid.totalBp).toBe(17 + 14);
		expect([...out.folds.keys()].sort()).toEqual(['i', 's']);
	});

	it('puts a SNV on the reference base it replaces and an insertion between two columns', () => {
		const s = out.folds.get('s')!;
		expect([...s.cols]).toEqual([colOf('r1')]);
		expect(s.refAt).toBe('T');
		expect(s.ins).toBeNull();
		const i = out.folds.get('i')!;
		expect([...i.cols]).toEqual([-1, -1]);
		expect(i.ins).toEqual({ col: colOf('c'), from: 0, to: 2 });
		expect(i.c0).toBe(i.c1);
	});

	it('marks the haplotype rows and runs them along the reference', () => {
		const row = (sample: string) => out.grid.rows.find((r) => r.sample === sample)!;
		const at = (id: string) => out.grid.blocks.findIndex((b) => b.segId === id);
		// h1 has the SNV: it now passes through r1's column, with a mark there.
		expect(row('h1').cells[at('r1')]).toBe('T');
		expect(out.marks.get(row('h1').key)).toEqual({ subs: [{ col: colOf('r1'), base: 'G' }], dels: [], ins: [] });
		expect(out.marks.get(row('h2').key)?.ins).toEqual([{ col: colOf('c'), seq: 'TT' }]);
		// The deletion stays a gap, and the long insertion a block.
		expect(row('h4').cells[at('r1')]).toBeNull();
		expect(row('h3').cells[at('big')]).toBe('ACACACACACACAC');
		expect(out.marks.has(row('h3').key)).toBe(false);
	});

	it('draws a read on a folded allele on the reference columns, with the mark', () => {
		const read = (pieces: [string, number, number][]): PlacedRead =>
			({
				aln: { name: 'r', mapq: 60, len: 10 },
				pieces: pieces.map(([id, start, end]) => ({ id, orient: '+', start, end })),
				subs: [],
				ins: [],
				dels: []
			}) as unknown as PlacedRead;
		const pile = buildPileup(
			out.grid.blocks,
			new Set(),
			[
				read([
					['a', 1, 4],
					['s', 0, 1],
					['b', 0, 4],
					['i', 0, 2],
					['c', 0, 3]
				])
			],
			400,
			undefined,
			out.folds
		);
		const r = pile.reads[0];
		expect(r.offRef).toBe(false);
		expect(r.subs).toEqual([{ col: colOf('r1'), base: 'G', q: -1 }]);
		expect(r.ins).toEqual([{ col: colOf('c'), seq: 'TT', clip: false }]);
		expect(r.minCol).toBe(1);
		expect(r.maxCol).toBe(colOf('c') + 3);
		// One unbroken run: the SNV's column is covered.
		expect(pile.depth[colOf('r1')]).toBe(1);
		expect(pile.mismatch[2][colOf('r1')]).toBe(1);
	});
});

describe('relevantRows', () => {
	it('shows the paths the reads fit, then the most common', () => {
		// Ten rows over three blocks: block 1 is an allele only the rare row 9 has.
		const blocks = [
			{ segId: 'x', colStart: 0, bpLen: 5, isBackbone: true },
			{ segId: 'alt', colStart: 5, bpLen: 5, isBackbone: false },
			{ segId: 'y', colStart: 10, bpLen: 5, isBackbone: true }
		] as unknown as MsaGrid['blocks'];
		const rows = Array.from({ length: 10 }, (_, i) => ({
			cells: ['AAAAA', i === 9 ? 'CCCCC' : null, 'GGGGG'],
			multiplicity: i === 9 ? 1 : 20 - i
		}));
		const on = (spans: [number, number][]) =>
			({ spans: spans.map(([c0, c1]) => ({ c0, c1, alt: false })) }) as unknown as PileRead;
		const reads = [on([[2, 13]]), on([[0, 12]]), on([[4, 15]]), on([[0, 5], [10, 15]])];
		const pick = relevantRows(rows, ['AAAAA', null, 'GGGGG'], blocks, reads, { total: 4 });
		expect(pick.fit).toEqual([9]);
		expect(pick.best).toEqual([9]);
		expect(pick.common).toEqual([0, 1, 2]);
		// With no reads on the allele, only the most common are shown.
		const none = relevantRows(rows, ['AAAAA', null, 'GGGGG'], blocks, [reads[3]], { total: 4 });
		expect(none).toEqual({ common: [0, 1, 2, 3], best: [], fit: [] });
	});
	it('adds rows until every node a read lies on is on one', () => {
		// The rare row 9 has the allele; one read on it is too few to pick it by fit.
		const blocks = [
			{ segId: 'x', colStart: 0, bpLen: 5, isBackbone: true },
			{ segId: 'alt', colStart: 5, bpLen: 5, isBackbone: false },
			{ segId: 'y', colStart: 10, bpLen: 5, isBackbone: true }
		] as unknown as MsaGrid['blocks'];
		const rows = Array.from({ length: 10 }, (_, i) => ({
			cells: ['AAAAA', i === 9 ? 'CCCCC' : null, 'GGGGG'],
			multiplicity: i === 9 ? 1 : 20 - i
		}));
		const read = { spans: [{ c0: 2, c1: 13, alt: false }] } as unknown as PileRead;
		const pick = relevantRows(rows, ['AAAAA', null, 'GGGGG'], blocks, [read], { total: 4 });
		expect(pick.fit).toEqual([]);
		expect(pick.best).toEqual([9]);
	});
});
