# Graphoscope

## AI agents use this app through links

Every view setting can be set by a URL parameter, pages report `html[data-status="done"]`
when ready to screenshot, and `static/llms.txt` is the reference agents read. When you
change the UI (add, rename or remove a setting, layout, colour mode or `/gfa` example,
or add a loading step before the picture is final), update the URL parameters,
`static/llms.txt`, the README and the ready signal in the same change. The full list of
places is in `docs/dev/keeping-docs-in-sync.md`.

Run `npx vitest run src/lib/urlState.test.ts` after such a change: it fails when
`llms.txt` misses a parameter, layout, colour mode or example id.

## HPRC graphs are DAGs with inversions (often got wrong)

The HPRC v2.1 Minigraph-Cactus graphs are acyclic by design: no walk revisits a node and
the links hold no cycle (checked 2026-11-28 on C4A, SMN1, LPA, a dense chr20 VNTR and
200 kb of chr20). Do not claim they have cycles, and do not add cycle handling as a fix
for them. They do have inversions, and plenty: links that join opposite strands (4,367 of
23,684 in a dense chr20 region) and walks stored on the reverse strand, which cross a
window right to left and leave it on the left (the cause of the squeezed-pileup bug in
`msa.ts`). Orientation bugs are the real risk. Other GFAs (PGGB, users' own) can be
cyclic, so general code should still not assume a DAG. See `static/llms.txt`, "Graph structure".

## Where the maintenance notes are

The README is the short tour for users; keep it short. Internals live in `docs/dev/`:
`architecture.md` (the query, the views, simplification, reads and calls),
`sample-data.md` (building and hosting sample files), `operations.md` (hosting, gene
maps, the ready signal, `/api`, analytics) and `keeping-docs-in-sync.md`. Put new
internals there, not in the README. The README's screenshots are in `docs/images/`;
after retaking one, look at it before committing (a Vite error overlay was once
committed as `c4-simplify-on.png`).
