import assert from 'node:assert/strict'
import test from 'node:test'
import { startMediaTestBrowser } from './startMediaTestBrowser.mjs'

const inCI = Boolean(process.env.CI) && process.env.CI !== 'false'
test('文件集合按键切换网格，隐藏工具栏时标题和网格同时消失', {
  skip: !inCI && (!process.env.WEKNORA_TEST_CHROMIUM || !process.env.WEKNORA_TEST_PLAYWRIGHT),
  timeout: 45_000,
}, async t => {
  const page = await startMediaTestBrowser(t, '', '/tests/fileCollectionShell.fixture.html')
  const heading = page.getByRole('heading', { name: '文件集合' })
  const group = page.getByRole('group', { name: '文件视图' })
  const content = page.locator('.results-list')
  await page.getByRole('button', { name: '只看问答' }).waitFor()
  assert.equal(await heading.count(), 1)
  assert.equal(await content.textContent(), '列表行')
  await group.getByRole('button', { name: '缩略预览' }).press('Space')
  assert.equal(await content.textContent(), '文件缩略图')
  assert.equal(await page.locator('.file-results__grid').count(), 1)
  await page.getByRole('button', { name: '只看问答' }).click()
  assert.equal(await group.count(), 0)
  assert.equal(await heading.count(), 0)
  assert.equal(await content.textContent(), '列表行')
  assert.equal(await page.locator('.file-results__grid').count(), 0)
  await page.getByRole('button', { name: '显示文件' }).click()
  assert.equal(await content.textContent(), '文件缩略图')
  await group.getByRole('button', { name: '列表' }).click()
  assert.equal(await content.textContent(), '列表行')
})
