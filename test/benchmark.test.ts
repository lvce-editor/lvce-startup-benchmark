import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { addServerExitDetails, runBenchmark } from '../src/benchmark.ts'
import { baselineVersion } from '../src/baseline.ts'
import type { BenchmarkOptions, IterationResult, PreparedServer, RunningServer } from '../src/types.ts'

const getOptions = (output: string): BenchmarkOptions => ({
  versions: ['mock-version'],
  recentVersions: null,
  iterations: 1,
  warmups: 1,
  timeout: 1000,
  portBase: 3500,
  workspace: process.cwd(),
  urlPath: '/',
  output,
  profile: false,
  headed: false,
  browser: 'chromium',
  baseline: false,
})

const getSuccessfulResult = (
  version: string,
  iteration: number,
  warmup: boolean,
  url: string,
  loadEventEnd = 120,
): IterationResult => ({
  version,
  iteration,
  warmup,
  success: true,
  url,
  wallTimeMs: loadEventEnd + 3,
  navigation: {
    startTime: 0,
    domInteractive: 10,
    domContentLoadedEventEnd: 20,
    loadEventEnd,
    responseEnd: 5,
    duration: loadEventEnd,
    transferSize: 1,
    encodedBodySize: 1,
    decodedBodySize: 1,
  },
  domNodeCount: 42,
  domCounters: {
    documents: 1,
    nodes: 42,
    jsEventListeners: 7,
  },
  heapUsage: {
    usedSize: 1000,
    totalSize: 2000,
  },
  loadedResourceSizes: {
    resources: 3,
    transferSize: 600,
    encodedBodySize: 500,
    decodedBodySize: 900,
  },
  performanceMetrics: [
    { name: 'ScriptDuration', value: 0.012 },
    { name: 'TaskDuration', value: 0.034 },
  ],
  paintTimings: {
    firstPaintMs: 30,
    firstContentfulPaintMs: 40,
    largestContentfulPaintMs: 50,
  },
  gpuProcessMemoryBytes: 80 * 1024 * 1024,
  serverOpenFileDescriptors: null,
})

