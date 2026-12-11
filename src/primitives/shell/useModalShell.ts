import { onBeforeUnmount, onMounted } from 'vue'
import { DialogPlugin } from 'tdesign-vue-next'

export interface ModalShellLabels {
  title: string
  body: string
  discard: string
  keepEditing: string
}

export interface ModalShellOptions {
  visible: () => boolean
  close: () => void
  /** 参与 dirty 比较的数据；不传则不做未保存提示 */
  snapshot?: () => unknown
  /** 返回 true 时跳过 Esc（例如组件内部自绘的弹层正打开） */
  ignoreEscape?: () => boolean
  labels?: Partial<ModalShellLabels>
}

export interface ModalShellController {
  requestClose: (afterClose?: unknown) => void
  markClean: () => void
  isDirty: () => boolean
}

function serialize(value: unknown): string {
  try {
    return JSON.stringify(value ?? null)
  } catch {
    return ''
  }
}

/** 页面上是否有 TDesign 的弹窗 / 抽屉 / 弹层处于打开状态 */
function hasOpenTDesignOverlay(): boolean {
  if (typeof document === 'undefined') return false
  const dialogCtx = document.querySelector<HTMLElement>('.t-dialog__ctx')
  if (dialogCtx && dialogCtx.style.display !== 'none') return true
  if (document.querySelector('.t-drawer--open')) return true
  const popups = document.querySelectorAll<HTMLElement>('.t-popup')
  for (const popup of popups) {
    if (popup.style.display !== 'none') return true
  }
  return false
}

export function useModalShell(options: ModalShellOptions): ModalShellController {
  let cleanSnapshot = serialize(options.snapshot?.())
  let confirming = false

  const markClean = () => {
    cleanSnapshot = serialize(options.snapshot?.())
  }

  const isDirty = () => {
    if (!options.snapshot) return false
    return serialize(options.snapshot()) !== cleanSnapshot
  }

  // Vue 模板直接绑定时也会传入 DOM 事件。
  const requestClose = (afterClose?: unknown) => {
    if (!options.visible() || confirming) return
    const close = () => {
      options.close()
      if (typeof afterClose === 'function') afterClose()
    }
    if (!isDirty()) {
      close()
      return
    }
    confirming = true
    const dialog = DialogPlugin.confirm({
      header: options.labels?.title ?? '有未保存的更改',
      body: options.labels?.body ?? '关闭后当前修改将丢失，确定要关闭吗？',
      theme: 'warning',
      confirmBtn: { content: options.labels?.discard ?? '放弃更改', theme: 'danger' },
      cancelBtn: options.labels?.keepEditing ?? '继续编辑',
      onConfirm: () => {
        confirming = false
        dialog.destroy()
        close()
      },
      onClose: () => {
        confirming = false
        dialog.destroy()
      },
    })
  }

  const onKeydown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || !options.visible()) return
    if (options.ignoreEscape?.()) return
    if (hasOpenTDesignOverlay()) return
    requestClose()
  }

  onMounted(() => window.addEventListener('keydown', onKeydown))
  onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown))

  return { requestClose, markClean, isDirty }
}
