import { afterAll, describe, expect, it } from 'vitest';
import { closeSync, cpSync, mkdtempSync, openSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WASI } from 'node:wasi';
import { parseGfa } from '../gfa';
import { buildMsaGrid } from '../graph/msa';
import { parseCs, parseGaf, parseGafLine, type ReadAln } from './gaf';
import { buildReadTrack, placeRead } from './model';
import { callPosition, describeAllele, parseCalls, placeCalls, vcfGraphCall } from './calls';
import { buildPileup, findDifferences } from './pileup';

const gaf = (walk: string, start: number, end: number, cs: string, extra = '') =>
	`r\t10\t0\t10\t+\t${walk}\t100\t${start}\t${end}\t0\t0\t60\tcs:Z:${cs}${extra}`;
const read = (line: string): ReadAln => parseGafLine(line)!;
const lengths = (m: Record<string, number>) => (id: string) => m[id];

describe('GAF parsing', () => {
	it('reads the cs difference string', () => {
		expect(parseCs(':5*AG+TT-ACG:2')).toEqual([
			{ op: '=', len: 5 },
			{ op: '*', ref: 'A', alt: 'G' },
			{ op: '+', seq: 'TT' },
			{ op: '-', len: 3 },
			{ op: '=', len: 2 }
		]);
	});

	it('reads a line: walk, interval, clips, mate, qualities', () => {
		const r = read(gaf('>1<2', 3, 11, '+AC:6*AG:1', '\tbq:Z:FFFFFFFFFF\tfn:Z:mate/2\tAS:i:7'));
		expect(r.steps).toEqual([
			{ id: '1', orient: '+' },
			{ id: '2', orient: '-' }
		]);
		expect([r.pathStart, r.pathEnd, r.clipStart, r.edits, r.mate, r.score]).toEqual([3, 11, 2, 1, 'mate/2', 7]);
	});

	it('turns a reverse-strand record into a forward read of the reversed walk', () => {
		const line = `r\t10\t0\t10\t-\t>1>2\t20\t2\t12\t10\t10\t60\tcs:Z::10`;
		const r = read(line);
		expect(r.steps).toEqual([
			{ id: '2', orient: '-' },
			{ id: '1', orient: '-' }
		]);
		expect([r.pathStart, r.pathEnd]).toEqual([8, 18]);
	});

	it('skips headers and unaligned reads, and reads the node-length header', () => {
		const parsed = parseGaf(`@HD\tVN:Z:1.0\n@NL\t1:10\t2:5\n${gaf('>1', 0, 10, ':10')}\nx\t10\t0\t0\t*\t*\t0\t0\t0\t0\t0\t255\n`);
		expect(parsed.reads).toHaveLength(1);
		expect(parsed.nodeLengths.get('2')).toBe(5);
	});
});

describe('placing a read on its nodes', () => {
	it('covers each node it crosses, forward', () => {
		const p = placeRead(read(gaf('>1>2>3', 6, 21, ':15')), lengths({ 1: 10, 2: 5, 3: 20 }))!;
		expect(p.pieces).toEqual([
			{ id: '1', orient: '+', start: 6, end: 10 },
			{ id: '2', orient: '+', start: 0, end: 5 },
			{ id: '3', orient: '+', start: 0, end: 6 }
		]);
	});

	it('uses forward-strand coordinates and bases on a node crossed in reverse', () => {
		// Enters node 1 (10 bp) on its reverse strand 2 bp in, substitutes its 4th base.
		const p = placeRead(read(gaf('<1', 2, 8, ':3*AG:2')), lengths({ 1: 10 }))!;
		expect(p.pieces).toEqual([{ id: '1', orient: '-', start: 2, end: 8 }]);
		// Reverse offset 5 is forward offset 4; A>G on the reverse strand is T>C forward.
		expect(p.subs).toEqual([{ id: '1', pos: 4, ref: 'T', alt: 'C', q: -1 }]);
	});

	it('places insertions, soft clips and deletions that span nodes', () => {
		const p = placeRead(read(gaf('>1>2', 0, 14, '+GG:4+T:4-ACGT:2')), lengths({ 1: 10, 2: 10 }))!;
		expect(p.ins).toEqual([
			{ id: '1', pos: 0, seq: 'GG', clip: true },
			{ id: '1', pos: 4, seq: 'T', clip: false }
		]);
		expect(p.dels).toEqual([
			{ id: '1', start: 8, end: 10 },
			{ id: '2', start: 0, end: 2 }
		]);
		expect(p.pieces.map((x) => [x.id, x.start, x.end])).toEqual([
			['1', 0, 10],
			['2', 0, 4]
		]);
	});

	it('gives up when a node length is unknown', () => {
		expect(placeRead(read(gaf('>9', 0, 5, ':5')), lengths({}))).toBeNull();
	});
});

