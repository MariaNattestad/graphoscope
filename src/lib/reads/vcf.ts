// Variant calls from an ordinary VCF, drawn along the reference.
//
// A VCF from a linear-reference caller (DeepVariant, GATK, bcftools, Sniffles…)
// names reference positions, not graph nodes, so its variants are placed on the
// reference axis (a band between the reference line and the gene track). A graph
// caller's VCF (vg's, which declares AT) goes on the graph's alleles instead.
//
// One sample is read: the one named, else the first. A record the sample does not
// carry (0/0, ./.) is left out. A VCF with no sample columns draws every record.
//
// Pure (no Svelte, no DOM) so it is unit-tested directly.

import { describeAllele } from './calls';
import type { Step } from '../gfa';
import { parseNodeWalk } from '../gref';

/** `one`: a diploid genotype with one allele missing (`1/.`, gRef `.|1`): on one copy. */
export type VcfZygosity = 'het' | 'hom' | 'hemi' | 'one' | 'site';

export interface VcfAllele {
	/** The ALT as written. */
	alt: string;
	kind: 'snv' | 'mnv' | 'ins' | 'del' | 'complex' | 'sv';
	/** 0-based half-open reference span the allele changes (empty for an insertion). */
	start: number;
	end: number;
	/** Bases added, for an insertion or a longer complex allele. */
	inserted: number;
	/** e.g. "A>G", "+3 bp", "−12 bp", "<DEL> 2,345 bp". */
	label: string;
}

export interface VcfVariant {
	/** Stable key: position and alleles. */
	key: string;
	contig: string;
	/** VCF POS, 1-based. */
	pos: number;
	/** 0-based half-open span of REF (or of the SV, from END). */
	start: number;
	end: number;
	id: string;
	ref: string;
	alts: string[];
	qual: number | null;
	filter: string;
	/** The sample's allele indices (0 = REF, -1 missing); null with no sample column. */
	gt: number[] | null;
	phased: boolean;
	/** The record's phase set (FORMAT/PS), when it has one. */
	ps?: string;
	/** The ALT alleles the sample carries (every ALT for a sites-only VCF). */
	alleles: VcfAllele[];
	zygosity: VcfZygosity;
	/** The sample's GQ and DP, when given. */
	gq: number | null;
	dp: number | null;
	/** One line for a tooltip. */
	label: string;
	/** Graph coordinates vg writes (`vg deconstruct`, `vg call`): the site's
	 * boundary nodes from ID, each allele's node walk from AT, and gRef nesting
	 * from LV/CH/PS/RC/RS/RD. Null for a VCF from a linear-reference caller. */
	graph: VcfGraphInfo | null;
	/** Where the record sits in the graph, from a graph caller's INFO/GRAPH: the first REF
	 * base and the base after REF, read along the reference path. Null without it. */
	at: { start: VcfGraphBase; end: VcfGraphBase } | null;
	/** For a record on a gRef alt contig that says so itself (INFO `SOURCE` and
	 * `GRCH38`): the assembly sequence the contig was cut from, and the stretch of
	 * the reference it hangs off. */
	altContig?: { source: string | null; anchor: { contig: string; start: number; end: number } | null } | null;
	/** Which of several call sets laid side by side the record is from (0 for the
	 * first, and when there is one). */
	set?: number;
	/** The record as the file has it: its eight fixed columns, and FORMAT with the
	 * one sample column read (null without one). */
	raw: { fixed: string[]; format: string | null; sample: string | null };
	/** INFO/NOVEL: a called allele that no haplotype of the pangenome has. */
	novel: boolean;
	/** INFO/PH: per ALT, how many pangenome haplotypes spell it (null: not counted). */
	panelHaps: (number | null)[] | null;
}

/** One base in the graph: an original node, the strand read, the offset on it. */
export interface VcfGraphBase {
	node: string;
	orient: '+' | '-';
	offset: number;
}

