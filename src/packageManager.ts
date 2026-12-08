import { createHash } from 'node:crypto'
import { access, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { runCommand } from './process.ts'
import { serverPackageName } from './versions.ts'
import { getSafeVersionName } from './versionPaths.ts'
import type { PreparedServer } from './types.ts'

const serverStoreDirectory = join('.tmp', 'server-store')

const fileExists = async (path: string): Promise<boolean> => {
  try {
    await access(path)
    return true
  } catch {
    return false
  }
}

const writeFileIfChanged = async (path: string, content: string): Promise<boolean> => {
  try {
    const existing = await readFile(path, 'utf8')
    if (existing === content) {
      return false
    }
  } catch {
    // Missing files are written below.
  }
  await writeFile(path, content)
  return true
}

export const getServerStoreName = (version: string): string => {
  const safeVersion = getSafeVersionName(version)
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
  const suffix = createHash('sha256').update(version).digest('hex').slice(0, 8)
  return `lvce-server-${safeVersion || 'version'}-${suffix}`
}

// Install the server under its real package name. The server resolves sibling
// packages such as `../../shared-process/src/sharedProcessMain.js` relative to
// `node_modules/@lvce-editor/server`, so an npm alias directory breaks the
// shared process and makes the server exit on the first websocket connection.
export const getServerStorePackageJson = (version: string): string => {
  return `${JSON.stringify(
    {
      private: true,
      type: 'module',
      dependencies: {
        [serverPackageName]: version,
      },
    },
    null,
    2,
  )}\n`
}

export const installServerPackages = async (
  storeDir: string,
  run: typeof runCommand = runCommand,
): Promise<void> => {
  const install = async (): Promise<void> => {
    await run('npm', ['install', '--omit=dev'], { cwd: storeDir })
  }

  try {
    await install()
  } catch {
    await Promise.all([
      rm(join(storeDir, 'node_modules'), { recursive: true, force: true }),
      rm(join(storeDir, 'package-lock.json'), { force: true }),
    ])
    await install()
  }
}

const getPreparedServer = (version: string, packageDir: string): PreparedServer => {
  const safeVersion = getSafeVersionName(version)
  return {
    version,
    safeVersion,
    packageDir,
    binaryPath: process.execPath,
    binaryArgs: [join(packageDir, 'bin', 'server.js')],
  }
}

const hasPreparedServer = async (preparedServer: PreparedServer): Promise<boolean> => {
  return fileExists(preparedServer.binaryArgs?.[0] ?? preparedServer.binaryPath)
}

const prepareIsolatedServerPackage = async (
  version: string,
  storeDir: string,
  run: typeof runCommand,
): Promise<PreparedServer> => {
  const versionStoreDir = join(storeDir, 'versions', getServerStoreName(version))
  const packageDir = join(versionStoreDir, 'node_modules', ...serverPackageName.split('/'))
  const preparedServer = getPreparedServer(version, packageDir)
  await mkdir(versionStoreDir, { recursive: true })

  const packageJsonChanged = await writeFileIfChanged(join(versionStoreDir, 'package.json'), getServerStorePackageJson(version))
  if (packageJsonChanged || !(await hasPreparedServer(preparedServer))) {
    await installServerPackages(versionStoreDir, run)
  }
  return preparedServer
}

export const prepareServerPackages = async (
  versions: readonly string[],
  rootDir = process.cwd(),
  run: typeof runCommand = runCommand,
): Promise<ReadonlyMap<string, PreparedServer>> => {
  const storeDir = join(rootDir, serverStoreDirectory)
  await mkdir(storeDir, { recursive: true })

  const preparedServers = new Map<string, PreparedServer>()
  for (const version of versions) {
    preparedServers.set(version, await prepareIsolatedServerPackage(version, storeDir, run))
  }
  return preparedServers
}
