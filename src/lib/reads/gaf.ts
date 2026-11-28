// Parser for read alignments in GAF (the Graph Alignment Format), as vg and
// GBZ-base's GAF-base write it: a read is a walk through graph nodes plus a `cs`
// difference string that says where it departs from that walk.
//
// Pure (no Svelte, no DOM) so it is unit-tested directly.

import type { Orient } from '../gfa';

export interface ReadStep {
	id: string;
	orient: Orient;
}

/** One operation of a `cs` difference string, in read order along the walk. */
export type CsOp =
	| { op: '='; len: number }
	/** A substitution: the walk has `ref`, the read has `alt`. */
	| { op: '*'; ref: string; alt: string }
	/** Bases only the read has (an insertion, or a soft clip at either end). */
	| { op: '+'; seq: string }
	/** Bases only the walk has. */
	| { op: '-'; len: number };

export interface ReadAln {
	name: string;
	/** Read length in bases. */
	len: number;
	/** The walk the read is aligned to, in read direction. */
	steps: ReadStep[];
	/** The walk's length in bases, as the aligner wrote it (GAF column 7): the sum
	 * of the lengths of its nodes in the graph the read was aligned to. */
	pathLen: number;
	/** Where the alignment starts and ends on the walk's concatenated sequence. */
	pathStart: number;
	pathEnd: number;
	mapq: number;
	score: number | null;
	cs: CsOp[];
	/** Phred+33 base qualities, in read direction; empty when not carried. */
	qual: string;
	/** Name of the other read of the pair, when there is one. */
	mate: string | null;
	/** Soft-clipped bases at the start and end of the read. */
	clipStart: number;
	clipEnd: number;
	/** Substituted, inserted and deleted bases, soft clips left out. */
	edits: number;
}

export function parseWalk(text: string): ReadStep[] {
	const steps: ReadStep[] = [];
	const re = /([<>])([^<>]+)/g;
	let m: RegExpExecArray | null;
	while ((m = re.exec(text))) steps.push({ id: m[2], orient: m[1] === '>' ? '+' : '-' });
	return steps;
}

/** Parse a `cs` string: `:12` matches, `*AG` a substitution, `+ACG` an insertion,
 * `-ACG` a deletion. Case is ignored. */
export function parseCs(text: string): CsOp[] {
	const ops: CsOp[] = [];
	const re = /:(\d+)|\*([A-Za-z])([A-Za-z])|\+([A-Za-z]+)|-([A-Za-z]+)/g;
	let m: RegExpExecArray | null;
	while ((m = re.exec(text))) {
		if (m[1] != null) ops.push({ op: '=', len: Number(m[1]) });
		else if (m[2] != null) ops.push({ op: '*', ref: m[2].toUpperCase(), alt: m[3].toUpperCase() });
		else if (m[4] != null) ops.push({ op: '+', seq: m[4].toUpperCase() });
		else ops.push({ op: '-', len: m[5].length });
	}
	return ops;
}

/** One GAF line → a read, or null for a header, an unaligned read, or a line
 * that doesn't parse. */
export function parseGafLine(line: string): ReadAln | null {
	if (!line || line[0] === '@') return null;
	const f = line.split('\t');
	if (f.length < 12 || f[5] === '*') return null;
	let steps = parseWalk(f[5]);
	if (steps.length === 0) return null;
	const pathLen = Number(f[6]);
	let pathStart = Number(f[7]);
	let pathEnd = Number(f[8]);
	if (f[4] === '-') {
		// The read is on the walk's other strand: read it along the reversed walk.
		steps = steps.reverse().map((s) => ({ id: s.id, orient: s.orient === '+' ? '-' : '+' }));
		[pathStart, pathEnd] = [pathLen - pathEnd, pathLen - pathStart];
	}
	let cs: CsOp[] = [];
	let qual = '';
	let mate: string | null = null;
	let score: number | null = null;
	for (let i = 12; i < f.length; i++) {
		const t = f[i];
		if (t.startsWith('cs:Z:')) cs = parseCs(t.slice(5));
		else if (t.startsWith('bq:Z:')) qual = t.slice(5);
		else if (t.startsWith('fn:Z:') || t.startsWith('fp:Z:')) mate = t.slice(5);
		else if (t.startsWith('AS:i:')) score = Number(t.slice(5));
	}
	if (cs.length === 0) cs = [{ op: '=', len: Math.max(0, pathEnd - pathStart) }];
	// A fragment of a read (GAF-base clipped output) may keep the whole read's
	// base qualities while its cs covers only the fragment: line them up from
	// the fragment's query start, so a base's quality is its own.
	const csQuery = cs.reduce((n, o) => n + (o.op === '=' ? o.len : o.op === '*' ? 1 : o.op === '+' ? o.seq.length : 0), 0);
	const readLen = Number(f[1]);
	if (qual && qual.length !== csQuery && qual.length === readLen && csQuery < readLen) {
		const from = Math.min(Math.max(0, Number(f[2]) || 0), readLen - csQuery);
		qual = qual.slice(from, from + csQuery);
	}
	const first = cs[0];
	const last = cs[cs.length - 1];
	const clipStart = first.op === '+' ? first.seq.length : 0;
	const clipEnd = cs.length > 1 && last.op === '+' ? last.seq.length : 0;
	let edits = 0;
	cs.forEach((o, i) => {
		if (o.op === '*') edits += 1;
		else if (o.op === '-') edits += o.len;
		else if (o.op === '+' && i > 0 && i < cs.length - 1) edits += o.seq.length;
	});
	const mapq = Number(f[11]);
	return {
		name: f[0],
		len: Number(f[1]),
		steps,
		pathLen,
		pathStart,
		pathEnd,
		// 255 is "not available", not low: kept as is, so it counts with the
		// reads placed with confidence (as in the coverage track), not as MAPQ 0.
		mapq,
		score,
		cs,
		qual,
		mate,
		clipStart,
		clipEnd,
		edits
	};
}

export interface ParsedGaf {
	reads: ReadAln[];
	/** Node id → length in bp, from the `@NL` header line Graphoscope's query
	 * writes (`id:length` per node). Empty for a GAF from anywhere else. */
	nodeLengths: Map<string, number>;
}

export function parseGaf(text: string): ParsedGaf {
	const reads: ReadAln[] = [];
	const nodeLengths = new Map<string, number>();
	let from = 0;
	while (from < text.length) {
		let to = text.indexOf('\n', from);
		if (to < 0) to = text.length;
		const line = text.slice(from, to);
		if (line.startsWith('@NL\t')) {
			for (const item of line.split('\t').slice(1)) {
				const at = item.lastIndexOf(':');
				if (at > 0) nodeLengths.set(item.slice(0, at), Number(item.slice(at + 1)));
			}
		} else {
			const r = parseGafLine(line);
			if (r) reads.push(r);
		}
		from = to + 1;
	}
	return { reads, nodeLengths };
}
