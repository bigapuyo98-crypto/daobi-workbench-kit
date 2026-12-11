import assert from 'node:assert/strict'
import { resolveObjectURL } from 'node:buffer'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import * as kit from '../src/primitives/media/mediaPool.ts'

function resource(variant = 'original', bytes = 1) {
  return { blob: new Blob([new Uint8Array(bytes)], { type: 'image/png' }), variant, cropped: false }
}

function controlledReads(t) {
  const requests = []
  const read = (key, variant, signal) => new Promise((resolve, reject) => {
    requests.push({ key, variant, signal, resolve, reject })
  })
  t.after(() => requests.forEach(request => request.resolve(resource())))
  return { requests, read }
}

test('文档池最多四路，共享池用第三路提升已排队的高优读取', async t => {
  const scope = new AbortController()
  assert.equal(typeof kit.documentCardPool?.loadBlob, 'function')
  assert.equal(typeof kit.sharedMediaPool?.loadBlob, 'function')
  t.after(() => scope.abort())
  const { requests, read } = controlledReads(t)
  const documentReads = ['a', 'b', 'c', 'd', 'e'].map(key => kit.documentCardPool.loadBlob(scope.signal, key, { read }))
  assert.deepEqual(requests.map(r => r.key), ['a', 'b', 'c', 'd'])
  requests.slice().forEach(r => r.resolve(resource()))
  await setImmediate()
  assert.equal(requests.at(-1).key, 'e')
  requests.at(-1).resolve(resource())
  await Promise.all(documentReads)

  const sharedReads = ['a', 'b', 'c', 'd'].map(key => kit.sharedMediaPool.loadBlob(scope.signal, key, { read }))
  assert.deepEqual(requests.slice(5).map(r => r.key), ['a', 'b'])
  const promoted = kit.sharedMediaPool.loadBlob(scope.signal, 'd', { priority: 'high', read })
  assert.deepEqual(requests.slice(5).map(r => r.key), ['a', 'b', 'd'])
  requests.slice(5).forEach(r => r.resolve(resource()))
  assert.equal(await promoted, await sharedReads[3])
  assert.equal(requests.at(-1).key, 'c')
  requests.at(-1).resolve(resource())
  await Promise.all(sharedReads)
})

test('闲置按实际返回档位计费，预算淘汰不撤销活跃查看器', async t => {
  const pool = kit.createProtectedMediaPool({
    normalConcurrent: 2, highPriorityReserve: 1, thumbIdleMaxEntries: 1,
    thumbIdleMaxBytes: 2, fullIdleMaxBytes: 4, maxEntryBytes: 4,
  })
  t.after(() => pool.disposeAll())
  const scope = new AbortController().signal
  const thumb = resource('thumb', 2)
  const original = resource('original', 4)
  const read = async key => key === 'thumb' ? thumb : original
  await pool.loadBlob(scope, 'thumb', { variant: 'thumb', read })
  let card
  const cardLease = pool.retainUrl(scope, 'fallback', { variant: 'thumb', read, onUpdate: value => { card = value } })
  await setImmediate()
  const url = card.url
  const viewer = pool.retainActiveUrl(scope, url, () => assert.fail('活跃查看器不参与淘汰'))
  cardLease.release()
  assert.ok(resolveObjectURL(url))
  await pool.loadBlob(scope, 'other', { read })
  assert.equal(pool.peekActiveUrl(scope, 'fallback').url, url)
  viewer.release()
  assert.equal(resolveObjectURL(url), undefined)
  assert.equal(pool.peekActiveUrl(scope, 'fallback'), undefined)
  assert.equal(pool.peekBlob(scope, 'fallback', 'thumb'), original)
  assert.equal(pool.peekBlob(scope, 'other'), undefined)
  assert.equal(pool.peekBlob(scope, 'thumb', 'thumb'), thumb)
})

test('并行身份与档位隔离，取消单个 Blob 订阅不影响租约，删除中止同键各档', async t => {
  const pool = kit.createProtectedMediaPool({ normalConcurrent: 4 })
  t.after(() => pool.disposeAll())
  const old = new AbortController()
  const current = new AbortController()
  const subscriber = new AbortController()
  const { requests, read } = controlledReads(t)
  let displayed
  pool.retainUrl(current.signal, 'same', { read, onUpdate: value => { displayed = value } })
  const detached = pool.loadBlob(current.signal, 'same', { read, signal: subscriber.signal })
  const oldOriginal = pool.loadBlob(old.signal, 'same', { read })
  const oldThumb = pool.loadBlob(old.signal, 'same', { variant: 'thumb', read })
  assert.equal(requests.length, 3)
  subscriber.abort()
  await assert.rejects(detached, { name: 'AbortError' })
  assert.equal(requests[0].signal.aborted, false)
  pool.evict(old.signal, 'same')
  await Promise.all([assert.rejects(oldOriginal, { name: 'AbortError' }), assert.rejects(oldThumb, { name: 'AbortError' })])
  assert.ok(requests.slice(1).every(r => r.signal.aborted))
  requests[0].resolve(resource())
  await setImmediate()
  assert.ok(displayed.url)
  assert.equal(pool.peekBlob(old.signal, 'same'), undefined)
  assert.equal(pool.retainActiveUrl(old.signal, displayed.url, () => {}), undefined)
  const url = displayed.url
  current.abort()
  assert.equal(displayed, undefined)
  assert.equal(resolveObjectURL(url), undefined)
  await assert.rejects(pool.loadBlob(current.signal, 'same', { read }), { name: 'AbortError' })
  await assert.rejects(pool.loadBlob(old.signal, 'same', { read, signal: subscriber.signal }), { name: 'AbortError' })
  assert.equal(requests.length, 3)
})