// Reference 1(10) → 2(10) → 3(10); a 30 bp insertion 4 between 1 and 2; a
// deletion edge 1 → 3.
const FULL = [
	'H\tVN:Z:1.1\tRS:Z:REF',
	`S\t1\t${'A'.repeat(10)}`,
	`S\t2\t${'C'.repeat(10)}`,
	`S\t3\t${'G'.repeat(10)}`,
	`S\t4\t${'T'.repeat(30)}`,
	'L\t1\t+\t2\t+\t0M',
	'L\t2\t+\t3\t+\t0M',
	'L\t1\t+\t4\t+\t0M',
	'L\t4\t+\t2\t+\t0M',
	'L\t1\t+\t3\t+\t0M',
	'W\tREF\t0\tchr1\t100\t130\t>1>2>3',
	'W\tS1\t1\tc\t0\t60\t>1>4>2>3',
	'W\tS2\t1\tc\t0\t20\t>1>3'
].join('\n');

describe('adding reads up over the drawn graph', () => {
	const gfa = parseGfa(FULL);
	const nl = new Map([
		['1', 10],
		['2', 10],
		['3', 10],
		['4', 30]
	]);
	const reads = [
		read(gaf('>1>2>3', 0, 30, ':30')),
		read(gaf('>1>2>3', 0, 30, ':30')),
		read(gaf('>1>4>2', 5, 45, ':40')),
		read(gaf('<3<1', 0, 20, ':20'))
	];
	const track = buildReadTrack(reads, nl, gfa, 'REF', 0);

	it('counts depth per node', () => {
		expect(track.depth.get('2')!.mean).toBeCloseTo(2.5);
		expect(track.depth.get('4')!.mean).toBeCloseTo(1);
		expect(track.depth.get('4')!.reads).toBe(1);
		expect(track.unplaced).toBe(0);
	});

	it('counts the reads that cross each link, whichever way they run', () => {
		expect(track.linkReads.get('1>2')).toBe(2);
		expect(track.linkReads.get('1>4')).toBe(1);
		expect(track.linkReads.get('4>2')).toBe(1);
		expect(track.linkReads.get('1>3')).toBe(1);
		expect(track.linkReads.get('3>1')).toBe(1);
	});

	it('takes the typical depth from the reference path', () => {
		expect(track.baseline).toBeGreaterThan(1.9);
	});
});

