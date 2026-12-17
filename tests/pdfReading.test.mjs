import assert from 'node:assert/strict'
import test from 'node:test'
import {
  TOP_GAP,
  computePdfBottomSpacer,
  computePdfTargetScrollTop,
  computePdfVisibleWindow,
  locatePdfReading,
  projectPdfReading,
  pickPdfCurrentPage,
} from '../src/primitives/pdf/pdfReadingModel.ts'
import { createPdfRenderQueue, pdfScrollWindow } from '../src/primitives/pdf/pdfWindowScheduler.ts'

test('重排只缩放页内比例，页间记录距下一页的有符号像素', () => {
  const slot = { page: 2, top: 154, bottom: 954 }
  const gap = locatePdfReading(slot, 130)
  assert.deepEqual(gap, { kind: 'gap', page: 2, offsetPx: -8 })
  assert.equal(TOP_GAP, 16)
  assert.equal(projectPdfReading(gap, 50, 1200, 96), 0)
  assert.equal(projectPdfReading(gap, 1800, 1200, 96), 1680)
  const middle = locatePdfReading(slot, 538)
  assert.deepEqual(middle, { kind: 'page', page: 2, fraction: 0.5 })
  assert.equal(projectPdfReading(middle, 1800, 1200, 96), 2288)
  assert.deepEqual(locatePdfReading(slot, 138), { kind: 'page', page: 2, fraction: 0 })
})

test('pickPdfCurrentPage 按扣除吸顶遮挡后的可见阅读线判页，短页缩放不跳页', () => {
  const boxes = [
    { page: 4, top: -50, bottom: 96 },
    { page: 5, top: 112, bottom: 258 },
    { page: 6, top: 274, bottom: 420 },
  ]
  assert.equal(pickPdfCurrentPage(boxes, 96, 1000), 5)
  assert.equal(pickPdfCurrentPage(boxes, 242, 420), 6)
  assert.equal(pickPdfCurrentPage(boxes, 242, 274), 5)
  assert.equal(pickPdfCurrentPage(boxes, 258, 274), 1)
})

test('computePdfVisibleWindow 覆盖所有可见页并向前后各扩 1 页，不截断前 3 页', () => {
  assert.deepEqual(computePdfVisibleWindow([1, 2, 3, 4, 5, 6, 7], 14), [1, 2, 3, 4, 5, 6, 7, 8])
  assert.deepEqual(computePdfVisibleWindow([13, 14], 14), [12, 13, 14])
  assert.deepEqual(computePdfVisibleWindow([], 14), [1, 2])
  assert.deepEqual(computePdfVisibleWindow([1], 0), [])
  assert.deepEqual(computePdfVisibleWindow([1], 1), [1])
  assert.deepEqual(computePdfVisibleWindow([0, 5, 15], 14), [4, 5, 6])
  assert.deepEqual(computePdfVisibleWindow([1, 14], 14), Array.from({ length: 14 }, (_, i) => i + 1))
})

test('computePdfBottomSpacer 计算动态底部留白以消除末页钳制，最小保留 16px', () => {
  assert.equal(computePdfBottomSpacer(904, 200), 688)
  assert.equal(computePdfBottomSpacer(904, 1200), 16)
  assert.equal(computePdfBottomSpacer(904, NaN), 16)
})

test('computePdfTargetScrollTop 扣除吸顶遮挡并保留 16px 顶部间距', () => {
  assert.equal(computePdfTargetScrollTop(1200, 0, 400, 96), 1088)
  assert.equal(computePdfTargetScrollTop(1200, 0.5, 400, 96), 1288)
  assert.equal(computePdfTargetScrollTop(50, 0, 400, 96), 0)
})

test('普通阅读窗口随翻页前后移动，首末页只预取一侧', () => {
  assert.deepEqual(pdfScrollWindow([1], 100), [1, 2])
  assert.deepEqual(pdfScrollWindow([2], 100), [1, 2, 3])
  assert.deepEqual(pdfScrollWindow([8, 9], 100), [7, 8, 9, 10])
  assert.deepEqual(pdfScrollWindow([2], 100), [1, 2, 3])
  assert.deepEqual(pdfScrollWindow([100], 100), [99, 100])
})
test('普通窗口排除非法页并限制大文档预取', () => {
  assert.deepEqual(pdfScrollWindow([0, -1, NaN, 1.5, 1001], 1000), [1, 2])
  assert.deepEqual(pdfScrollWindow([1], 1), [1])
  assert.deepEqual(pdfScrollWindow([1], 0), [])
  assert.ok(pdfScrollWindow(Array.from({ length: 1000 }, (_, n) => n + 1), 1000).length <= 5)
})
test('画布串行渲染，失败页不阻塞后续任务', async () => {
  const enqueue = createPdfRenderQueue()
  let active = 0
  let maximum = 0
  const order = []
  const job = (page) => async () => {
    maximum = Math.max(maximum, ++active)
    await Promise.resolve()
    order.push(page)
    active--
    if (page === 2) throw new Error('failed page')
    return page
  }
  const results = await Promise.allSettled([enqueue(job(1)), enqueue(job(2)), enqueue(job(3))])
  assert.equal(maximum, 1)
  assert.deepEqual(order, [1, 2, 3])
  assert.deepEqual(results.map(result => result.status), ['fulfilled', 'rejected', 'fulfilled'])
})
test('可见页优先于相邻预取，同级任务按入队顺序渲染', async () => {
  const enqueue = createPdfRenderQueue()
  const order = []
  await Promise.all([
    enqueue(async () => { order.push(99) }, 1),
    enqueue(async () => { order.push(100) }, 0),
    enqueue(async () => { order.push(101) }, 1),
  ])
  assert.deepEqual(order, [100, 99, 101])
})
