import assert from 'node:assert/strict'
import test from 'node:test'
import { startMediaTestBrowser } from './startMediaTestBrowser.mjs'

const inCI = Boolean(process.env.CI) && process.env.CI !== 'false'
const options = {
  skip: !inCI && (!process.env.WEKNORA_TEST_CHROMIUM || !process.env.WEKNORA_TEST_PLAYWRIGHT),
  timeout: 45_000,
}

test('连续阅读按位置渲染文字层，回滚与卸载释放离屏画布', options, async t => {
  const page = await startMediaTestBrowser(t, '', '/tests/pdf.fixture.html')
  await page.getByText('Page 1', { exact: true }).waitFor()
  const currentPage = page.getByRole('spinbutton', { name: '页码' })
  assert.equal(await currentPage.inputValue(), '1')
  assert.equal(await page.locator('.pdf-page-slot').count(), 10)
  assert.equal(await page.evaluate(() => window.target === document.querySelector('.pdf-scroll')), true)
  await page.evaluate(() => {
    window.first = document.querySelector('[data-page="1"] canvas')
    window.target.scrollTop = document.querySelector('[data-page="8"]').offsetTop
  })
  await page.getByText('Page 8', { exact: true }).waitFor()
  assert.equal(await currentPage.inputValue(), '8')
  assert.deepEqual(await page.evaluate(() => [first.isConnected, first.width, first.height]), [false, 0, 0])
  assert.deepEqual(await page.locator('.pdf-page-slot canvas').evaluateAll(nodes => nodes.map(n => n.closest('[data-page]').dataset.page)), ['7', '8', '9'])
  await page.evaluate(() => { window.target.scrollTop = 0 })
  await page.getByText('Page 1', { exact: true }).waitFor()
  assert.equal(await currentPage.inputValue(), '1')
  await page.evaluate(() => {
    window.first = document.querySelector('[data-page="1"] canvas')
    window.target.dispatchEvent(new Event('scroll'))
  })
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => resolve())))
  assert.equal(await page.evaluate(() => first === document.querySelector('[data-page="1"] canvas')), true)
  await page.evaluate(() => fixture.unmount())
  assert.deepEqual(await page.evaluate(() => [window.target, first.width, first.height]), [null, 0, 0])
})

test('抽屉在缩放和切换时保留正确的阅读位置，过期加载不能写回', options, async t => {
  const page = await startMediaTestBrowser(t, '', '/tests/pdf.fixture.html')
  await page.getByText('Page 1', { exact: true }).waitFor()
  await page.evaluate(() => {
    fixture.props.knowledgeDrawer = true
    fixture.props.scrollRoot = document.querySelector('#app')
  })
  await page.getByRole('button', { name: '下一页' }).click()
  await page.getByText('Page 2', { exact: true }).waitFor()
  await page.evaluate(() => fixture.viewer.value.captureReading())
  await page.getByRole('button', { name: '放大' }).click()
  await page.waitForFunction(() => {
    const controls = document.querySelector('.pdf-controls').getBoundingClientRect()
    const slot = document.querySelector('[data-page="2"]').getBoundingClientRect()
    return Math.abs(slot.top - controls.bottom - 16) <= 1
  })
  await page.evaluate(() => {
    fixture.props.loadSource = signal => new Promise(resolve => {
      window.delayed = { signal, resolve }
    })
  })
  await page.waitForFunction(() => window.delayed)
  assert.deepEqual(await page.evaluate(() => [target.id, target.scrollTop, document.querySelector('input').value, document.querySelectorAll('.pdf-page-slot canvas').length]), ['app', 0, '1', 0])
  await page.evaluate(() => { fixture.props.loadSource = fixture.sample })
  await page.getByText('Page 1', { exact: true }).waitFor()
  assert.equal(await page.evaluate(() => {
    delayed.resolve({ data: new Uint8Array() })
    return delayed.signal.aborted
  }), true)
  await page.getByRole('button', { name: '下一页' }).click()
  assert.equal(await page.getByRole('spinbutton').inputValue(), '2')
  assert.equal(await page.getByRole('alert').count(), 0)
})

