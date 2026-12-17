type Tokens = { token: string; refreshToken: string }

export type TokenRefreshResult = {
  success: boolean
  status?: number
  data?: Tokens
  message?: string
}

type Refresh = (refreshToken: string) => Promise<TokenRefreshResult>

export type RefreshAccessTokenOptions = {
  refresh?: Refresh
  messages?: { pleaseRelogin: string; tokenRefreshFailed: string }
}

export interface AuthRefreshQueueOptions {
  refresh: Refresh
  readTokens: () => { token: string | null; refreshToken: string | null }
  writeTokens: (tokens: Tokens) => void
  clearAuthStorage: () => void
  onAuthCleared: () => void
  redirectToLogin: () => void
}

export class StreamAuthError extends Error {
  readonly status: number

  constructor(status: number) {
    super(`HTTP ${status}`)
    this.name = 'StreamAuthError'
    this.status = status
  }
}

export function isStreamAuthError(error: unknown): boolean {
  return error instanceof StreamAuthError ||
    (typeof error === 'object' && error !== null && 'name' in error && error.name === 'StreamAuthError')
}

interface Generation {
  token: string | null
  refreshToken: string | null
  pending?: Promise<string>
}

function checkIdentity(owner: Generation, current: Generation) {
  if (owner !== current) throw new DOMException('身份已变更', 'AbortError')
}

function refreshedTokens(response: TokenRefreshResult, refreshToken: string, failureMessage: string): Tokens {
  if (!response.success || !response.data?.token) {
    throw Object.assign(new Error(response.message || failureMessage), { status: response.status })
  }
  return { token: response.data.token, refreshToken: response.data.refreshToken || refreshToken }
}

function credentialsRejected(error: unknown) {
  const status = (error as { status?: number } | null)?.status
  return status === 401 || status === 403
}

interface StreamRetryOptions<T> {
  run: (token: string) => Promise<T>
  initialToken: string
  isEmbed: boolean
  isCurrent: () => boolean
  refreshAccessToken: () => Promise<string>
  reloginMessage: string
}

async function retryStream<T>(identity: () => Generation, options: StreamRetryOptions<T>): Promise<T | undefined> {
  if (options.isEmbed) return options.run(options.initialToken)
  const owner = identity()
  try {
    return await options.run(options.initialToken)
  } catch (error) {
    if (!isStreamAuthError(error)) throw error
  }
  checkIdentity(owner, identity())
  if (!options.isCurrent()) return undefined
  const token = await options.refreshAccessToken()
  checkIdentity(owner, identity())
  if (!options.isCurrent()) return undefined
  try {
    return await options.run(token)
  } catch (error) {
    if (isStreamAuthError(error)) throw new Error(options.reloginMessage)
    throw error
  }
}

function createIdentityReader(readTokens: AuthRefreshQueueOptions['readTokens']) {
  let current: Generation | undefined

  // 同一轮刷新只更新自身快照。跨标签写入、退出和重新登录都会隔离旧请求。
  function identity(): Generation {
    const { token, refreshToken } = readTokens()
    if (current?.token !== token || current.refreshToken !== refreshToken) {
      current = { token, refreshToken }
    }
    return current
  }

  function invalidateIdentity() {
    current = undefined
  }

  return { identity, invalidateIdentity }
}

export function createAuthRefreshQueue(host: AuthRefreshQueueOptions) {
  const { identity, invalidateIdentity } = createIdentityReader(host.readTokens)

  function clearAuthStorage() {
    invalidateIdentity()
    host.clearAuthStorage()
    host.onAuthCleared()
  }

  function forceReloginRedirect() {
    clearAuthStorage()
    host.redirectToLogin()
  }

  async function refresh(owner: Generation, options: RefreshAccessTokenOptions) {
    const { refreshToken } = owner
    if (!refreshToken) {
      forceReloginRedirect()
      throw new Error(options.messages?.pleaseRelogin ?? 'Please log in again')
    }
    let tokens: Tokens
    try {
      const response = await (options.refresh ?? host.refresh)(refreshToken)
      tokens = refreshedTokens(response, refreshToken, options.messages?.tokenRefreshFailed ?? 'Token refresh failed')
    } catch (error) {
      checkIdentity(owner, identity())
      if (credentialsRejected(error)) forceReloginRedirect()
      throw error
    }
    checkIdentity(owner, identity())
    host.writeTokens(tokens)
    Object.assign(owner, tokens)
    return tokens.token
  }

  async function refreshAccessTokenShared(options: RefreshAccessTokenOptions = {}): Promise<string> {
    const owner = identity()
    owner.pending ??= refresh(owner, options).finally(() => { owner.pending = undefined })
    const token = await owner.pending
    checkIdentity(owner, identity())
    return token
  }

  // 同一登录内轮换凭据后，迟到的 401 可直接重发。另一登录必须终止。
  function captureRequestIdentity() {
    const owner = identity()
    const sentToken = owner.token
    return function hasRotatedToken() {
      checkIdentity(owner, identity())
      return owner.token !== sentToken
    }
  }

  return {
    captureRequestIdentity,
    refreshAccessTokenShared,
    runStreamWithAuthRetry: <T>(options: StreamRetryOptions<T>) => retryStream(identity, options),
    invalidateIdentity,
    clearAuthStorage,
    forceReloginRedirect,
  }
}
