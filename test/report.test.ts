import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { writeReport } from '../src/report.ts'
import type { VersionSummary } from '../src/types.ts'

const stats = (mean: number) => ({
  mean,
  min: mean - 1,
  max: mean + 1,
  p95: mean + 0.5,
})

test('writeReport creates a static pages report from benchmark summaries', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'lvce-startup-report-'))
  const input = join(dir, 'results')
  const output = join(dir, 'pages')
  try {
    const summaries: readonly VersionSummary[] = [
      {
        version: 'baseline',
        iterations: 3,
        failures: 0,
        serverStartupTimeMs: stats(5),
        loadTimeMs: stats(20),
        domContentLoadedTimeMs: stats(18),
        responseEndTimeMs: stats(5),
        wallTimeMs: stats(25),
        firstPaintMs: stats(10),
        firstContentfulPaintMs: stats(12),
        largestContentfulPaintMs: stats(15),
        domNodes: stats(4),
        heapUsed: stats(500),
        heapTotal: stats(1500),
        gpuProcessMemoryBytes: stats(40 * 1024 * 1024),
        transferSize: stats(300),
        encodedBodySize: stats(250),
        decodedBodySize: stats(500),
        resources: stats(1),
        scriptDurationMs: stats(2),
        taskDurationMs: stats(5),
        layoutDurationMs: stats(1),
        recalcStyleDurationMs: stats(1),
        documents: stats(1),
        eventListeners: stats(0),
        serverOpenFileDescriptors: stats(8),
      },
      {
        version: 'latest',
        iterations: 3,
        failures: 0,
        serverStartupTimeMs: stats(45),
        loadTimeMs: stats(120),
        domContentLoadedTimeMs: stats(110),
        responseEndTimeMs: stats(80),
        wallTimeMs: stats(140),
        firstPaintMs: stats(90),
        firstContentfulPaintMs: stats(95),
        largestContentfulPaintMs: stats(100),
        domNodes: stats(42),
        heapUsed: stats(1000),
        heapTotal: stats(2000),
        gpuProcessMemoryBytes: stats(80 * 1024 * 1024),
        transferSize: stats(3000),
        encodedBodySize: stats(2500),
        decodedBodySize: stats(5000),
        resources: stats(8),
        scriptDurationMs: stats(12),
        taskDurationMs: stats(30),
        layoutDurationMs: stats(2),
        recalcStyleDurationMs: stats(3),
        documents: stats(1),
        eventListeners: stats(7),
        serverOpenFileDescriptors: stats(12),
      },
    ]
    const latestSummary = summaries.find((summary) => summary.version === 'latest')
    assert.ok(latestSummary)
    const reportSummaries: readonly VersionSummary[] = [
      ...summaries,
      {
        ...latestSummary,
        version: '0.99.9',
      },
      {
        ...latestSummary,
        version: '0.100.24',
      },
    ]
    await mkdir(input, { recursive: true })
    await writeFile(join(input, 'summary.json'), `${JSON.stringify(reportSummaries, null, 2)}\n`)
    await writeFile(join(input, 'summary.md'), '# Summary\n')
    await writeReport({ input, output, title: 'Benchmark Report' })
    const html = await readFile(join(output, 'index.html'), 'utf8')
    assert.match(html, /Benchmark Report/)
    assert.match(html, /latest/)
    assert.match(html, /average \/ fastest \/ slowest \/ p95/)
    assert.match(html, /Server startup ms/)
    assert.match(html, /First paint ms/)
    assert.match(html, /Server FDs/)
    assert.match(html, /GPU process memory/)
    assert.match(html, /80 MiB/)
    assert.match(html, /Transfer size/)
    const serverStartupChart = await readFile(join(output, 'server-startup-time.svg'), 'utf8')
    const loadTimeChart = await readFile(join(output, 'load-time.svg'), 'utf8')
    const heapUsedChart = await readFile(join(output, 'heap-used.svg'), 'utf8')
    assert.match(serverStartupChart, /Server startup/)
    assert.doesNotMatch(serverStartupChart, /<g class="chart-marker">/)
    assert.doesNotMatch(heapUsedChart, /Session replay player/)
    assert.match(loadTimeChart, /Load event/)
    assert.match(loadTimeChart, /Fastest/)
    assert.match(loadTimeChart, /Baseline/)
    assert.match(loadTimeChart, /class="baseline-line"/)
    assert.match(loadTimeChart, /0\.99\.9: Cross-Origin-Opener-Policy accidentally disabled/)
    assert.match(loadTimeChart, /0\.100\.24: Cross-Origin-Opener-Policy enabled again/)
    assert.match(loadTimeChart, /<g class="chart-marker">/)
    assert.match(await readFile(join(output, 'first-contentful-paint.svg'), 'utf8'), /First contentful paint/)
    assert.match(await readFile(join(output, 'largest-contentful-paint.svg'), 'utf8'), /Largest contentful paint/)
    assert.match(await readFile(join(output, 'gpu-process-memory.svg'), 'utf8'), /GPU process memory/)
    assert.match(await readFile(join(output, 'server-open-file-descriptors.svg'), 'utf8'), /Server open file descriptors/)
    assert.match(await readFile(join(output, 'transfer-size.svg'), 'utf8'), /Total transfer size/)
    assert.equal(await readFile(join(output, 'summary.json'), 'utf8'), `${JSON.stringify(reportSummaries, null, 2)}\n`)

    const sessionReplaySummaries: readonly VersionSummary[] = [
      { ...latestSummary, version: '0.113.25' },
      { ...latestSummary, version: '0.114.6' },
    ]
    await writeFile(join(input, 'summary.json'), `${JSON.stringify(sessionReplaySummaries, null, 2)}\n`)
    await writeReport({ input, output, title: 'Benchmark Report' })
    const heapUsedWithMarkers = await readFile(join(output, 'heap-used.svg'), 'utf8')
    assert.match(heapUsedWithMarkers, /0\.113\.25: Session replay player accidentally loaded at startup/)
    assert.match(heapUsedWithMarkers, /0\.114\.6: Session replay player now loads on demand/)
    assert.doesNotMatch(heapUsedWithMarkers, /awaiting release/)
    const introductionMarker = /<g class="chart-marker">\s*<title>0\.113\.25:[\s\S]*?<line class="marker-line" x1="([\d.]+)"/.exec(heapUsedWithMarkers)
    const fixedMarker = /<g class="chart-marker">\s*<title>0\.114\.6:[\s\S]*?<line class="marker-line" x1="([\d.]+)"/.exec(heapUsedWithMarkers)
    assert.ok(introductionMarker?.[1])
    assert.ok(fixedMarker?.[1])
    assert.ok(Number(introductionMarker[1]) < Number(fixedMarker[1]))
    assert.match(heapUsedWithMarkers, /<desc id="desc">[^<]*Markers: 0\.113\.25: Session replay player accidentally loaded at startup; 0\.114\.6: Session replay player now loads on demand\./)
    assert.doesNotMatch(await readFile(join(output, 'server-startup-time.svg'), 'utf8'), /Session replay player/)

    await writeFile(join(input, 'summary.json'), `${JSON.stringify([sessionReplaySummaries[0]], null, 2)}\n`)
    await writeReport({ input, output, title: 'Benchmark Report' })
    const heapUsedWithIntroductionOnly = await readFile(join(output, 'heap-used.svg'), 'utf8')
    assert.match(heapUsedWithIntroductionOnly, /0\.113\.25: Session replay player accidentally loaded at startup/)
    assert.doesNotMatch(heapUsedWithIntroductionOnly, /0\.114\.6: Session replay player now loads on demand/)

    const startupSummaries: readonly VersionSummary[] = [
      ...sessionReplaySummaries,
      ...['0.119.23', '0.119.24', '0.121.3', '0.121.4'].map((version) => ({ ...latestSummary, version })),
    ]
    await writeFile(join(input, 'summary.json'), `${JSON.stringify(startupSummaries, null, 2)}\n`)
    await writeReport({ input, output, title: 'Benchmark Report' })
    const heapWithRuntimeConfig = await readFile(join(output, 'heap-used.svg'), 'utf8')
    const paintWithBlockingModule = await readFile(join(output, 'first-paint.svg'), 'utf8')
    const heapExplanation = '0.119.24: Runtime worker configuration moved into HTML and parsed at startup'
    const paintExplanation = '0.121.4: Renderer module blocks first paint to prevent startup background flash'
    for (const [chart, explanation] of [[heapWithRuntimeConfig, heapExplanation], [paintWithBlockingModule, paintExplanation]] as const) {
      assert.ok(chart.includes(`<title>${explanation}</title>`))
      assert.ok(/<desc id="desc">[^<]*<\/desc>/.exec(chart)?.[0].includes(explanation))
    }
    assert.match(heapWithRuntimeConfig, /0\.113\.25: Session replay player accidentally loaded at startup/)
    assert.match(heapWithRuntimeConfig, /0\.114\.6: Session replay player now loads on demand/)
    assert.ok(!heapWithRuntimeConfig.includes(paintExplanation))
    assert.ok(!paintWithBlockingModule.includes(heapExplanation))
    assert.doesNotMatch(await readFile(join(output, 'server-startup-time.svg'), 'utf8'), /Runtime worker configuration|Renderer module blocks/)

    const preloadSummaries: readonly VersionSummary[] = [
      ...startupSummaries,
      ...['0.124.17', '0.124.19', '0.125.9', '0.125.10'].map((version) => ({ ...latestSummary, version })),
    ]
    await writeFile(join(input, 'summary.json'), `${JSON.stringify(preloadSummaries, null, 2)}\n`)
    await writeReport({ input, output, title: 'Benchmark Report' })
    const taskWithPreloads = await readFile(join(output, 'task-duration.svg'), 'utf8')
    const fiveWorkersExplanation = '0.124.19: Page starts five workers early (worker bootstrap moves into the window)'
    const nineWorkersExplanation = '0.125.10: Nine early workers: editor ready ~65 ms sooner, more task time sampled'
    for (const explanation of [fiveWorkersExplanation, nineWorkersExplanation]) {
      assert.ok(taskWithPreloads.includes(`<title>${explanation}</title>`))
      assert.ok(/<desc id="desc">[^<]*<\/desc>/.exec(taskWithPreloads)?.[0].includes(explanation))
    }
    const scriptDuration = await readFile(join(output, 'script-duration.svg'), 'utf8')
    assert.ok(!scriptDuration.includes('early workers') && !scriptDuration.includes('workers early'))

    await writeFile(join(input, 'summary.json'), `${JSON.stringify(startupSummaries.filter(({ version }) => version !== '0.119.24' && version !== '0.121.4'), null, 2)}\n`)
    await writeReport({ input, output, title: 'Benchmark Report' })
    assert.doesNotMatch(await readFile(join(output, 'heap-used.svg'), 'utf8'), /Runtime worker configuration/)
    assert.doesNotMatch(await readFile(join(output, 'first-paint.svg'), 'utf8'), /Renderer module blocks/)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
