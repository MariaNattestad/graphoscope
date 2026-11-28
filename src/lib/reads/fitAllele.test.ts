import { describe, expect, it } from 'vitest';
import { blockEdges, fitAllele, placeRecordAllele, type TrackBlock } from './genotypeTrack';

// The reference AAAT CCGGG, and a node TTATTA off it between T and C (an insertion).
function graph() {
	const blocks: TrackBlock[] = [
		{ segId: '1', colStart: 0, bpLen: 4, isBackbone: true, seq: 'AAAT' },
		{ segId: '2', colStart: 4, bpLen: 6, isBackbone: false, seq: 'TTATTA' },
		{ segId: '3', colStart: 10, bpLen: 5, isBackbone: true, seq: 'CCGGG' }
	];
	const edges = blockEdges(blocks, [
		{ from: '1', to: '2' },
		{ from: '2', to: '3' },
		{ from: '1', to: '3' }
	]);
	return { blocks, edges };
}

/** Read the drawn allele back, left to right: the bases on its columns (or the
 * allele's own over them), less deleted columns, with inserted bases. */
function spell(p: NonNullable<ReturnType<typeof fitAllele>>, blocks: TrackBlock[]) {
	const subs = new Map(p.subs.map((s) => [s.col, s.base]));
	const dels = new Set<number>();
	for (const [a, b] of p.dels) for (let c = a; c < b; c++) dels.add(c);
	const ins = new Map(p.ins.map((q) => [q.col, q.seq]));
	const base = (c: number) => {
		const b = blocks.find((x) => c >= x.colStart && c < x.colStart + x.bpLen)!;
		return b.seq[c - b.colStart];
	};
	// Inserted bases go in right after the column before `col`.
	let out = ins.get(p.spans[0][0]) ?? '';
	for (const [a, b] of p.spans)
		for (let c = a; c < b; c++) {
			if (!dels.has(c)) out += subs.get(c) ?? base(c);
			out += ins.get(c + 1) ?? '';
		}
	return out;
}