/** INFO/GRAPH of a graph caller's VCF, `node±offset:node±offset`. */
export function parseGraphTag(value: string | null): { start: VcfGraphBase; end: VcfGraphBase } | null {
	if (!value) return null;
	const m = /^(\d+)([+-])(\d+):(\d+)([+-])(\d+)$/.exec(value);
	if (!m) return null;
	return {
		start: { node: m[1], orient: m[2] as '+' | '-', offset: Number(m[3]) },
		end: { node: m[4], orient: m[5] as '+' | '-', offset: Number(m[6]) }
	};
}

/** What a vg VCF record says about the graph. */
export interface VcfGraphInfo {
	/** The site's boundary nodes, `>start>end` in ID (or the ends of an AT walk). */
	start: Step;
	end: Step;
	/** Each allele's node walk, REF first (boundary nodes included); null without AT. */
	walks: (Step[] | null)[] | null;
	/** gRef nesting: how many insertions deep (CH), the level on its own contig
	 * (LV), the parent site (PS), and the top-level site it hangs off (RC:RS-RD,
	 * RS 1-based like POS). Null without those tags. */
	nest: { ch: number; lv: number; ps: string | null; rc: string | null; rs: number | null; rd: number | null } | null;
}

/** Graph information from a vg record's ID and INFO, or null when it has none. */
export function vcfGraphInfo(id: string, info: string): VcfGraphInfo | null {
	const at = infoField(info, 'AT');
	const walks = at ? at.split(',').map((w) => parseNodeWalk(w)) : null;
	let ends = parseNodeWalk(id);
	if (!ends || ends.length !== 2) {
		const w = walks?.find((x) => x && x.length >= 2);
		ends = w ? [w[0], w[w.length - 1]] : null;
	}
	if (!ends) return null;
	const num = (k: string) => {
		const v = infoField(info, k);
		const n = Number(v);
		return v != null && v !== '' && Number.isFinite(n) ? n : null;
	};
	const ch = num('CH');
	const lv = num('LV');
	return {
		start: ends[0],
		end: ends[1],
		walks,
		nest:
			ch == null && lv == null
				? null
				: { ch: ch ?? 0, lv: lv ?? 0, ps: infoField(info, 'PS'), rc: infoField(info, 'RC'), rs: num('RS'), rd: num('RD') }
	};
}

function altContigInfo(info: string): VcfVariant['altContig'] {
	const source = infoField(info, 'SOURCE');
	const m = /^([^:]+):(\d+)-(\d+)$/.exec(infoField(info, 'GRCH38') ?? '');
	if (!source && !m) return null;
	return { source, anchor: m ? { contig: m[1], start: Number(m[2]), end: Number(m[3]) } : null };
}

/** Where a record places the reference allele's nodes, read for every record on a
 * gRef contig, carried by the sample or not: it is how a node inside an insertion
 * gets its gRef coordinate (see gref.ts `addVcfRecord`). */
export interface VcfAnchor {
	contig: string;
	pos: number;
	ref: string;
	at: Step[] | null;
}

export function parseVcfAnchor(line: string): VcfAnchor | null {
	if (!line || line[0] === '#') return null;
	// Only the first eight columns: a cohort VCF's sample columns are most of the line.
	let i = 0;
	const f: string[] = [];
	while (f.length < 8) {
		const j = line.indexOf('\t', i);
		f.push(j < 0 ? line.slice(i) : line.slice(i, j));
		if (j < 0) break;
		i = j + 1;
	}
	if (f.length < 8) return null;
	const at = infoField(f[7], 'AT');
	const comma = at ? at.indexOf(',') : -1;
	return {
		contig: f[0],
		pos: Number(f[1]),
		ref: f[3].toUpperCase(),
		at: at ? parseNodeWalk(comma < 0 ? at : at.slice(0, comma)) : null
	};
}

/** What a VCF's header says its INFO and FORMAT keys mean: each key's
 * `Description`, with its `Number` and `Type` in front. */
export interface VcfFieldDocs {
	info: Record<string, string>;
	format: Record<string, string>;
}

