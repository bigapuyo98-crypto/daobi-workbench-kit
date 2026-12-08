import assert from 'node:assert/strict'
import test from 'node:test'
import { createSSRApp, effectScope, h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import {
  acceptsMaterialFile,
  collectDroppedFiles,
  materialFileKey,
  materialFileSizeError,
  MaterialUploader,
  MaterialUploadList,
  ProgressRing,
  selectMaterialFiles,
  useMaterialUploadQueue,
} from '../dist/index.js'

function makeFile(name, path = '', type = 'application/pdf', content = 'x') {
  const value = new File([content], name, { type, lastModified: 1 })
  if (path) Object.defineProperty(value, 'webkitRelativePath', { value: path })
  return value
}

// --- materialFiles ---

test('materialFiles: 文件格式同时支持扩展名、MIME与类型通配符', () => {
  const image = makeFile('海报.PNG', '', 'image/png')
  for (const accept of ['', '.pdf, .png', 'image/png', 'image/*']) assert.equal(acceptsMaterialFile(image, accept), true)
  for (const accept of ['.pdf', 'application/pdf', 'audio/*']) assert.equal(acceptsMaterialFile(image, accept), false)
  assert.equal(acceptsMaterialFile(makeFile('伪图片', '', 'imagefake'), 'image/*'), false)
})

test('materialFiles: 目录保留同名文件的独立路径，重复选择只新增一次且说明原因', () => {
  const first = makeFile('指南.pdf', '资料/甲/指南.pdf')
  const second = makeFile('指南.pdf', '资料/乙/指南.pdf')
  const selection = selectMaterialFiles([first, second, second], [first], { accept: '.pdf' })
  assert.deepEqual(selection.files, [second])
  assert.equal(selection.message, '已跳过 2 份重复选择的文件')
  assert.notEqual(materialFileKey(first), materialFileKey(second))
  assert.notEqual(materialFileKey(first), materialFileKey(new File(['x'], '指南.pdf', { lastModified: 2 })))
})

test('materialFiles: 隐藏路径、系统文件和不支持的格式分别计数，合法文件不受影响', () => {
  const visible = makeFile('合同.PDF', '资料/合同.PDF')
  const result = selectMaterialFiles([
    visible,
    makeFile('.隐藏.pdf'),
    makeFile('a.pdf', '资料/.缓存/a.pdf'),
    makeFile('a.pdf', '__MACOSX/a.pdf'),
    makeFile('~$合同.pdf'),
    makeFile('Thumbs.db'),
    makeFile('desktop.ini'),
    makeFile('不支持.zip'),
  ], [], { accept: '.pdf' })
  assert.deepEqual(result.files, [visible])
  assert.equal(result.message, '已忽略 1 份不支持的文件、6 份隐藏或系统临时文件')
})

test('materialFiles: 空文件和大小边界在选择入口解释，动态上限按每个文件执行', () => {
  assert.equal(materialFileSizeError(makeFile('empty.pdf', '', '', ''), 1), '空文件无法上传')
  assert.equal(materialFileSizeError(makeFile('equal.pdf'), 1), '')
  assert.equal(materialFileSizeError(makeFile('large.pdf', '', '', 'xx'), 1), `文件不能超过 ${1 / 1024 ** 2} MiB`)
  const normal = makeFile('small.pdf')
  const large = makeFile('large.pdf', '', 'application/pdf', 'xx')
  const video = makeFile('video.mp4', '', 'video/mp4', 'xx')
  const result = selectMaterialFiles([normal, large, video], [], {
    maxBytes: current => current.type.startsWith('video/') ? 2 : 1,
  })
  assert.deepEqual(result.files, [normal, video])
  assert.match(result.message, /large.pdf：文件不能超过/)
})

test('materialFiles: 数量限制计入已有文件并明确反馈超出份数', () => {
  const existing = makeFile('已有.pdf')
  const first = makeFile('第一份.pdf')
  const second = makeFile('第二份.pdf')
  assert.deepEqual(selectMaterialFiles([first, second], [existing], { maxFiles: 2 }), {
    files: [first],
    message: '最多选择 2 份文件，1 份超过数量限制',
  })
  assert.deepEqual(selectMaterialFiles([first], [], { maxFiles: 0 }), {
    files: [],
    message: '最多选择 0 份文件，1 份超过数量限制',
  })
})

// --- collectDroppedFiles ---

function dropFile(name, content = 'x') {
  return new File([content], name)
}
function fileEntry(file) {
  return {
    isFile: true,
    isDirectory: false,
    name: file.name,
    file: (ok) => { queueMicrotask(() => ok(file)) },
  }
}
function dirEntry(name, children, batches) {
  return {
    isFile: false,
    isDirectory: true,
    name,
    createReader: () => {
      const pages = batches ?? [children]
      let index = 0
      return {
        readEntries: (ok) => {
          const page = index < pages.length ? pages[index] : []
          index += 1
          queueMicrotask(() => ok(page))
        },
      }
    },
  }
}
function phantomDirFile(name) { return new File([], name) }
function makeDragEvent(opts) {
  const items = opts.items.map((item) => ({
    kind: item.kind ?? 'file',
    webkitGetAsEntry: item.throwOnEntry
      ? () => { throw new Error('entry failed') }
      : item.entry === undefined
        ? undefined
        : () => item.entry,
    getAsFile: () => item.file ?? null,
  }))
  return { dataTransfer: { items, files: opts.files ?? [] } }
}
function relPath(file) { return file.webkitRelativePath || '' }

test('collectDroppedFiles: 拖拽目录递归枚举并设置 webkitRelativePath', async () => {
  const nested = dropFile('day-one.md')
  const readme = dropFile('README.md')
  const event = makeDragEvent({
    items: [{
      entry: dirEntry('handbook', [fileEntry(readme), dirEntry('onboarding', [fileEntry(nested)])]),
      file: phantomDirFile('handbook'),
    }],
    files: [phantomDirFile('handbook')],
  })
  const files = await collectDroppedFiles(event)
  assert.deepEqual(files.map(f => relPath(f) || f.name).sort(), ['handbook/README.md', 'handbook/onboarding/day-one.md'])
})

test('collectDroppedFiles: 空目录与全隐藏目录不回退到幽灵目录项', async () => {
  const emptyEvent = makeDragEvent({
    items: [{ entry: dirEntry('empty', []), file: phantomDirFile('empty') }],
    files: [phantomDirFile('empty')],
  })
  assert.deepEqual(await collectDroppedFiles(emptyEvent), [])

  const hiddenEvent = makeDragEvent({
    items: [{ entry: dirEntry('.git', [fileEntry(dropFile('HEAD'))]), file: phantomDirFile('.git') }],
    files: [phantomDirFile('.git')],
  })
  assert.deepEqual(await collectDroppedFiles(hiddenEvent), [])
})

test('collectDroppedFiles: 跳过目录内隐藏文件与隐藏子目录', async () => {
  const keep = dropFile('notes.md')
  const event = makeDragEvent({
    items: [{
      entry: dirEntry('docs', [
        fileEntry(keep),
        fileEntry(dropFile('.env')),
        dirEntry('.cache', [fileEntry(dropFile('index.json'))]),
      ]),
    }],
    files: [phantomDirFile('docs')],
  })
  const files = await collectDroppedFiles(event)
  assert.equal(files.length, 1)
  assert.equal(relPath(files[0]), 'docs/notes.md')
})

test('collectDroppedFiles: 顶层文件保留空相对路径，无 entry API 时回退 FileList', async () => {
  const file = dropFile('report.pdf')
  const topFiles = await collectDroppedFiles(makeDragEvent({ items: [{ entry: fileEntry(file), file }], files: [file] }))
  assert.equal(topFiles.length, 1)
  assert.equal(topFiles[0], file)
  assert.equal(relPath(topFiles[0]), '')

  const fallback = await collectDroppedFiles(makeDragEvent({ items: [{ file }], files: [file] }))
  assert.deepEqual(fallback, [file])
})

test('collectDroppedFiles: 文件与目录混合拖拽、异常容错与分批 readEntries', async () => {
  const loose = dropFile('loose.pdf')
  const nested = dropFile('inside.md')
  const mixed = await collectDroppedFiles(makeDragEvent({
    items: [
      { entry: fileEntry(loose), file: loose },
      { entry: dirEntry('docs', [fileEntry(nested)]), file: phantomDirFile('docs') },
    ],
    files: [loose, phantomDirFile('docs')],
  }))
  assert.equal(mixed.length, 2)
  assert.equal(relPath(mixed[0]), '')
  assert.equal(relPath(mixed[1]), 'docs/inside.md')

  const keep = dropFile('keep.md')
  const badDir = { isFile: false, isDirectory: true, name: 'bad', createReader: () => { throw new Error('no reader') } }
  assert.deepEqual(
    await collectDroppedFiles(makeDragEvent({
      items: [{ entry: badDir, file: phantomDirFile('bad') }, { entry: fileEntry(keep), file: keep }],
      files: [phantomDirFile('bad'), keep],
    })),
    [keep],
  )
  assert.deepEqual(
    await collectDroppedFiles(makeDragEvent({
      items: [{ throwOnEntry: true, file: null }, { entry: fileEntry(keep), file: keep }],
      files: [keep],
    })),
    [keep],
  )

  const a = dropFile('a.md')
  const b = dropFile('b.md')
  const drained = await collectDroppedFiles(makeDragEvent({
    items: [{ entry: dirEntry('docs', [], [[fileEntry(a)], [fileEntry(b)]]) }],
  }))
  assert.deepEqual(drained.map(relPath).sort(), ['docs/a.md', 'docs/b.md'])
})

// --- useMaterialUploadQueue ---

function createQueue() {
  const scope = effectScope()
  const upload = scope.run(() => useMaterialUploadQueue())
  assert.equal(upload.allUploaded.value, false)
  assert.equal(upload.completed.value, false)
  assert.deepEqual(upload.counts.value, { success: 0, failed: 0 })
  return { upload, close: () => scope.stop() }
}

test('useMaterialUploadQueue: 未开始时可安全重置与卸载，单文件成功即全部完成', async () => {
  const { upload, close } = createQueue()
  try {
    upload.add([new File(['x'], '未上传.pdf')])
    assert.doesNotThrow(() => upload.reset())
    assert.equal(upload.files.value.length, 0)
    upload.add([new File(['x'], '唯一文件.pdf')])
    await upload.run(async () => undefined)
    assert.equal(upload.allUploaded.value, true)
    assert.equal(upload.completed.value, true)
    assert.deepEqual(upload.counts.value, { success: 1, failed: 0 })
  } finally { close() }
})

test('useMaterialUploadQueue: 校验失败保留精确原因且不发送上传请求', async () => {
  const scope = effectScope()
  const expected = '图片和文档不能超过 20 MiB'
  const upload = scope.run(() => useMaterialUploadQueue({ validate: () => expected }))
  try {
    upload.add([new File(['x'], '超限.pdf')])
    await upload.run(async () => { assert.fail('校验失败不能发送上传请求') })
    assert.equal(upload.items.value[0].status, 'failed')
    assert.equal(upload.items.value[0].error, expected)
    assert.deepEqual(upload.counts.value, { success: 0, failed: 1 })
    assert.equal(upload.allUploaded.value, false)
  } finally { scope.stop() }
})

test('useMaterialUploadQueue: 上传前可移除，开始后冻结传输函数并只重试失败项', async () => {
  const { upload, close } = createQueue()
  try {
    const first = new File(['first'], '成功.pdf')
    const retry = new File(['retry'], '重试.pdf')
    const removed = new File(['removed'], '误选.pdf')
    upload.add([first, retry, removed, first])
    upload.remove(upload.items.value[2].id)
    assert.deepEqual(upload.files.value.map(file => file.name), ['成功.pdf', '重试.pdf'])
    const sent = []
    await upload.run(async file => {
      sent.push(`${file.name}:frozen`)
      if (file === retry && sent.length === 2) throw new Error('暂时失败')
    })
    assert.deepEqual(upload.counts.value, { success: 1, failed: 1 })
    upload.remove(upload.items.value[0].id)
    upload.add([removed])
    assert.equal(upload.items.value.length, 2)
    await upload.run(async () => { throw new Error('重试不应更换元数据或传输函数') })
    assert.deepEqual(sent, ['成功.pdf:frozen', '重试.pdf:frozen', '重试.pdf:frozen'])
    assert.equal(upload.allUploaded.value, true)
    assert.equal(upload.completed.value, true)
    assert.ok(upload.items.value.every(item => item.progress === 100))
  } finally { close() }
})

test('useMaterialUploadQueue: 进度有界、运行中防重入、reset 取消旧请求且隔离回调', async () => {
  const { upload, close } = createQueue()
  try {
    let release
    upload.add([new File(['x'], '上传中.pdf')])
    const running = upload.run(async (_, { onProgress }) => {
      onProgress(-1)
      assert.equal(upload.items.value[0].progress, 0)
      onProgress(150)
      assert.equal(upload.items.value[0].progress, 100)
      await new Promise(resolve => { release = resolve })
      throw new Error('网络错误')
    })
    await upload.run(async () => { assert.fail('运行中不能第二次开始') })
    release()
    await running
    assert.equal(upload.items.value[0].error, '网络错误')

    upload.reset()
    upload.add([new File(['a'], '旧文件.pdf'), new File(['b'], '不应发送.pdf')])
    let release2
    let progress2
    const sent = []
    const old = upload.run(async (file, context) => {
      sent.push(file.name)
      progress2 = context.onProgress
      await new Promise(resolve => { release2 = resolve })
      assert.equal(context.signal.aborted, true)
    })
    upload.reset()
    upload.add([new File(['new'], '新文件.pdf')])
    progress2(80)
    release2()
    await old
    assert.deepEqual(sent, ['旧文件.pdf'])
    assert.equal(upload.items.value[0].name, '新文件.pdf')
    assert.equal(upload.items.value[0].progress, undefined)
  } finally { close() }
})

// --- Vue 组件 SSR / ARIA / DOM 契约测试 ---

test('ProgressRing: 默认纯装饰 aria-hidden，传入 label 暴露 WAI-ARIA progressbar 与 indeterminate 语义', async () => {
  const decorative = await renderToString(createSSRApp({ render: () => h(ProgressRing, { value: 0.5 }) }))
  assert.match(decorative, /class="progress-ring"/)
  assert.match(decorative, /aria-hidden="true"/)
  assert.doesNotMatch(decorative, /role="progressbar"/)
  assert.match(decorative, /class="progress-ring-value"/)

  const zero = await renderToString(createSSRApp({ render: () => h(ProgressRing, { value: 0 }) }))
  assert.doesNotMatch(zero, /class="progress-ring-value"/)

  const determinate = await renderToString(createSSRApp({
    render: () => h(ProgressRing, { value: 0.426, label: '上传进度' }),
  }))
  assert.match(determinate, /role="progressbar"/)
  assert.match(determinate, /aria-label="上传进度"/)
  assert.match(determinate, /aria-valuemin="0"/)
  assert.match(determinate, /aria-valuemax="100"/)
  assert.match(determinate, /aria-valuenow="43"/)
  assert.doesNotMatch(determinate, /aria-hidden="true"/)

  const indeterminate = await renderToString(createSSRApp({
    render: () => h(ProgressRing, { indeterminate: true, label: '正在解析' }),
  }))
  assert.match(indeterminate, /progress-ring--indeterminate/)
  assert.match(indeterminate, /class="progress-ring-value"/)
  assert.match(indeterminate, /role="progressbar"/)
  assert.doesNotMatch(indeterminate, /aria-valuenow=/)
})

test('MaterialUploader & MaterialUploadList: 保留核心 DOM 类名、ARIA 属性与插槽渲染', async () => {
  const uploaderHtml = await renderToString(createSSRApp({
    render: () => h(MaterialUploader, { accept: '.pdf' }),
  }))
  assert.match(uploaderHtml, /class="material-uploader"/)
  assert.match(uploaderHtml, /aria-label="文件"/)
  assert.match(uploaderHtml, /aria-label="文件夹"/)
  assert.match(uploaderHtml, /选择文件/)
  assert.match(uploaderHtml, /选择文件夹/)

  const listHtml = await renderToString(createSSRApp({
    render: () => h(
      MaterialUploadList,
      {
        items: [
          { id: '1', name: 'a.pdf', status: 'uploading', progress: 45 },
          { id: '2', name: 'b.pdf', status: 'failed', error: '格式不支持' },
          { id: '3', name: 'c.pdf', status: 'pending' },
        ],
        retryable: true,
        removable: true,
      },
      {
        actions: ({ item }) => h('span', { class: 'custom-action' }, `act:${item.id}`),
      },
    ),
  }))
  assert.match(listHtml, /class="material-upload-list"/)
  assert.match(listHtml, /class="material-upload-list__name"/)
  assert.match(listHtml, /data-status="uploading"/)
  assert.match(listHtml, /data-status="failed"/)
  assert.match(listHtml, /role="alert"/)
  assert.match(listHtml, /格式不支持/)
  assert.match(listHtml, /aria-label="移除 c\.pdf"/)
  assert.match(listHtml, /act:1/)
})
