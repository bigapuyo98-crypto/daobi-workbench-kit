export interface MaterialFileLimits {
  accept?: string
  maxFiles?: number
  maxBytes?: number | ((file: File) => number)
}

export function materialFileKey(file: File): string {
  return `${file.webkitRelativePath || file.name}\0${file.size}\0${file.lastModified}`
}

function hiddenFile(file: File): boolean {
  const path = file.webkitRelativePath || file.name
  return path.split('/').some(part => part.startsWith('.') || part === '__MACOSX') || /^(?:~\$|thumbs\.db$|desktop\.ini$)/i.test(file.name)
}

export function acceptsMaterialFile(file: File, accept = ''): boolean {
  const types = accept.toLowerCase().split(',').map(value => value.trim()).filter(Boolean)
  return !types.length || types.some(type => type.startsWith('.') ? file.name.toLowerCase().endsWith(type)
    : type.endsWith('/*') ? file.type.toLowerCase().startsWith(type.slice(0, -1)) : file.type.toLowerCase() === type)
}

export function materialFileSizeError(file: File, limit: number): string {
  if (!file.size) return '空文件无法上传'
  return file.size > limit ? `文件不能超过 ${limit / 1024 ** 2} MiB` : ''
}

export function selectMaterialFiles(files: File[], existing: File[], limits: MaterialFileLimits = {}) {
  const keys = new Set(existing.map(materialFileKey))
  const selected: File[] = [], problems: string[] = []
  let hidden = 0, unsupported = 0, duplicate = 0, excess = 0
  for (const file of files) {
    if (hiddenFile(file)) { hidden++; continue }
    if (!acceptsMaterialFile(file, limits.accept)) { unsupported++; continue }
    const key = materialFileKey(file)
    if (keys.has(key)) { duplicate++; continue }
    const limit = typeof limits.maxBytes === 'function' ? limits.maxBytes(file) : limits.maxBytes
    const error = limit === undefined ? '' : materialFileSizeError(file, limit)
    if (error) { problems.push(`${file.name}：${error}`); continue }
    if (existing.length + selected.length >= (limits.maxFiles ?? Infinity)) { excess++; continue }
    keys.add(key)
    selected.push(file)
  }
  const ignored = [unsupported ? `${unsupported} 份不支持的文件` : '', hidden ? `${hidden} 份隐藏或系统临时文件` : ''].filter(Boolean)
  if (ignored.length) problems.unshift(`已忽略 ${ignored.join('、')}`)
  if (duplicate) problems.push(`已跳过 ${duplicate} 份重复选择的文件`)
  if (excess) problems.push(`最多选择 ${limits.maxFiles} 份文件，${excess} 份超过数量限制`)
  return { files: selected, message: problems.join('；') }
}