export function vcfFieldDocs(headerLines: readonly string[]): VcfFieldDocs {
	const docs: VcfFieldDocs = { info: {}, format: {} };
	for (const l of headerLines) {
		const m = /^##(INFO|FORMAT)=<(.*)>\s*$/.exec(l);
		if (!m) continue;
		const id = /(?:^|,)ID=([^,]+)/.exec(m[2])?.[1];
		if (!id) continue;
		const desc = /Description="((?:[^"\\]|\\.)*)"/.exec(m[2])?.[1]?.replace(/\\(.)/g, '$1') ?? '';
		const number = /(?:^|,)Number=([^,]+)/.exec(m[2])?.[1];
		const type = /(?:^|,)Type=([^,]+)/.exec(m[2])?.[1];
		const shape = [type, number && number !== '1' && number !== '0' ? `Number=${number}` : ''].filter(Boolean).join(', ');
		(m[1] === 'INFO' ? docs.info : docs.format)[id] = [desc, shape ? `(${shape})` : ''].filter(Boolean).join(' ');
	}
	return docs;
}

/** Sample names from the `#CHROM` line, among the header lines. */
export function vcfSamples(headerLines: readonly string[]): string[] {
	const h = headerLines.find((l) => l.startsWith('#CHROM'));
	return h ? h.split('\t').slice(9).filter(Boolean) : [];
}

/** Column of the sample to read (index among the samples), or -1 when there are none. */
export function pickVcfSample(samples: readonly string[], wanted?: string): number {
	if (samples.length === 0) return -1;
	const i = wanted ? samples.findIndex((s) => s === wanted) : -1;
	return i >= 0 ? i : 0;
}

/** The VCF's name for a contig: the same, or the same with or without "chr". */
export function vcfContig(names: readonly string[], contig: string): string | null {
	if (names.includes(contig)) return contig;
	const alt = contig.startsWith('chr') ? contig.slice(3) : `chr${contig}`;
	if (names.includes(alt)) return alt;
	if (contig === 'chrM' && names.includes('MT')) return 'MT';
	if (contig === 'MT' && names.includes('chrM')) return 'chrM';
	return null;
}

const fmtBp = (n: number) => `${n.toLocaleString()} bp`;

function infoField(info: string, key: string): string | null {
	for (const kv of info.split(';')) {
		const eq = kv.indexOf('=');
		if ((eq < 0 ? kv : kv.slice(0, eq)) === key) return eq < 0 ? '' : kv.slice(eq + 1);
	}
	return null;
}

function describeAlt(ref: string, alt: string, start: number, end: number, info: string): VcfAllele | null {
	if (alt === '*' || alt === '.' || alt === '<*>' || alt === '<NON_REF>') return null;
	const symbolic = alt.startsWith('<') || alt.includes('[') || alt.includes(']');
	if (symbolic) {
		const svType = alt.startsWith('<') ? alt.slice(1, -1) : 'BND';
		const svlen = Math.abs(Number((infoField(info, 'SVLEN') ?? '').split(',')[0]) || 0);
		const ins = svType.startsWith('INS');
		const span = ins ? 0 : end - start - 1;
		const len = svlen || span;
		return {
			alt,
			kind: 'sv',
			// The padding base is not part of the event.
			start: start + 1,
			end: ins ? start + 1 : Math.max(start + 1, end),
			inserted: ins ? len : 0,
			label: len ? `<${svType}> ${fmtBp(len)}` : `<${svType}>`
		};
	}
	const c = describeAllele(ref, alt.toUpperCase());
	if (c.kind === 'ref') return null;
	const s = start + c.offset;
	return {
		alt,
		kind: c.kind,
		start: s,
		end: s + c.ref.length,
		inserted: Math.max(0, c.alt.length - c.ref.length),
		label: c.label
	};
}

/**
 * One data line, for the sample in column `sample` (an index among the samples,
 * -1 for none). Null for a header, a malformed line, or a record the sample
 * does not carry.
 */
