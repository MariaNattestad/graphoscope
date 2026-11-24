// A dataset manifest: one small JSON file beside a set of range-queryable
// files, so a link names the whole dataset with one `dataset=` parameter
// instead of a URL per file.
//
//   {
//     "name": "HPRC v2.1 with HG002",
//     "graph": { "url": "hprc-v2.1-mc-grch38-eval.gbz.db", "reference": "grch38" },
//     "samples": [
//       { "name": "HG002",
//         "coverage": "HG002.cov.db",
//         "calls": "HG002.calls.db",
//         "reads": "reads/HG002.{contig}.gaf.db",
//         "readsWide": "reads/HG002.{contig}.wide.gaf.db",
//         "readsContigs": ["chr20", "chr21", "chr22"] }
//     ]
//   }
//
// `calls` may instead be a list, to lay several callers' VCFs of one sample
// side by side: `"calls": [{ "name": "vg call", "url": "a.vcf.gz" }, ...]`.
// The first is the main one; each gets its own pair of rows in the pileup.
//
// URLs are relative to the manifest. `{contig}` in `reads` is replaced with the
// queried contig, so alignments can be one file per chromosome; `readsContigs`
// (optional) lists the contigs that have a file. `readsWide` (optional) is the
// small companion GAF-base `graphoscope-index split` sets wide-spanning reads
// apart in; both are queried and their reads shown together.
//
// Pure (no Svelte, no DOM) so it is unit-tested directly.

export interface DatasetSample {
	name: string;
	coverage?: string;
	calls?: string;
	/** Every call set when `calls` was a list (the first is also `calls`). */
	callSets?: CallSetRef[];
	reads?: string;
	readsWide?: string;
	readsContigs?: string[];
}

export interface CallSetRef {
	/** The caller, as the UI names it. */
	name: string;
	url: string;
}

export interface Dataset {
	name?: string;
	graph?: { url: string; reference?: string };
	samples: DatasetSample[];
}

const absolute = (url: string | undefined, base: string) => (url ? new URL(url, base).href : undefined);

/** Parse a manifest and make its URLs absolute. Throws with a readable message. */
export function parseDataset(text: string, manifestUrl: string): Dataset {
	let raw: unknown;
	try {
		raw = JSON.parse(text);
	} catch {
		throw new Error('The dataset manifest is not valid JSON.');
	}
	if (!raw || typeof raw !== 'object') throw new Error('The dataset manifest is not an object.');
	const o = raw as Record<string, unknown>;
	const graph = o.graph as Record<string, unknown> | undefined;
	const samples = Array.isArray(o.samples) ? o.samples : [];
	const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
	const callSets = (v: unknown): CallSetRef[] | undefined => {
		if (!Array.isArray(v)) return undefined;
		const out: CallSetRef[] = [];
		for (const c of v) {
			const url = absolute(str(typeof c === 'string' ? c : (c as Record<string, unknown>)?.url), manifestUrl);
			if (!url) continue;
			const name = (typeof c === 'object' && c && str((c as Record<string, unknown>).name)) || `call set ${out.length + 1}`;
			out.push({ name, url });
		}
		return out.length ? out : undefined;
	};
	return {
		name: str(o.name),
		graph:
			graph && str(graph.url)
				? { url: absolute(str(graph.url), manifestUrl)!, reference: str(graph.reference)?.toLowerCase() }
				: undefined,
		samples: samples
			.filter((s): s is Record<string, unknown> => !!s && typeof s === 'object' && !!str((s as Record<string, unknown>).name))
			.map((s) => ({
				name: str(s.name)!,
				coverage: absolute(str(s.coverage), manifestUrl),
				calls: callSets(s.calls)?.[0].url ?? absolute(str(s.calls), manifestUrl),
				callSets: callSets(s.calls),
				// Keep `{contig}` literal: URL parsing would percent-encode the braces.
				reads: str(s.reads)
					? decodeURI(absolute(str(s.reads), manifestUrl)!)
					: undefined,
				readsWide: str(s.readsWide) ? decodeURI(absolute(str(s.readsWide), manifestUrl)!) : undefined,
				readsContigs: Array.isArray(s.readsContigs) ? s.readsContigs.filter((c): c is string => typeof c === 'string') : undefined
			}))
	};
}

/** The sample a link asks for: by name, else the first. */
export function pickSample(dataset: Dataset, name?: string | null): DatasetSample | null {
	return dataset.samples.find((s) => s.name === name) ?? dataset.samples[0] ?? null;
}

/** A reads URL for one contig: `{contig}` filled in. Null when the template
 * names contigs and this is not one of them. */
export function readsUrlFor(template: string, contig: string, contigs?: string[]): string | null {
	if (!template.includes('{contig}')) return template;
	if (contigs && !contigs.includes(contig)) return null;
	return template.replaceAll('{contig}', contig);
}
