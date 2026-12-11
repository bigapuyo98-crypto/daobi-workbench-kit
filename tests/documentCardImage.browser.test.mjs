import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createServer } from 'vite'

const { WEKNORA_TEST_CHROMIUM: executablePath, WEKNORA_TEST_PLAYWRIGHT: playwright } = process.env
const inCI = Boolean(process.env.CI) && process.env.CI !== 'false'

test('桌面滚动按需取图，错误保留占位，解除范围时释放共享 URL', {
  skip: !inCI && (!executablePath || !playwright), timeout: 40_000,
}, async t => {
  assert.ok(executablePath && playwright, 'CI 必须设置 WEKNORA_TEST_CHROMIUM 和 WEKNORA_TEST_PLAYWRIGHT')
  const { chromium } = await import(pathToFileURL(playwright).href)
  const root = fileURLToPath(new URL('..', import.meta.url))
  const cacheDir = await mkdtemp(join(tmpdir(), 'kit-document-card-vite-'))
  let browser, server
  try {
    server = await createServer({
      root, cacheDir, logLevel: 'error',
      optimizeDeps: { noDiscovery: true, include: ['vue', 'tdesign-vue-next'] },
      server: { host: '127.0.0.1', port: 0, hmr: false },
    })
    await server.listen()
    browser = await chromium.launch({ executablePath, headless: true })
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
    page.setDefaultTimeout(8_000)
    const url = 'http://127.0.0.1:' + server.httpServer.address().port
    await page.goto(url + '/tests/documentCardImage.fixture.html')
    await page.waitForFunction(() => window.requests?.includes('near'))
    for (const id of ['primary', 'duplicate', 'broken', 'offline', 'pdf', 'svg', 'inflight']) {
      await page.locator('#' + id + ' .file-icon').waitFor()
    }
    await page.locator('#broken img').waitFor({ state: 'detached' })
    assert.deepEqual((await page.evaluate(() => window.requests)).sort(), ['broken', 'inflight', 'near', 'offline', 'primary'])
    const before = await page.locator('#primary .wb-document-card-image').boundingBox()
    await page.locator('#complete').click()
    await page.locator('#primary img').waitFor()
    const objectUrl = await page.locator('#primary img').getAttribute('src')
    assert.equal(await page.locator('#duplicate img').getAttribute('src'), objectUrl)
    assert.equal(await page.locator('#primary img').evaluate(img => img.naturalWidth), 1)
    assert.deepEqual(await page.locator('#primary .wb-document-card-image').boundingBox(), before)

    await page.locator('#scroller').evaluate(el => { el.scrollTop = el.scrollHeight })
    await page.locator('#far img').waitFor()
    await page.waitForFunction(() => window.canceled)
    assert.equal(await page.locator('#primary img').count(), 0)
    assert.equal(await page.evaluate(url => fetch(url).then(() => true, () => false), objectUrl), false)

    const farUrl = await page.locator('#far img').getAttribute('src')
    await page.locator('#leave-scope').click()
    await page.locator('#far .file-icon').waitFor()
    assert.equal(await page.evaluate(url => fetch(url).then(() => true, () => false), farUrl), false)
    assert.equal(await page.locator('img').count(), 0)

    await t.test('滚动容器贴底时预取视口下方 160px 内的图片', async () => {
      await page.goto(url + '/tests/documentCardImage.fixture.html?viewport-edge')
      const geometry = await page.locator('#near .wb-document-card-image').evaluate(target => {
        const scroller = document.querySelector('#scroller')
        const { top, bottom } = target.getBoundingClientRect()
        const outside = document.querySelector('#outside .wb-document-card-image')
        return {
          top, bottom, outsideTop: outside.getBoundingClientRect().top, viewportBottom: innerHeight,
          scrollerBottom: scroller.getBoundingClientRect().bottom, scrollTop: scroller.scrollTop,
        }
      })
      assert.equal(geometry.scrollerBottom, geometry.viewportBottom)
      assert.equal(geometry.scrollTop, 0)
      assert.ok(geometry.top > geometry.viewportBottom && geometry.bottom <= geometry.viewportBottom + 160)
      assert.ok(geometry.outsideTop > geometry.viewportBottom + 160 && geometry.outsideTop < geometry.viewportBottom + 180)
      assert.equal(await page.locator('#near img').evaluate(async img => { await img.decode(); return img.naturalWidth }), 1)
      assert.deepEqual(await page.evaluate(() => window.requests.toSorted()), ['broken', 'inflight', 'near', 'offline', 'primary'])
    })
  } finally {
    await browser?.close()
    await server?.close()
    await rm(cacheDir, { recursive: true })
  }
})
