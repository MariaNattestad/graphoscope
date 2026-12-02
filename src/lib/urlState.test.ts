import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
	PARAMS,
	applyPatch,
	formatLengthLabels,
	formatMark,
	formatQuery,
	parseLayoutMode,
	parseLengthLabels,
	parseMark,
	parseParams,
	parseRange
} from './urlState';
import { LAYOUT_MODES } from './graph/layoutModes';
import { COLOR_MODES } from './graph/colors';

const parse = (qs: string, page: 'locus' | 'gfa' | 'gfaidx' = 'locus') => parseParams(new URLSearchParams(qs), page);

describe('parseMark', () => {
	it('reads coordinates with commas and a label', () => {
		expect(parseMark('chr1:116,520,100-116,520,400,Alu insertion')).toEqual({
			contig: 'chr1',
			start: 116520099,
			end: 116520400,
			label: 'Alu insertion'
		});
	});

	it('keeps commas inside the label', () => {
		expect(parseMark('chr5:100-200,exon 7, SMN1')).toMatchObject({ label: 'exon 7, SMN1' });
	});

	it('falls back to the coordinates when there is no label', () => {
		expect(parseMark('chrX:1000-2000')).toMatchObject({ label: 'chrX:1000-2000' });
	});

	it('rejects malformed or backwards ranges', () => {
		expect(typeof parseMark('chr1:500')).toBe('string');
		expect(typeof parseMark('chr1:500-100,x')).toBe('string');
	});

	it('round-trips through formatMark', () => {
		const m = parseMark('chr1:100-200,Alu');
		expect(typeof m).toBe('object');
		if (typeof m === 'object') expect(parseMark(formatMark(m))).toEqual(m);
	});
});

describe('parseRange', () => {
	it('accepts commas and spaces', () => {
		expect(parseRange('chr6: 29,942,000 - 29,943,500')).toEqual({ contig: 'chr6', start: 29941999, end: 29943500 });
	});
});

describe('parseLayoutMode', () => {
	it('accepts every mode id', () => {
		for (const m of LAYOUT_MODES) expect(parseLayoutMode(m.id)).toBe(m.id);
	});

	it('accepts the names the UI shows', () => {
		expect(parseLayoutMode('Strands')).toBe('stacked');
		expect(parseLayoutMode('skyline')).toBe('classic');
		expect(parseLayoutMode('untangled')).toBe('fm3');
		expect(parseLayoutMode('Layered (DAG)')).toBe('layered');
		expect(parseLayoutMode('simple force-directed')).toBe('simple-force');
		expect(parseLayoutMode('strandz')).toBeNull();
	});
});

describe('parseLengthLabels', () => {
	it('reads every slider stop, in bp or kb', () => {
		expect(['1', '100', '1kb', '10kb', 'none'].map(parseLengthLabels)).toEqual([1, 100, 1000, 10000, null]);
		expect(parseLengthLabels('1000')).toBe(1000);
		expect(parseLengthLabels('10,000 bp')).toBe(10000);
		expect(parseLengthLabels('off')).toBeNull();
	});

	it('rejects lengths between the stops', () => {
		expect(parseLengthLabels('500')).toBeUndefined();
		expect(parseLengthLabels('big')).toBeUndefined();
	});

	it('round-trips through formatLengthLabels', () => {
		for (const v of [1, 100, 1000, 10000, null]) expect(parseLengthLabels(formatLengthLabels(v))).toBe(v);
	});
});

