import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseGfa } from './gfa';
import {
	addGrefWalks,
	addVcfRecord,
	emptyGref,
	fillGrefGaps,
	grefName,
	grefPosition,
	grefSpan,
	isAltContig,
	linkSuccessors,
	parseGrefSegs,
	parseNodeWalk,
	segsInWindow,
	splitGref
} from './gref';
import { parseVcfAnchor, parseVcfLine, vcfGraphInfo } from './reads/vcf';
import { placeCalls, vcfGraphCall } from './reads/calls';
import { revcomp } from './reads/model';

// A made-up insertion with vg's gRef cover (scripts in the commit that added it):
// the reference CHM13 skips nodes 5..13; chr1_1_alt is HG003#2's insertion
// 5,6,8,11,9,10 and chr1_2_alt is node 13 (HG003#1), nested one level deeper.
const fixture = (name: string) =>
	readFileSync(fileURLToPath(new URL(`./graph/fixtures/${name}`, import.meta.url)), 'utf8');
const gfaText = fixture('gref.insertion.gfa');
const vcfText = fixture('gref.insertion.vcf');
const segsText = fixture('gref.insertion.segs.tsv');

const full = parseGfa(gfaText);
const len = (id: string) => full.segments.get(id)?.length;

describe('gRef paths in a graph', () => {
	it('are split off the walks, and off the reference samples', () => {
		const { gfa, gref } = splitGref({ ...full, referenceSamples: ['CHM13', 'gref_CHM13'] });
		expect(gref.map((w) => w.seqId)).toEqual(['chr1', 'chr1_1_alt', 'chr1_2_alt']);
		expect(gfa.walks.some((w) => w.sample.startsWith('gref_'))).toBe(false);
		expect(gfa.walks).toHaveLength(6);
		expect(gfa.referenceSamples).toEqual(['CHM13']);
	});

	it('name their contig from a W-line or a PanSN P-line, with a subpath offset', () => {
		expect(grefName({ sample: 'gref_CHM13', seqId: 'chr1_3_alt', start: 0, kind: 'W' })?.contig).toBe('chr1_3_alt');
		const p = grefName({ sample: 'gref_CHM13#0#chr1_3_alt[120]', seqId: 'gref_CHM13#0#chr1_3_alt[120]', start: 0, kind: 'P' });
		expect(p).toMatchObject({ contig: 'chr1_3_alt', path: 'gref_CHM13#0#chr1_3_alt', start: 120 });
		expect(grefName({ sample: 'CHM13', seqId: 'chr1', start: 0, kind: 'W' })).toBeNull();
	});

	it('give every node of an insertion its position on the contig', () => {
		const index = emptyGref();
		addGrefWalks(index, splitGref(full).gref, len);
		// 5 (60) + 6 (1) + 8 (50) put node 11 at 0-based 111 on chr1_1_alt.
		expect(grefPosition(index, '11', 0)).toMatchObject({ contig: 'chr1_1_alt', pos: 112, forward: true });
		expect(grefPosition(index, '13', 79)).toMatchObject({ contig: 'chr1_2_alt', pos: 80 });
		// A reference node keeps its reference coordinate.
		expect(grefPosition(index, '4', 0)).toMatchObject({ contig: 'chr1', pos: 2095041 + 1 });
		expect(grefSpan(index, ['5', '6', '8'])).toEqual({ contig: 'chr1_1_alt', start: 1, end: 111 });
		expect(grefSpan(index, ['4', '5'])).toBeNull();
	});
});

