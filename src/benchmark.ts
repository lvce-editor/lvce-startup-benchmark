import { mkdir } from 'node:fs/promises'
import { prepareServerPackages } from './packageManager.ts'
import { startServer } from './server.ts'
import { measureStartup } from './measure.ts'
import { getRawResultPath, writeSummary, writeVersionResult } from './results.ts'
import { countOpenFileDescriptors } from './fileDescriptors.ts'
import { baselineVersion, getBaselinePreparedServer } from './baseline.ts'
import { summarizeVersion } from './summary.ts'
import type { BenchmarkOptions, IterationResult, PreparedServer, RunningServer, VersionResult, VersionSummary } from './types.ts'

export interface BenchmarkDependencies {
  readonly prepareServers?: (versions: readonly string[]) => Promise<ReadonlyMap<string, PreparedServer>>
  readonly startServer?: (prepared: PreparedServer, options: BenchmarkOptions) => Promise<RunningServer>
  readonly measureStartup?: (
    version: string,
    safeVersion: string,
    iteration: number,
    warmup: boolean,
    url: string,
    options: BenchmarkOptions,
  ) => Promise<IterationResult>
}

export interface BenchmarkRunResult {
  readonly versionResults: readonly VersionResult[]
  readonly summaries: readonly VersionSummary[]
}

const defaultDependencies: Required<BenchmarkDependencies> = {
  prepareServers: (versions) => prepareServerPackages(versions),
  startServer: (prepared, options) => startServer(prepared, options),
  measureStartup,
}

const measureServerStartup = async (
  prepared: PreparedServer,
  options: BenchmarkOptions,
  start: (prepared: PreparedServer, options: BenchmarkOptions) => Promise<RunningServer>,
): Promise<{ readonly running: RunningServer; readonly startupTimesMs: readonly number[] }> => {
  const startupTimesMs: number[] = []
  const iterations = Math.max(1, options.iterations)
  for (let iteration = 1; iteration <= iterations; iteration++) {
    console.info(`[benchmark] starting server for ${prepared.version} (${iteration}/${iterations})`)
    const candidate = await start(prepared, options)
    startupTimesMs.push(candidate.startupTimeMs)
    if (iteration === iterations) {
      return {
        running: candidate,
        startupTimesMs,
      }
    }
    await candidate.stop()
  }
  throw new Error(`Failed to start server for ${prepared.version}`)
}

const maxServerOutputLength = 4000

const hasExited = (running: RunningServer): boolean => {
  return typeof running.process.exitCode === 'number' || typeof running.process.signalCode === 'string'
}

// A server that dies mid-run turns every later iteration into a generic
// connection error. Keep the failure, but record why the server stopped.
export const addServerExitDetails = (result: IterationResult, running: RunningServer): IterationResult => {
  if (result.success || !hasExited(running)) {
    return result
  }
  const output = running.getOutput?.().trim() ?? ''
  const tail = output.length > maxServerOutputLength ? `...${output.slice(-maxServerOutputLength)}` : output
  const details = [
    `Server process exited (code ${running.process.exitCode}, signal ${running.process.signalCode})`,
    ...(tail ? [`Server output:\n${tail}`] : []),
  ].join('\n')
  return {
    ...result,
    error: result.error ? `${result.error}\n\n${details}` : details,
  }
}

const getBenchmarkVersions = (options: BenchmarkOptions): readonly string[] => {
  if (!options.baseline) {
    return options.versions
  }
  if (options.versions.includes(baselineVersion)) {
    throw new Error(`--baseline cannot be used when --versions includes "${baselineVersion}"`)
  }
  return [baselineVersion, ...options.versions]
}

const getPreparedServers = async (
  options: BenchmarkOptions,
  prepareServers: (versions: readonly string[]) => Promise<ReadonlyMap<string, PreparedServer>>,
): Promise<ReadonlyMap<string, PreparedServer>> => {
  const appPreparedServers = await prepareServers(options.versions)
  if (!options.baseline) {
    return appPreparedServers
  }
  return new Map<string, PreparedServer>([[baselineVersion, getBaselinePreparedServer()], ...appPreparedServers])
}

export const runBenchmark = async (
  options: BenchmarkOptions,
  dependencies: BenchmarkDependencies = {},
): Promise<BenchmarkRunResult> => {
  const deps = { ...defaultDependencies, ...dependencies }
  const benchmarkVersions = getBenchmarkVersions(options)
  await mkdir(options.output, { recursive: true })
  console.info(`[benchmark] preparing ${options.versions.length} server version${options.versions.length === 1 ? '' : 's'}`)
  const preparedServers = await getPreparedServers(options, deps.prepareServers)
  const versionResults: VersionResult[] = []
  const summaries: VersionSummary[] = []
  for (const version of benchmarkVersions) {
    const prepared = preparedServers.get(version)
    if (!prepared) {
      throw new Error(`Missing prepared server for ${version}`)
    }
    const { running, startupTimesMs: serverStartupTimesMs } = await measureServerStartup(prepared, options, deps.startServer)
    const results: IterationResult[] = []
    try {
      const total = options.warmups + options.iterations
      for (let index = 0; index < total; index++) {
        const warmup = index < options.warmups
        const iteration = warmup ? index + 1 : index - options.warmups + 1
        console.info(`[benchmark] ${version} ${warmup ? 'warmup' : 'iteration'} ${iteration}`)
        const result = addServerExitDetails(
          await deps.measureStartup(version, prepared.safeVersion, iteration, warmup, running.url, options),
          running,
        )
        results.push({
          ...result,
          serverOpenFileDescriptors: await countOpenFileDescriptors(running.process.pid),
        })
      }
    } finally {
      await running.stop()
    }
    const versionResult: VersionResult = {
      version,
      safeVersion: prepared.safeVersion,
      rawPath: getRawResultPath(options.output, prepared.safeVersion),
      serverStartupTimesMs,
      results,
    }
    await writeVersionResult(options.output, versionResult)
    versionResults.push(versionResult)
    summaries.push(summarizeVersion(version, results, serverStartupTimesMs))
  }
  await writeSummary(options.output, summaries)
  return {
    versionResults,
    summaries,
  }
}
