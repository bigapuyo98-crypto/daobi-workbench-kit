import assert from 'node:assert/strict'
import test from 'node:test'
import { startMediaTestBrowser } from './startMediaTestBrowser.mjs'

const inCI = Boolean(process.env.CI) && process.env.CI !== 'false'
const options = {
  skip: !inCI && (!process.env.WEKNORA_TEST_CHROMIUM || !process.env.WEKNORA_TEST_PLAYWRIGHT),
  timeout: 45_000,
}
const startFixture = t => startMediaTestBrowser(t, '', '/tests/collapsibleText.fixture.html')

test('CollapsibleText 6 行夹断、键盘切换、宽度变化及 lines/text 响应', options, async t => {
  const page = await startFixture(t)
  const toggle = page.locator('.wb-collapsible-text__toggle')
  const body = page.locator('.wb-collapsible-text__body')

  // 恰好 6 行时不显示展开按钮
  assert.equal(await toggle.count(), 0)

  // 超过 6 行时夹断为 6 × 行高并显示按钮
  await page.evaluate(() => collapsibleFixture.setText(Array.from({ length: 10 }, (_, i) => `第 ${i + 1} 行摘要内容`).join('\n')))
  await toggle.waitFor()
  const { height, lineHeight } = await body.evaluate(el => ({
    height: el.getBoundingClientRect().height,
    lineHeight: Number.parseFloat(getComputedStyle(el).lineHeight),
  }))
  assert.ok(Math.abs(height - 6 * lineHeight) <= 1.5, `期望 6 行高度，实际 ${height} vs ${6 * lineHeight}`)

  // 点击展开、Enter/Space 切换
  await toggle.click()
  assert.equal(await toggle.getAttribute('aria-expanded'), 'true')
  await toggle.focus()
  await page.keyboard.press('Enter')
  assert.equal(await toggle.getAttribute('aria-expanded'), 'false')
  await page.keyboard.press('Space')
  assert.equal(await toggle.getAttribute('aria-expanded'), 'true')

  // 缩窄出现按钮、拉宽消失、展开后拉宽再缩窄
  await page.evaluate(() => {
    collapsibleFixture.setWidth(600)
    collapsibleFixture.setText('这是一段用于测试容器宽度变化时自动重算折叠状态的长文本。'.repeat(6))
  })
  await page.waitForTimeout(80)
  assert.equal(await toggle.count(), 0)
  await page.evaluate(() => collapsibleFixture.setWidth(200))
  await toggle.waitFor()
  await toggle.click()
  assert.equal(await toggle.getAttribute('aria-expanded'), 'true')
  await page.evaluate(() => collapsibleFixture.setWidth(600))
  await toggle.waitFor({ state: 'detached' })
  await page.evaluate(() => collapsibleFixture.setWidth(200))
  await toggle.waitFor()
  assert.equal(await toggle.getAttribute('aria-expanded'), 'false')

  // lines 从 6 改 3 触发折叠
  await page.evaluate(() => {
    collapsibleFixture.setWidth(600)
    collapsibleFixture.setText('一行\n二行\n三行\n四行\n五行')
    collapsibleFixture.setLines(6)
  })
  await page.waitForTimeout(80)
  assert.equal(await toggle.count(), 0)
  await page.evaluate(() => collapsibleFixture.setLines(3))
  await toggle.waitFor()

  // text 变化回到折叠态
  await toggle.click()
  assert.equal(await toggle.getAttribute('aria-expanded'), 'true')
  await page.evaluate(() => collapsibleFixture.setText('新的一行\n二行\n三行\n四行\n五行'))
  await page.waitForTimeout(80)
  assert.equal(await toggle.getAttribute('aria-expanded'), 'false')
})
