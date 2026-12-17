import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { sourceDeclarationPaths, verifyPackContents } from '../scripts/verify-pack-contents.mjs'

const { exports: publicExports } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
const pkg = {
  name: '@daobi/workbench-kit',
  version: '0.2.1',
  exports: publicExports,
}
const identity = {
  ...pkg,
  sourceCommit: '0123456789abcdef0123456789abcdef01234567',
}

function tarFixture(t, files = {}, duplicate) {
  const root = mkdtempSync(join(tmpdir(), 'workbench-pack-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const entries = {
    'package.json': JSON.stringify(pkg),
    'dist/index.js': 'export {}',
    'dist/pdf.js': 'export {}',
    'dist/markdown.js': 'export {}',
    ...Object.fromEntries(sourceDeclarationPaths().map(path => [path, 'export {}'])),
    'dist/theme/base.css': ':root {}',
    'dist/theme/skins/edu.css': ':root {}',
    'dist/theme/skins/sales.css': ':root {}',
    'dist/theme/tdesign.css': ':root {}',
    'dist/theme/legacy.css': ':root {}',
    'dist/style.css': ':root {}',
    'dist/provenance.json': JSON.stringify({ sourceCommit: identity.sourceCommit }),
    ...files,
  }
  const paths = []
  for (const [path, body] of Object.entries(entries)) {
    if (body === null) continue
    const member = `package/${path}`
    paths.push(member)
    const file = join(root, member)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, body)
  }
  const tgz = join(root, 'daobi-workbench-kit-0.2.1.tgz')
  if (duplicate) paths.push(`package/${duplicate}`)
  execFileSync('tar', ['-czf', tgz, '-C', root, ...paths])
  return tgz
}

test('打包验收接受具有完整导出和正确源码提交的测试归档', (t) => {
  assert.doesNotThrow(() => verifyPackContents(tarFixture(t), identity))
})

test('打包验收拒绝缺少包内来源、EmptyState 声明或兼容样式的测试归档', (t) => {
  assert.throws(
    () => verifyPackContents(tarFixture(t, { 'dist/provenance.json': null }), identity),
    /缺少.*dist\/provenance\.json/,
  )
  assert.throws(
    () => verifyPackContents(tarFixture(t, { 'dist/components/EmptyState.vue.d.ts': null }), identity),
    /缺少.*EmptyState\.vue\.d\.ts/,
  )
  assert.throws(
    () => verifyPackContents(tarFixture(t, { 'dist/theme/legacy.css': null }), identity),
    /缺少.*theme\/legacy\.css/,
  )
})

for (const declaration of [
  'DocumentCardImage.vue.d.ts',
  'documentCardImages.d.ts',
  'observeDocumentCardImage.d.ts',
  'mediaPool.d.ts',
  'protectedResource.d.ts',
  'protectedRichMedia.d.ts',
  'useProtectedImageRecovery.d.ts',
  'observeElementVisibility.d.ts',
  'MediaImage.vue.d.ts',
  'copyImageToClipboard.d.ts',
  'useImageCopyAction.d.ts',
]) {
  test(`打包验收拒绝缺少 ${declaration} 的归档`, (t) => {
    const path = `dist/primitives/media/${declaration}`
    assert.throws(
      () => verifyPackContents(tarFixture(t, { [path]: null }), identity),
      { message: `归档缺少 package/${path}` },
    )
  })
}

for (const declaration of [
  'shell/PanelResizeHandle.vue.d.ts',
  'shell/SettingsModalShell.vue.d.ts',
  'shell/useModalShell.d.ts',
  'motion/useTextChangeMotion.d.ts',
  'motion/useFaveBurst.d.ts',
  'cards/FacetFilterBar.vue.d.ts',
  'cards/FaveToggle.vue.d.ts',
  'cards/FileViewToggle.vue.d.ts',
  'cards/MasonryCardWall.vue.d.ts',
]) {
  const path = `dist/primitives/${declaration}`
  test(`打包验收拒绝缺少 ${declaration} 的归档`, (t) => {
    assert.throws(
      () => verifyPackContents(tarFixture(t, { [path]: null }), identity),
      { message: `归档缺少 package/${path}` },
    )
  })
}

for (const path of ['dist/markdown.js', 'dist/markdown.d.ts', 'dist/pdf.js', 'dist/pdf.d.ts']) {
  test(`打包验收拒绝缺少 ${path} 的归档`, (t) => {
    assert.throws(() => verifyPackContents(tarFixture(t, { [path]: null }), identity), {
      message: `归档缺少 package/${path}`,
    })
  })
}

test('打包验收拒绝包内导出路径漂移', (t) => {
  const exports = { ...publicExports, './theme/legacy.css': './dist/theme/unused.css' }
  assert.throws(
    () => verifyPackContents(tarFixture(t, { 'package.json': JSON.stringify({ ...pkg, exports }) }), identity),
    /package\.json.*exports/,
  )
})

test('打包验收拒绝归档内身份与目标提交不一致', (t) => {
  assert.throws(
    () => verifyPackContents(tarFixture(t, {
      'dist/provenance.json': JSON.stringify({ sourceCommit: 'b'.repeat(40) }),
    }), identity),
    /sourceCommit/,
  )
  assert.throws(
    () => verifyPackContents(tarFixture(t, {
      'package.json': JSON.stringify({ ...pkg, version: '0.2.0' }),
    }), identity),
    /package\.json.*name.*version/,
  )
  assert.throws(
    () => verifyPackContents(tarFixture(t), { ...identity, version: '0.2.2' }),
    /文件名.*0\.2\.2/,
  )
})

test('打包验收拒绝重复的身份文件并定位空的身份字段', (t) => {
  assert.throws(
    () => verifyPackContents(tarFixture(t, {}, 'package.json'), identity),
    /重复成员.*package\.json/,
  )
  assert.throws(
    () => verifyPackContents(tarFixture(t, { 'package.json': 'null' }), identity),
    /package\.json.*name.*version/,
  )
  assert.throws(
    () => verifyPackContents(tarFixture(t, { 'dist/provenance.json': 'null' }), identity),
    /包内 provenance\.json 的 sourceCommit 必须等于完整的预期提交/,
  )
})
