import { describe, expect, it } from 'vitest';
import { parseGafLine } from './gaf';
import { checkCoverageAgainstGraph, checkReadsAgainstGraph, mismatchMessage } from './graphCheck';

const line = (name: string, walk: string, pathLen: number) =>
	`${name}\t10\t0\t10\t+\t${walk}\t${pathLen}\t0\t10\t10\t10\t60\tcs:Z::10`;
const reads = (...ls: string[]) => ls.map((l) => parseGafLine(l)!);
const lengths = (m: Record<string, number>) => (id: string) => m[id];

describe('were the reads aligned to this graph?', () => {
	const graph = lengths({ 1: 10, 2: 5, 3: 20 });

	it('accepts reads whose walk lengths are exactly the sum of the nodes', () => {
		const c = checkReadsAgainstGraph(reads(line('a', '>1>2', 15), line('b', '>2>3', 25)), graph);
		expect(c).toMatchObject({ checked: 2, bad: 0, mismatch: false });
		expect(mismatchMessage([c])).toBeNull();
	});

	it('flags reads aligned to nodes of a different length', () => {
		const c = checkReadsAgainstGraph(reads(line('a', '>1>2', 17), line('b', '>2>3', 31)), graph);
		expect(c).toMatchObject({ checked: 2, bad: 2, mismatch: true });
		expect(mismatchMessage([c])).toMatch(/aligned to a different graph|different graph/);
		expect(c.example).toContain('17');
	});

	it('flags reads whose nodes the graph does not have', () => {
		const c = checkReadsAgainstGraph(reads(line('a', '>91>92', 15)), graph);
		expect(c).toMatchObject({ checked: 1, bad: 1, mismatch: true });
	});

	it('does not judge a read that runs off the nodes loaded', () => {
		const c = checkReadsAgainstGraph(reads(line('a', '>1>2>99', 40)), graph);
		expect(c.checked).toBe(0);
		expect(c.mismatch).toBe(false);
	});

	it('flags coverage that leaves more bases uncovered than a node has', () => {
		const nodes = new Map(
			['1', '2', '3', '4'].map((id) => [id, { reads: [10, 0] as [number, number], missed: [300, 0] as [number, number] }])
		);
		const lens = new Map([['1', 5], ['2', 5], ['3', 5], ['4', 5]]);
		const c = checkCoverageAgainstGraph({ nodes, edges: [] }, lens);
		expect(c).toMatchObject({ checked: 4, bad: 4, mismatch: true });
		lens.forEach((_, k) => lens.set(k, 1000));
		expect(checkCoverageAgainstGraph({ nodes, edges: [] }, lens).mismatch).toBe(false);
	});
});