export function parseVcfLine(line: string, sample: number): VcfVariant | null {
	if (!line || line[0] === '#') return null;
	const f = line.split('\t');
	if (f.length < 8) return null;
	const pos = Number(f[1]);
	if (!Number.isFinite(pos) || pos < 1) return null;
	const ref = f[3].toUpperCase();
	const alts = f[4] === '.' ? [] : f[4].split(',');
	const info = f[7];
	const start = pos - 1;
	const endInfo = Number(infoField(info, 'END'));
	const end = Math.max(start + Math.max(1, ref.length), Number.isFinite(endInfo) && endInfo > 0 ? endInfo : 0);

	let gt: number[] | null = null;
	let phased = false;
	let ps: string | undefined;
	let gq: number | null = null;
	let dp: number | null = null;
	if (sample >= 0 && f.length > 9 + sample) {
		const keys = f[8].split(':');
		const vals = f[9 + sample].split(':');
		const get = (k: string) => {
			const i = keys.indexOf(k);
			return i >= 0 && i < vals.length && vals[i] !== '.' ? vals[i] : null;
		};
		const g = get('GT');
		if (g == null) return null;
		phased = g.includes('|');
		ps = get('PS') ?? undefined;
		gt = g.split(/[/|]/).map((a) => (a === '.' ? -1 : Number(a)));
		const q = Number(get('GQ'));
		gq = get('GQ') != null && Number.isFinite(q) ? q : null;
		const d = Number(get('DP'));
		dp = get('DP') != null && Number.isFinite(d) ? d : null;
	}
	const carried = gt ? [...new Set(gt.filter((a) => a > 0))] : alts.map((_, i) => i + 1);
	const alleles = carried
		.map((a) => (alts[a - 1] == null ? null : describeAlt(ref, alts[a - 1], start, end, info)))
		.filter((a): a is VcfAllele => !!a);
	if (alleles.length === 0) return null;

	const zygosity: VcfZygosity = !gt
		? 'site'
		: gt.length === 1
			? 'hemi'
			: gt.includes(-1) && gt.some((a) => a > 0) && gt.filter((a) => a >= 0).length === 1
				? 'one'
				: gt.every((a) => a > 0)
					? 'hom'
					: 'het';
	const qualN = Number(f[5]);
	const qual = f[5] !== '.' && Number.isFinite(qualN) ? qualN : null;
	const filter = f[6];
	const zyg =
		zygosity === 'site'
			? ''
			: ` · ${zygosity === 'hom' && new Set(gt).size > 1 ? 'two alt alleles' : zygosity === 'one' ? 'one copy' : zygosity}`;
	const extra = [
		gq != null ? `GQ ${gq}` : qual != null ? `QUAL ${Math.round(qual)}` : '',
		filter !== 'PASS' && filter !== '.' ? `FILTER ${filter}` : ''
	].filter(Boolean);
	return {
		key: `${f[0]}:${pos}:${ref}:${f[4]}`,
		contig: f[0],
		pos,
		start,
		end,
		id: f[2],
		ref,
		alts,
		qual,
		filter,
		gt,
		phased,
		ps,
		alleles,
		zygosity,
		gq,
		dp,
		label: `${alleles.map((a) => a.label).join(' / ')}${zyg}${extra.length ? ' · ' + extra.join(' · ') : ''}`,
		graph: vcfGraphInfo(f[2], info),
		at: parseGraphTag(infoField(info, 'GRAPH')),
		altContig: altContigInfo(info),
		raw: {
			fixed: f.slice(0, 8),
			format: sample >= 0 && f.length > 9 + sample ? f[8] : null,
			sample: sample >= 0 && f.length > 9 + sample ? f[9 + sample] : null
		},
		novel: infoField(info, 'NOVEL') != null,
		panelHaps:
			infoField(info, 'PH')
				?.split(',')
				.map((x) => (x === '.' || x === '' ? null : Number(x))) ?? null
	};
}

/** Whether a variant passed the caller's filters (PASS, or none applied). */
export const vcfPassed = (v: VcfVariant) => v.filter === 'PASS' || v.filter === '.';

/** A file name or URL that is a VCF (plain or compressed). */
export const isVcfName = (s: string) => /\.vcf(\.b?gz)?$/i.test(s.split(/[?#]/)[0]);
