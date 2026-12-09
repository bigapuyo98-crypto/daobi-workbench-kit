import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { verifyPackContents } from './verify-pack-contents.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const [outputDir, expectedCommit] = process.argv.slice(2)
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim()
const sourceCommit = git('rev-parse', 'HEAD')
if (!outputDir || !/^[0-9a-f]{40}$/.test(sourceCommit) || sourceCommit !== expectedCommit) {
  throw new Error('打包需要输出目录，当前 checkout 必须等于 CI 的完整提交')
}
if (git('status', '--porcelain', '--untracked-files=all')) {
  throw new Error('源码工作树必须干净才能打包')
}

const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const dist = join(root, 'dist')
const assetDir = resolve(outputDir)
mkdirSync(assetDir, { recursive: true })
writeFileSync(join(dist, 'provenance.json'), JSON.stringify({ sourceCommit }) + '\n')

const tarball = execFileSync('npm', ['pack', '--ignore-scripts', '--silent', '--pack-destination', assetDir], {
  cwd: root,
  encoding: 'utf8',
}).trim()
const tgz = join(assetDir, tarball)
verifyPackContents(tgz, { ...pkg, sourceCommit })
const sha512 = createHash('sha512').update(readFileSync(tgz)).digest()
const manifest = {
  packageName: pkg.name,
  packageVersion: pkg.version,
  sourceCommit,
  tarball,
  integrity: `sha512-${sha512.toString('base64')}`,
  sha512Hex: sha512.toString('hex'),
}
writeFileSync(join(assetDir, `daobi-workbench-kit-${pkg.version}.manifest.json`), JSON.stringify(manifest, null, 2) + '\n')
console.log(JSON.stringify(manifest, null, 2))
