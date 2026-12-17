import assert from 'node:assert/strict'
import test from 'node:test'
import { decodePreviewText, prettyPrintJson } from '../src/primitives/media/textPreview.ts'

test('中文预览按字节序标记读取 UTF-16，兼容 UTF-8 和 GB18030', () => {
  for (const bytes of [
    [0xff, 0xfe, 0x2d, 0x4e, 0x87, 0x65], [0xfe, 0xff, 0x4e, 0x2d, 0x65, 0x87],
    [0xd6, 0xd0, 0xce, 0xc4], new TextEncoder().encode('中文'),
  ]) assert.equal(decodePreviewText(Uint8Array.from(bytes).buffer), '中文')
  assert.throws(() => decodePreviewText(Uint8Array.of(0x81).buffer), TypeError)
})

test('格式化只调整空白，精度受损、重复键、坏行原样显示', () => {
  assert.equal(prettyPrintJson('{"a":1}'), '{\n  "a": 1\n}')
  for (const text of ['{"id":9007199254740993}', '0.1234567890123456789', '{"a":1,"a":2}', '{}\n{坏行}']) {
    assert.equal(prettyPrintJson(text), text)
  }
})
