import assert from 'node:assert/strict'
import test from 'node:test'
import { startMediaTestBrowser } from './startMediaTestBrowser.mjs'

test('MediaImage 视口、占位和切档', { timeout: 40_000 }, async t => {
  const page = await startMediaTestBrowser(t)
  await page.waitForFunction(() => window.mediaKit)
  assert.equal(await page.evaluate(() => Boolean(window.mediaKit.MediaImage)), true)

  await t.test('只展示未裁切的首帧，切档保持可见图直到新档可用且原图不降质', async () => {
    const image = page.locator('#viewer img:visible')
    await image.waitFor()
    await page.getByText('正在加载图片').waitFor()
    assert.equal(await page.locator('#cropped img').count(), 0)
    const placeholder = await image.getAttribute('src')
    assert.equal(await image.getAttribute('alt'), '查看器')
    await page.locator('#complete-preview').click()
    await page.waitForFunction(url => document.querySelector('#viewer img')?.src !== url, placeholder)
    const preview = await image.getAttribute('src')
    await page.locator('#upgrade').click()
    await page.waitForFunction(() => window.mediaFixture.requests.includes('viewer:original'))
    assert.equal(await image.getAttribute('src'), preview)
    assert.equal(await page.evaluate(url => fetch(url).then(r => r.ok, () => false), preview), true)
    await page.locator('#complete-original').click()
    await page.waitForFunction(url => document.querySelector('#viewer img')?.src !== url, preview)
    const original = await image.getAttribute('src')
    await page.locator('#downgrade').click()
    assert.equal(await image.getAttribute('src'), original)
    assert.equal(await page.evaluate(url => fetch(url).then(r => r.ok, () => false), preview), false)
    assert.deepEqual(await page.evaluate(() => window.mediaFixture.requests.filter(key => key.startsWith('viewer:'))), ['viewer:preview', 'viewer:original'])
  })

  await t.test('离屏前不读，入屏时取得 URL，离屏后释放自身租约', async () => {
    assert.equal(await page.evaluate(() => window.mediaFixture.requests.includes('lazy:original')), false)
    await page.getByText('等待进入视口').waitFor({ state: 'attached' })
    const lazy = page.locator('#lazy')
    await lazy.scrollIntoViewIfNeeded()
    const img = lazy.locator('img:visible')
    await img.waitFor()
    assert.equal(await img.evaluate(el => getComputedStyle(el).objectFit), 'cover')
    const url = await img.getAttribute('src')
    await page.evaluate(() => scrollTo(0, 0))
    await lazy.locator('img').waitFor({ state: 'detached' })
    assert.equal(await page.evaluate(src => fetch(src).then(r => r.ok, () => false), url), false)
  })

  await t.test('解码失败显示错误插槽并使 URL 失效，中止身份撤销在屏原图', async () => {
    const viewer = page.locator('#viewer img:visible')
    const original = await viewer.getAttribute('src')
    await page.evaluate(() => {
      window.mediaFixture.finish('cropped:preview')
    })
    const image = page.locator('#cropped img:visible')
    await image.waitFor()
    const bad = await image.getAttribute('src')
    await image.evaluate(el => el.dispatchEvent(new Event('error')))
    await page.getByText('图片读取失败').waitFor()
    assert.equal(await page.evaluate(url => fetch(url).then(r => r.ok, () => false), bad), false)
    await page.locator('#abort').click()
    await viewer.waitFor({ state: 'detached' })
    assert.equal(await page.evaluate(url => fetch(url).then(r => r.ok, () => false), original), false)
  })
})
