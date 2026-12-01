import { afterAll, describe, expect, it } from 'vitest';
import { closeSync, cpSync, mkdtempSync, openSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WASI } from 'node:wasi';
import { parseGfa } from '../gfa';
import { parseGaf } from './gaf';
import { buildReadTrack } from './model';
import { buildCoverageTrack, parseTracks } from './tracks';
import { parseDataset, pickSample, readsUrlFor } from './dataset';

describe('track output', () => {
	it('parses node lengths, calls, node coverage and edge coverage', () => {
		const t = parseTracks(
			[
				'@NL\t1:10\t2:1\t3:10',
				'C\t1\t+\t4\t1\t+\t4\tA\tG\t30\t40\t20',
				'D\t1\t7\t12\t3\t5',
				'E\t1\t+\t3\t+\t4\t2'
			].join('\n'),
			{ calls: true, coverage: true }
		);
		expect(t.nodeLengths.get('3')).toBe(10);
		expect(t.calls).toHaveLength(1);
		expect(t.calls![0]).toMatchObject({ startNode: '1', startOffset: 4, alleles: ['A', 'G'] });
		// Index 0 counts every read, index 1 those of low mapping quality.
		expect(t.coverage!.nodes.get('1')).toEqual({ reads: [10, 3], missed: [17, 5] });
		expect(t.coverage!.edges[0]).toMatchObject({ from: '1', to: '3', reads: [6, 2] });
	});

	it('leaves a track that was not asked for null', () => {
		const t = parseTracks('@NL\t1:10\n', { calls: false, coverage: true });
		expect(t.calls).toBeNull();
		expect(t.coverage!.nodes.size).toBe(0);
	});
});

describe('coverage track on the drawn graph', () => {
	// 1 -> (2 | skip) -> 3, with node 2 a 1 bp allele Simplify folded away: the
	// drawn graph is 1 -> 3.
	const gfa = parseGfa(
		['S\t1\tAAAAAAAAAA', 'S\t3\tCCCCCCCCCC', 'L\t1\t+\t3\t+\t0M', 'W\tGRCh38\t0\tchr1\t0\t20\t>1>3'].join('\n')
	);
	const lengths = new Map([
		['1', 10],
		['2', 1],
		['3', 10]
	]);
	const cover = (reads: number, missed: number, low = 0) => ({
		reads: [reads, low] as [number, number],
		missed: [missed, 0] as [number, number]
	});

	it('turns reads and missed bases into mean depth', () => {
		const track = buildCoverageTrack(
			{ nodes: new Map([['1', cover(8, 20, 2)]]), edges: [] },
			lengths,
			gfa,
			'GRCh38'
		);
		// 8 reads on a 10 bp node, 20 of their bases off it: 60 aligned bases.
		expect(track.depth.get('1')!.mean).toBeCloseTo(6);
		expect(track.depth.get('1')!.reads).toBe(8);
		expect(track.depth.get('1')!.lowReads).toBe(2);
		expect(track.depth.has('3')).toBe(false);
		expect(track.source).toBe('coverage');
	});

	it('counts reads across a drawn link straight and through a folded allele', () => {
		const edge = (from: string, to: string, n: number) => ({
			from,
			fromOrient: '+' as const,
			to,
			toOrient: '+' as const,
			reads: [n, 0] as [number, number]
		});
		const track = buildCoverageTrack(
			{ nodes: new Map(), edges: [edge('1', '3', 5), edge('1', '2', 4), edge('2', '3', 3)] },
			lengths,
			gfa,
			'GRCh38'
		);
		// 5 straight across, plus the 3 that make it through the folded node.
		expect(track.linkReads.get('1>3')).toBe(8);
		expect(track.linkReads.get('3>1')).toBe(8);
		// With the fold off (every node drawn), a detour is not the link.
		expect(buildCoverageTrack({ nodes: new Map(), edges: [edge('1', '2', 4), edge('2', '3', 3)] }, lengths, gfa, 'GRCh38', 0).linkReads.size).toBe(0);
	});
});

describe('dataset manifest', () => {
	const text = JSON.stringify({
		name: 'test',
		graph: { url: 'g.gbz.db', reference: 'GRCh38' },
		samples: [
			{
				name: 'A',
				coverage: 'a.cov.db',
				reads: 'reads/a.{contig}.gaf.db',
				readsWide: 'reads/a.{contig}.wide.gaf.db',
				readsContigs: ['chr20']
			},
			{ name: 'B', calls: 'https://other.example/b.calls.db' }
		]
	});

	it('resolves URLs against the manifest and keeps the contig placeholder', () => {
		const d = parseDataset(text, 'https://data.example/set/dataset.json');
		expect(d.graph).toEqual({ url: 'https://data.example/set/g.gbz.db', reference: 'grch38' });
		expect(d.samples[0].coverage).toBe('https://data.example/set/a.cov.db');
		expect(d.samples[0].reads).toBe('https://data.example/set/reads/a.{contig}.gaf.db');
		expect(d.samples[0].readsWide).toBe('https://data.example/set/reads/a.{contig}.wide.gaf.db');
		expect(d.samples[1].readsWide).toBeUndefined();
		expect(d.samples[1].calls).toBe('https://other.example/b.calls.db');
	});

	it('reads several call sets of one sample', () => {
		const d = parseDataset(
			JSON.stringify({
				samples: [{ name: 'A', calls: [{ name: 'vg call', url: 'a.vg.vcf.gz' }, 'a.dv.vcf.gz', { name: 'no url' }] }]
			}),
			'https://data.example/set/dataset.json'
		);
		expect(d.samples[0].calls).toBe('https://data.example/set/a.vg.vcf.gz');
		expect(d.samples[0].callSets).toEqual([
			{ name: 'vg call', url: 'https://data.example/set/a.vg.vcf.gz' },
			{ name: 'call set 2', url: 'https://data.example/set/a.dv.vcf.gz' }
		]);
	});

	it('picks a sample by name, else the first', () => {
		const d = parseDataset(text, 'https://data.example/dataset.json');
		expect(pickSample(d, 'B')!.name).toBe('B');
		expect(pickSample(d, 'nope')!.name).toBe('A');
		expect(pickSample(d, null)!.name).toBe('A');
	});

	it('fills in the contig, and knows which contigs have reads', () => {
		expect(readsUrlFor('r/{contig}.gaf.db', 'chr20', ['chr20'])).toBe('r/chr20.gaf.db');
		expect(readsUrlFor('r/{contig}.gaf.db', 'chr1', ['chr20'])).toBeNull();
		expect(readsUrlFor('r/{contig}.gaf.db', 'chr1')).toBe('r/chr1.gaf.db');
		expect(readsUrlFor('all.gaf.db', 'chr1', ['chr20'])).toBe('all.gaf.db');
	});

	it('rejects what is not a manifest', () => {
		expect(() => parseDataset('not json', 'https://x/d.json')).toThrow(/not valid JSON/);
		expect(parseDataset('{}', 'https://x/d.json').samples).toEqual([]);
	});
});

