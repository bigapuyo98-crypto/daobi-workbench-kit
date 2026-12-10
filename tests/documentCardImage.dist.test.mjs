import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { createSSRApp, h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { DocumentCardImage } from '../dist/index.js'

test('构建产物公开 DocumentCardImage，服务端渲染占位且不读取图片', async () => {
  let reads = 0
  const html = await renderToString(createSSRApp({
    render: () => h(DocumentCardImage, {
      documentId: 'card',
      fileName: 'original.PNG',
      accessScope: new AbortController().signal,
      read: async () => { reads++; return new Blob() },
    }, {
      default: () => h('i', { class: 'file-icon' }, 'PNG'),
    }),
  }))
  assert.match(html, /class="wb-document-card-image"/)
  assert.match(html, /<i class="file-icon"[^>]*>PNG<\/i>/)
  assert.doesNotMatch(html, /<img\b/)
  assert.equal(reads, 0)
})

test('构建样式包含文档卡图片的固定占位尺寸和等比缩放', () => {
  const css = readFileSync(new URL('../dist/style.css', import.meta.url), 'utf8')
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter(([, selectors]) => selectors.includes('.wb-document-card-image'))
  assert.ok(rules.some(([, , declarations]) =>
    /\bwidth:\s*100%/.test(declarations) && /\bheight:\s*100%/.test(declarations)))
  assert.ok(rules.some(([, selectors, declarations]) =>
    />\s*img\b/.test(selectors) && /\bobject-fit:\s*contain\b/.test(declarations)))
})
