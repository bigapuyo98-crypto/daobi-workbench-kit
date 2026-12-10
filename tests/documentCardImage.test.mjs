import assert from 'node:assert/strict'
import { resolveObjectURL } from 'node:buffer'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { isDocumentCardImage, retainDocumentCardImage } from '../src/primitives/media/documentCardImages.ts'

test('最后一张卡片离屏会取消仍在传输的原图', () => {
  let requests = 0
  let canceled = 0
  const scope = new AbortController()
  const image = retainDocumentCardImage(scope.signal, 'card', (_id, signal) => {
    requests++
    return new Promise((_, reject) => signal.addEventListener('abort', () => {
      canceled++
      reject(signal.reason)
    }, { once: true }))
  }, () => {})

  assert.equal(requests, 1, '可见的卡片已经启动读取')
  image.release()
  assert.equal(canceled, 1, '离屏将中止正在读取的原图')
  scope.abort()
})

const raster = new Blob(['image'], { type: 'image/png' })

function previewRequests(t) {
  const scope = new AbortController()
  const requests = []
  const displayed = new Map()
  const read = (id, signal) => new Promise((resolve, reject) => requests.push({ id, signal, resolve, reject }))
  const show = (id, label = id, signal = scope.signal) => retainDocumentCardImage(
    signal, id, read, url => url ? displayed.set(label, url) : displayed.delete(label),
  )
  t.after(async () => {
    scope.abort()
    for (const request of requests) request.resolve(raster)
    await setImmediate()
  })
  return { scope, requests, displayed, show }
}

test('只允许指定的栅格扩展名，保留显式类型优先和大小写兼容', () => {
  for (const extension of ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp']) {
    assert.equal(isDocumentCardImage(extension.toUpperCase()), true)
    assert.equal(isDocumentCardImage('', `image.${extension.toUpperCase()}`), true)
  }
  for (const extension of ['tiff', 'ico', 'avif', 'pdf', 'svg', '']) {
    assert.equal(isDocumentCardImage(extension), false)
  }
  assert.equal(isDocumentCardImage(undefined, 'image.SVG'), false)
  assert.equal(isDocumentCardImage(undefined, 'png'), false)
  assert.equal(isDocumentCardImage('pdf', 'image.png'), false)
  assert.equal(isDocumentCardImage(' .PNG ', 'image'), true)
  assert.equal(isDocumentCardImage('png', 'upload.SVG'), false)
  assert.equal(isDocumentCardImage('png', 'upload.svgz'), false)
})

test('最多四个在途读取，移除排队项和上个范围时，迟到结果不会回填', async t => {
  const { scope, requests, displayed, show } = previewRequests(t)
  const nextScope = new AbortController()
  t.after(() => nextScope.abort())
  const leases = new Map()
  for (const id of ['a', 'b', 'c', 'd', 'queued-offscreen', 'queued-next']) leases.set(id, show(id))
  const duplicate = show('d', 'another d')
  const started = () => requests.map(({ id }) => id)
  assert.deepEqual(started(), ['a', 'b', 'c', 'd'])
  leases.get('queued-offscreen').release()
  duplicate.release()
  assert.equal(requests[3].signal.aborted, false)
  requests[0].resolve(raster)
  await setImmediate()
  assert.deepEqual(started(), ['a', 'b', 'c', 'd', 'queued-next'])
  const urlA = displayed.get('a')
  assert.equal(resolveObjectURL(urlA).size, raster.size)
  leases.get('a').release()
  assert.equal(displayed.has('a'), false)
  assert.equal(resolveObjectURL(urlA), undefined)

  requests[1].resolve(raster)
  await setImmediate()
  const urlB = displayed.get('b')
  assert.equal(resolveObjectURL(urlB).size, raster.size)
  show('discard-on-reset')
  show('queued-at-reset')
  scope.abort()
  assert.equal(displayed.size, 0)
  assert.equal(resolveObjectURL(urlB), undefined)
  assert.ok(requests.slice(2).every(request => request.signal.aborted))
  assert.equal(show('not-allowed'), undefined)
  show('c', 'current c', nextScope.signal)
  assert.deepEqual(started(), ['a', 'b', 'c', 'd', 'queued-next', 'discard-on-reset'])
  requests[2].resolve(raster)
  await setImmediate()
  assert.equal(started().at(-1), 'c')
  assert.equal(displayed.size, 0)
  for (const request of requests.slice(3)) request.resolve(raster)
  await setImmediate()
  assert.deepEqual([...displayed.keys()], ['current c'])
  const urlC = displayed.get('current c')
  nextScope.abort()
  assert.equal(displayed.size, 0)
  assert.equal(resolveObjectURL(urlC), undefined)
})

test('同范围两张卡共用一次请求和一个 URL，回收以最后一个使用方为准', async t => {
  const { requests, displayed, show } = previewRequests(t)
  const first = show('shared', 'first')
  const second = show('shared', 'second')
  const third = show('shared', 'third')
  assert.deepEqual(requests.map(({ id }) => id), ['shared'])
  first.release()
  assert.equal(requests[0].signal.aborted, false)
  requests[0].resolve(raster)
  await setImmediate()
  const url = displayed.get('second')
  assert.equal(displayed.has('first'), false)
  assert.equal(displayed.get('third'), url)
  second.release()
  second.release()
  assert.equal(displayed.has('second'), false)
  assert.equal(resolveObjectURL(url).size, raster.size)
  third.release()
  assert.equal(resolveObjectURL(url), undefined)

  const revisit = show('shared', 'revisit')
  const newUrl = displayed.get('revisit')
  assert.notEqual(newUrl, url)
  assert.equal(resolveObjectURL(newUrl).size, raster.size)
  assert.equal(requests.length, 1)
  revisit.release()
})