describe('reads on a simplified graph', () => {
	// Simplify merged 1,2,3 into u1 and kept the 1 bp node 9 as the start of a big
	// deletion (9 → 5). A read that takes 9 as a SNP allele (1 → 9 → 3) follows a
	// link the simplified graph does not have.
	const reduced = parseGfa(
		[
			'H\tVN:Z:1.1\tRS:Z:REF',
			`S\tu1\t${'A'.repeat(100)}\tMB:Z:1,2,3\tML:Z:40,1,59`,
			'S\t9\tC',
			`S\t5\t${'G'.repeat(100)}`,
			`S\t0\t${'T'.repeat(100)}`,
			'L\t0\t+\tu1\t+\t0M',
			'L\t0\t+\t9\t+\t0M',
			'L\tu1\t+\t5\t+\t0M',
			'L\t9\t+\t5\t+\t0M',
			'W\tREF\t0\tchr1\t0\t300\t>0>u1>5'
		].join('\n')
	);
	const nl = new Map([
		['0', 100],
		['1', 40],
		['2', 1],
		['3', 59],
		['9', 1],
		['5', 100]
	]);

	it('does not draw a folded small allele as the large one it was merged into', () => {
		const snp = read(gaf('>1>9>3', 0, 100, ':100'));
		const track = buildReadTrack([snp], nl, reduced, 'REF', 50);
		expect(track.depth.has('9')).toBe(false);
		expect(track.linkReads.size).toBe(0);
		expect(track.folded).toBe(1);
		expect(track.depth.get('u1')!.reads).toBe(1);
	});

	it('still draws a read that really takes the large allele', () => {
		const del = read(gaf('>0>9>5', 50, 151, ':101'));
		const track = buildReadTrack([del], nl, reduced, 'REF', 50);
		expect(track.linkReads.get('0>9')).toBe(1);
		expect(track.linkReads.get('9>5')).toBe(1);
	});

	it('places positions on merged nodes by their members', () => {
		const r = read(gaf('>3', 9, 59, ':50'));
		const track = buildReadTrack([r], nl, reduced, 'REF', 50);
		const bins = track.depth.get('u1')!.bins;
		expect(bins[0]).toBe(0);
		expect(bins[bins.length - 1]).toBeCloseTo(1);
	});
});

describe('variant calls in graph coordinates', () => {
	it('parses rows of a calls table', () => {
		const [c] = parseCalls('#h\n1\t+\t8\t2\t+\t1\tAAGC\t*\t30\t40\t20\n');
		expect(c).toMatchObject({ startNode: '1', startOffset: 8, endNode: '2', endOffset: 1, alleles: ['AAGC', ''], gq: 30 });
	});

	it('describes what an allele does to the reference', () => {
		expect(describeAllele('CAT', 'CGT')).toMatchObject({ kind: 'snv', label: 'A>G', offset: 1 });
		expect(describeAllele('CAT', 'CAGGT').kind).toBe('ins');
		expect(describeAllele('CAAAT', 'CT')).toMatchObject({ kind: 'del', ref: 'AAA' });
		expect(describeAllele('CAT', 'CAT').kind).toBe('ref');
	});

	const full = parseGfa(FULL);
	// Site from the last base of node 1 to the first of node 2: reference "AC".
	const calls = parseCalls(
		[
			`1\t+\t9\t2\t+\t0\tAC\tA${'T'.repeat(30)}C\t50\t60\t30`, // het: the graph's insertion
			`1\t+\t9\t2\t+\t0\tAGC\tAGC\t50\t60\t30` // hom: an insertion no haplotype has
		].join('\n')
	);

	it('finds which haplotypes of the graph carry each allele', () => {
		const [known, novel] = placeCalls(calls, full, full, 'REF');
		expect(known.refSeq).toBe('AC');
		// S1 crosses the site; S2 skips node 2 and is compared on the site widened
		// to node 3, where it spells neither allele. REF gives the bases and is not
		// one of the counted haplotypes.
		expect(known.haplotypes).toBe(2);
		expect(known.bypass).toBe(0);
		expect(known.alleles.map((a) => a.carriers)).toEqual([0, 1]);
		expect(known.novel).toBe(false);
		expect(known.hom).toBe(false);
		expect([known.refStart, known.refEnd]).toEqual([109, 111]);
		expect(novel.novel).toBe(true);
		expect(novel.hom).toBe(true);
		expect(novel.alleles[0].change.label).toContain('+1 bp');
	});

	it('counts carriers whose path goes round the start of the site', () => {
		// Reference GT GAG T GTGTG. The record deletes GGT from the A inside GAG
		// (AGGT>A), but the graph holds it as: skip GAG, then A in place of T.
		const g = parseGfa(
			[
				'H\tVN:Z:1.1\tRS:Z:REF',
				'S\t1\tGT',
				'S\t2\tGAG',
				'S\t3\tT',
				'S\t4\tA',
				'S\t5\tGTGTG',
				'S\t6\tG',
				'L\t1\t+\t2\t+\t0M',
				'L\t2\t+\t3\t+\t0M',
				'L\t3\t+\t5\t+\t0M',
				'L\t1\t+\t6\t+\t0M',
				'L\t6\t+\t4\t+\t0M',
				'L\t4\t+\t5\t+\t0M',
				'W\tREF\t0\tchr1\t0\t11\t>1>2>3>5',
				'W\tS1\t1\tc\t0\t9\t>1>6>4>5',
				'W\tS2\t1\tc\t0\t9\t>1>6>4>5',
				'W\tS3\t1\tc\t0\t11\t>1>2>3>5'
			].join('\n')
		);
		// Site: the A of node 2 to the first G of node 5, reference AGTG.
		const [site] = placeCalls(parseCalls('2\t+\t1\t5\t+\t0\tAGTG\tAG\t50\t60\t30'), g, g, 'REF');
		expect(site.refSeq).toBe('AGTG');
		// S1-S3; REF is not counted.
		expect(site.haplotypes).toBe(3);
		expect(site.alleles.map((a) => a.carriers)).toEqual([1, 2]);
		expect(site.novel).toBe(false);
		expect(site.bypass).toBe(0);
	});

	it('gives a call the position a VCF would', () => {
		const [known] = placeCalls(calls, full, full, 'REF');
		// The site starts on reference base 110 (1-based); the insertion goes in after it.
		expect(callPosition(known)).toBe(110);
		// A site padded with a base either side of an SNV: the SNV is the second base.
		const snv = placeCalls(parseCalls('1\t+\t7\t1\t+\t9\tAGA\tAGA'), full, full, 'REF')[0];
		expect(snv.refStart).toBe(107);
		if (snv.alleles[0].change.kind === 'snv') expect(callPosition(snv)).toBe(108 + snv.alleles[0].change.offset);
	});

	it('leaves the comparison open without the haplotype walks', () => {
		const [site] = placeCalls(calls, full, null, 'REF');
		expect(site.novel).toBeNull();
		expect(site.refSeq).toBe('AC');
	});
});

