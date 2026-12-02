import { describe, it, expect } from 'vitest';
import { parseGfa } from '../gfa';
import { buildMsaGrid, type MsaGrid } from '../graph/msa';
import { foldPlacement, foldSmallAlleles, spellOnColumns } from './fold';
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
	it('lays an SNV out after the reference base it replaces, an insertion where it goes in', () => {
		expect(grid.blocks.map((b) => b.segId)).toEqual(['a', 'r1', 's', 'b', 'i', 'c', 'big', 'd']);
	});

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

/** A grid from `R:id:SEQ` / `A:id:SEQ` in column order, for folding without a GFA. */
function bare(spec: string[], links: [string, string][]) {
	let col = 0;
	const seqs: string[] = [];
	const blocks = spec.map((s) => {
		const [kind, segId, seq] = s.split(':');
		const b = { segId, simpleName: segId, bpLen: seq.length, colStart: col, isBackbone: kind === 'R', isSelected: false };
		col += seq.length;
		seqs.push(seq);
		return b;
	});
	const grid = { blocks, rows: [], totalBp: col } as unknown as MsaGrid;
	return { grid, seqs, links: links.map(([from, to]) => ({ from, to, fromOrient: '+', toOrient: '+' })), colSeq: seqs.join('') };
}
const folded = (g: ReturnType<typeof bare>) => {
	const f = foldSmallAlleles(g.grid, g.seqs, g.links, { maxBp: 10 });
	const at = new Map(g.grid.blocks.map((b, i) => [b.segId, g.seqs[i]]));
	return { f, colSeq: f.grid.blocks.map((b) => at.get(b.segId)).join(''), col: (id: string) => f.grid.blocks.find((b) => b.segId === id)!.colStart };
};