describe('fitAllele', () => {
	it('puts an insertion the graph has on its node', () => {
		const { blocks, edges } = graph();
		const p = fitAllele(blocks, edges, { c0: 3, c1: 10, refSeq: 'TC' }, 'TTTATTAC')!;
		expect(p.how).toBe('graph');
		expect(p.ins).toEqual([]);
		expect(spell(p, blocks)).toBe('TTTATTAC');
	});
	it('keeps the record bases where the node has them shifted by one', () => {
		const { blocks, edges } = graph();
		// TATTAT put in after the T; the node has TTATTA.
		const p = fitAllele(blocks, edges, { c0: 3, c1: 10, refSeq: 'TC' }, 'TTATTATC')!;
		expect(spell(p, blocks)).toBe('TTATTATC');
		expect(p.how).toBe('graph');
		expect(p.ins.reduce((n, q) => n + q.seq.length, 0) + p.subs.length).toBeLessThanOrEqual(2);
	});
	it('stays on the reference, with inserted bases, when nothing matches', () => {
		const { blocks, edges } = graph();
		const p = fitAllele(blocks, edges, { c0: 3, c1: 10, refSeq: 'TC' }, 'TGGGC')!;
		expect(spell(p, blocks)).toBe('TGGGC');
		expect(p.ins.map((q) => q.seq).join('')).toBe('GGG');
	});
	it('draws a 1 bp insertion as itself, not as a 2 bp alt node and a deletion', () => {
		// CCG ATTC with a 2 bp alt node TA put in after the G; the record puts in one T.
		const blocks: TrackBlock[] = [
			{ segId: '1', colStart: 0, bpLen: 3, isBackbone: true, seq: 'CCG' },
			{ segId: '2', colStart: 3, bpLen: 2, isBackbone: false, seq: 'TA' },
			{ segId: '3', colStart: 5, bpLen: 4, isBackbone: true, seq: 'ATTC' }
		];
		const edges = blockEdges(blocks, [
			{ from: '1', to: '2' },
			{ from: '2', to: '3' },
			{ from: '1', to: '3' }
		]);
		// GA -> GTA: following the TA node would also need the A dropped.
		const p = fitAllele(blocks, edges, { c0: 2, c1: 5, refSeq: 'GA' }, 'GTA', 2)!;
		expect(spell(p, blocks)).toBe('CCGTATT');
		expect(p.ins.map((q) => q.seq).join('')).toBe('T');
		expect(p.dels).toEqual([]);
	});
	it('never puts an allele base on an alt node left of its anchor', () => {
		// A T node in a bubble at column 1, and the record changes A>T further right.
		const blocks: TrackBlock[] = [
			{ segId: '1', colStart: 0, bpLen: 1, isBackbone: true, seq: 'C' },
			{ segId: '2', colStart: 1, bpLen: 1, isBackbone: false, seq: 'T' },
			{ segId: '3', colStart: 2, bpLen: 5, isBackbone: true, seq: 'GGGAC' }
		];
		const edges = blockEdges(blocks, [
			{ from: '1', to: '2' },
			{ from: '2', to: '3' },
			{ from: '1', to: '3' }
		]);
		const p = fitAllele(blocks, edges, { c0: 5, c1: 5, refSeq: 'A' }, 'T', 4)!;
		expect(p.subs).toEqual([{ col: 5, base: 'T' }]);
		expect(p.spans.some(([a, b]) => a <= 1 && 1 < b)).toBe(false);
	});
	it('changes nothing in the reference bases beside the call', () => {
		// Matching the inserted bases to an alt node upstream would need changes
		// between it and the call: not allowed, the bases go in where written.
		const blocks: TrackBlock[] = [
			{ segId: '1', colStart: 0, bpLen: 2, isBackbone: true, seq: 'AC' },
			{ segId: '2', colStart: 2, bpLen: 4, isBackbone: false, seq: 'GGGG' },
			{ segId: '3', colStart: 6, bpLen: 6, isBackbone: true, seq: 'TCATCA' }
		];
		const edges = blockEdges(blocks, [
			{ from: '1', to: '2' },
			{ from: '2', to: '3' },
			{ from: '1', to: '3' }
		]);
		const p = fitAllele(blocks, edges, { c0: 9, c1: 9, refSeq: 'T' }, 'TGGGG', 8)!;
		expect(spell(p, blocks)).toBe('ACTCATGGGGCA');
		expect(p.ins).toEqual([{ col: 10, seq: 'GGGG' }]);
	});
	it('puts an SNV on its alt node laid out just before POS', () => {
		// CCAAAG [A] G C: the alt A for the G at column 7 sits in column 6.
		const blocks: TrackBlock[] = [
			{ segId: '1', colStart: 0, bpLen: 6, isBackbone: true, seq: 'CCAAAG' },
			{ segId: '2', colStart: 6, bpLen: 1, isBackbone: false, seq: 'A' },
			{ segId: '3', colStart: 7, bpLen: 1, isBackbone: true, seq: 'G' },
			{ segId: '4', colStart: 8, bpLen: 3, isBackbone: true, seq: 'CTT' }
		];
		const edges = blockEdges(blocks, [
			{ from: '1', to: '2' },
			{ from: '1', to: '3' },
			{ from: '2', to: '4' },
			{ from: '3', to: '4' }
		]);
		// G>A at column 7, written with the base before it: GG>GA.
		const p = fitAllele(blocks, edges, { c0: 5, c1: 8, refSeq: 'GGC' }, 'GAC', 30, undefined, 7)!;
		expect(p.subs).toEqual([]);
		expect(p.how).toBe('graph');
	});
	it('never slides a call left of its POS, even onto a deletion edge of the graph', () => {
		// AAAT C CGGG with an edge skipping the first C (node 2 is one C).
		const blocks: TrackBlock[] = [
			{ segId: '1', colStart: 0, bpLen: 4, isBackbone: true, seq: 'ACGT' },
			{ segId: '2', colStart: 4, bpLen: 2, isBackbone: true, seq: 'CA' },
			{ segId: '3', colStart: 6, bpLen: 4, isBackbone: true, seq: 'CATG' }
		];
		const edges = blockEdges(blocks, [
			{ from: '1', to: '2' },
			{ from: '2', to: '3' },
			{ from: '1', to: '3' }
		]);
		// The record deletes CA at columns 6-7, right of the graph's edge (columns 4-5).
		const p = fitAllele(blocks, edges, { c0: 5, c1: 8, refSeq: 'ACAT' }, 'AT', 3)!;
		expect(p.dels).toEqual([[6, 8]]);
	});
	it('slides a deletion right, in a repeat, onto a deletion edge of the graph', () => {
		// GA CA CA TG: an edge from the first CA to TG skips the second CA.
		const blocks: TrackBlock[] = [
			{ segId: '1', colStart: 0, bpLen: 2, isBackbone: true, seq: 'GA' },
			{ segId: '2', colStart: 2, bpLen: 2, isBackbone: true, seq: 'CA' },
			{ segId: '3', colStart: 4, bpLen: 2, isBackbone: true, seq: 'CA' },
			{ segId: '4', colStart: 6, bpLen: 2, isBackbone: true, seq: 'TG' }
		];
		const edges = blockEdges(blocks, [
			{ from: '1', to: '2' },
			{ from: '2', to: '3' },
			{ from: '3', to: '4' },
			{ from: '2', to: '4' }
		]);
		// POS at column 1 (A): ACA > A deletes the first CA (columns 2-3).
		const p = fitAllele(blocks, edges, { c0: 1, c1: 4, refSeq: 'ACAC' }, 'AC', 3)!;
		expect(p.dels).toEqual([]);
		expect(p.how).toBe('graph');
		expect(spell(p, blocks)).toBe('GACATG');
	});
});