describe('pileup on node columns', () => {
	const full = parseGfa(FULL);
	const grid = buildMsaGrid(full, { referenceSample: 'REF', window: { start: 100, end: 130 }, windowBp: 100 });
	const nl = (id: string) => full.segments.get(id)?.length;
	const placed = [
		placeRead(read(gaf('>1>2', 0, 20, ':12*CA:7')), nl)!,
		placeRead(read(gaf('>1>4>2', 5, 45, ':40')), nl)!,
		placeRead(read(gaf('>1>3', 0, 20, ':20')), nl)!
	];
	const pile = buildPileup(grid.blocks, new Set(), placed);
	const colOf = (id: string) => grid.blocks.find((b) => b.segId === id)!.colStart;

	it('puts the insertion in its own columns beside the reference', () => {
		expect(grid.blocks.map((b) => b.segId)).toEqual(['1', '4', '2', '3']);
		const onAlt = pile.reads.find((r) => r.offRef)!;
		expect(onAlt.spans).toEqual([
			{ c0: 5, c1: 10, alt: false },
			{ c0: colOf('4'), c1: colOf('4') + 30, alt: true },
			{ c0: colOf('2'), c1: colOf('2') + 5, alt: false }
		]);
	});

	it('counts depth and differences per column', () => {
		expect(pile.depth[0]).toBe(2);
		expect(pile.depth[colOf('4')]).toBe(1);
		expect(pile.mismatch[0][colOf('2') + 2]).toBe(1); // the C>A
	});

	it('packs reads into rows without overlap', () => {
		expect(pile.rows).toBe(3);
		expect(new Set(pile.reads.map((r) => r.row)).size).toBe(3);
	});

	it('finds where reads agree on a difference from an alternate node', () => {
		// Four reads take the insertion (node 4) and carry the same base 5 bp into it;
		// one more takes it and matches.
		const onAlt = [0, 1, 2, 3].map(() => placeRead(read(gaf('>1>4>2', 5, 45, ':10*ct:29')), nl)!);
		const p = buildPileup(grid.blocks, new Set(), [...placed, ...onAlt]);
		const diffs = findDifferences(p, grid.blocks);
		expect(diffs).toEqual([
			{ c0: colOf('4') + 5, c1: colOf('4') + 6, kind: 'sub', base: 'T', count: 4, depth: 5, segId: '4', alt: true }
		]);
		// The single C>A on the reference is one read: not a place the reads agree on.
		expect(findDifferences(pile, grid.blocks)).toEqual([]);
	});
});