describe('folding in a repeat', () => {
	it('puts a folded piece of an insertion before the pieces that keep their columns', () => {
		// AC [T][GGGGGGGGGGGG] CA: the insertion T + 12 G in two nodes; only T is short
		// enough to fold. chr20:63,101,701 C>CCCTCTCTCTC in HPRC v2.1.
		const g = bare(['R:a:AC', 'A:x:T', 'A:y:GGGGGGGGGGGG', 'R:b:CA'], [['a', 'x'], ['x', 'y'], ['y', 'b'], ['x', 'b'], ['a', 'b']]);
		const { f, colSeq, col } = folded(g);
		expect([...f.folds.keys()]).toEqual(['x']);
		// T goes in before y's columns, not after them at the start of b.
		expect(f.folds.get('x')!.ins).toEqual({ col: col('y'), from: 0, to: 1 });
		const whole = { spans: [[0, g.grid.totalBp]] as [number, number][], subs: [], dels: [], ins: [] };
		expect(spellOnColumns(whole, g.colSeq)).toBe('ACTGGGGGGGGGGGGCA');
		expect(spellOnColumns(foldPlacement(f, whole), colSeq)).toBe('ACTGGGGGGGGGGGGCA');
	});

	it('leaves a node on its own columns when it cannot read left to right on the reference', () => {
		// C [A] [CCCCCCCCCCCC] T G: A stands in for T (it leads on to G) and is also the
		// first base of an insertion before T. chr20:63,693,719 C>CACC in HPRC v2.1.
		const g = bare(
			['R:c:C', 'A:A:A', 'A:k:CCCCCCCCCCCC', 'R:t:T', 'R:g:G'],
			[['c', 'A'], ['A', 'g'], ['A', 'k'], ['k', 't'], ['c', 't'], ['t', 'g']]
		);
		const { f, colSeq } = folded(g);
		expect(f.folds.has('A')).toBe(false);
		const path = { spans: [[0, 15]] as [number, number][], subs: [], dels: [], ins: [] };
		expect(spellOnColumns(foldPlacement(f, path), colSeq)).toBe(spellOnColumns(path, g.colSeq));
	});

	it('folds only the inserted bases a placement runs through', () => {
		// A site that begins on the last base of an inserted node.
		const g = bare(['R:a:AC', 'A:i:TT', 'R:b:GG'], [['a', 'i'], ['i', 'b'], ['a', 'b']]);
		const { f } = folded(g);
		const q = foldPlacement(f, { spans: [[3, 6]] as [number, number][], subs: [], dels: [], ins: [] });
		expect(q.ins).toEqual([{ col: 2, seq: 'T' }]);
		expect(q.spans).toEqual([[2, 4]]);
	});

	const read = (pieces: [string, number, number][], orient: '+' | '-', extra: Partial<PlacedRead> = {}): PlacedRead =>
		({
			aln: { name: 'r', mapq: 60, len: 10 },
			pieces: pieces.map(([id, start, end]) => ({ id, orient, start, end })),
			subs: [],
			ins: [],
			dels: [],
			...extra
		}) as unknown as PlacedRead;

	it("keeps a read's own changes on folded inserted bases", () => {
		const g = bare(['R:a:AC', 'A:i:TTT', 'R:b:GG'], [['a', 'i'], ['i', 'b'], ['a', 'b']]);
		const { f } = folded(g);
		const pile = buildPileup(
			f.grid.blocks,
			new Set(),
			[
				read([['a', 0, 2], ['i', 0, 3], ['b', 0, 2]], '+', {
					subs: [{ id: 'i', pos: 1, ref: 'T', alt: 'G', q: 30 }],
					dels: [{ id: 'i', start: 2, end: 3 }],
					ins: [{ id: 'i', pos: 1, seq: 'AA', clip: false }]
				} as unknown as Partial<PlacedRead>)
			],
			400,
			undefined,
			f.folds
		);
		// T, its own AA, G for the second T, and the third T deleted.
		expect(pile.reads[0].ins).toEqual([{ col: 2, seq: 'TAAG', clip: false }]);
	});

	it('lists the folded pieces of an insertion left to right for a reverse-strand read', () => {
		// AC [TA][CA] GG, both pieces folded onto the boundary before GG.
		const g = bare(
			['R:a:AC', 'A:i1:TA', 'A:i2:CA', 'R:b:GG'],
			[['a', 'i1'], ['i1', 'i2'], ['i2', 'b'], ['a', 'i2'], ['i1', 'b'], ['a', 'b']]
		);
		const { f } = folded(g);
		expect([...f.folds.keys()].sort()).toEqual(['i1', 'i2']);
		const pile = buildPileup(f.grid.blocks, new Set(), [read([['b', 0, 2], ['i2', 0, 2], ['i1', 0, 2], ['a', 0, 2]], '-')], 400, undefined, f.folds);
		expect(pile.reads[0].ins.map((q) => q.seq)).toEqual(['TA', 'CA']);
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

describe('folding nodes stored on the reverse strand', () => {
	// A chain of insertion nodes the graph stores reversed: every haplotype enters
	// them on '-', which is not an inversion. chr5:70,936,152 in SMN1, HPRC v2.1.
	const chain = () => {
		const g = bare(['R:a:AC', 'A:x:T', 'A:y:GG', 'R:b:CA'], []);
		const links = [
			{ from: 'a', to: 'x', fromOrient: '+', toOrient: '-' },
			{ from: 'x', to: 'y', fromOrient: '-', toOrient: '-' },
			{ from: 'y', to: 'b', fromOrient: '-', toOrient: '+' },
			{ from: 'a', to: 'b', fromOrient: '+', toOrient: '+' }
		];
		return { g, links };
	};

	it('folds them as the insertion they are', () => {
		const { g, links } = chain();
		// Without knowing they are reversed, the links read as inversions.
		expect(foldSmallAlleles(g.grid, g.seqs, links, { maxBp: 10 }).folds.size).toBe(0);
		const f = foldSmallAlleles(g.grid, g.seqs, links, { maxBp: 10, reversed: new Set(['x', 'y']) });
		expect([...f.folds.keys()].sort()).toEqual(['x', 'y']);
		expect(f.grid.blocks.map((b) => b.segId)).toEqual(['a', 'b']);
		const whole = { spans: [[0, g.grid.totalBp]] as [number, number][], subs: [], dels: [], ins: [] };
		expect(spellOnColumns(foldPlacement(f, whole), 'ACCA')).toBe('ACTGGCA');
	});

	it('with `all`, leaves no allele on columns of its own', () => {
		// x is joined to the reference through a real inversion; s is selected.
		const g = bare(['R:a:AC', 'A:x:TTT', 'A:s:G', 'R:b:CA'], []);
		g.grid.blocks[2].isSelected = true;
		const links = [
			{ from: 'a', to: 'x', fromOrient: '+', toOrient: '-' },
			{ from: 'x', to: 'b', fromOrient: '-', toOrient: '+' },
			{ from: 'a', to: 's', fromOrient: '+', toOrient: '+' },
			{ from: 's', to: 'b', fromOrient: '+', toOrient: '+' },
			{ from: 'a', to: 'b', fromOrient: '+', toOrient: '+' }
		];
		expect(foldSmallAlleles(g.grid, g.seqs, links, { maxBp: 10 }).grid.blocks.map((b) => b.segId)).toEqual(['a', 'x', 's', 'b']);
		const f = foldSmallAlleles(g.grid, g.seqs, links, { maxBp: 10, all: true });
		expect(f.grid.blocks.map((b) => b.segId)).toEqual(['a', 'b']);
		// The inverted allele is an insertion mark where its columns were.
		expect(f.folds.get('x')!.ins).toEqual({ col: 2, from: 0, to: 3 });
		expect(f.folds.get('x')!.dels).toEqual([]);
	});
});
