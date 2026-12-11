import { watch } from 'vue'

export interface ProtectedImageRecoveryOptions {
  scopeKey: () => unknown
  ready: () => boolean
  recover: () => void | Promise<void>
}

export function useProtectedImageRecovery({ scopeKey, ready, recover }: ProtectedImageRecoveryOptions) {
  return watch([ready, scopeKey], ([done, scope], [wasDone, previousScope]) => {
    if ((done && !wasDone) || (wasDone !== undefined && scope !== previousScope)) return recover()
  }, { immediate: true, flush: 'post' })
}
