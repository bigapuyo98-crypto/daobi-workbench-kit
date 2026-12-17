import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { preview } from 'vite'

export async function startMediaTestBrowser(t, query = '', fixture = '/tests/mediaImage.fixture.html',
  viewport = { width: 1280, height: 800 }, timeout = 5000) {
  const { WEKNORA_TEST_CHROMIUM: executablePath, WEKNORA_TEST_PLAYWRIGHT: playwright } = process.env
  assert.ok(executablePath && playwright, '浏览器验收需要 WEKNORA_TEST_CHROMIUM 和 WEKNORA_TEST_PLAYWRIGHT')
  const { chromium } = await import(pathToFileURL(playwright).href)
  const server = await preview({
    configFile: false, appType: 'mpa', logLevel: 'error',
    build: { outDir: 'node_modules/.kit-fixtures' },
    preview: { host: '127.0.0.1', port: 0 },
  })
  t.after(() => server.close())
  const browser = await chromium.launch({ executablePath, headless: true })
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport })
  page.setDefaultTimeout(timeout)
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}${fixture}${query}`)
  return page
}
