// Reading the window's variants out of a VCF, from a URL or a local file.
//
// A bgzipped VCF with a tabix (.tbi) or CSI index is read by range requests: only
// the blocks over the window are fetched, so a whole-genome VCF on static storage
// costs a few kB per locus. Anything else (a plain .vcf, or a .vcf.gz without an
// index) is read whole once, up to a size that is still sensible to download.

import { TabixIndexedFile } from '@gmod/tabix';
import { BlobFile, RemoteFile } from 'generic-filehandle2';
import { unzip } from '@gmod/bgzf-filehandle';
import { parseVcfLine, pickVcfSample, vcfContig, vcfSamples, type VcfVariant } from './vcf';

export type VcfInput = { kind: 'url'; url: string } | { kind: 'file'; file: File; index?: File | null };

export interface VcfWindow {
	variants: VcfVariant[];
	/** The sample read, or null for a sites-only VCF. */
	sample: string | null;
	samples: string[];
	/** The contig name the VCF uses, null when it has none for this one. */
	contig: string | null;
	/** Every contig the VCF has records on (from its index, or read whole). */
	contigs: string[];
	/** Read by range requests through an index, or whole. */
	indexed: boolean;
}

/** Past this a VCF without an index is not downloaded whole. */
const MAX_WHOLE_BYTES = 200 * 2 ** 20;

interface Source {
	samples: string[];
	names: string[];
	indexed: boolean;
	lines(contig: string, start: number, end: number): Promise<string[]>;
}

const sources = new Map<string, Promise<Source>>();

export const vcfInputKey = (v: VcfInput) =>
	v.kind === 'url' ? v.url : `${v.file.name}:${v.file.size}:${v.file.lastModified}:${v.index?.name ?? ''}`;

const isGz = (name: string) => /\.b?gz$/i.test(name.split(/[?#]/)[0]);

async function openIndexed(v: VcfInput): Promise<Source | null> {
	const name = v.kind === 'url' ? v.url : v.file.name;
	if (!isGz(name)) return null;
	const tries: { tbi?: unknown; csi?: unknown }[] = [];
	if (v.kind === 'file') {
		if (!v.index) return null;
		const h = new BlobFile(v.index);
		tries.push(/\.csi$/i.test(v.index.name) ? { csi: h } : { tbi: h });
	} else {
		const [path, rest] = splitUrl(v.url);
		tries.push({ tbi: new RemoteFile(`${path}.tbi${rest}`) }, { csi: new RemoteFile(`${path}.csi${rest}`) });
	}
	const filehandle = v.kind === 'url' ? new RemoteFile(v.url) : new BlobFile(v.file);
	for (const t of tries) {
		const file = new TabixIndexedFile({
			filehandle,
			tbiFilehandle: t.tbi as never,
			csiFilehandle: t.csi as never
		});
		try {
			const names = await file.getReferenceSequenceNames();
			const header = await file.getHeader();
			return {
				samples: vcfSamples(header.split('\n')),
				names,
				indexed: true,
				async lines(contig, start, end) {
					const out: string[] = [];
					await file.getLines(contig, start, end, (line) => {
						out.push(line);
					});
					return out;
				}
			};
		} catch {
			// No index of this kind: try the next, then read the file whole.
		}
	}
	return null;
}

/** The URL without its query and hash, and them: an index sits beside the file. */
function splitUrl(url: string): [string, string] {
	const i = url.search(/[?#]/);
	return i < 0 ? [url, ''] : [url.slice(0, i), url.slice(i)];
}

async function readWhole(v: VcfInput): Promise<Source> {
	let bytes: Uint8Array;
	if (v.kind === 'file') {
		if (v.file.size > MAX_WHOLE_BYTES) throw new Error(tooBig(v.file.size));
		bytes = new Uint8Array(await v.file.arrayBuffer());
	} else {
		const res = await fetch(v.url);
		if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
		const len = Number(res.headers.get('content-length'));
		if (len > MAX_WHOLE_BYTES) {
			void res.body?.cancel();
			throw new Error(tooBig(len));
		}
		bytes = new Uint8Array(await res.arrayBuffer());
	}
	const gz = bytes[0] === 0x1f && bytes[1] === 0x8b;
	const text = new TextDecoder().decode(gz ? await gunzip(bytes) : bytes);
	const header: string[] = [];
	// Data lines by contig, in file order (a VCF is sorted by POS within a contig).
	const byContig = new Map<string, { pos: number; line: string }[]>();
	for (const line of text.split('\n')) {
		if (!line) continue;
		if (line[0] === '#') {
			header.push(line);
			continue;
		}
		const t1 = line.indexOf('\t');
		const t2 = line.indexOf('\t', t1 + 1);
		if (t1 < 0 || t2 < 0) continue;
		const contig = line.slice(0, t1);
		let arr = byContig.get(contig);
		if (!arr) byContig.set(contig, (arr = []));
		arr.push({ pos: Number(line.slice(t1 + 1, t2)), line });
	}
	for (const arr of byContig.values()) arr.sort((a, b) => a.pos - b.pos);
	return {
		samples: vcfSamples(header),
		names: [...byContig.keys()],
		indexed: false,
		async lines(contig, start, end) {
			const arr = byContig.get(contig) ?? [];
			// Records start up to a long deletion's length before the window: look a
			// little back, and let the caller keep only what overlaps.
			const from = Math.max(0, start - 100_000);
			let lo = 0;
			let hi = arr.length;
			while (lo < hi) {
				const mid = (lo + hi) >> 1;
				if (arr[mid].pos < from) lo = mid + 1;
				else hi = mid;
			}
			const out: string[] = [];
			for (let i = lo; i < arr.length && arr[i].pos <= end; i++) out.push(arr[i].line);
			return out;
		}
	};
}

const tooBig = (n: number) =>
	`the VCF is ${(n / 2 ** 20).toFixed(0)} MB, too big to read whole: bgzip it and index it (bgzip calls.vcf && tabix -p vcf calls.vcf.gz), then give the .vcf.gz with its .tbi beside it`;

async function gunzip(bytes: Uint8Array): Promise<Uint8Array> {
	try {
		// BGZF (what bgzip and every caller write) is many gzip members in a row.
		return await unzip(bytes);
	} catch {
		const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip'));
		return new Uint8Array(await new Response(stream).arrayBuffer());
	}
}

function open(v: VcfInput): Promise<Source> {
	const key = vcfInputKey(v);
	let s = sources.get(key);
	if (!s) {
		s = (async () => (await openIndexed(v)) ?? (await readWhole(v)))();
		sources.set(key, s);
		s.catch(() => sources.delete(key));
	}
	return s;
}

/**
 * The variants overlapping `contig:start-end` (0-based, half-open), for the
 * sample named (else the VCF's first).
 */
export async function readVcfWindow(
	v: VcfInput,
	contig: string,
	start: number,
	end: number,
	wantedSample?: string
): Promise<VcfWindow> {
	const src = await open(v);
	const sampleIdx = pickVcfSample(src.samples, wantedSample);
	const name = vcfContig(src.names, contig);
	const variants: VcfVariant[] = [];
	if (name) {
		for (const line of await src.lines(name, start, end)) {
			const rec = parseVcfLine(line, sampleIdx);
			if (rec && rec.end > start && rec.start < end) variants.push(rec);
		}
	}
	return {
		variants,
		sample: sampleIdx >= 0 ? src.samples[sampleIdx] : null,
		samples: src.samples,
		contig: name,
		contigs: src.names,
		indexed: src.indexed
	};
}