test('读取失败保留文件图标且让下一张继续，不能解码的 Blob 不复用', async t => {
  const { requests, displayed, show } = previewRequests(t)
  for (const id of ['a', 'b', 'c', 'd']) show(id)
  const ok = show('ok')
  for (const request of requests) request.reject(new Error('preview unavailable'))
  await setImmediate()
  assert.equal(requests.at(-1).id, 'ok')
  assert.equal(displayed.size, 0)
  requests.at(-1).resolve(raster)
  await setImmediate()
  assert.deepEqual([...displayed.keys()], ['ok'])
  const url = displayed.get('ok')
  ok.rejectImage()
  assert.equal(displayed.size, 0)
  assert.equal(resolveObjectURL(url), undefined)
  ok.release()
  show('ok')
  assert.equal(requests.filter(({ id }) => id === 'ok').length, 2)
  requests.at(-1).resolve(new Blob(['<svg/>'], { type: 'image/svg+xml' }))
  await setImmediate()
  assert.equal(displayed.size, 0)
})

for (const [failure, failRead] of [
  ['读取失败', request => request.reject(new Error('preview unavailable'))],
  ['空 Blob', request => request.resolve(new Blob())],
  ['解码失败', request => request.resolve(raster)],
]) {
  test(`${failure}后首卡保持占位，新卡可重试同一文档`, async t => {
    const { requests, displayed, show } = previewRequests(t)
    const first = show('same', 'first')
    failRead(requests[0])
    await setImmediate()
    if (failure === '解码失败') {
      const brokenUrl = displayed.get('first')
      assert.ok(resolveObjectURL(brokenUrl))
      first.rejectImage()
      assert.equal(resolveObjectURL(brokenUrl), undefined)
    }
    assert.equal(displayed.has('first'), false)
    assert.equal(requests.length, 1, '首卡失败后保持占位')

    const retry = show('same', 'retry')
    assert.equal(requests.length, 2, '另一张卡可以重新读取')
    first.rejectImage()
    first.release()
    const joined = show('same', 'joined')
    assert.equal(requests.length, 2, '后来的卡合并到重试请求')
    assert.equal(requests[1].signal.aborted, false)
    requests[1].resolve(raster)
    await setImmediate()
    const retriedUrl = displayed.get('retry')
    assert.ok(resolveObjectURL(retriedUrl))
    assert.equal(displayed.get('joined'), retriedUrl)
    assert.equal(displayed.has('first'), false)
    retry.release()
    assert.ok(resolveObjectURL(retriedUrl))
    joined.release()
    assert.equal(resolveObjectURL(retriedUrl), undefined)
  })
}

test('同范围旧读取在取消后迟到失败，仍可合并到已经开始的新读取', async t => {
  const { requests, displayed, show } = previewRequests(t)
  const old = show('same', 'old')
  old.release()
  assert.equal(requests[0].signal.aborted, true)
  show('same', 'new')
  assert.equal(requests.length, 2)

  requests[0].reject(new Error('late failure'))
  await setImmediate()
  show('same', 'joined')
  assert.equal(requests.length, 2)
  requests[1].resolve(raster)
  await setImmediate()
  const url = displayed.get('new')
  assert.ok(resolveObjectURL(url))
  assert.deepEqual([...displayed], [['new', url], ['joined', url]])
})

test('缓存按实际字节淘汰，可见大原图离屏即释放', async t => {
  const { requests, displayed, show } = previewRequests(t)
  const sizes = { oldest: 9, recent: 8, oversize: 17 }
  for (const [id, mib] of Object.entries(sizes)) {
    const lease = show(id)
    requests.at(-1).resolve(new Blob([new Uint8Array(mib * 1024 * 1024)]))
    await setImmediate()
    const url = displayed.get(id)
    assert.equal(resolveObjectURL(url).size, mib * 1024 * 1024)
    lease.release()
    assert.equal(resolveObjectURL(url), undefined)
  }
  show('recent')
  assert.equal(requests.length, 3)
  assert.equal(resolveObjectURL(displayed.get('recent')).size, 8 * 1024 * 1024)
  show('oldest')
  show('oversize')
  assert.deepEqual(requests.slice(3).map(({ id }) => id), ['oldest', 'oversize'])
})

test('身份切换会丢弃同一文档的闲置 Blob，并对新范围独立读取', async t => {
  const { scope, requests, displayed, show } = previewRequests(t)
  const before = show('same')
  requests[0].resolve(raster)
  await setImmediate()
  const oldUrl = displayed.get('same')
  before.release()
  scope.abort()
  assert.equal(resolveObjectURL(oldUrl), undefined)
  assert.equal(show('same'), undefined)

  const next = new AbortController()
  t.after(() => next.abort())
  show('same', 'same', next.signal)
  assert.equal(requests.length, 2)
  assert.equal(displayed.size, 0)
  requests[1].resolve(raster)
  await setImmediate()
  assert.notEqual(displayed.get('same'), oldUrl)
})
