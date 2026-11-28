import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { isVcfName, parseVcfLine, pickVcfSample, vcfContig, vcfSamples } from './vcf';
import { readVcfWindow } from './vcfReader';
import { vcfOffPanelCall, vcfPositionCall } from './calls';

const fixture = (name: string) => fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url));
const asFile = (name: string) => new File([readFileSync(fixture(name))], name);

describe('parseVcfLine', () => {
	it('reads a het SNV for the sample', () => {
		const v = parseVcfLine('chr20\t1000\t.\tA\tG\t50\tPASS\t.\tGT:GQ\t0/1:40', 0)!;
		expect(v.start).toBe(999);
		expect(v.end).toBe(1000);
		expect(v.zygosity).toBe('het');
		expect(v.gq).toBe(40);
		expect(v.alleles).toEqual([{ alt: 'G', kind: 'snv', start: 999, end: 1000, inserted: 0, label: 'A>G' }]);
	});
	it('places a deletion on the bases it removes, after the padding base', () => {
		const v = parseVcfLine('chr20\t2000\t.\tACGT\tA\t60\tPASS\t.\tGT\t1|1', 0)!;
		expect(v.zygosity).toBe('hom');
		expect(v.phased).toBe(true);
		expect(v.alleles[0]).toMatchObject({ kind: 'del', start: 2000, end: 2003, label: '−3 bp CGT' });
	});
	it('places an insertion between two bases', () => {
		const v = parseVcfLine('chr20\t3000\t.\tC\tCTTT\t30\tLowQual\t.\tGT\t1/1', 0)!;
		expect(v.alleles[0]).toMatchObject({ kind: 'ins', start: 3000, end: 3000, inserted: 3 });
		expect(v.label).toContain('FILTER LowQual');
	});
	it('reads a symbolic deletion from END', () => {
		const v = parseVcfLine('chr20\t5000\tsv1\tN\t<DEL>\t.\tPASS\tEND=7000;SVLEN=-2000\tGT\t0/1', 0)!;
		expect(v.alleles[0]).toMatchObject({ kind: 'sv', start: 5000, end: 7000, label: '<DEL> 2,000 bp' });
	});
	it('keeps both ALTs of a 1/2 genotype', () => {
		const v = parseVcfLine('chr20\t9000\t.\tG\tA,T\t70\tPASS\t.\tGT\t1/2', 0)!;
		expect(v.alleles.map((a) => a.alt)).toEqual(['A', 'T']);
		expect(v.label).toContain('two alt alleles');
	});
	it('leaves out what the sample does not carry', () => {
		expect(parseVcfLine('chr20\t1000\t.\tA\tG\t50\tPASS\t.\tGT\t0/0', 0)).toBeNull();
		expect(parseVcfLine('chr20\t1000\t.\tA\tG\t50\tPASS\t.\tGT\t./.', 0)).toBeNull();
	});
	it('draws every record of a sites-only VCF', () => {
		const v = parseVcfLine('chr20\t1000\t.\tA\tG,T\t50\tPASS\t.', -1)!;
		expect(v.zygosity).toBe('site');
		expect(v.alleles).toHaveLength(2);
	});
});

describe('samples and contigs', () => {
	it('picks the named sample, else the first', () => {
		const s = vcfSamples(['##x', '#CHROM\tPOS\tID\tREF\tALT\tQUAL\tFILTER\tINFO\tFORMAT\tHG002\tHG003']);
		expect(s).toEqual(['HG002', 'HG003']);
		expect(pickVcfSample(s, 'HG003')).toBe(1);
		expect(pickVcfSample(s, 'NA12878')).toBe(0);
		expect(pickVcfSample([], 'HG002')).toBe(-1);
	});
	it('matches contigs with or without chr', () => {
		expect(vcfContig(['20', '21'], 'chr20')).toBe('20');
		expect(vcfContig(['chr20'], 'chr20')).toBe('chr20');
		expect(vcfContig(['chr20'], '20')).toBe('chr20');
		expect(vcfContig(['chr21'], 'chr20')).toBeNull();
	});
	it('knows a VCF by its name', () => {
		expect(isVcfName('https://x/calls.vcf.gz?sig=1')).toBe(true);
		expect(isVcfName('calls.vcf')).toBe(true);
		expect(isVcfName('calls.calls.tsv')).toBe(false);
	});
});