describe('query.wasm --coverage and --calls', () => {
	const examples = fileURLToPath(new URL('../../../static/examples', import.meta.url));
	const fixtures = fileURLToPath(new URL('./fixtures', import.meta.url));
	const work = mkdtempSync(join(tmpdir(), 'graphoscope-tracks-'));
	afterAll(() => rmSync(work, { recursive: true, force: true }));
	const wasm = new WebAssembly.Module(readFileSync(new URL('../../../static/query.wasm', import.meta.url)));
	cpSync(join(examples, 'micb-kir3dl1.gbz.db'), join(work, 'graph.db'));
	cpSync(join(examples, 'micb-kir3dl1_HG003.gaf.db'), join(work, 'reads.db'));
	cpSync(join(examples, 'micb-kir3dl1_HG003.cov.db'), join(work, 'cov.db'));
	cpSync(join(fixtures, 'micb-test.calls.db'), join(work, 'calls.db'));

	let n = 0;
	function query(extra: string[]): string {
		const outPath = join(work, `out-${n++}.txt`);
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

	it('gives the same depth and link counts as adding up the reads', () => {
		// Simplify at 1 bp keeps every bubble, so there are links to compare.
		const gfa = parseGfa(query(['--max-variant', '1']));
		expect(gfa.links.length).toBeGreaterThan(50);
		const reads = parseGaf(query(['--reads', '/data/reads.db', '--no-quality']));
		const fromReads = buildReadTrack(reads.reads, reads.nodeLengths, gfa, 'GRCh38', 0);
		const tracks = parseTracks(query(['--coverage', '/data/cov.db']), { calls: false, coverage: true });
		const fromCoverage = buildCoverageTrack(tracks.coverage!, tracks.nodeLengths, gfa, 'GRCh38', 0);

		expect(fromCoverage.depth.size).toBeGreaterThan(0);
		let bases = 0;
		let basesCov = 0;
		for (const [id, seg] of gfa.segments) {
			bases += (fromReads.depth.get(id)?.mean ?? 0) * seg.length;
			basesCov += (fromCoverage.depth.get(id)?.mean ?? 0) * seg.length;
		}
		// The track counts every aligned base the reads do. (Node by node the two
		// differ only where Simplify's fold moves a read's small allele.)
		expect(Math.abs(basesCov - bases) / bases).toBeLessThan(0.01);
		const ref = gfa.walks.find((w) => w.sample === 'GRCh38')!;
		for (const step of ref.steps) {
			const a = fromReads.depth.get(step.id)?.mean ?? 0;
			const b = fromCoverage.depth.get(step.id)?.mean ?? 0;
			expect(Math.abs(a - b), `depth on ${step.id}`).toBeLessThanOrEqual(Math.max(0.5, 0.02 * a));
		}
		expect(Math.abs(fromCoverage.baseline - fromReads.baseline) / fromReads.baseline).toBeLessThan(0.1);
		let links = 0;
		for (const [key, count] of fromReads.linkReads) {
			links++;
			const other = fromCoverage.linkReads.get(key) ?? 0;
			expect(Math.abs(other - count), `reads across ${key}`).toBeLessThanOrEqual(Math.max(2, 0.1 * count));
		}
		expect(links).toBeGreaterThan(0);
	});

	it('returns only the calls that start on the window', () => {
		const t = parseTracks(query(['--calls', '/data/calls.db']), { calls: true, coverage: false });
		expect(t.calls!.map((c) => c.startNode).sort()).toEqual(['135', '188', '248']);
		expect(t.calls!.find((c) => c.startNode === '248')!.alleles).toEqual(['T', '']);
		expect(t.coverage).toBeNull();
	});

	it('answers both in one query', () => {
		const t = parseTracks(query(['--calls', '/data/calls.db', '--coverage', '/data/cov.db']), {
			calls: true,
			coverage: true
		});
		expect(t.calls).toHaveLength(3);
		expect(t.coverage!.nodes.size).toBeGreaterThan(50);
		expect(t.nodeLengths.size).toBeGreaterThan(50);
	});
});
