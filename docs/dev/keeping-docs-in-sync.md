# Keeping the AI-facing docs in sync

Moved out of the README on 2026-12-04 to keep the README short. Maintenance notes for people and AI agents working on the code; users should read the [documentation](https://graphoscope.omgenomics.com/documentation).

Agents learn the app from `static/llms.txt`, `/api`'s help and the README, not
from the UI. So a UI change that adds, renames or removes a setting, layout,
color mode, example or loading step is incomplete until it is reflected in
these places:

| What changed | Update |
| --- | --- |
| A view setting (new control, renamed option, new default) | `PARAMS` and the parser in `src/lib/urlState.ts`; seed it from `initialView` and report it in the `onParams` effect in `src/lib/graph/GraphLayoutView.svelte`, so a link sets it and the address bar follows it |
| A layout or color mode added, renamed or removed | `src/lib/graph/layoutModes.ts` / `colors.ts`, plus any alias in `parseLayoutMode` (`urlState.ts`) |
| A `/gfa` example | give it an `id` in `EXAMPLES` (`src/routes/gfa/+page.svelte`) |
| A `/gfaidx` index that can be opened by name | give it an `id` in `EXAMPLES` (`src/routes/gfaidx/+page.svelte`) |
| Any of the above | `static/llms.txt` (the parameter reference and its examples) |
| A new async step before the picture is final (a fetch, a second layout pass, an animation) | keep `done` after it: `onRenderState` in `GraphLayoutView.svelte`, `isSettled()` in `GraphCanvas.svelte`, and the `setAgentStatus` calls in `src/lib/LocusBrowser.svelte` (the page behind `/` and `/experimental`), `src/routes/gfa/+page.svelte` and `src/routes/gfaidx/+page.svelte` (`src/lib/agentStatus.ts` defines the states) |
| `/api` params or response shape | `API_PARAMS` and `help()` in `src/routes/api/+page.svelte`, `src/lib/apiReport.ts`, and the JSON example in [operations.md](operations.md#machine-readable-endpoint-api) |
| A new page | `initAgentStatus` in its `onMount`, a `pages` entry for its params in `urlState.ts`, a line in `llms.txt`'s page list, and a `<url>` in `static/sitemap.xml`; a documentation page goes under `src/routes/documentation/` with a line on the hub (`/documentation`) |
| A new kind of sample data (a file format, a track) | its loading status in `onRenderState`'s wait list, its counts in `setAgentSample` (`src/lib/LocusBrowser.svelte`), and `llms.txt`'s sample section (the parameter, the manifest key, what is drawn) |

`src/lib/urlState.test.ts` fails when `llms.txt` is missing a parameter, layout id,
color mode, `/gfa` example id or `/gfaidx` index id, and the "links for agents" tests in
`e2e/offline.spec.ts` check that a link reaches `done` with its settings applied.
Prose, defaults and examples aren't checked, so read the `llms.txt` lines you touch.
