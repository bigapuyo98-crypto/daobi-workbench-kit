import assert from 'node:assert/strict'
import test from 'node:test'
import { createAuthRefreshQueue, isStreamAuthError, StreamAuthError } from '../src/primitives/auth/createAuthRefreshQueue.ts'

const fresh = { token: 'fresh', refreshToken: 'rotated' }
const success = { success: true, data: fresh }

function session(refresh) {
  const tokens = { token: 'old', refreshToken: 'original' }
  const effects = []
  const queue = createAuthRefreshQueue({
    refresh,
    readTokens: () => ({ ...tokens }),
    writeTokens(data) { effects.push('write'); Object.assign(tokens, data) },
    clearAuthStorage() {
      effects.push('clear')
      tokens.token = tokens.refreshToken = null
    },
    onAuthCleared: () => effects.push('rotate'),
    redirectToLogin: () => effects.push('redirect'),
  })
  const runs = []
  const stream = (options = {}) => queue.runStreamWithAuthRetry({
    initialToken: tokens.token, isEmbed: false, isCurrent: () => true,
    refreshAccessToken: queue.refreshAccessTokenShared, reloginMessage: '重新登录',
    run: async token => {
      runs.push(token)
      if (token === 'old') throw new StreamAuthError(401)
      return token
    },
    ...options,
  })
  return { ...queue, tokens, effects, runs, stream }
}

test('HTTP 发出时绑定身份，区分同代轮换、重新登录和显式退出', async () => {
  const auth = session(async () => success)
  const check = auth.captureRequestIdentity()
  assert.equal(check(), false)
  await auth.refreshAccessTokenShared()
  assert.equal(check(), true)
  const rotated = auth.captureRequestIdentity()
  assert.equal(rotated(), false)
  auth.invalidateIdentity()
  assert.throws(rotated, { name: 'AbortError' })
  const next = auth.captureRequestIdentity()
  auth.tokens.refreshToken = 'other'
  assert.throws(next, { name: 'AbortError' })
})

test('HTTP 和流式请求只刷新一次，旧凭据轮换后重放一次', async () => {
  const pending = Promise.withResolvers()
  const requests = []
  const auth = session(token => { requests.push(token); return pending.promise })
  const first = auth.refreshAccessTokenShared()
  const stream = auth.stream()
  await Promise.resolve()
  pending.resolve(success)
  assert.deepEqual(await Promise.all([first, stream]), ['fresh', 'fresh'])
  assert.deepEqual(requests, ['original'])
  assert.deepEqual(auth.runs, ['old', 'fresh'])
  assert.deepEqual(auth.tokens, fresh)
  assert.deepEqual(auth.effects, ['write'])
})

test('旧登录的成功、拒绝和异常不能覆盖、清理新登录或放行旧请求', async () => {
  for (const settle of [p => p.resolve(success), p => p.resolve({ success: false, status: 401 }),
    p => p.reject({ status: 403 })]) {
    const pending = Promise.withResolvers()
    const auth = session(() => pending.promise)
    const requests = [auth.refreshAccessTokenShared(), auth.stream()]
    await Promise.resolve()
    auth.tokens.token = 'new-login'
    settle(pending)
    for (const result of await Promise.allSettled(requests)) {
      assert.equal(result.status, 'rejected')
      assert.equal(result.reason.name, 'AbortError')
    }
    assert.deepEqual(auth.tokens, { token: 'new-login', refreshToken: 'original' })
    assert.deepEqual(auth.effects, [])
    assert.deepEqual(auth.runs, ['old'])
  }
})

test('刷新令牌变化或显式失效后立刻另起刷新，旧请求结束不释放新锁', async () => {
  for (const invalidate of [auth => { auth.tokens.refreshToken = 'replacement' }, auth => auth.invalidateIdentity()]) {
    const first = Promise.withResolvers()
    const next = Promise.withResolvers()
    const calls = []
    const auth = session(token => {
      calls.push(token)
      return calls.length === 1 ? first.promise : next.promise
    })
    const old = auth.refreshAccessTokenShared()
    invalidate(auth)
    const current = auth.refreshAccessTokenShared()
    first.reject({ status: 401 })
    await assert.rejects(old, { name: 'AbortError' })
    const joined = auth.refreshAccessTokenShared()
    assert.deepEqual(calls, ['original', auth.tokens.refreshToken])
    next.resolve(success)
    assert.deepEqual(await Promise.all([current, joined]), ['fresh', 'fresh'])
    assert.deepEqual(auth.effects, ['write'])
  }
})