test('仅显式注入时对 401 重取一次来源，禁下载时不提示下载', options, async t => {
  const page = await startMediaTestBrowser(t, '', '/tests/pdf.fixture.html')
  await page.getByText('Page 1', { exact: true }).waitFor()
  let requests = 0
  await page.route('**/preview.pdf', route => {
    requests++
    return route.fulfill({ status: 401, body: '' })
  })
  await page.evaluate(() => {
    window.refreshes = 0
    fixture.props.loadSource = () => ({ url: '/preview.pdf' })
  })
  const alert = page.getByRole('alert')
  await alert.waitFor()
  assert.match(await alert.textContent(), /登录已过期/)
  assert.equal(requests, 1)
  await page.evaluate(() => {
    fixture.props.onUnauthorizedRetry = async () => { window.refreshes++ }
    fixture.props.loadSource = () => ({ url: '/preview.pdf' })
  })
  await alert.waitFor()
  assert.equal(requests, 3)
  assert.equal(await page.evaluate(() => window.refreshes), 1)
  await page.evaluate(() => {
    fixture.props.allowDownload = false
    fixture.props.loadSource = () => { throw { name: 'PasswordException' } }
  })
  assert.match(await alert.textContent(), /当前账号无法直接预览/)
  assert.doesNotMatch(await alert.textContent(), /下载/)
  await page.evaluate(() => { fixture.props.loadSource = () => { throw { status: 403 } } })
  assert.match(await alert.textContent(), /没有权限/)
  assert.equal(await page.evaluate(() => window.refreshes), 1)
})

test('同文档刷新保留等待期间的前置区滚动位置', options, async t => {
  const page = await startMediaTestBrowser(t, '', '/tests/pdf.fixture.html')
  await page.getByText('Page 1', { exact: true }).waitFor()
  await page.evaluate(() => {
    const root = document.querySelector('#app')
    const meta = document.createElement('section')
    meta.style.height = 'calc(100vh + 100px)'
    root.prepend(meta)
    Object.assign(fixture.props, {
      knowledgeDrawer: true, scrollRoot: root, readingBlocks: [meta],
      onUnauthorizedRetry: () => new Promise(resolve => { window.resume = resolve }),
      loadSource() {
        if (!window.resume) throw { status: 401 }
        return fixture.sample()
      },
    })
  })
  await page.waitForFunction(() => window.resume && window.target.id === 'app')
  await page.evaluate(() => { window.target.scrollTop = 180 })
  await page.waitForFunction(() => window.target.scrollTop === 180)
  await page.evaluate(() => window.resume())
  await page.getByText('Page 1', { exact: true }).waitFor()
  assert.equal(await page.evaluate(() => window.target.scrollTop), 180)
})

test('刷新成功后调用原加载函数取得新参数，关闭期间的刷新不重放', options, async t => {
  const page = await startMediaTestBrowser(t, '', '/tests/pdf.fixture.html')
  await page.getByText('Page 1', { exact: true }).waitFor()
  await page.evaluate(() => {
    window.attempts = []
    window.refreshed = false
    fixture.props.onUnauthorizedRetry = async () => { window.refreshed = true }
    fixture.props.loadSource = () => {
      window.attempts.push(window.refreshed)
      if (!window.refreshed) throw { status: 401 }
      return fixture.sample()
    }
  })
  await page.waitForFunction(() => window.attempts.length >= 2)
  await page.getByText('Page 1', { exact: true }).waitFor()
  assert.deepEqual(await page.evaluate(() => window.attempts), [false, true])
  await page.evaluate(() => {
    fixture.props.onUnauthorizedRetry = () => new Promise(resolve => { window.finishRefresh = resolve })
    fixture.props.loadSource = () => {
      window.attempts.push(false)
      throw { status: 401 }
    }
  })
  await page.waitForFunction(() => window.finishRefresh !== undefined)
  await page.evaluate(() => { fixture.props.active = false })
  await page.evaluate(() => window.finishRefresh())
  assert.deepEqual(await page.evaluate(() => window.attempts), [false, true, false])
  assert.equal(await page.locator('.pdf-message, .pdf-page-slot').count(), 0)
})