describe('readVcfWindow', () => {
	it('reads a window through a tabix index', async () => {
		const w = await readVcfWindow(
			{ kind: 'file', file: asFile('tiny.vcf.gz'), index: asFile('tiny.vcf.gz.tbi') },
			'chr20',
			1500,
			6000,
			'HG002'
		);
		expect(w.indexed).toBe(true);
		expect(w.sample).toBe('HG002');
		// The deletion at 2000 and the SV over 5000–7000; HG002 does not carry 3000.
		expect(w.variants.map((v) => v.pos)).toEqual([2000, 5000]);
	});
	it('reads a plain VCF whole, for another sample and contig spelling', async () => {
		const w = await readVcfWindow({ kind: 'file', file: asFile('tiny.vcf') }, '20', 0, 100000, 'HG003');
		expect(w.indexed).toBe(false);
		expect(w.contig).toBe('chr20');
		expect(w.variants.map((v) => v.pos)).toEqual([2000, 3000, 9000]);
	});
	it('reads a .vcf.gz with no index whole', async () => {
		const w = await readVcfWindow({ kind: 'file', file: asFile('tiny.vcf.gz') }, 'chr20', 900, 1001);
		expect(w.indexed).toBe(false);
		expect(w.variants.map((v) => v.pos)).toEqual([1000]);
	});
});

describe('a graph caller\'s record placed by position', () => {
	// Reference ACGTACGT on two nodes: n1 = ACGT, n2 = ACGT, starting at 100.
	const ref = 'ACGTACGT';
	const refAt = (p: number) => {
		const i = p - 100;
		if (i < 0 || i >= ref.length) return null;
		return { node: i < 4 ? 'n1' : 'n2', offset: i % 4, base: ref[i] };
	};
	const rec = (pos: number, r: string, alts: string[], gt: number[]) => ({
		key: `${pos}`, contig: 'chr1', pos, id: '.', ref: r, alts, gt, qual: 50, gq: 40, dp: 30
	});

	it('spans REF and the next base, across nodes', () => {
		// POS 104 (1-based) is index 3: T, the last base of n1.
		const c = vcfPositionCall(rec(104, 'T', ['TGG'], [1, 1]), refAt)!;
		expect([c.startNode, c.startOffset, c.endNode, c.endOffset]).toEqual(['n1', 3, 'n2', 0]);
		expect(c.alleles).toEqual(['TGGA', 'TGGA']);
		expect(c.vcf?.ref).toBe('TA');
	});

	it('keeps a heterozygous SNV inside a node, and leaves out reference calls and sites off the walk', () => {
		const c = vcfPositionCall(rec(102, 'C', ['G'], [0, 1]), refAt)!;
		// An SNV changes REF's first base: the site takes in the base before it.
		expect(c.alleles).toEqual(['ACG', 'AGG']);
		expect(vcfPositionCall(rec(102, 'C', ['G'], [0, 0]), refAt)).toBeNull();
		expect(vcfPositionCall(rec(108, 'T', ['A'], [1, 1]), refAt)).toBeNull();
	});
});

describe("vg call's off-panel record", () => {
	// Nodes 1 = ACGT and 2 = ACGT, one after the other.
	const seq: Record<string, string> = { '1': 'ACGT', '2': 'ACGT' };
	const base = (node: string, _o: '+' | '-', off: number) => seq[node]?.[off] ?? null;
	const nodeLen = (node: string) => seq[node]?.length;
	const walk = [
		{ id: '1', orient: '+' as const },
		{ id: '2', orient: '+' as const }
	];
	const rec = (id: string, ref: string, alt: string) => ({
		key: id, contig: 'chr1_5_alt', pos: 3, id, ref, alts: [alt], gt: [0, 1], qual: 50, gq: 40, dp: 30,
		graph: { start: walk[0], end: walk[1], walks: [walk, walk], nest: null }
	});

	it('goes where its ID says: the offset of the first REF base on the walk\'s first node', () => {
		// G at offset 2 of node 1 becomes T. The site takes in the base before and after.
		const c = vcfOffPanelCall(rec('op1.2.ST', 'G', 'T'), base, nodeLen)!;
		expect([c.startNode, c.startOffset, c.endNode, c.endOffset]).toEqual(['1', 1, '1', 3]);
		expect(c.alleles).toEqual(['CGT', 'CTT']);
	});

	it('runs on into the next node of the walk', () => {
		// T, the last base of node 1, with an insertion after it: the base after REF is on node 2.
		const c = vcfOffPanelCall(rec('op1.3.IA', 'T', 'TA'), base, nodeLen)!;
		expect([c.startNode, c.startOffset, c.endNode, c.endOffset]).toEqual(['1', 3, '2', 0]);
		expect(c.alleles).toEqual(['TA', 'TAA']);
	});

	it('is null for a record of another kind', () => {
		expect(vcfOffPanelCall(rec('>1>2', 'G', 'T'), base, nodeLen)).toBeNull();
	});
	it('calls a genotype with one allele missing one copy, not het', () => {
		for (const gt of ['1/.', './1', '.|1']) {
			const v = parseVcfLine(`chr1\t100\t.\tA\tG\t50\tPASS\t.\tGT\t${gt}`, 0)!;
			expect(v.zygosity).toBe('one');
			expect(v.label).toContain('one copy');
		}
	});
});
