export type ImageBlobSource = Blob | (() => Promise<Blob>)

export interface ClipboardCopyEnv {
  isSecureContext?: boolean
  ClipboardItem?: typeof ClipboardItem
  write?: (items: ClipboardItem[]) => Promise<void>
  convertToPng?: (blob: Blob) => Promise<Blob>
}

class ImageCopyUserError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ImageCopyUserError'
  }
}

function drawCanvasToPng(source: CanvasImageSource, width: number, height: number): Promise<Blob> {
  if (width <= 0 || height <= 0) {
    throw new ImageCopyUserError('图片尺寸异常，无法复制，请下载原图后使用')
  }
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) {
    throw new ImageCopyUserError('浏览器画布不可用，无法转换图片格式，请右键图片复制')
  }
  context.drawImage(source, 0, 0, width, height)
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((png) => {
      if (png) resolve(png)
      else reject(new ImageCopyUserError('图片格式转换失败，请右键图片复制或下载原图'))
    }, 'image/png')
  })
}

async function convertViaImageElement(blob: Blob): Promise<Blob> {
  const url = URL.createObjectURL(blob)
  try {
    const image = new Image()
    image.decoding = 'async'
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve()
      image.onerror = () => reject(new ImageCopyUserError('图片解码失败，请重试或下载原图'))
      image.src = url
    })
    return await drawCanvasToPng(image, image.naturalWidth, image.naturalHeight)
  } finally {
    URL.revokeObjectURL(url)
  }
}

export async function convertImageBlobToPng(blob: Blob): Promise<Blob> {
  if (typeof createImageBitmap === 'function') {
    let bitmap: ImageBitmap | undefined
    try {
      bitmap = await createImageBitmap(blob)
      return await drawCanvasToPng(bitmap, bitmap.width, bitmap.height)
    } catch (error) {
      if (error instanceof ImageCopyUserError) throw error
      // 某些动图或编码格式下 createImageBitmap 可能失败，退回 HTMLImageElement 解码。
    } finally {
      bitmap?.close()
    }
  }
  return convertViaImageElement(blob)
}

export async function normalizeImageBlobToPng(
  blob: Blob,
  convertToPng: (source: Blob) => Promise<Blob> = convertImageBlobToPng,
): Promise<Blob> {
  if (blob.type === 'image/png') return blob
  return convertToPng(blob)
}

function defaultEnv() {
  return {
    isSecureContext: typeof window !== 'undefined' && window.isSecureContext,
    ClipboardItem: typeof ClipboardItem !== 'undefined' ? ClipboardItem : undefined,
    write: typeof navigator !== 'undefined' && navigator.clipboard?.write
      ? (items: ClipboardItem[]) => navigator.clipboard.write(items)
      : undefined,
    convertToPng: convertImageBlobToPng,
  }
}

function normalizeCopyError(error: unknown): Error {
  if (error instanceof ImageCopyUserError) return error
  if (error && typeof error === 'object' && 'name' in error) {
    if (error.name === 'AbortError') return error as Error
    if (error.name === 'NotAllowedError') {
      return new ImageCopyUserError('剪贴板权限被拒绝，请在浏览器允许剪贴板访问，或右键图片复制')
    }
  }
  return new ImageCopyUserError('复制图片失败，请重试或右键图片复制')
}

function writeClipboardSyncOrAsync(
  ClipboardItemCtor: typeof ClipboardItem,
  write: (items: ClipboardItem[]) => Promise<void>,
  source: ImageBlobSource,
  convertToPng: (blob: Blob) => Promise<Blob>,
): Promise<void> {
  if (source instanceof Blob && source.type === 'image/png') {
    return write([new ClipboardItemCtor({ 'image/png': source })])
  }
  let sourceError: unknown
  const pngPromise = Promise.resolve()
    .then(() => typeof source === 'function' ? source() : source)
    .then(blob => normalizeImageBlobToPng(blob, convertToPng))
    .catch(error => {
      sourceError = error
      throw error
    })
  // 若 write 提前拒绝，吸收来源随后发生的错误，避免全局 unhandledrejection。
  void pngPromise.catch(() => undefined)
  try {
    // 在用户点击的同步帧内写入 Promise<Blob>，保留浏览器手势激活态。
    return write([new ClipboardItemCtor({ 'image/png': pngPromise })]).catch(error => {
      throw sourceError ?? error
    })
  } catch (error) {
    if (!(error instanceof TypeError)) throw error
    return pngPromise.then(png => write([new ClipboardItemCtor({ 'image/png': png })]))
  }
}

export async function copyImageBlobToClipboard(source: ImageBlobSource, overrides?: ClipboardCopyEnv): Promise<void> {
  const env = { ...defaultEnv(), ...overrides }
  if (!env.ClipboardItem || !env.write) {
    throw new ImageCopyUserError(
      env.isSecureContext === false
        ? '当前页面非安全连接（HTTPS），无法直接复制图片，请右键图片复制或下载原图'
        : '当前浏览器不支持直接复制图片，请右键图片复制或下载原图',
    )
  }
  try {
    await writeClipboardSyncOrAsync(env.ClipboardItem, env.write, source, env.convertToPng)
  } catch (error) {
    throw normalizeCopyError(error)
  }
}
