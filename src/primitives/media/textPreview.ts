export function decodePreviewText(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer)
  const decode = (encoding: string) => new TextDecoder(encoding, { fatal: true }).decode(bytes)
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return decode('utf-16le')
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return decode('utf-16be')
  try { return decode('utf-8') } catch { return decode('gb18030') }
}

export function prettyPrintJson(text: string): string {
  try {
    const value = JSON.parse(text)
    // 数字舍入或重复键会改变原文，只在序列化保留全部词法内容时排版。
    const compact = text.replace(/"(?:[^"\\]|\\.)*"|\s+/g, match => match.startsWith('"') ? match : '')
    return JSON.stringify(value) === compact ? JSON.stringify(value, null, 2) : text
  } catch {
    return text
  }
}