describe('parseParams', () => {
	it('parses a full figure link', () => {
		const { graph, page, warnings } = parse(
			'ref=grch38&locus=CD58&layout=strands&theme=light&color=length&genes=0&bases=0&labels=none&exits=0&range=chr1:1-2000' +
				'&select=42&pin=HG002&pin=HG00438%231&msa=1&mark=chr1:100-200,Alu&mark=chr1:300-400' +
				'&simplify=250&view=data&chrome=0&size=1600x900'
		);
		expect(warnings).toEqual([]);
		expect(graph).toEqual({
			layout: 'stacked',
			theme: 'light',
			color: 'length',
			genes: false,
			bases: null,
			labels: null,
			exits: false,
			range: { contig: 'chr1', start: 0, end: 2000 },
			select: '42',
			pin: ['HG002', 'HG00438#1'],
			msa: true,
			marks: [
				{ contig: 'chr1', start: 99, end: 200, label: 'Alu' },
				{ contig: 'chr1', start: 299, end: 400, label: 'chr1:300-400' }
			]
		});
		expect(page).toEqual({ simplify: 250, view: 'data', chrome: false, size: { width: 1600, height: 900 } });
	});

	it('leaves defaults out when nothing is given', () => {
		expect(parse('')).toEqual({ graph: { marks: [] }, page: { chrome: true }, warnings: [] });
	});

	it('reads simplify=off', () => {
		expect(parse('simplify=off').page.simplify).toBe('off');
	});

	it('warns about unknown parameters and bad values instead of dropping them silently', () => {
		const { graph, warnings } = parse('layuot=fm3&layout=strandz&theme=blue&genes=maybe&size=10x10&mark=nope&labels=500');
		expect(graph.layout).toBeUndefined();
		expect(graph.labels).toBeUndefined();
		expect(warnings).toHaveLength(7);
		expect(warnings.join('\n')).toMatch(/labels=500/);
		expect(warnings[0]).toMatch(/unknown parameter "layuot"/);
		expect(warnings.join('\n')).toMatch(/layout=strandz/);
		expect(warnings.join('\n')).toMatch(/theme=blue/);
		expect(warnings.join('\n')).toMatch(/genes=maybe/);
		expect(warnings.join('\n')).toMatch(/size=10x10/);
		expect(warnings.join('\n')).toMatch(/mark "nope"/);
	});

	it('names the page a misplaced parameter belongs to', () => {
		expect(parse('example=mlph').warnings[0]).toMatch(/only applies to the \/gfa viewer/);
		expect(parse('context=100', 'gfa').warnings[0]).toMatch(/only applies to the locus browser/);
	});

	it('takes Simplify and the GFA tab on /gfa', () => {
		const p = parse('simplify=100&view=data', 'gfa');
		expect(p.warnings).toEqual([]);
		expect(p.page.simplify).toBe(100);
		expect(p.page.view).toBe('data');
	});

	it('takes sample parameters on the locus browser', () => {
		expect(parse('dataset=https://h/d.json&pileup=1', 'locus').warnings).toEqual([]);
		const pile = parse('pileup=1&squish=1&readcolor=strand', 'locus');
		expect(pile.warnings).toEqual([]);
		expect(pile.graph.squish).toBe(true);
		expect(pile.graph.readcolor).toBe('strand');
		expect(parse('readcolor=rainbow', 'locus').warnings[0]).toMatch(/ref or strand/);
		expect(parse('columns=reference', 'locus').graph.columns).toBe('reference');
		expect(parse('call=chr20_622_alt:3', 'locus').graph.call).toEqual({ contig: 'chr20_622_alt', pos: 3 });
		expect(parse('call=chr20:36,396,348', 'locus').graph.call).toEqual({ contig: 'chr20', pos: 36396348 });
		expect(parse('call=here', 'locus').warnings[0]).toMatch(/contig:position/);
		expect(parse('callview=graph', 'locus').graph.callview).toBe('graph');
		// The three rails and the bar: which views are on, the bar's details row, the calls filter.
		const views = parse('graph=0&details=1&callfilter=indel&zoombuttons=1', 'locus');
		expect(views.graph.graph).toBe(false);
		expect(views.graph.details).toBe(true);
		expect(views.graph.callfilter).toBe('indel');
		expect(views.graph.zoombuttons).toBe(true);
		expect(views.warnings).toEqual([]);
		expect(parse('callfilter=big', 'locus').warnings[0]).toMatch(/all, indel, sv or differ/);
		expect(parse('hover=bubble', 'locus').graph.hover).toBe('bubble');
		// A stretch drawn unsimplified inside the simplified graph.
		expect(parse('expand=chr5:70,925,000-70,926,000', 'locus').graph.expand).toEqual({ contig: 'chr5', start: 70924999, end: 70926000 });
		expect(parse('expand=here', 'locus').warnings[0]).toMatch(/expand/);
		// Base tiles: a node length, none, or the switch it used to be.
		expect(parse('bases=10', 'locus').graph.bases).toBe(10);
		expect(parse('bases=1', 'locus').graph.bases).toBe(5);
		expect(parse('bases=0', 'locus').graph.bases).toBeNull();
		expect(parse('bases=7', 'locus').warnings[0]).toMatch(/3 \| 5 \| 10 \| none/);
		expect(parse('hover=walks', 'locus').graph.hover).toBe('walks');
		expect(parse('follow=both', 'locus').graph.follow).toBe('both');
		expect(parse('follow=up', 'locus').warnings[0]).toMatch(/follow/);
		expect(parse('hover=reads', 'locus').warnings[0]).toMatch(/node, bubble or walks/);
		// Annotations: an arrow on a node, a deletion arc or a call, with optional words.
		const noted = parse('note=node:113654158,carries%20it,%20twice&note=call:chr20:63626230&note=del:5%3E9,gone', 'locus');
		expect(noted.graph.notes).toEqual([
			{ kind: 'node', id: '113654158', text: 'carries it, twice' },
			{ kind: 'call', id: 'chr20:63626230', text: '' },
			{ kind: 'del', id: '5>9', text: 'gone' }
		]);
		expect(parse('note=gene:C4A', 'locus').warnings[0]).toMatch(/node:id, del:from>to or call:contig:position/);
		// Walks are selected in the walks-only pileup too.
		expect(parse('haps=HG00438%231%23chr2', 'gfa').graph.haps).toEqual(['HG00438#1#chr2']);
		expect(parse('callview=best', 'locus').warnings[0]).toMatch(/record or graph/);
		expect(parse('walkrows=all', 'locus').graph.walkrows).toBe('all');
		expect(parse('walkrows=some', 'locus').warnings[0]).toMatch(/relevant or all/);
		expect(parse('pileup=1', 'gfa').graph.pileup).toBe(true);
		expect(parse('haps=%23ref,HG00733%231', 'locus').graph.haps).toEqual(['#ref', 'HG00733#1']);
		expect(parse('columns=igv', 'locus').warnings[0]).toMatch(/graph or reference/);
		expect(parse('layout=strands&gene=SMN1', 'locus').warnings).toEqual([]);
		expect(parse('dataset=https://h/d.json', 'gfa').warnings[0]).toMatch(/only applies to the locus browser/);
	});

	it('knows the /gfaidx page\'s own parameters, and keeps them off the others', () => {
		const ok = parse('index=mlph&path=CHM13%230%23chr2&locus=chr2:1-2&simplify=100&pin=HG00621', 'gfaidx');
		expect(ok.warnings).toEqual([]);
		expect(ok.page.simplify).toBe(100);
		expect(ok.graph.pin).toEqual(['HG00621']);
		expect(parse('index=mlph').warnings[0]).toMatch(/only applies to the \/gfaidx page/);
		expect(parse('ref=chm13', 'gfaidx').warnings[0]).toMatch(/only applies to the locus browser/);
		expect(parse('context=500', 'gfaidx').warnings[0]).toMatch(/only applies to the locus browser/);
	});

	it('accepts the gene alias on the locus page', () => {
		expect(parse('gene=SMN1').warnings).toEqual([]);
	});
});