// The shipped query, on a real graph and real reads: GBZ-base's MICB test graph
// and HG003 short reads aligned to it.
describe('query.wasm --reads', () => {
	const fixtures = fileURLToPath(new URL('../../../static/examples', import.meta.url));
	const work = mkdtempSync(join(tmpdir(), 'graphoscope-reads-'));
	afterAll(() => rmSync(work, { recursive: true, force: true }));
	const wasm = new WebAssembly.Module(readFileSync(new URL('../../../static/query.wasm', import.meta.url)));

	function query(extra: string[]): string {
		cpSync(join(fixtures, 'micb-kir3dl1.gbz.db'), join(work, 'graph.db'));
		cpSync(join(fixtures, 'micb-kir3dl1_HG003.gaf.db'), join(work, 'reads.db'));
		const outPath = join(work, `out-${extra.length}.txt`);
		const out = openSync(outPath, 'w');
		const err = openSync(join(work, 'err.txt'), 'w');
		try {
			const wasi = new WASI({
				version: 'preview1',
				args: ['query', '--sample', 'GRCh38', '--contig', 'chr6', '-i', '31500000..31503000', '--context', '100', ...extra, '/data/graph.db'],
				preopens: { '/data': work },
				stdout: out,
				stderr: err,
				returnOnExit: true
			});
			const code = wasi.start(new WebAssembly.Instance(wasm, wasi.getImportObject() as WebAssembly.Imports));
			expect(code, readFileSync(join(work, 'err.txt'), 'utf8')).toBe(0);
		} finally {
			closeSync(out);
			closeSync(err);
		}
		return readFileSync(outPath, 'utf8');
	}

	it('returns the reads on the window, every one placeable on the graph it returns', () => {
		const gfa = parseGfa(query([]));
		const parsed = parseGaf(query(['--reads', '/data/reads.db']));
		expect(parsed.reads.length).toBeGreaterThan(1000);
		// Every read's base qualities line up with its cs, a fragment's too (a
		// clipped fragment carries the whole read's qualities in the file).
		const csQuery = (r: (typeof parsed.reads)[number]) =>
			r.cs.reduce((n, o) => n + (o.op === '=' ? o.len : o.op === '*' ? 1 : o.op === '+' ? o.seq.length : 0), 0);
		expect(parsed.reads.filter((r) => r.qual && r.qual.length !== csQuery(r)).length).toBe(0);
		expect(parsed.reads.some((r) => r.qual.length < r.len)).toBe(true);
		const track = buildReadTrack(parsed.reads, parsed.nodeLengths, gfa, 'GRCh38');
		expect(track.unplaced).toBe(0);
		expect(track.baseline).toBeGreaterThan(20);
		// Every base the reads align lands on a node of the window.
		for (const r of track.placed) for (const p of r.pieces) expect(parsed.nodeLengths.has(p.id)).toBe(true);
	});

	it('leaves base qualities out when asked', () => {
		const parsed = parseGaf(query(['--reads', '/data/reads.db', '--no-quality']));
		expect(parsed.reads[0].qual).toBe('');
	});
});

