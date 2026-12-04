# Operations: hosting, gene maps, the ready signal, /api, analytics

Moved out of the README on 2026-12-04 to keep the README short. Maintenance notes for people and AI agents working on the code; users should read the [documentation](https://graphoscope.omgenomics.com/documentation).

## Data hosting

The app reads the two `.gbz.db` files straight from the public
`human-pangenomics` AWS Open Data bucket, which serves them with CORS and HTTP
range support (see `DB_BASE` in `src/lib/graphs.ts`):

```
https://human-pangenomics.s3.amazonaws.com/pangenomes/freeze/release2/minigraph-cactus/v2.1/hprc-v2.1-mc-grch38/hprc-v2.1-mc-grch38.gbz.db
https://human-pangenomics.s3.amazonaws.com/pangenomes/freeze/release2/minigraph-cactus/v2.1/hprc-v2.1-mc-chm13/hprc-v2.1-mc-chm13.gbz.db
```

To serve a different graph, build its database from the `.gbz` with GBZ-base:

```sh
aws s3 cp --no-sign-request \
  s3://human-pangenomics/pangenomes/freeze/release2/minigraph-cactus/v2.1/hprc-v2.1-mc-grch38/hprc-v2.1-mc-grch38.gbz .
../gbz-base/target/release/gbz2db hprc-v2.1-mc-grch38.gbz   # → hprc-v2.1-mc-grch38.gbz.db
```

and host the `.gbz.db` on S3 / R2 / any static host. The bucket **must**:

- support HTTP range requests (S3/R2 do), and
- send CORS headers **exposing `Content-Range`**, e.g.
  `Access-Control-Allow-Origin: *` and
  `Access-Control-Expose-Headers: Content-Range, Accept-Ranges, Content-Length`.

## Gene-name lookup

The Locus field accepts a gene symbol (e.g. `HLA-A`) and resolves it to
coordinates. Lookups use compact per-assembly maps shipped as static assets
(`static/genes/genes-{grch38,chm13}.json`), loaded lazily. Regenerate them with:

```sh
node scripts/build-genes.mjs grch38 gencode.v46.basic.annotation.gtf.gz
node scripts/build-genes.mjs chm13  chm13v2.0_RefSeq_Liftoff_v5.2.gff3.gz
```

(GRCh38 from GENCODE; CHM13 from the T2T-CHM13v2.0 RefSeq Liftoff annotation.)

## Knowing when a page is ready

Don't wait a fixed time before a screenshot. The locus browser and `/gfa` set
`<html data-status>` through `loading` → `querying` → `layout` → `drawing` →
`done` (or `error`), mirror it at the end of the tab title, and expose
`window.graphoscope` (`status`, `error`, `warnings`, `query`, `complexity`,
`layoutMs`, `fetch`, `sample`, and a `ready` promise; `llms.txt` describes each). `done`
means the layout, gene track and marks are drawn, a sample's coverage, calls and reads are
in, and nothing is animating. Layouts are deterministic, so the same link at the same
`size` gives the same pixels.

```js
await page.goto(url);
await page.waitForSelector('html[data-status="done"], html[data-status="error"]');
```

## Machine-readable endpoint: `/api`

For agents and scripts, `/api` runs the same query and returns **graph-complexity
stats as JSON** instead of the visualizations. It takes the same params as the app
(`ref`, `locus`, and optional `context`; default `1000`) and echoes the effective
`context` back in the response:

```
https://graphoscope.omgenomics.com/api?ref=grch38&locus=SMN1
https://graphoscope.omgenomics.com/api?ref=chm13&locus=LPA
https://graphoscope.omgenomics.com/api?ref=grch38&locus=SMN1&context=50000
```

```jsonc
{
  "ok": true,
  "query": { "graph": "grch38", "referenceSample": "GRCh38",
             "input": "SMN1", "gene": "SMN1",
             "contig": "chr5", "start": 70925029, "end": 70953942, "span": 28913,
             "context": 1000 },
  "complexity": {
    "nodes": 151, "nodesBeforeSimplification": 1400,
    "links": 221, "linksBeforeSimplification": 1975,
    "walks": 391, "walkRecords": 391,
    "totalSequenceBp": 61269, "referencePathBp": 52960,
    "variantSites": 388, "snps": 408,
    "nodesRemoved": 427, "basesRemoved": 466, "unchopMerges": 822,
    "simplified": true
  },
  // elapsedMs varies with network latency and the browser's cache
  "fetch": { "requestCount": 12, "bytesFetched": 3735552,
             "dbSizeBytes": 10050412544, "elapsedMs": 1056 }
}
```

**How to consume it.** Graphoscope has no backend — it's a static site on GitHub
Pages, and the query engine (`query.wasm` + HTTP range requests) only runs in a
browser. So `/api` is **not** a plain HTTP endpoint you can `curl`; the JSON is
produced client-side. A caller needs a JS-capable / headless browser (Puppeteer,
Playwright, or an agent's browser tool):

1. Navigate to `/api?ref=…&locus=…`.
2. Wait until `<main>`'s `data-status` attribute is `done` (or `error`) — it
   starts at `loading` while the wasm query runs.
3. Read the JSON from `#result`'s text, or from `window.graphoscopeResult`.

An error returns `{ "ok": false, "error": "…", "query": { … } }` with the same
`data-status="error"` signal. The response shape is defined in
`src/lib/apiReport.ts`.

## Analytics

Google Analytics (GA4) lives in `src/lib/analytics.ts`. It records coarse product 
usage — which widgets are used and which genomic
coordinates are queried (e.g. `chr6:31972046-32055647`) — and nothing else. That
coordinate is data about the pangenome graph, not about the visitor: no personal
data (name, email, IP-derived location, etc.) is attached to it. It also runs
**cookieless** (GA4 Consent Mode defaults to denied + `client_storage: 'none'`),
so it never writes a cookie or other device storage — see the comments in
`analytics.ts` for the specific flags and the consent-banner reasoning.
