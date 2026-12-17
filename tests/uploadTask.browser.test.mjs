import assert from 'node:assert/strict'
import test from 'node:test'
import { startMediaTestBrowser } from './startMediaTestBrowser.mjs'

const inCI = Boolean(process.env.CI) && process.env.CI !== 'false'
const options = {
  skip: !inCI && (!process.env.WEKNORA_TEST_CHROMIUM || !process.env.WEKNORA_TEST_PLAYWRIGHT),
  timeout: 45_000,
}
const start = t => startMediaTestBrowser(t, '', '/tests/uploadTask.fixture.html')
const button = (root, name) => root.getByRole('button', { name, exact: true })
const blocksLeave = page => page.evaluate(() => !window.dispatchEvent(new Event('beforeunload', { cancelable: true })))

test('上传面板保留分组、进度、筛选、键盘操作及关闭确认', options, async t => {
  const page = await start(t)
  const panel = page.getByRole('region', { name: '上传任务' })
  await panel.waitFor()
  assert.equal(await panel.locator('[aria-live="polite"]').textContent(), '正在上传 3/5')
  assert.equal(await panel.getByRole('progressbar').getAttribute('aria-valuenow'), '60')
  assert.equal(await panel.getByText('325 B / 500 B').count(), 1)
  assert.equal(await panel.getByText('请勿刷新页面').count(), 1)
  assert.equal(await blocksLeave(page), true)
  assert.deepEqual(await panel.locator('.row-name-text').allTextContents(), ['介绍.pdf', '阅读.pdf', '附录.pdf', '试卷.pdf', '复习.pdf'])
  assert.equal(await panel.getByTitle('上册/介绍.pdf').textContent(), '介绍.pdf上册')
  assert.equal(await panel.getByTitle('空间不足').textContent(), '上传失败 · 空间不足')
  assert.equal(await panel.getByText('后台优化中').count(), 1)
  assert.equal(await panel.locator('.row-file-icon .t-icon-file-pdf').count(), 5)
  assert.equal(await panel.getByText('已有相同文件').evaluate(el => getComputedStyle(el).color), 'rgb(237, 123, 47)')
  await button(panel, '收起').press('Enter')
  assert.equal(await button(panel, '展开').getAttribute('aria-expanded'), 'false')
  assert.equal(await panel.getByRole('tablist').count(), 0)
  await button(panel, '展开').click()
  await button(panel, '取消').first().press('Space')
  await panel.getByText('阅读.pdf').click()
  const issues = panel.getByRole('tab', { name: /未成功/ })
  await issues.click()
  assert.equal(await issues.getAttribute('aria-selected'), 'true')
  assert.deepEqual(await panel.locator('.row-name-text').allTextContents(), ['试卷.pdf', '复习.pdf'])
  assert.equal(await panel.getByText('课件 / 讲义').count(), 0)
  await button(panel, '重试').click()
  await button(panel, '查看').press('Enter')
  await button(panel, '全部取消').click()
  await button(panel, '重试 1 个').click()
  const events = () => page.evaluate(() => uploadFixture.events)
  const actions = [['cancel', '1'], ['open', 'a', 'k3'], ['retry', '2'], ['open', 'b', 'k4'], 'cancelAll', 'retryFailed']
  assert.deepEqual(await events(), actions)
  await button(panel, '关闭').click()
  await page.getByText('取消剩余 2 个上传？').waitFor()
  await button(page, '继续上传').click()
  await button(page, '取消上传').waitFor({ state: 'hidden' })
  assert.deepEqual(await events(), actions)
  await button(panel, '关闭').click()
  await button(page, '取消上传').click()
  await panel.waitFor({ state: 'detached' })
  assert.deepEqual(await events(), [...actions, 'dismiss'])
})

