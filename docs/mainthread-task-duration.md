# Main-thread task duration increases in October 2026

The first affected available server packages are **0.124.19** and **0.125.10**.
Both steps coincide with moving more worker creation into the page's early
startup path. Changing only the HTML `preloadWorkers` configuration in the same
published packages reduces the measured task duration. This is evidence for the
preload contribution, rather than evidence of slower application JavaScript.

No runtime fix or recovery release is claimed. A December 2026 editor-ready
comparison on 0.129.3 shows that the nine-worker policy opens a file
in a highlighted editor about 60–70 ms sooner than the smaller lists. Its additional
total renderer CPU is small. The higher chart value therefore reflects worker startup
moved into the measurement window, not slower startup. The preload policy is
intentionally kept; see [Editor-ready comparison](#editor-ready-comparison-december-2026).
The main-thread cost itself is Chromium's per-worker bootstrap on the creating
thread; see [Where the main-thread time goes](#where-the-main-thread-time-goes-december-2026).
The task-duration chart marks both steps.

## Release boundaries

The [published raw results](https://lvce-editor.github.io/lvce-startup-benchmark/)
snapshot retrieved on October 27, 2026 shows these adjacent available packages
(ten successful measured samples each):

| Before | Mean task duration | After | Mean task duration |
| --- | ---: | --- | ---: |
| [0.124.17](https://lvce-editor.github.io/lvce-startup-benchmark/raw/0.124.17.json) | 40.33 ms | [0.124.19](https://lvce-editor.github.io/lvce-startup-benchmark/raw/0.124.19.json) | 55.96 ms |
| [0.125.9](https://lvce-editor.github.io/lvce-startup-benchmark/raw/0.125.9.json) | 59.14 ms | [0.125.10](https://lvce-editor.github.io/lvce-startup-benchmark/raw/0.125.10.json) | 97.46 ms |

Version 0.124.18 is absent from the report and unavailable in the npm registry
(`ETARGET` on October 27, 2026). Its source tag predates the preload configuration
change in 0.124.19. Axis labels such as 0.125.3 are not regression boundaries.

[lvce-editor#16173](https://github.com/lvce-editor/lvce-editor/pull/16173),
commit `1a16184f9ba3`, shipped configurable early worker creation in 0.124.19,
using renderer-process 30.76.0 and
[renderer-process#955](https://github.com/lvce-editor/renderer-process/pull/955).
The page starts extension-management and file-system workers early, in addition
to the existing renderer, editor and syntax workers.

[lvce-editor#16189](https://github.com/lvce-editor/lvce-editor/pull/16189),
commit `e1c3d41a8168`, expands the configured preload list from five to nine workers
in 0.125.10: activity bar, main area, status bar and icon theme are added.
[renderer-process#959](https://github.com/lvce-editor/renderer-process/pull/959)
provides their early creation path. Other commits shipped in these intervals;
the configuration-only experiment below separates the preload contribution.

## Reproduction without profiling

Linux, Node 24.15.0, Playwright 1.61.0 / Chromium 149.0.7827.55 (build 1228),
workspace `/tmp`, fresh browser/context per sample, sequential versions,
ten measured samples after two warmups:

```sh
npm ci
npx playwright install chromium
npm run benchmark -- --versions 0.124.17,0.124.19,0.125.9,0.125.10 \
  --iterations 10 --warmups 2 --workspace /tmp --output results/task-comparison
```

| Server | Task mean | Task median | Script mean | Load mean |
| --- | ---: | ---: | ---: | ---: |
| 0.124.17 | 42.75 ms | 42.15 ms | 4.70 ms | 92.17 ms |
| 0.124.19 | 54.22 ms | 55.23 ms | 5.73 ms | 94.47 ms |
| 0.125.9 | 55.62 ms | 54.93 ms | 5.03 ms | 97.09 ms |
| 0.125.10 | 66.23 ms | 69.28 ms | 5.11 ms | 94.93 ms |

All 40 measured samples succeeded. Both task-duration steps reproduce, but the
later step is smaller than in the profiled published report. The difference
between `TaskDuration` and `ScriptDuration` must not be described as extra
JavaScript execution. Absolute timings depend on machine load and profiling.

## Controlled preload reduction

In a separate diagnostic harness, intercept only the document request using
Playwright `route.fetch` / `route.fulfill`. The control fulfils the unchanged
response. The variant changes only the JSON `preloadWorkers` array to
`["rendererWorker", "editorWorker", "syntaxHighlightingWorker"]`. Worker URLs,
bundles, render-blocking attributes and all other configuration stay unchanged.
The installed packages are never patched on disk. Use the same normal measurement
sequence, browser and workspace for all variants, without profiling, with twelve
measured samples after two warmups:

| Server | Control mean / median | Original three preloads mean / median |
| --- | ---: | ---: |
| 0.124.19 | 42.94 / 42.76 ms | 38.95 / 36.95 ms |
| 0.125.10 | 58.04 / 58.22 ms | 39.63 / 40.66 ms |

All 48 measured samples succeeded. Keeping the earlier five-worker list on
0.125.10 gives a 43.20 ms median (twelve successful measured samples). This
isolates an additional contribution from the four application worker preloads.
Request interception changes timing, so compare each intervention against its
intercepted control, not against the unmodified run's absolute numbers.
The first step's controlled reduction is smaller than its adjacent-version
increase; these measurements do not establish that preloading explains every
millisecond of that increase.

## Measurement window and traces

`measureStartup` stops the optional trace immediately after `load`. It then reads
navigation timing, DOM nodes, resource sizes, DOM counters and heap usage, awaits
paint timing collection, and finally samples `Performance.getMetrics`.
Consequently `TaskDuration` includes page work during these probes, after the
trace has ended. The asynchronous paint probe yields through an animation frame
and a timer. Worker initialization and page messages can progress in this window.

Separate profiling runs show module evaluation and browser loading/initialization
work, but a load-bounded trace cannot account for the entire later task-duration
sample. Three profiled samples per version gave task means 49.68, 53.63, 60.11 and
82.40 ms respectively; the last mean has only two successes because the historical
server exited before the third navigation (`ERR_CONNECTION_REFUSED`). It is not
used as the primary distribution. Profiling also changes the amount of worker
loading completed before resource and performance sampling; traced and untraced
results must remain separate.

## Historical package limitation

A longer profiled diagnostic run reproduced the server exit and captured its
stderr: `MODULE_NOT_FOUND` for
`node_modules/shared-process/src/sharedProcessMain.js`. The installed server
resolves a sibling `../../shared-process` path, while npm installs the dependency
as `@lvce-editor/shared-process`. The log ends with
`[server] shared process disconnected`. A 500 ms teardown grace after all metrics
does not prevent it. This is a packaging limitation encountered when startup
progresses far enough to request the shared process, not evidence that the
preload experiment breaks worker initialization. A successful navigation sample
therefore does not establish editor usability for these historical packages.

To finish the profiling comparison despite that exit, a separate diagnostic
starts a fresh server before **every** sample for both policies. It uses the same
metric collection, profiling enabled, ten measured samples after two warmups,
and a 500 ms teardown grace **after** all metrics have been read:

| Server | Preload policy | Task mean / median | Task range | Page workers at sample |
| --- | --- | ---: | ---: | ---: |
| 0.124.19 | Control | 51.28 / 52.76 ms | 41.02–61.74 ms | 5 |
| 0.124.19 | Original three | 55.42 / 47.07 ms | 36.62–138.31 ms | 3 |
| 0.125.10 | Control | 80.39 / 76.94 ms | 57.14–114.84 ms | 9 |
| 0.125.10 | Original three | 61.65 / 48.50 ms | 34.38–135.55 ms | 3 |

All 40 measured navigation samples succeeded. The larger step's reduction repeats
under profiling. The smaller first-step effect is noisy: its median decreases,
but its mean increases because of a slow sample. These results support a preload
contribution, particularly to the later increase, without establishing a complete
explanation or a stable production performance win. They use a different server
lifecycle from the published run and must remain a separate comparison.

## Editor-ready comparison (December 2026)

The published plateau did not change after 0.125.10: the latest release, 0.129.3,
has a 86.38 ms mean. This comparison answers the remaining question: does the
nine-worker list reach a usable editor sooner, or does it only add work?

### Setup

Linux, Node 27.0.0-alpha, Playwright 1.61.0 / Chromium 149.0.7827.55, headless,
fresh browser and context per sample, no profiling. One `@lvce-editor/server@0.129.3`
process, installed under its real package name (see [Shared process in benchmark
installs](#shared-process-in-benchmark-installs)), serves a workspace containing
one five-line `sample.ts`. As above, every sample intercepts the document with
`route.fetch` / `route.fulfill`. The control fulfils the unchanged response, and
the variants change only the JSON `preloadWorkers` array:

- **9 (control):** the current list
- **5:** the 0.125.9 list (`rendererWorker`, `editorWorker`,
  `syntaxHighlightingWorker`, `extensionManagementWorker`, `fileSystemWorker`)
- **3:** `rendererWorker`, `editorWorker`, `syntaxHighlightingWorker`

Each round measures every policy in two modes, in a new random order: 15 measured
rounds after 2 warmups, 90 samples, no failures and no page errors.

- **Benchmark window:** navigate to `/` until `load`, then repeat this repository's
  probe sequence (navigation timing, DOM count, resources, DOM counters, heap,
  paint/animation-frame probe). Then read `Performance.getMetrics` and the
  renderer-process CPU time from `SystemInfo.getProcessInfo`. Renderer CPU covers
  the page and all its workers.
- **Editor ready:** navigate to `/?openUri=file:///…/sample.ts`. A mutation
  observer records when the workbench, explorer item, status bar item and
  syntax-highlighted file text first appear. At that milestone, read task duration
  and renderer CPU, then again after 3 s of idle settling.

### Results

Medians across 15 rounds:

| Measure | 9 workers | 5 workers | 3 workers |
| --- | ---: | ---: | ---: |
| Benchmark-window task duration | 60.1 ms | 46.2 ms | 38.7 ms |
| Benchmark-window renderer CPU | 200 ms | 150 ms | 120 ms |
| Load event end | 96.8 ms | 97.9 ms | 96.2 ms |
| Workbench visible | 543 ms | 628 ms | 653 ms |
| Highlighted file visible (editor ready) | 795 ms | 880 ms | 910 ms |
| Task duration at editor ready | 214.6 ms | 196.2 ms | 200.4 ms |
| Renderer CPU at editor ready | 1,160 ms | 1,140 ms | 1,150 ms |
| Task duration after settling | 221.8 ms | 205.5 ms | 208.8 ms |
| Renderer CPU after settling | 1,200 ms | 1,170 ms | 1,190 ms |

Paired per-round differences, 9 workers minus the smaller list (median, bootstrap
95% interval; negative means the 9-worker list is lower or faster):

| Measure | 9 − 5 | 9 − 3 |
| --- | ---: | ---: |
| Benchmark-window task duration | +12.8 ms (9.0 to 28.8) | +21.3 ms (8.0 to 36.6) |
| Highlighted file visible | −69.8 ms (−86.7 to −45.1) | −61.6 ms (−158.7 to −35.6) |
| Task duration after settling | +15.7 ms (9.9 to 35.5) | +22.5 ms (8.8 to 38.9) |
| Renderer CPU after settling | +10 ms (−10 to 70) | +20 ms (0 to 70) |

The nine-worker list reached the highlighted editor first in 14 of 15 rounds
against each smaller list. Renderer CPU time has 10 ms granularity.

### Interpretation

- The chart step reproduces on a working editor. The nine-worker list adds about
  13–21 ms of main-thread task time to the benchmark window.
- The same list reaches the workbench about 70–90 ms sooner, and an open,
  highlighted file about 60–70 ms sooner. Without preloads, the renderer worker
  creates these workers later in startup.
- By editor-ready and after settling, total main-thread task time rises by only
  about 16–23 ms, and renderer CPU by 10–20 ms, with intervals reaching zero.
  `TaskDuration` measures wall-clock task time. Starting nine workers in parallel
  lengthens concurrent main-thread tasks without adding much CPU.
- Trimming or deferring the preloads would lower this chart while making the
  editor usable later. It is therefore not applied as a fix.

## Where the main-thread time goes (December 2026)

The published data on December 17, 2026 still shows the step at 0.125.10:
0.125.9 has a 38.93 ms mean (fastest 30.42 ms), 0.125.10 has 72.25 ms
(fastest 43.48 ms), and later releases stay between about 58 and 89 ms.
The chart's `0.125.7` axis label is only a tick.

### Setup

Linux, 8 cores, Playwright 1.61.0 / Chromium 149.0.7827.55, headless, fresh
browser per sample, no profiling of the published kind. One
`@lvce-editor/server@0.129.21` process, installed under its real package name,
serves a small workspace. As above, every sample intercepts the document and
changes only `preloadWorkers` (9, 5 or 3 workers). A Chromium trace covers
navigation through the `Performance.getMetrics` call. The page probes repeat
`measureStartup` exactly. Twelve measured rounds follow two warmups, in random
order.

### Results

Medians:

| Measure | 9 workers | 5 workers | 3 workers |
| --- | ---: | ---: | ---: |
| `TaskDuration` (benchmark metric) | 63.9 ms | 51.7 ms | 44.4 ms |
| Main-thread task wall time in trace | 72.2 ms | 59.0 ms | 50.6 ms |
| Main-thread task CPU time in trace | 63.4 ms | 54.7 ms | 48.8 ms |

Main-thread CPU rises with the list, so this is not only contention from worker
threads. Self time per trace event (four traces each, 9 versus 3 workers) differs
almost only in `Receive mojo message` for `blink.mojom.DedicatedWorkerHostFactoryClient`:
14.6 ms for nine messages versus 3.2 ms for three. Chromium sends these to the
thread that created a worker while it bootstraps that worker. Each early worker
costs about 1.1–1.6 ms of main-thread time. Application JavaScript, style and
parsing self times are about equal.

With only `requestAnimationFrame` and a timer before `Performance.getMetrics`,
the three lists give equal medians (38.7, 38.0 and 38.7 ms), because fewer
workers have started at that earlier sample. The metric depends on how far
startup has progressed when it is read.

### Same workers later

After the probes, wait 4 s and read the metrics again (ten measured rounds):

| Measure after settling | 9 workers | 5 workers | 3 workers |
| --- | ---: | ---: | ---: |
| Workers created | 16 | 16 | 16 |
| Host-factory messages on the main thread | 32 | 32 | 32 |
| Host-factory message time | 25.2 ms | 16.0 ms | 15.8 ms |
| `TaskDuration` | 187.4 ms | 165.3 ms | 166.6 ms |

Every list ends up creating the same workers on the main thread. Renderer Worker
asks Renderer Process to create workers that were not preloaded
(`ModuleWorkerAndWorkaroundForChromeDevtoolsBug`). Preloading moves that fixed cost
into the benchmark window. Creating nine workers in one burst also makes each
bootstrap slower, adding about 10 ms in total. That is the price of the editor
being ready about 65 ms sooner.

### Creating workers from a worker

A minimal page that creates nine module workers from the main thread spends
11–26 ms in these messages on `CrRendererMain`. If it creates one worker, which
then creates the other eight, the main thread spends about 1 ms. The same cost,
about 15 ms, moves to the parent worker's thread.

This would remove the cost from the main thread, but it is not applied. It would
undo the deliberate main-thread creation (the Chrome DevTools workaround), and
it would put about 12 ms of bootstrap work on Renderer Worker's startup path,
which is the critical path to editor ready. The main thread is mostly waiting
at that point. Changing this needs an editor-ready comparison and a decision on
the DevTools workaround.

## Shared process in benchmark installs

The benchmark installs each server as an npm alias such as
`lvce-server-0-129-3-04cba619`. The server starts its shared process from
`new URL('../../shared-process/src/sharedProcessMain.js', import.meta.url)`, which
resolves to `node_modules/shared-process/…` in that layout, while npm installs
`@lvce-editor/shared-process`. With 0.129.3 this fails with `MODULE_NOT_FOUND`,
the page logs `IpcError: Websocket connection was immediately closed`, and the
body stays an empty `.App`. This is the same failure noted above for historical
packages; it also affects current releases.

The published startup metrics are therefore sampled from a page whose workbench
never renders. Preloaded workers start before the WebSocket connection, so the
preload step is still visible, and the working-editor comparison above
reproduces it. The server also ignores the positional workspace argument: it
uses `FOLDER` or the current directory, which the benchmark sets to the package
directory.

Installing under the real package name, or adding a
`node_modules/shared-process` link, would make the benchmark measure a working
editor. That changes every published metric for every version, so it is a
separate measurement-method decision and is not part of this investigation.
