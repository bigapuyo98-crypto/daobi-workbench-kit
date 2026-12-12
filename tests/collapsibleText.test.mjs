import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

test('src/index.ts 导出 CollapsibleText 及其类型', () => {
  const indexSource = readFileSync(join(root, 'src/index.ts'), 'utf8')
  assert.match(indexSource, /export\s*\{[^}]*CollapsibleText[^}]*\}\s*from\s*['"]\.\/primitives\/shell\/CollapsibleText\.vue['"]/)
})

test('CollapsibleText 源码遵守外层外观与内层纯文本测量分离及无障碍契约', () => {
  const source = readFileSync(join(root, 'src/primitives/shell/CollapsibleText.vue'), 'utf8')
  assert.match(source, /lines\?:\s*number/)
  assert.match(source, /lines:\s*6/)
  assert.match(source, /useId\s*\(/)
  assert.match(source, /aria-expanded/)
  assert.match(source, /aria-controls/)
  assert.match(source, /ResizeObserver/)
  assert.match(source, /wb-collapsible-text__body/)
  assert.match(source, /<svg\b/)
  assert.doesNotMatch(source, /<t-icon\b/)
})