describe('split reads and graph-call spelling', () => {
	it('gives a read to the haplotype it fits best, or to neither on a tie', async () => {
		const { assignReads, readDistance } = await import('./pileup');
		const read = (spans: [number, number][]) =>
			({ spans: spans.map(([c0, c1]) => ({ c0, c1, alt: false })) }) as unknown as import('./pileup').PileRead;
		// Columns 0-3 shared, 4-6 only on path A, 7-9 shared; B goes round 4-6.
		const a = Uint8Array.from([1, 1, 1, 1, 1, 1, 1, 1, 1, 1]);
		const b = Uint8Array.from([1, 1, 1, 1, 0, 0, 0, 1, 1, 1]);
		const through = read([[2, 9]]);
		const round = read([
			[2, 4],
			[7, 9]
		]);
		const short = read([[0, 3]]);
		expect(readDistance(through, b)).toBe(3);
		expect(readDistance(round, a)).toBe(3);
		expect(assignReads(through, [a, b])).toBe(0);
		expect(assignReads(round, [a, b])).toBe(1);
		expect(assignReads(short, [a, b])).toBe(2);
	});

	it('leaves a record whose walks do not spell its REF and ALT to be placed by position', () => {
		// Nodes: s = ACGC, x = ATAC (the deleted one), e = GT. Reference s>x>e.
		const seq: Record<string, string> = { s: 'ACGC', x: 'ATAC', e: 'GT' };
		const call = vcfGraphCall(
			{
				key: 'k',
				contig: 'chr1',
				pos: 2,
				id: '>s>e',
				// Left-aligned by two bases: the text no longer starts at the last base of s.
				ref: 'CGCAT',
				alts: ['C'],
				gt: [1, 0],
				phased: true,
				qual: 30,
				gq: 30,
				dp: 20,
				graph: {
					start: { id: 's', orient: '+' },
					end: { id: 'e', orient: '+' },
					walks: [
						[
							{ id: 's', orient: '+' },
							{ id: 'x', orient: '+' },
							{ id: 'e', orient: '+' }
						],
						[
							{ id: 's', orient: '+' },
							{ id: 'e', orient: '+' }
						]
					],
					nest: null
				}
			},
			(node, _o, off) => seq[node]?.[off] ?? null,
			(node) => seq[node]?.length
		);
		// Its bases are never taken from the walks: it is placed by its POS instead.
		expect(call).toBeNull();
	});
});

describe('base qualities of a clipped fragment', () => {
	it('come from the fragment’s own bases, not the read’s first', () => {
		// Query bases 10-20 of a 20 bp read; the whole read's qualities are kept.
		// The mismatch is query base 15, quality '#' (2).
		const aln = parseGafLine('r\t20\t10\t20\t+\t>1\t10\t0\t10\t9\t10\t60\tbq:Z:IIIIIIIIIIIIIII#IIII\tcs:Z::5*ag:4\tfi:i:2')!;
		expect(aln.qual).toBe('IIIII#IIII');
		const p = placeRead(aln, () => 10)!;
		expect(p.subs).toEqual([expect.objectContaining({ pos: 5, q: 2 })]);
	});
});

describe('haplotype counts at a site', () => {
	it('count a walk once however often it crosses, and leave the reference out', () => {
		// The review's case: ref >1>2>4, alt node 3; h3 crosses the site twice.
		const g = parseGfa(
			[
				'H\tVN:Z:1.1\tRS:Z:REF',
				'S\t1\tAAAA',
				'S\t2\tG',
				'S\t3\tC',
				'S\t4\tTTTT',
				'L\t1\t+\t2\t+\t0M',
				'L\t1\t+\t3\t+\t0M',
				'L\t2\t+\t4\t+\t0M',
				'L\t3\t+\t4\t+\t0M',
				'L\t4\t+\t1\t+\t0M',
				'W\tREF\t0\tchr1\t0\t9\t>1>2>4',
				'W\th1\t1\tc\t0\t9\t>1>3>4',
				'W\th2\t1\tc\t0\t9\t>1>2>4',
				'W\th3\t1\tc\t0\t18\t>1>3>4>1>3>4'
			].join('\n')
		);
		const [site] = placeCalls(parseCalls('1\t+\t3\t4\t+\t0\tAGT\tACT\t50\t60\t30'), g, g, 'REF');
		expect(site.haplotypes).toBe(3);
		expect(site.alleles.map((a) => a.carriers)).toEqual([1, 2]);
	});
});
