import assert from 'node:assert/strict'
import test from 'node:test'

test('dist 入口导出 CollapsibleText 组件', async () => {
  const mod = await import('../dist/index.js')
  assert.ok(mod.CollapsibleText, 'dist/index.js 应导出 CollapsibleText')
})