test('503 遵守 Retry-After 日期上限、秒数下限、默认退避与三次上限', async t => {
  const pool = kit.createProtectedMediaPool({ failurePolicy: 'transient-503' })
  t.after(() => pool.disposeAll())
  const now = Date.UTC(2026, 0, 1)
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now })
  const starts = []
  const retryAfter = ['0', new Date(now + 60_000).toUTCString(), 'invalid']
  const read = async () => {
    const value = retryAfter[starts.length]
    starts.push(Date.now() - now)
    throw { status: 503, headers: new Headers(value === undefined ? {} : { 'Retry-After': value }) }
  }
  const result = pool.loadBlob(new AbortController().signal, 'image', { read })
  const failed = assert.rejects(result, { status: 503 })
  for (const [index, waitMs] of [200, 5000, 2400].entries()) {
    await setImmediate()
    t.mock.timers.tick(waitMs - 1)
    await setImmediate()
    assert.equal(starts.length, index + 1)
    t.mock.timers.tick(1)
  }
  await failed
  assert.deepEqual(starts, [0, 200, 5200, 7600])

  const png = resource()
  let attempts = 0
  const finished = pool.loadBlob(new AbortController().signal, 'seconds', { read: async () => {
    if (++attempts === 1) throw { status: 503, retryAfter: '1' }
    return png
  } })
  await setImmediate()
  t.mock.timers.tick(999)
  await setImmediate()
  assert.equal(attempts, 1)
  t.mock.timers.tick(1)
  assert.equal(await finished, png)
})

test('取消 503 等待立即释放重试名额', async t => {
  const pool = kit.createProtectedMediaPool({ normalConcurrent: 1, failurePolicy: 'transient-503' })
  t.after(() => pool.disposeAll())
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const scope = new AbortController().signal
  const subscriber = new AbortController()
  let attempts = 0
  const result = pool.loadBlob(scope, 'retry', { signal: subscriber.signal, read: async () => {
    attempts++
    throw { $httpStatus: 503, retryAfter: '120' }
  } })
  const queued = pool.loadBlob(scope, 'next', { read: async () => resource() })
  await setImmediate()
  subscriber.abort()
  await assert.rejects(result, { name: 'AbortError' })
  assert.equal((await queued).variant, 'original')
  t.mock.timers.tick(5000)
  await setImmediate()
  assert.equal(attempts, 1)
})

test('失败判定后同步失效不会被迟到的冷却写入覆盖', async t => {
  const pool = kit.createProtectedMediaPool({ failurePolicy: 'streaming-cooldown' })
  t.after(() => pool.disposeAll())
  const scope = new AbortController().signal
  const { requests, read } = controlledReads(t)
  const first = pool.loadBlob(scope, 'image', { read })
  requests[0].reject({ status: 403 })
  queueMicrotask(() => pool.invalidateFailures(scope))
  await assert.rejects(first, { status: 403 })
  const next = pool.loadBlob(scope, 'image', { read })
  const fresh = resource()
  requests[1]?.resolve(fresh)
  assert.equal(await next, fresh)
})

test('首个订阅者在回调中释放超预算 Blob，其他订阅者仍可取得 URL', async t => {
  const pool = kit.createProtectedMediaPool({ maxEntryBytes: 1 })
  t.after(() => pool.disposeAll())
  const scope = new AbortController().signal
  const { requests, read } = controlledReads(t)
  const first = pool.retainUrl(scope, 'image', { read, onUpdate: value => {
    if (value) first.release()
  } })
  let shown
  const second = pool.retainUrl(scope, 'image', { read, onUpdate: value => { shown = value } })
  requests[0].resolve(resource('original', 2))
  await setImmediate()
  assert.equal(shown?.resource.blob.size, 2)
  assert.ok(resolveObjectURL(shown.url))
  second.release()
  assert.equal(pool.peekBlob(scope, 'image'), undefined)
})
