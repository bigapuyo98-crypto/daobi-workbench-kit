import { execFileSync } from 'node:child_process'
import { readFileSync, readdirSync } from 'node:fs'
import { basename, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual } from 'node:util'

export function sourceDeclarationPaths() {
  const sourceRoot = fileURLToPath(new URL('../src/', import.meta.url))
  return readdirSync(sourceRoot, { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile() && /\.(ts|vue)$/.test(entry.name) && !entry.name.endsWith('.d.ts'))
    .map(entry => {
      const source = relative(sourceRoot, join(entry.parentPath, entry.name)).split(sep).join('/')
      return 'dist/' + source.replace(/\.ts$/, '') + '.d.ts'
    })
    .sort()
}

function tar(args) {
  return execFileSync('tar', args, { encoding: 'utf8' })
}

function verifyRequiredEntries(archive, publicExports) {
  const exportPaths = Object.values(publicExports)
    .flatMap((target) => typeof target === 'string' ? [target] : Object.values(target))
    .map((path) => path.slice(2))
  const required = new Set(['package.json', 'dist/provenance.json', ...exportPaths, ...sourceDeclarationPaths()])
  const entries = tar(['-tzf', archive]).trimEnd().split('\n')
  for (const path of required) {
    const entry = `package/${path}`
    const count = entries.filter((candidate) => candidate === entry).length
    if (count === 0) throw new Error(`归档缺少 ${entry}`)
    if (count > 1) throw new Error(`归档包含重复成员 ${entry}`)
  }
}

export function verifyPackContents(tarball, { name, version, exports: publicExports, sourceCommit }) {
  const expectedFilename = `daobi-workbench-kit-${version}.tgz`
  if (basename(tarball) !== expectedFilename) {
    throw new Error(`归档文件名必须为 ${expectedFilename}`)
  }
  const archive = resolve(tarball)
  verifyRequiredEntries(archive, publicExports)
  const pkg = JSON.parse(tar(['-xOzf', archive, 'package/package.json']))
  if (pkg?.name !== name || pkg.version !== version) {
    throw new Error(`包内 package.json 的 name/version 必须为 ${name}@${version}`)
  }
  if (!isDeepStrictEqual(pkg.exports, publicExports)) {
    throw new Error('包内 package.json 的 exports 必须与源码一致')
  }
  const provenance = JSON.parse(tar(['-xOzf', archive, 'package/dist/provenance.json']))
  if (!/^[0-9a-f]{40}$/.test(sourceCommit) || provenance?.sourceCommit !== sourceCommit) {
    throw new Error('包内 provenance.json 的 sourceCommit 必须等于完整的预期提交')
  }
}

if (import.meta.main) {
  const [tarball, sourceCommit] = process.argv.slice(2)
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  verifyPackContents(tarball, { ...pkg, sourceCommit })
}