describe('placeRecordAllele', () => {
	// chr20:5,749,565: T A T T with an alt T that replaces the A (entered from the
	// first T, rejoining at the second), laid out after the A.
	function bubble() {
		const blocks: TrackBlock[] = [
			{ segId: 't0', colStart: 0, bpLen: 3, isBackbone: true, seq: 'GCT' },
			{ segId: 'a', colStart: 3, bpLen: 1, isBackbone: true, seq: 'A' },
			{ segId: 'alt', colStart: 4, bpLen: 1, isBackbone: false, seq: 'T' },
			{ segId: 't1', colStart: 5, bpLen: 4, isBackbone: true, seq: 'TTTG' }
		];
		const edges = blockEdges(blocks, [
			{ from: 't0', to: 'a' },
			{ from: 't0', to: 'alt' },
			{ from: 'alt', to: 't1' },
			{ from: 'a', to: 't1' }
		]);
		return { blocks, edges, colSeq: blocks.map((b) => b.seq).join('') };
	}
	it('keeps an inserted T off the alt T that replaces the A', () => {
		const { blocks, edges, colSeq } = bubble();
		// A>AT at the A (column 3), the record's site A plus the next T.
		const p = placeRecordAllele(blocks, edges, { c0: 3, c1: 5, refSeq: 'AT' }, 'ATT', { anchor: 3, colSeq });
		// Not through the alt T (column 4): the T goes in after the A.
		expect(p.spans.some(([a, b]) => a <= 4 && 4 < b)).toBe(false);
	});
	it('puts the A>T change on the alt T', () => {
		const { blocks, edges, colSeq } = bubble();
		const p = placeRecordAllele(blocks, edges, { c0: 2, c1: 5, refSeq: 'TAT' }, 'TTT', { anchor: 3, colSeq });
		expect(p.how).toBe('graph');
		expect(p.spans.some(([a, b]) => a <= 4 && 4 < b)).toBe(true);
	});
});

describe('blockEdges', () => {
	const blocks: TrackBlock[] = [
		{ segId: '1', colStart: 0, bpLen: 4, isBackbone: true, seq: 'ACGT' },
		{ segId: '2', colStart: 4, bpLen: 4, isBackbone: true, seq: 'CGGG' },
		{ segId: '3', colStart: 8, bpLen: 4, isBackbone: true, seq: 'GTTT' }
	];
	const L = (from: string, fo: string, to: string, too: string) => ({ from, fromOrient: fo, to, toOrient: too });
	it('keeps a link along the columns, written either way', () => {
		expect(blockEdges(blocks, [L('1', '+', '3', '+')], new Set())[0]).toEqual([2]);
		expect(blockEdges(blocks, [L('3', '-', '1', '-')], new Set())[0]).toEqual([2]);
	});
	it('drops a tandem-duplication back edge and an inversion edge', () => {
		// The review's case: a back edge 3+ -> 1+ is not a deletion of node 2.
		expect(blockEdges(blocks, [L('3', '+', '1', '+')], new Set())[0]).toEqual([]);
		expect(blockEdges(blocks, [L('1', '+', '3', '-')], new Set())[0]).toEqual([]);
		const fit = fitAllele(blocks, blockEdges(blocks, [L('1', '+', '2', '+'), L('2', '+', '3', '+'), L('3', '+', '1', '+')], new Set()), { c0: 3, c1: 8, refSeq: 'TCGGGG' }, 'TG', 4);
		expect(fit?.how).not.toBe('graph');
	});
	it('follows a reference node drawn on its reverse strand', () => {
		expect(blockEdges(blocks, [L('1', '+', '2', '-'), L('2', '-', '3', '+')], new Set(['2']))[0]).toEqual([1]);
	});
	it('keeps an edge to a node off the reference whatever its strand', () => {
		const alt = blocks.map((b) => (b.segId === '2' ? { ...b, isBackbone: false } : b));
		expect(blockEdges(alt, [L('1', '+', '2', '-')], new Set())[0]).toEqual([1]);
	});
});
