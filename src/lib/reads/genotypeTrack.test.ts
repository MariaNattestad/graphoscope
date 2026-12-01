import { describe, expect, it } from 'vitest';
import { blockEdges, placeAllele, type TrackBlock } from './genotypeTrack';

/** Blocks from `R:SEQ` / `A:SEQ` in column order, and links by block name. */
function graph(spec: string[], links: [number, number][]) {
	let col = 0;
	const blocks: TrackBlock[] = spec.map((s, i) => {
		const [kind, seq] = s.split(':');
		const b = { segId: String(i), colStart: col, bpLen: seq.length, isBackbone: kind === 'R', seq };
		col += seq.length;
		return b;
	});
	return { blocks, edges: blockEdges(blocks, links.map(([a, b]) => ({ from: String(a), to: String(b) }))) };
}

describe('placeAllele', () => {
	// CA [A] [G] TA: a SNV whose alternate node sits before the reference base.
	const snv = graph(['R:CA', 'A:A', 'R:G', 'R:TA'], [[0, 1], [0, 2], [1, 3], [2, 3]]);

	it('puts the reference allele on the reference columns', () => {
		const p = placeAllele(snv.blocks, snv.edges, { c0: 3, c1: 4, refSeq: 'GT' }, 'GT');
		expect(p.how).toBe('ref');
		expect(p.spans).toEqual([[3, 5]]);
	});

	it('finds the alternate node of a SNV whose site starts on the changed base', () => {
		const p = placeAllele(snv.blocks, snv.edges, { c0: 3, c1: 4, refSeq: 'GT' }, 'AT');
		expect(p.how).toBe('graph');
		// The node, and the base the path has either side of it.
		expect(p.spans).toEqual([[1, 3], [4, 5]]);
	});

	it('draws an allele the graph lacks on the reference, as the record states it', () => {
		const p = placeAllele(snv.blocks, snv.edges, { c0: 3, c1: 4, refSeq: 'GT' }, 'CT');
		expect(p.how).toBe('record');
		expect(p.spans).toEqual([[3, 5]]);
		expect(p.subs).toEqual([{ col: 3, base: 'C' }]);
	});

	it('as written: stays on the record\'s own site though a path of the graph spells the allele', () => {
		const p = placeAllele(snv.blocks, snv.edges, { c0: 3, c1: 4, refSeq: 'GT' }, 'AT', { search: false });
		expect(p.how).toBe('record');
		expect(p.spans).toEqual([[3, 5]]);
		expect(p.subs).toEqual([{ col: 3, base: 'A' }]);
	});

	it('as written: is drawn on the nodes the record names, with no search', () => {
		// The site runs from A of CA to T of TA; the record's walk goes through the allele's node.
		const p = placeAllele(snv.blocks, snv.edges, { c0: 1, c1: 4, refSeq: 'AGT' }, 'AAT', {
			walk: [{ id: '0' }, { id: '1' }, { id: '3' }],
			search: false
		});
		expect(p.how).toBe('graph');
		expect(p.spans).toEqual([[1, 2], [2, 3], [4, 5]]);
	});

	it('draws a replacement of another length as its bases gone and the new ones put in', () => {
		const g = graph(['R:ACGTAC'], []);
		// CGT > CTTTTA within A..C: after the shared C, GT is replaced by TTTTA.
		const p = placeAllele(g.blocks, g.edges, { c0: 0, c1: 4, refSeq: 'ACGTA' }, 'ACTTTTAA');
		expect(p.how).toBe('record');
		expect(p.subs).toEqual([]);
		expect(p.dels).toEqual([[2, 4]]);
		expect(p.ins).toEqual([{ col: 2, seq: 'TTTTA' }]);
	});

	it('draws a deletion and an insertion the graph lacks', () => {
		const g = graph(['R:ACGTAC'], []);
		const del = placeAllele(g.blocks, g.edges, { c0: 1, c1: 4, refSeq: 'CGTA' }, 'CA');
		expect(del.how).toBe('record');
		expect(del.dels).toEqual([[2, 4]]);
		const ins = placeAllele(g.blocks, g.edges, { c0: 1, c1: 2, refSeq: 'CG' }, 'CTTG');
		expect(ins.ins).toEqual([{ col: 2, seq: 'TT' }]);
	});

	it('follows the graph when it holds a deletion at other bases than the record', () => {
		// chr20:63,732,344 AGGT>A in HPRC v2.1: the graph skips GAG and swaps T for A.
		const g = graph(
			['R:GT', 'R:GAG', 'R:G', 'A:A', 'R:T', 'R:GTGTG'],
			[[0, 1], [1, 2], [2, 4], [4, 5], [0, 2], [2, 3], [3, 5]]
		);
		const p = placeAllele(g.blocks, g.edges, { c0: 3, c1: 8, refSeq: 'AGGTG' }, 'AG');
		expect(p.how).toBe('graph');
		expect(p.spans).toEqual([[1, 2], [5, 7], [8, 9]]);
	});

	it('draws one insertion the same from a site at its node and from one bases to the left', () => {
		// G A T T [T] T G: a T added to a run of T. chr20:33,832,775 A>AT in HPRC v2.1.
		const g = graph(['R:GA', 'R:TT', 'A:T', 'R:TG'], [[0, 1], [1, 2], [2, 3], [1, 3]]);
		// A graph caller states the site at the node, a linear one at the left end of the run.
		const atNode = placeAllele(g.blocks, g.edges, { c0: 3, c1: 5, refSeq: 'TT' }, 'TTT');
		const leftAligned = placeAllele(g.blocks, g.edges, { c0: 1, c1: 2, refSeq: 'AT' }, 'ATT');
		expect(atNode.how).toBe('graph');
		expect(leftAligned.how).toBe('graph');
		// Both run through the node and on to the base after it.
		expect(atNode.spans).toEqual([[3, 6]]);
		expect(leftAligned.spans).toEqual([[1, 6]]);
	});

	it('finds an insertion many short nodes along a repeat from where the record states it', () => {
		// C A G A G A G A [GA] G A T: chr20:30,507,410 G>GAAGA, 35 bp left of the graph's node.
		const g = graph(
			['R:CA', 'R:G', 'R:A', 'R:G', 'R:A', 'R:G', 'R:A', 'A:GA', 'R:GAT'],
			[[0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 6], [6, 7], [7, 8], [6, 8]]
		);
		const p = placeAllele(g.blocks, g.edges, { c0: 1, c1: 2, refSeq: 'AG' }, 'AGAG');
		expect(p.how).toBe('graph');
		expect(p.ins).toEqual([]);
		// Through the inserted node (columns 8 and 9) to the base after it.
		expect(p.spans).toEqual([[1, 11]]);
	});

	it('does not take a far path that spells one insertion as several', () => {
		// C A T C T C T C [TC] TC [TC] TCG: the record adds TCTC at the left of the
		// run; far along it the graph has two separate insertions of one TC. A path
		// through both spells the allele, as two changes: the record is drawn instead.
		const g = graph(
			['R:CA', 'R:T', 'R:C', 'R:T', 'R:C', 'R:T', 'R:C', 'A:TC', 'R:TC', 'A:TC', 'R:TCG'],
			[[0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 6], [6, 7], [6, 8], [7, 8], [8, 9], [8, 10], [9, 10]]
		);
		const two = placeAllele(g.blocks, g.edges, { c0: 1, c1: 2, refSeq: 'AT' }, 'ATCTCT');
		expect(two.how).toBe('record');
		expect(two.ins).toEqual([{ col: 3, seq: 'CTCT' }]);
		// One TC is one change, on the first node that adds it.
		const one = placeAllele(g.blocks, g.edges, { c0: 1, c1: 2, refSeq: 'AT' }, 'ATCT');
		expect(one.how).toBe('graph');
	});

	it('places an insertion on its own node', () => {
		const g = graph(['R:AT', 'A:TG', 'R:TGC'], [[0, 1], [1, 2], [0, 2]]);
		const p = placeAllele(g.blocks, g.edges, { c0: 1, c1: 4, refSeq: 'TT' }, 'TTGT');
		expect(p.how).toBe('graph');
		expect(p.spans).toEqual([[1, 5]]);
	});
});
