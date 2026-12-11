import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createServer } from 'vite'

export async function startMediaTestBrowser(t, query = '', fixture = '/tests/mediaImage.fixture.html') {
  const { WEKNORA_TEST_CHROMIUM: executablePath, WEKNORA_TEST_PLAYWRIGHT: playwright } = process.env
  assert.ok(executablePath && playwright, '浏览器验收需要 WEKNORA_TEST_CHROMIUM 和 WEKNORA_TEST_PLAYWRIGHT')
  const { chromium } = await import(pathToFileURL(playwright).href)
  const cacheDir = await mkdtemp(join(tmpdir(), 'kit-media-vite-'))
  let server, browser
  t.after(async () => {
    try {
      await browser?.close()
      await server?.close()
    } finally {
      await rm(cacheDir, { recursive: true })
    }
  })
  server = await createServer({
    root: fileURLToPath(new URL('..', import.meta.url)),
    cacheDir, logLevel: 'error',
    optimizeDeps: { noDiscovery: true, include: ['vue', 'tdesign-vue-next'] },
    server: { host: '127.0.0.1', port: 0, hmr: false },
  })
  await server.listen()
  browser = await chromium.launch({ executablePath, headless: true })
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
  page.setDefaultTimeout(5000)
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}${fixture}${query}`)
  return page
}