test('主动退出或外部清空后，晚到的刷新不能恢复凭据', async () => {
  for (const external of [true, false]) {
    const pending = Promise.withResolvers()
    const auth = session(() => pending.promise)
    const old = auth.refreshAccessTokenShared()
    if (external) auth.tokens.token = auth.tokens.refreshToken = null
    else auth.clearAuthStorage()
    pending.resolve(success)
    await assert.rejects(old, { name: 'AbortError' })
    assert.deepEqual(auth.effects, external ? [] : ['clear', 'rotate'])
    assert.deepEqual(auth.tokens, { token: null, refreshToken: null })
  }
})

test('缺少刷新凭据时不发请求，明确拒绝时只清理、轮换和跳转一次', async () => {
  const guest = session(() => assert.fail('访客没有刷新凭据'))
  guest.tokens.refreshToken = null
  const messages = { pleaseRelogin: '请登录', tokenRefreshFailed: '刷新失败' }
  await assert.rejects(guest.refreshAccessTokenShared({ messages }), /请登录/)
  assert.deepEqual(guest.effects, ['clear', 'rotate', 'redirect'])
  for (const status of [401, 403]) {
    const auth = session(async () => ({ success: false, status }))
    const requests = [auth.refreshAccessTokenShared({ messages }), auth.refreshAccessTokenShared()]
    await Promise.all(requests.map(request => assert.rejects(request, { status, message: '刷新失败' })))
    assert.deepEqual(auth.effects, ['clear', 'rotate', 'redirect'])
  }
})

test('临时故障保留身份，后续刷新可重试并沿用未轮换的刷新令牌', async () => {
  const auth = session(async () => { throw new Error('网络中断') })
  await assert.rejects(auth.stream(), /网络中断/)
  await assert.rejects(auth.refreshAccessTokenShared({
    refresh: async () => ({ success: false, status: 503, message: '维护中' }),
  }), { status: 503, message: '维护中' })
  assert.deepEqual(auth.effects, [])
  assert.equal(await auth.refreshAccessTokenShared({
    refresh: async () => ({ success: true, data: { token: 'new', refreshToken: '' } }),
  }), 'new')
  assert.deepEqual(auth.tokens, { token: 'new', refreshToken: 'original' })
})

test('流式首次握手或刷新等待中切换身份，均不能用新身份重放', async () => {
  for (const phase of ['handshake', 'refresh']) {
    const auth = session(() => assert.fail('旧请求不应触发新登录的刷新'))
    const old = auth.stream({ refreshAccessToken: async () => {
      assert.equal(phase, 'refresh')
      auth.invalidateIdentity()
      return 'new'
    } })
    if (phase === 'handshake') auth.tokens.token = 'new'
    await assert.rejects(old, { name: 'AbortError' })
    assert.deepEqual(auth.runs, ['old'])
  }
})

test('嵌入、取消和非鉴权异常不重放，第二次拒绝仅报错', async () => {
  assert.equal(isStreamAuthError({ name: 'StreamAuthError' }), true)
  assert.equal(isStreamAuthError(new Error('HTTP 401')), false)
  const auth = session(async () => success)
  await assert.rejects(auth.stream({ isEmbed: true }), StreamAuthError)
  let active = true
  assert.equal(await auth.stream({
    isCurrent: () => active,
    refreshAccessToken: async () => { active = false; return 'ignored' },
  }), undefined)
  assert.deepEqual(auth.runs, ['old', 'old'])
  await assert.rejects(auth.stream({ run: async () => { throw new Error('断开') } }), /断开/)
  assert.deepEqual(auth.effects, [])
  let count = 0
  await assert.rejects(auth.stream({ run: async () => { count++; throw new StreamAuthError(401) } }), /重新登录/)
  assert.equal(count, 2)
  assert.deepEqual(auth.effects, ['write'])
})

test('流式重试透传非鉴权异常，过期的发送不再刷新', async () => {
  const auth = session(async () => success)
  assert.equal(await auth.stream({ isCurrent: () => false }), undefined)
  assert.deepEqual(auth.effects, [])
  const failure = new Error('流中断')
  await assert.rejects(auth.stream({ run: async token => {
    if (token === 'old') throw new StreamAuthError(401)
    throw failure
  } }), error => error === failure)
})

test('缺少访问令牌的成功回包不写回，也不清理身份', async () => {
  const auth = session(async () => ({ success: true, data: { token: '', refreshToken: 'new' } }))
  await assert.rejects(auth.refreshAccessTokenShared(), /Token refresh failed/)
  assert.deepEqual(auth.effects, [])
})
