import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import test from 'node:test'
import { compileScript, compileTemplate, parse } from 'vue/compiler-sfc'

test('阅读器与画布可独立编译，认证、worker 和样式由宿主提供', () => {
  for (const filename of ['PdfViewer.vue', 'PdfPageCanvas.vue']) {
    const file = new URL('../src/primitives/pdf/' + filename, import.meta.url)
    assert.ok(existsSync(file), '缺少共享组件 ' + filename)
    const source = readFileSync(file, 'utf8')
    assert.doesNotMatch(source, /GlobalWorkerOptions|pdf_viewer\.css|localStorage|httpHeaders|withCredentials|@\//)
    const { descriptor, errors } = parse(source, { filename })
    assert.deepEqual(errors, [])
    const { bindings } = compileScript(descriptor, { id: filename })
    const template = compileTemplate({ source: descriptor.template.content, filename, id: filename, compilerOptions: { bindingMetadata: bindings } })
    assert.deepEqual(template.errors, [])
    if (filename === 'PdfPageCanvas.vue') {
      assert.doesNotMatch(source, /scrollTop|scrollIntoView/)
      assert.match(source, /new TextLayer/)
      assert.ok(source.includes('render?.cancel()'))
      assert.ok(source.includes('layer?.cancel()'))
      assert.ok(source.includes('pdfPage?.cleanup()'))
    } else {
      assert.match(source, /new IntersectionObserver/)
      assert.ok(source.includes('loadingTask?.destroy()'))
      assert.ok(source.includes('@scroll.passive="onScroll"'))
    }
  }
})
