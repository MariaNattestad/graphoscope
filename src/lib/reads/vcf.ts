// Variant calls from an ordinary VCF, drawn along the reference.
//
// A VCF names reference positions, not graph nodes, so its variants are placed on
// the reference axis (a band between the reference line and the gene track)
// rather than on the graph's alleles. This is the format almost every caller
// writes (DeepVariant, GATK, bcftools, Sniffles…), next to pgcall's own graph-
// coordinate table.
//
// One sample is read: the one named, else the first. A record the sample does not
// carry (0/0, ./.) is left out. A VCF with no sample columns draws every record.
//
// Pure (no Svelte, no DOM) so it is unit-tested directly.

import { describeAllele } from './calls';

export type VcfZygosity = 'het' | 'hom' | 'hemi' | 'site';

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
	/** The ALT alleles the sample carries (every ALT for a sites-only VCF). */
	alleles: VcfAllele[];
	zygosity: VcfZygosity;
	/** The sample's GQ and DP, when given. */
	gq: number | null;
	dp: number | null;
	/** One line for a tooltip. */
	label: string;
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
			: gt.every((a) => a > 0)
				? 'hom'
				: 'het';
	const qualN = Number(f[5]);
	const qual = f[5] !== '.' && Number.isFinite(qualN) ? qualN : null;
	const filter = f[6];
	const zyg = zygosity === 'site' ? '' : ` · ${zygosity === 'hom' && new Set(gt).size > 1 ? 'two alt alleles' : zygosity}`;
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
		alleles,
		zygosity,
		gq,
		dp,
		label: `${alleles.map((a) => a.label).join(' / ')}${zyg}${extra.length ? ' · ' + extra.join(' · ') : ''}`
	};
}

/** Whether a variant passed the caller's filters (PASS, or none applied). */
export const vcfPassed = (v: VcfVariant) => v.filter === 'PASS' || v.filter === '.';

/** A file name or URL that is a VCF (plain or compressed). */
export const isVcfName = (s: string) => /\.vcf(\.b?gz)?$/i.test(s.split(/[?#]/)[0]);