describe('gRef coordinates from a nested vg VCF', () => {
	const lines = vcfText.split('\n').filter((l) => l && l[0] !== '#');

	it('reads the graph coordinates vg writes: ID, AT and the nesting tags', () => {
		const alt = lines.find((l) => l.startsWith('chr1_1_alt'))!;
		const f = alt.split('\t');
		const g = vcfGraphInfo(f[2], f[7])!;
		expect(g.start).toEqual({ id: '5', orient: '+' });
		expect(g.end).toEqual({ id: '8', orient: '+' });
		expect(g.walks?.[1]?.map((s) => s.id)).toEqual(['5', '7', '8']);
		expect(g.nest).toMatchObject({ ch: 1, lv: 0, ps: '>4>12', rc: 'chr1', rs: 2095071 });
		expect(parseNodeWalk('>1<2>30')).toEqual([
			{ id: '1', orient: '+' },
			{ id: '2', orient: '-' },
			{ id: '30', orient: '+' }
		]);
		expect(parseNodeWalk('rs123')).toBeNull();
	});

	it('places every node the records cross exactly where the gRef paths do', () => {
		const fromPaths = emptyGref();
		addGrefWalks(fromPaths, splitGref(full).gref, len);
		const fromVcf = emptyGref();
		for (const l of lines.filter((x) => isAltContig(x.split('\t')[0]))) addVcfRecord(fromVcf, parseVcfAnchor(l)!, len);
		// The SNP record (unpadded) and the indel record (padded with node 8's last base).
		for (const node of ['5', '6', '8', '11', '9', '10']) {
			expect(fromVcf.byNode.get(node), node).toMatchObject({
				contig: 'chr1_1_alt',
				start: fromPaths.byNode.get(node)!.start
			});
		}
	});

	it('fills the invariant nodes between records by the one walk that fits the gap', () => {
		const fromPaths = emptyGref();
		addGrefWalks(fromPaths, splitGref(full).gref, len);
		const index = emptyGref();
		for (const l of lines.filter((x) => isAltContig(x.split('\t')[0]))) addVcfRecord(index, parseVcfAnchor(l)!, len);
		// As if no record crossed nodes 11 and 9: 8 → 11 → 9 → 10 is the only walk
		// as long as the 68 bp between 8 and 10.
		index.byNode.delete('11');
		index.byNode.delete('9');
		expect(fillGrefGaps(index, linkSuccessors(full.links), len)).toBe(2);
		expect(index.byNode.get('11')?.start).toBe(fromPaths.byNode.get('11')!.start);
		expect(index.byNode.get('9')?.start).toBe(fromPaths.byNode.get('9')!.start);
		// Two walks of the same length (an SNP's two alleles) fit equally: left alone.
		index.byNode.delete('6');
		expect(fillGrefGaps(index, linkSuccessors(full.links), len)).toBe(0);
		expect(index.byNode.has('6')).toBe(false);
	});

	it('turns a record inside the insertion into a call on its nodes', () => {
		const base = (id: string, orient: '+' | '-', o: number) => {
			const s = full.segments.get(id)!.seq.toUpperCase();
			return (orient === '+' ? s : revcomp(s))[o] ?? null;
		};
		// HG002 is column 0: 1|. at >8>10, the allele that skips node 11.
		const v = parseVcfLine(lines.find((l) => l.includes('>8>10'))!, 0)!;
		const call = vcfGraphCall(v, base, len)!;
		expect(call).toMatchObject({ startNode: '8', startOffset: 49, endNode: '10', endOffset: 0 });
		const s = (id: string) => full.segments.get(id)!.seq;
		expect(call.alleles[0]).toBe(s('8').slice(-1) + s('9') + s('10')[0]);
		expect(call.vcf).toMatchObject({ contig: 'chr1_1_alt', pos: 111, ch: 1, anchor: { contig: 'chr1', start: 2095071 } });
		expect(call.vcf!.ref).toBe(s('8').slice(-1) + s('11') + s('9') + s('10')[0]);

		// Against the graph's haplotypes: HG002#1 and HG004#1 spell it.
		const graph = splitGref(full).gfa;
		const [site] = placeCalls([call], graph, graph, 'CHM13');
		expect(site.alleles[0].change).toMatchObject({ kind: 'del' });
		expect(site.alleles[0].carriers).toBe(2);
		expect(site.refStart).toBeNull();
		// The unpadded SNP: the site runs from node 5's last base to node 8's first.
		const snp = vcfGraphCall(parseVcfLine(lines.find((l) => l.includes('>5>8'))!, 1)!, base, len)!;
		expect(snp.alleles).toEqual([s('5').slice(-1) + 'T' + s('8')[0], s('5').slice(-1) + 'C' + s('8')[0]]);
	});
});

describe('the segments table', () => {
	it('says which insertion contigs hang off a window, shallowest and longest first', () => {
		const segs = parseGrefSegs(segsText);
		expect(segs.map((s) => [s.contig, s.level, s.refContig])).toEqual([
			['chr1_1_alt', 1, 'chr1'],
			['chr1_2_alt', 2, 'chr1']
		]);
		expect(segsInWindow(segs, 'chr1', 2095000, 2095100).segs).toHaveLength(2);
		expect(segsInWindow(segs, 'chr1', 2096000, 2097000).segs).toHaveLength(0);
		expect(segsInWindow(segs, 'chr2', 2095000, 2095100).segs).toHaveLength(0);
		const capped = segsInWindow(segs, 'chr1', 2095000, 2095100, 200);
		expect(capped.segs.map((s) => s.contig)).toEqual(['chr1_2_alt']);
		expect(capped.dropped).toBe(1);
	});
});