test('runBenchmark writes raw and summary files with mocked server lifecycle', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'lvce-startup-benchmark-'))
  try {
    const prepared: PreparedServer = {
      version: 'mock-version',
      safeVersion: 'mock-version',
      packageDir: dir,
      binaryPath: 'server',
    }
    const running: RunningServer = {
      port: 3555,
      url: 'http://localhost:3555/',
      process: { pid: process.pid } as RunningServer['process'],
      startupTimeMs: 45,
      stop: async () => undefined,
    }
    const measureStartup = async (version: string, _safeVersion: string, iteration: number, warmup: boolean, url: string): Promise<IterationResult> =>
      getSuccessfulResult(version, iteration, warmup, url)
    const result = await runBenchmark(getOptions(dir), {
      prepareServers: async () => new Map([[prepared.version, prepared]]),
      startServer: async () => running,
      measureStartup,
    })
    assert.equal(result.summaries[0]?.loadTimeMs.mean, 120)
    assert.equal(result.summaries[0]?.serverStartupTimeMs.mean, 45)
    assert.equal(result.summaries[0]?.firstPaintMs.mean, 30)
    assert.equal(result.summaries[0]?.firstContentfulPaintMs.mean, 40)
    assert.equal(result.summaries[0]?.largestContentfulPaintMs.mean, 50)
    assert.equal(result.summaries[0]?.transferSize.mean, 600)
    assert.equal(result.summaries[0]?.scriptDurationMs.mean, 12)
    assert.equal(result.summaries[0]?.gpuProcessMemoryBytes.mean, 80 * 1024 * 1024)
    const raw = JSON.parse(await readFile(join(dir, 'raw', 'mock-version.json'), 'utf8')) as {
      readonly serverStartupTimesMs: readonly number[]
      readonly results: readonly unknown[]
    }
    assert.deepEqual(raw.serverStartupTimesMs, [45])
    assert.equal(raw.results.length, 2)
    assert.equal(typeof (raw.results[1] as { readonly serverOpenFileDescriptors: unknown }).serverOpenFileDescriptors, 'number')
    const summary = await readFile(join(dir, 'summary.md'), 'utf8')
    assert.match(summary, /mock-version/)
    assert.match(summary, /Server Startup ms/)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('runBenchmark prepends baseline and prepares only app versions', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'lvce-startup-benchmark-'))
  try {
    const appPrepared: PreparedServer = {
      version: 'mock-version',
      safeVersion: 'mock-version',
      packageDir: dir,
      binaryPath: 'server',
    }
    const preparedInputs: string[][] = []
    const startedVersions: string[] = []
    const measuredVersions: string[] = []
    const result = await runBenchmark(
      {
        ...getOptions(dir),
        baseline: true,
      },
      {
        prepareServers: async (versions) => {
          preparedInputs.push([...versions])
          return new Map([[appPrepared.version, appPrepared]])
        },
        startServer: async (prepared) => {
          startedVersions.push(prepared.version)
          return {
            port: prepared.version === baselineVersion ? 3554 : 3555,
            url: `http://localhost:${prepared.version === baselineVersion ? 3554 : 3555}/`,
            process: {} as RunningServer['process'],
            startupTimeMs: prepared.version === baselineVersion ? 5 : 45,
            stop: async () => undefined,
          }
        },
        measureStartup: async (version, _safeVersion, iteration, warmup, url) => {
          measuredVersions.push(version)
          return getSuccessfulResult(version, iteration, warmup, url, version === baselineVersion ? 12 : 120)
        },
      },
    )

    assert.deepEqual(preparedInputs, [['mock-version']])
    assert.deepEqual(startedVersions, [baselineVersion, 'mock-version'])
    assert.deepEqual(measuredVersions, [baselineVersion, baselineVersion, 'mock-version', 'mock-version'])
    assert.deepEqual(result.summaries.map((summary) => summary.version), [baselineVersion, 'mock-version'])
    assert.equal(result.summaries[0]?.loadTimeMs.mean, 12)
    assert.equal(result.summaries[1]?.loadTimeMs.mean, 120)
    assert.match(await readFile(join(dir, 'raw', 'baseline.json'), 'utf8'), /"version": "baseline"/)
    assert.match(await readFile(join(dir, 'summary.md'), 'utf8'), /baseline/)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('runBenchmark samples server startup once per measured iteration', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'lvce-startup-benchmark-'))
  try {
    const prepared: PreparedServer = {
      version: 'mock-version',
      safeVersion: 'mock-version',
      packageDir: dir,
      binaryPath: 'server',
    }
    let starts = 0
    let stops = 0
    const result = await runBenchmark(
      {
        ...getOptions(dir),
        iterations: 3,
        warmups: 0,
      },
      {
        prepareServers: async () => new Map([[prepared.version, prepared]]),
        startServer: async () => {
          starts++
          return {
            port: 3555,
            url: 'http://localhost:3555/',
            process: { pid: process.pid } as RunningServer['process'],
            startupTimeMs: starts * 10,
            stop: async () => {
              stops++
            },
          }
        },
        measureStartup: async (version, _safeVersion, iteration, warmup, url) => getSuccessfulResult(version, iteration, warmup, url),
      },
    )

    assert.equal(starts, 3)
    assert.equal(stops, 3)
    assert.deepEqual(result.versionResults[0]?.serverStartupTimesMs, [10, 20, 30])
    assert.equal(result.summaries[0]?.serverStartupTimeMs.mean, 20)
    assert.equal(result.summaries[0]?.serverStartupTimeMs.min, 10)
    assert.equal(result.summaries[0]?.serverStartupTimeMs.max, 30)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('runBenchmark rejects duplicate baseline version', async () => {
  await assert.rejects(
    runBenchmark({
      ...getOptions('results'),
      versions: [baselineVersion],
      baseline: true,
    }),
    /--baseline cannot be used/,
  )
})

const getFailedResult = (version: string, iteration: number, warmup: boolean, url: string): IterationResult => ({
  ...getSuccessfulResult(version, iteration, warmup, url),
  success: false,
  wallTimeMs: 0,
  error: `page.goto: net::ERR_CONNECTION_REFUSED at ${url}`,
})

const getRunningServer = (processState: Partial<RunningServer['process']>, output = ''): RunningServer => ({
  port: 3555,
  url: 'http://localhost:3555/',
  process: processState as RunningServer['process'],
  startupTimeMs: 45,
  stop: async () => undefined,
  getOutput: () => output,
})

test('addServerExitDetails records why the server stopped for failed iterations', () => {
  const running = getRunningServer({ pid: 123, exitCode: 1, signalCode: null }, "[server] listening\nError: Cannot find module 'sharedProcessMain.js'\n")
  const result = addServerExitDetails(getFailedResult('mock-version', 3, false, running.url), running)

  assert.equal(result.success, false)
  assert.equal(
    result.error,
    "page.goto: net::ERR_CONNECTION_REFUSED at http://localhost:3555/\n\nServer process exited (code 1, signal null)\nServer output:\n[server] listening\nError: Cannot find module 'sharedProcessMain.js'",
  )
})

test('addServerExitDetails keeps only the end of long server output', () => {
  const running = getRunningServer({ pid: 123, exitCode: null, signalCode: 'SIGKILL' }, `${'x'.repeat(5000)}last line`)
  const result = addServerExitDetails(getFailedResult('mock-version', 1, false, running.url), running)

  assert.match(result.error ?? '', /Server process exited \(code null, signal SIGKILL\)\nServer output:\n\.\.\.x+last line$/)
  assert.ok((result.error ?? '').length < 4200)
})

test('addServerExitDetails leaves results unchanged while the server is running', () => {
  const running = getRunningServer({ pid: 123, exitCode: null, signalCode: null }, 'output')
  const failed = getFailedResult('mock-version', 1, false, running.url)
  const succeeded = getSuccessfulResult('mock-version', 1, false, running.url)

  assert.equal(addServerExitDetails(failed, running), failed)
  assert.equal(addServerExitDetails(succeeded, getRunningServer({ pid: 123, exitCode: 1, signalCode: null })), succeeded)
})

test('runBenchmark annotates iterations that fail after the server exits', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'lvce-startup-benchmark-'))
  try {
    const prepared: PreparedServer = {
      version: 'mock-version',
      safeVersion: 'mock-version',
      packageDir: dir,
      binaryPath: 'server',
    }
    const processState: { pid: number; exitCode: number | null; signalCode: NodeJS.Signals | null } = { pid: 123, exitCode: null, signalCode: null }
    const running = getRunningServer(processState, 'server crashed')
    const measureStartup = async (version: string, _safeVersion: string, iteration: number, warmup: boolean, url: string): Promise<IterationResult> => {
      if (warmup) {
        processState.exitCode = 1
        return getSuccessfulResult(version, iteration, warmup, url)
      }
      return getFailedResult(version, iteration, warmup, url)
    }
    const result = await runBenchmark(getOptions(dir), {
      prepareServers: async () => new Map([[prepared.version, prepared]]),
      startServer: async () => running,
      measureStartup,
    })
    const measured = result.versionResults[0]?.results[1]

    assert.equal(result.versionResults[0]?.results[0]?.success, true)
    assert.equal(measured?.success, false)
    assert.match(measured?.error ?? '', /ERR_CONNECTION_REFUSED[\s\S]*Server process exited \(code 1, signal null\)\nServer output:\nserver crashed$/)
    assert.equal(result.summaries[0]?.failures, 1)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
