// The simplified graph with some of its nodes opened up again: each node given
// is replaced by the nodes of the unsimplified graph it stands for, with the
// small alleles that were folded away beside them, and joined to the rest of the
// simplified graph by the unsimplified graph's own links. The graph view uses it
// to draw the stretch the read pileup shows node for node, inside the simplified
// graph and connected to it ("Simplify off, here").
//
// Pure (no Svelte, no DOM) so it is unit-tested directly.

import type { Gfa, Link, Segment, Walk } from '../gfa';

export interface Expanded {
	gfa: Gfa;
	/** The unsimplified nodes now drawn as themselves. */
	raw: Set<string>;
}

/**
 * `want`: unsimplified nodes to draw as themselves. A drawn node that holds some
 * of them is cut there: the run of its nodes from the first wanted to the last
 * is opened, and what is left of it either side stays one drawn node each
 * (`<id>.a` before, `<id>.b` after).
 */
export function expandGfa(shown: Gfa, full: Gfa, want: ReadonlySet<string>, referenceSample?: string): Expanded {
	// Which drawn node holds each unsimplified node. One that no drawn node holds
	// was folded away with its bubble.
	const holder = new Map<string, string>();
	for (const seg of shown.segments.values()) {
		holder.set(seg.id, seg.id);
		for (const m of seg.members ?? []) holder.set(m, seg.id);
	}
	const raw = new Set<string>();
	/** The drawn nodes cut open, and where each node they held is now. */
	const open = new Set<string>();
	const partOf = new Map<string, string>();
	const parts: Segment[] = [];
	const wantedIn = new Map<string, Set<string>>();
	for (const id of want) {
		const h = holder.get(id);
		if (h == null || !full.segments.has(id)) continue;
		(wantedIn.get(h) ?? wantedIn.set(h, new Set()).get(h)!).add(id);
	}
	for (const [id, wanted] of wantedIn) {
		const seg = shown.segments.get(id)!;
		const members = seg.members ?? [seg.id];
		if (members.length < 2) continue; // already a node of its own
		const lens = members.map((m, k) => seg.memberLengths?.[k] ?? full.segments.get(m)?.length ?? 0);
		let i0 = members.findIndex((m) => wanted.has(m));
		let i1 = members.length - 1;
		while (i1 > i0 && !wanted.has(members[i1])) i1--;
		if (i0 < 0) continue;
		// A single node left over at an end is opened too: it is itself either way.
		if (i0 === 1) i0 = 0;
		if (i1 === members.length - 2) i1 = members.length - 1;
		open.add(id);
		for (let k = i0; k <= i1; k++) if (full.segments.has(members[k])) raw.add(members[k]);
		const part = (from: number, to: number, suffix: string) => {
			if (to <= from) return;
			let at = 0;
			for (let k = 0; k < from; k++) at += lens[k];
			let length = 0;
			for (let k = from; k < to; k++) length += lens[k];
			const p: Segment = {
				...seg,
				id: `${seg.id}.${suffix}`,
				seq: seg.seq ? seg.seq.slice(at, at + length) : '',
				length,
				members: members.slice(from, to),
				memberLengths: lens.slice(from, to)
			};
			parts.push(p);
			for (const m of p.members!) partOf.set(m, p.id);
		};
		part(0, i0, 'a');
		part(i1 + 1, members.length, 'b');
	}
	/** A node that stays inside a drawn node (one left whole, or a part of a cut one). */
	const closed = (id: string) => holder.has(id) && !raw.has(id);
	// The folded-away alleles that hang off those nodes come back with them.
	const next = new Map<string, string[]>();
	for (const l of full.links) {
		(next.get(l.from) ?? next.set(l.from, []).get(l.from)!).push(l.to);
		(next.get(l.to) ?? next.set(l.to, []).get(l.to)!).push(l.from);
	}
	// A run of folded-away nodes (one allele, or a nest of them) comes back when
	// every drawn node it touches is opened: a bubble that reaches into a node
	// left closed stays folded, as that node still stands for it.
	// A node of the reference that no drawn node holds is outside the drawn graph
	// (the unsimplified graph can reach further): never a folded allele.
	const onRef = new Set<string>();
	for (const w of full.walks) if (w.sample === referenceSample) for (const st of w.steps) onRef.add(st.id);
	const RUN_MAX = 400;
	const seen = new Set<string>();
	for (const start of [...raw]) {
		for (const first of next.get(start) ?? []) {
			if (seen.has(first) || holder.has(first) || onRef.has(first) || !full.segments.has(first)) continue;
			const run: string[] = [];
			let inside = true;
			const queue = [first];
			seen.add(first);
			while (queue.length) {
				const v = queue.pop()!;
				run.push(v);
				for (const n of next.get(v) ?? []) {
					if (holder.has(n)) {
						if (closed(n)) inside = false;
					} else if (onRef.has(n) || run.length > RUN_MAX) {
						inside = false;
					} else if (!seen.has(n) && full.segments.has(n)) {
						seen.add(n);
						queue.push(n);
					}
				}
			}
			if (inside) for (const v of run) raw.add(v);
		}
	}
	/** Where an unsimplified node is in the new graph: itself, the drawn node
	 * that holds it, or nowhere (folded away outside the opened stretch). */
	const place = (id: string): string | undefined => {
		if (raw.has(id)) return id;
		const h = holder.get(id);
		if (h == null) return undefined;
		return open.has(h) ? partOf.get(id) : h;
	};

	// Haplotypes through each opened node and across each of its links, counted
	// as the simplified graph's own tags count them: walks other than the reference's.
	const through = new Map<string, number>();
	const across = new Map<string, number>();
	const edgeKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);
	/** A node whose links are rebuilt: opened, or in a part of a cut node. */
	const touched = (id: string) => raw.has(id) || partOf.has(id);
	for (const w of full.walks) {
		if (w.sample === referenceSample || w.kind === 'synthetic') continue;
		const weight = Number(w.tags?.WT) || 1;
		const seenNode = new Set<string>();
		const seenEdge = new Set<string>();
		for (let i = 0; i < w.steps.length; i++) {
			const id = w.steps[i].id;
			if (raw.has(id) && !seenNode.has(id)) {
				seenNode.add(id);
				through.set(id, (through.get(id) ?? 0) + weight);
			}
			if (i > 0 && (touched(id) || touched(w.steps[i - 1].id))) {
				const k = edgeKey(w.steps[i - 1].id, id);
				if (!seenEdge.has(k)) {
					seenEdge.add(k);
					across.set(k, (across.get(k) ?? 0) + weight);
				}
			}
		}
	}

	const segments = new Map<string, Segment>();
	for (const seg of shown.segments.values()) if (!open.has(seg.id)) segments.set(seg.id, seg);
	for (const p of parts) segments.set(p.id, p);
	for (const id of raw) segments.set(id, { ...full.segments.get(id)!, coverage: through.get(id) ?? 0 });

	const links: Link[] = shown.links.filter((l) => !open.has(l.from) && !open.has(l.to));
	const have = new Set<string>();
	for (const l of full.links) {
		if (!touched(l.from) && !touched(l.to)) continue;
		const from = place(l.from);
		const to = place(l.to);
		if (from == null || to == null || from === to) continue;
		const k = `${from}${l.fromOrient}${to}${l.toOrient}`;
		if (have.has(k)) continue;
		have.add(k);
		links.push({ from, fromOrient: l.fromOrient, to, toOrient: l.toOrient, coverage: across.get(edgeKey(l.from, l.to)) ?? 0 });
	}

	// The reference walks, node for node through the opened stretch; the simplified
	// graph's other walks stay where they do not pass through it.
	const walks: Walk[] = [];
	for (const w of full.walks) {
		if (w.sample !== referenceSample) continue;
		// The unsimplified reference walk may begin before the drawn graph does, or
		// leave it and come back: each run of it inside the drawn graph is a walk
		// that starts at its own coordinate.
		let cursor = w.start ?? 0;
		let run: Walk | null = null;
		for (const st of w.steps) {
			const len = full.segments.get(st.id)?.length ?? 0;
			const at = place(st.id);
			if (at == null) run = null;
			else {
				if (!run) {
					run = { ...w, start: cursor, end: cursor, steps: [] };
					walks.push(run);
				}
				const last = run.steps[run.steps.length - 1];
				if (!(last && last.id === at && !raw.has(at))) run.steps.push(at === st.id ? st : { ...st, id: at });
				run.end = cursor + len;
			}
			cursor += len;
		}
	}
	const refDone = walks.length > 0;
	for (const w of shown.walks) {
		if (w.sample === referenceSample) {
			if (!refDone) walks.push(w);
		} else if (!w.steps.some((st) => open.has(st.id))) walks.push(w);
	}
	return { gfa: { ...shown, segments, links, walks }, raw };
}
