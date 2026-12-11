import assert from 'node:assert/strict'
import test from 'node:test'
import { startMediaTestBrowser } from './startMediaTestBrowser.mjs'

const inCI = Boolean(process.env.CI) && process.env.CI !== 'false'
const options = {
  skip: !inCI && (!process.env.WEKNORA_TEST_CHROMIUM || !process.env.WEKNORA_TEST_PLAYWRIGHT),
  timeout: 45_000,
}
const startShellBrowser = t => startMediaTestBrowser(t, '', '/tests/shell.fixture.html')

test('缩放手柄支持键盘和 CSS zoom 下拖拽，卸载时释放指针及 body 状态', options, async t => {
  const page = await startShellBrowser(t)
  const handle = page.getByRole('separator', { name: '调整宽度' })
  await handle.focus()
  await page.keyboard.press('ArrowLeft')
  assert.equal(await handle.getAttribute('aria-valuenow'), '220')
  await page.keyboard.press('ArrowRight')
  assert.equal(await handle.getAttribute('aria-valuenow'), '240')
  assert.deepEqual(await page.evaluate(() => shellFixture.events), [
    'start', [-20, true], 'end', 'start', [20, true], 'end',
  ])

  await page.evaluate(() => {
    document.body.style.cursor = 'crosshair'
    document.body.style.userSelect = 'text'
  })
  const box = await handle.boundingBox()
  const x = box.x + box.width / 2
  const y = box.y + box.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  assert.equal(await page.evaluate(() => document.body.style.cursor), 'col-resize')
  await page.mouse.move(x + 40, y)
  assert.equal(await handle.getAttribute('aria-valuenow'), '260')
  await page.mouse.up()
  const bodyStyle = () => page.evaluate(() => [document.body.style.cursor, document.body.style.userSelect])
  assert.deepEqual(await bodyStyle(), ['crosshair', 'text'])
  await page.mouse.down()
  await page.evaluate(() => shellFixture.unmountPanel())
  await handle.waitFor({ state: 'detached' })
  assert.deepEqual(await bodyStyle(), ['crosshair', 'text'])
  assert.deepEqual(await page.evaluate(() => shellFixture.events.slice(6)), [
    'start', [20, false], 'end', 'start', 'end',
  ])
  await page.mouse.up()
})

test('设置壳使用显式 Loading 和标签，导航插槽及四套皮肤穿过 Teleport', options, async t => {
  const page = await startShellBrowser(t)
  const overlay = page.locator('.settings-modal-shell')
  const settingsBody = page.locator('.settings-modal')
  const close = page.getByRole('button', { name: '退出设置' })
  await page.evaluate(() => shellFixture.open(true))
  await page.getByRole('status', { name: '正在读取设置' }).locator('.t-loading').waitFor()
  await page.evaluate(() => shellFixture.open())
  await page.getByText('偏好', { exact: true }).click()
  assert.equal(await page.locator('.nav-icon[data-key="preferences"]').getAttribute('data-active'), 'true')
  assert.equal(await overlay.evaluate(el => el.parentElement === document.body), true)

  await page.emulateMedia({ reducedMotion: 'reduce' })
  assert.equal(await close.evaluate(el => getComputedStyle(el).transitionDuration), '0s')
  for (const [skin, mode, sidebar, hover, success] of [
    ['edu', 'light', 'rgb(249, 249, 249)', 'rgb(243, 243, 243)', 'rgb(0, 168, 112)'],
    ['edu', 'dark', 'rgb(24, 24, 24)', 'rgb(44, 44, 44)', 'rgb(5, 148, 101)'],
    ['sales', 'light', 'rgb(247, 249, 251)', 'rgb(241, 245, 249)', 'rgb(0, 168, 112)'],
    ['sales', 'dark', 'rgb(24, 24, 24)', 'rgb(44, 44, 44)', 'rgb(5, 148, 101)'],
  ]) {
    await page.evaluate(([skin, mode]) => {
      document.documentElement.dataset.wbSkin = skin
      document.documentElement.setAttribute('theme-mode', mode)
    }, [skin, mode])
    await close.hover()
    assert.deepEqual(await page.evaluate(() => {
      const style = (selector) => getComputedStyle(document.querySelector(selector))
      const modal = style('.settings-modal')
      return [
        style('.settings-sidebar').backgroundColor,
        style('.close-btn').backgroundColor,
        style('.settings-footer-note__icon').color,
        modal.borderRadius,
        style('.nav-badge').fontSize,
        modal.boxShadow,
      ]
    }), [
      sidebar, hover, success, '12px', '11px',
      'rgba(0, 0, 0, 0.05) 0px 6px 30px 5px, rgba(0, 0, 0, 0.04) 0px 16px 24px 2px, rgba(0, 0, 0, 0.08) 0px 8px 10px -5px',
    ], skin + '/' + mode)
  }
  await settingsBody.click({ position: { x: 250, y: 10 } })
  assert.equal(await overlay.count(), 1)
  await close.click()
  await overlay.waitFor({ state: 'detached' })
  await page.evaluate(() => shellFixture.open(false, true))
  await page.getByRole('button', { name: '自定义导航' }).waitFor()
  assert.equal(await page.getByText('偏好', { exact: true }).count(), 0)
  await overlay.click({ position: { x: 2, y: 2 } })
  await overlay.waitFor({ state: 'detached' })
})

test('未保存确认保持防重入和回调顺序，Esc 避让上层 TDesign 弹窗及自绘浮层', options, async t => {
  const page = await startShellBrowser(t)
  await page.getByRole('button', { name: '打开设置' }).click()
  const overlay = page.locator('.settings-modal-shell')
  const confirm = page.locator('.t-dialog').filter({ hasText: '表单有改动' })
  await page.getByRole('textbox', { name: '内容' }).fill('新的内容')
  await page.evaluate(() => {
    shellFixture.requestClose()
    shellFixture.requestClose()
  })
  await confirm.waitFor()
  assert.equal(await confirm.count(), 1)
  await confirm.getByText('关闭后当前修改将丢失，确定要关闭吗？').waitFor()
  await confirm.getByRole('button', { name: '继续编辑' }).click()
  await confirm.waitFor({ state: 'detached' })
  assert.deepEqual(await page.evaluate(() => shellFixture.calls), [])
  assert.equal(await page.getByRole('textbox', { name: '内容' }).inputValue(), '新的内容')
  await page.evaluate(() => shellFixture.requestClose())
  await confirm.getByRole('button', { name: '舍弃内容' }).click()
  await overlay.waitFor({ state: 'detached' })
  assert.deepEqual(await page.evaluate(() => shellFixture.calls), ['close', 'after'])

  await page.evaluate(() => {
    shellFixture.markClean()
    shellFixture.open()
    shellFixture.setIgnoreEscape(true)
  })
  await overlay.waitFor()
  await page.keyboard.press('Escape')
  assert.equal(await overlay.count(), 1)
  await page.evaluate(() => shellFixture.setIgnoreEscape(false))
  await page.getByRole('button', { name: '打开上层弹窗' }).click()
  const nested = page.locator('.t-dialog').filter({ hasText: '上层确认' })
  await nested.waitFor()
  await page.keyboard.press('Escape')
  await nested.waitFor({ state: 'detached' })
  assert.equal(await overlay.count(), 1)
  await page.keyboard.press('Escape')
  await overlay.waitFor({ state: 'detached' })
  assert.deepEqual(await page.evaluate(() => shellFixture.calls), ['close', 'after', 'close'])
})
