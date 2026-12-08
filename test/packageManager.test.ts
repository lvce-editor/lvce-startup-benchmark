import assert from 'node:assert/strict'
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { getServerStoreName, getServerStorePackageJson, installServerPackages, prepareServerPackages } from '../src/packageManager.ts'

test('getServerStoreName creates stable safe store names', () => {
  assert.equal(getServerStoreName('0.84.7'), getServerStoreName('0.84.7'))
  assert.match(getServerStoreName('0.84.7'), /^lvce-server-0-84-7-[a-f0-9]{8}$/)
  assert.match(getServerStoreName('github:user/repo#main'), /^lvce-server-github-user-repo-main-[a-f0-9]{8}$/)
})

test('getServerStorePackageJson installs the server under its real package name', () => {
  const packageJson = JSON.parse(getServerStorePackageJson('0.84.7')) as {
    readonly dependencies: Record<string, string>
  }

  assert.deepEqual(packageJson.dependencies, { '@lvce-editor/server': '0.84.7' })
})

test('installServerPackages retries with a clean store after a cached install fails', async () => {
  const storeDir = await mkdtemp(join(tmpdir(), 'lvce-startup-server-store-'))
  const nodeModulesPath = join(storeDir, 'node_modules')
  const packageLockPath = join(storeDir, 'package-lock.json')
  let installCount = 0
  try {
    await mkdir(nodeModulesPath)
    await writeFile(packageLockPath, '{}')
    await installServerPackages(storeDir, async () => {
      installCount++
      if (installCount === 1) {
        throw new Error('cached install failed')
      }
      return { stdout: '', stderr: '' }
    })

    assert.equal(installCount, 2)
    await assert.rejects(access(nodeModulesPath))
    await assert.rejects(access(packageLockPath))
  } finally {
    await rm(storeDir, { recursive: true, force: true })
  }
})

test('prepareServerPackages ignores the legacy aliased shared store', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'lvce-startup-server-store-'))
  const version = '0.84.7'
  const storeName = getServerStoreName(version)
  const legacyPackageDir = join(rootDir, '.tmp', 'server-store', 'node_modules', storeName)
  const versionStoreDir = join(rootDir, '.tmp', 'server-store', 'versions', storeName)
  const installDirectories: string[] = []
  try {
    await mkdir(join(legacyPackageDir, 'bin'), { recursive: true })
    await writeFile(join(legacyPackageDir, 'bin', 'server.js'), '')
    const preparedServers = await prepareServerPackages([version], rootDir, async (_command, _args, options) => {
      installDirectories.push(options.cwd)
      return { stdout: '', stderr: '' }
    })

    assert.deepEqual(installDirectories, [versionStoreDir])
    assert.equal(preparedServers.get(version)?.packageDir, join(versionStoreDir, 'node_modules', '@lvce-editor', 'server'))
  } finally {
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('prepareServerPackages reinstalls isolated stores created with an npm alias', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'lvce-startup-server-store-'))
  const version = '0.84.9'
  const storeName = getServerStoreName(version)
  const versionStoreDir = join(rootDir, '.tmp', 'server-store', 'versions', storeName)
  const aliasedPackageDir = join(versionStoreDir, 'node_modules', storeName)
  let installCount = 0
  try {
    await mkdir(join(aliasedPackageDir, 'bin'), { recursive: true })
    await writeFile(join(aliasedPackageDir, 'bin', 'server.js'), '')
    await writeFile(
      join(versionStoreDir, 'package.json'),
      `${JSON.stringify({ private: true, type: 'module', dependencies: { [storeName]: `npm:@lvce-editor/server@${version}` } }, null, 2)}\n`,
    )
    const preparedServers = await prepareServerPackages([version], rootDir, async () => {
      installCount++
      return { stdout: '', stderr: '' }
    })
    const packageJson = await readFile(join(versionStoreDir, 'package.json'), 'utf8')

    assert.equal(installCount, 1)
    assert.equal(packageJson, getServerStorePackageJson(version))
    assert.equal(preparedServers.get(version)?.packageDir, join(versionStoreDir, 'node_modules', '@lvce-editor', 'server'))
  } finally {
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('prepareServerPackages installs missing versions in isolated stores', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'lvce-startup-server-store-'))
  const version = '0.84.8'
  const versionStoreDir = join(rootDir, '.tmp', 'server-store', 'versions', getServerStoreName(version))
  const expectedPackageDir = join(versionStoreDir, 'node_modules', '@lvce-editor', 'server')
  const installDirectories: string[] = []
  try {
    const preparedServers = await prepareServerPackages([version], rootDir, async (_command, _args, options) => {
      installDirectories.push(options.cwd)
      return { stdout: '', stderr: '' }
    })
    const packageJson = await readFile(join(versionStoreDir, 'package.json'), 'utf8')

    assert.deepEqual(installDirectories, [versionStoreDir])
    assert.equal(packageJson, getServerStorePackageJson(version))
    assert.equal(preparedServers.get(version)?.packageDir, expectedPackageDir)
  } finally {
    await rm(rootDir, { recursive: true, force: true })
  }
})