describe('writing', () => {
	it('applies a patch, including repeatable and removed parameters', () => {
		const p = applyPatch(new URLSearchParams('ref=grch38&locus=SMN1&pin=a&theme=light'), {
			pin: ['b', 'c'],
			theme: null,
			layout: 'fm3'
		});
		expect(p.getAll('pin')).toEqual(['b', 'c']);
		expect(p.has('theme')).toBe(false);
		expect(p.get('layout')).toBe('fm3');
	});

	it('keeps coordinates legible in the query string', () => {
		const p = new URLSearchParams();
		p.set('mark', 'chr1:1,000-2,000,Alu insertion');
		expect(formatQuery(p)).toBe('mark=chr1:1,000-2,000,Alu+insertion');
		expect(parseParams(new URLSearchParams(formatQuery(p)), 'locus').graph.marks[0].label).toBe('Alu insertion');
	});
});

describe('llms.txt', () => {
	it('documents every parameter the app understands', () => {
		const text = fs.readFileSync(path.resolve(__dirname, '../../static/llms.txt'), 'utf8');
		for (const p of PARAMS) expect(text, `llms.txt is missing ${p.name}`).toContain(`\`${p.name}\``);
		for (const m of LAYOUT_MODES) expect(text, `llms.txt is missing layout ${m.id}`).toContain(`\`${m.id}\``);
		for (const m of COLOR_MODES) expect(text, `llms.txt is missing color ${m.mode}`).toContain(`\`${m.mode}\``);
	});

	it('documents every /gfa example id', () => {
		const text = fs.readFileSync(path.resolve(__dirname, '../../static/llms.txt'), 'utf8');
		const gfaPage = fs.readFileSync(path.resolve(__dirname, '../routes/gfa/+page.svelte'), 'utf8');
		const examples = gfaPage.slice(gfaPage.indexOf('const EXAMPLES'));
		const ids = [...examples.matchAll(/^\s*id: '([\w-]+)'/gm)].map((m) => m[1]);
		expect(ids.length).toBeGreaterThan(0);
		for (const id of ids) expect(text, `llms.txt is missing example ${id}`).toContain(`\`${id}\``);
	});

	it('documents every /gfaidx index id', () => {
		const text = fs.readFileSync(path.resolve(__dirname, '../../static/llms.txt'), 'utf8');
		const page = fs.readFileSync(path.resolve(__dirname, '../routes/gfaidx/+page.svelte'), 'utf8');
		const examples = page.slice(page.indexOf('const EXAMPLES'), page.indexOf('const LOCI'));
		const ids = [...examples.matchAll(/^\s*id: '([\w-]+)'/gm)].map((m) => m[1]);
		expect(ids.length).toBeGreaterThan(0);
		for (const id of ids) expect(text, `llms.txt is missing index ${id}`).toContain(`\`${id}\``);
	});
});