test('保存中不可取消，解析阶段可离开，删除项不可打开，只有传输失败或取消可重试', options, async t => {
  const page = await start(t)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const panel = page.getByRole('region')
  await panel.waitFor()
  await panel.getByRole('tab', { name: /未成功/ }).click()
  await page.evaluate(() => {
    document.documentElement.dataset.wbSkin = 'sales'
    const { items } = uploadFixture.state
    items[0].loaded = 100
    items.splice(1)
  })
  assert.equal(await panel.getByText('保存中').count(), 1)
  assert.equal(await button(panel, '取消').count(), 0)
  assert.equal(await panel.locator('.row-spin').evaluate(el => getComputedStyle(el).animationName), 'none')
  const rect = await panel.boundingBox()
  assert.ok(rect.x >= 15 && rect.x + rect.width <= 375)
  await page.evaluate(() => {
    const { items } = uploadFixture.state
    items.splice(0, 1, ...['processing', 'pending', 'failed', 'deleted'].map((parseStatus, i) => ({
      ...items[0], id: String(i), knowledgeId: 'k' + i, transfer: 'uploaded', parseStatus, parseError: '解析超时',
    })))
  })
  assert.equal(await panel.getByText('正在解析 2/4').count(), 1)
  assert.equal(await panel.getByText('上传至两个目录').count(), 1)
  assert.equal(await panel.getByText('后台解析，可离开页面').count(), 1)
  assert.equal(await panel.getByTitle('解析超时').textContent(), '解析失败 · 解析超时')
  assert.equal(await button(panel, '查看').count(), 3)
  assert.equal(await button(panel, '重试').count(), 0)
  assert.equal(await blocksLeave(page), false)
  await panel.getByText('已删除').click()
  await panel.getByText('解析失败 · 解析超时').click()
  assert.deepEqual(await page.evaluate(() => uploadFixture.events), [['open', 'a', 'k2']])
  await page.evaluate(() => {
    const { items } = uploadFixture.state
    items[0].parseStatus = 'completed'
    items[1].parseStatus = 'finalizing'
  })
  assert.equal(await panel.getByText('2 个完成，2 个未成功').count(), 1)
  assert.equal(await panel.getByText('已完成', { exact: true }).count(), 1)
  await page.evaluate(() => {
    const { items } = uploadFixture.state
    items.splice(0, 3)
    items.push({ ...items[0], id: 'c', transfer: 'cancelled', parseStatus: undefined })
  })
  assert.equal(await panel.getByText('上传已取消').count(), 1)
  assert.equal(await button(panel, '重试').count(), 1)
  await button(panel, '关闭').click()
  await panel.waitFor({ state: 'detached' })
  assert.deepEqual(await page.evaluate(() => uploadFixture.events), [['open', 'a', 'k2'], 'dismiss'])
})

test('测速遇字节回退重置，成功后悬停暂停六秒自动关闭，卸载解除离页拦截', options, async t => {
  const page = await start(t)
  const panel = page.getByRole('region')
  await panel.waitFor()
  await page.clock.install()
  await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now() + 1000)))
  await page.evaluate(() => { uploadFixture.state.items = [] })
  assert.equal(await blocksLeave(page), false)
  await page.evaluate(() => {
    uploadFixture.state.items = [{ id: 'a', batchId: 'a', name: '资料', relativePath: '', transfer: 'uploading', size: 100, loaded: 0 }]
  })
  await page.clock.runFor(400)
  assert.equal(await panel.locator('.panel-subtitle').textContent(), '0 B / 100 B')
  assert.equal(await panel.locator('.row-meta').textContent(), '0 B / 100 B')
  await page.evaluate(() => { uploadFixture.state.items[0].loaded = 10 })
  await page.clock.runFor(600)
  assert.equal(await panel.getByText('10 B / 100 B · 约 10 seconds').count(), 1)
  await page.evaluate(() => { uploadFixture.state.items[0].loaded = 5 })
  await page.clock.runFor(1000)
  assert.equal(await panel.locator('.panel-subtitle').textContent(), '5 B / 100 B')
  assert.equal(await panel.locator('.row-meta').textContent(), '5 B / 100 B')
  await panel.dispatchEvent('mouseenter')
  await page.evaluate(() => { Object.assign(uploadFixture.state.items[0], { transfer: 'uploaded', parseStatus: 'completed' }) })
  await page.clock.fastForward(6100)
  assert.equal(await panel.getByText('全部完成').count(), 1)
  await panel.dispatchEvent('mouseleave')
  await page.clock.fastForward(5999)
  assert.deepEqual(await page.evaluate(() => uploadFixture.events), [])
  await page.clock.fastForward(1)
  assert.deepEqual(await page.evaluate(() => uploadFixture.events), ['dismiss'])
  await page.evaluate(() => {
    uploadFixture.state.visible = true
    uploadFixture.state.items[0].transfer = 'queued'
  })
  assert.equal(await blocksLeave(page), true)
  await page.evaluate(() => uploadFixture.unmount())
  assert.equal(await blocksLeave(page), false)
})

test('独立行直接接收宿主格式化器时保留零字节显示', options, async t => {
  const page = await startMediaTestBrowser(t, '?row', '/tests/uploadTask.fixture.html')
  const meta = page.locator('.row-meta')
  await meta.waitFor()
  await page.evaluate(() => { uploadFixture.state.items[0].loaded = 0 })
  assert.equal(await meta.textContent(), '0 B / 100 B')
  await page.evaluate(() => { Object.assign(uploadFixture.state.items[0], { transfer: 'queued', size: 0 }) })
  assert.equal(await meta.textContent(), '等待上传 · 0 B')
})
