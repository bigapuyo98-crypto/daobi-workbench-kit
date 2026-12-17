import assert from 'node:assert/strict'
import test from 'node:test'
import {
  estimateRate, estimateRemainingSeconds, itemPhase, needsParsePolling,
  pickNextToStart, splitDuration, summarizeItems,
} from '../src/primitives/upload/uploadProgress.ts'

const item = (transfer, patch = {}) => ({
  id: '1', batchId: 'b', name: '课件.pdf', relativePath: '', size: 100, loaded: 0, transfer, ...patch,
})

test('排队、传输、等待响应与传输终态优先于解析状态', () => {
  for (const [transfer, loaded, expected] of [
    ['queued', 0, 'waiting'], ['uploading', 99, 'uploading'], ['uploading', 100, 'saving'],
    ['failed', 50, 'failed'], ['duplicate', 100, 'duplicate'], ['cancelled', 0, 'cancelled'],
  ]) {
    const row = item(transfer, { loaded, knowledgeId: 'existing', parseStatus: 'processing' })
    assert.equal(itemPhase(row), expected)
    assert.equal(needsParsePolling(row), false)
  }
  assert.equal(itemPhase(item('uploading', { size: 0 })), 'uploading')
})

test('后台优化已经可检索但仍轮询，删除中和已删除都退出轮询', () => {
  for (const [parseStatus, phase, poll] of [
    [undefined, 'parsing', true], ['pending', 'parsing', true], ['processing', 'parsing', true],
    ['finalizing', 'ready', true], ['completed', 'ready', false], ['failed', 'failed', false],
    ['cancelled', 'cancelled', false], ['deleting', 'cancelled', false], ['deleted', 'cancelled', false],
    ['unknown', 'parsing', false],
  ]) {
    const row = item('uploaded', { knowledgeId: 'k', parseStatus })
    assert.equal(itemPhase(row), phase, parseStatus)
    assert.equal(needsParsePolling(row), poll, parseStatus)
  }
  assert.equal(needsParsePolling(item('uploaded', { parseStatus: 'pending' })), false)
})

test('汇总区分已结算与实际发送的字节，进度不含取消项且保留等待占比', () => {
  const items = [
    item('uploaded', { parseStatus: 'finalizing' }), item('uploaded'), item('queued'),
    item('uploading', { loaded: 50 }), item('uploading', { loaded: 111 }), item('failed'),
    item('duplicate'), item('cancelled'), item('uploaded', { parseStatus: 'deleted' }),
  ]
  assert.deepEqual(summarizeItems(items), {
    total: 9, waiting: 1, uploading: 2, parsing: 1, ready: 1, failed: 1, duplicate: 1, cancelled: 2,
    transferSettled: 5, transferTotal: 8, uploaded: 3, totalBytes: 800, loadedBytes: 650, sentBytes: 550,
    retryable: 2, stage: 'uploading', bar: { ready: 1 / 7, active: 2.5 / 7, failed: 1 / 7, duplicate: 1 / 7 },
  })
})

test('所有传输结束后等待解析，解析失败不发起重传，空队列与全部取消无进度', () => {
  assert.equal(summarizeItems([item('queued')]).stage, 'uploading')
  assert.equal(summarizeItems([item('uploaded')]).stage, 'parsing')
  const done = summarizeItems([item('uploaded', { parseStatus: 'failed' })])
  assert.equal(done.stage, 'done')
  assert.equal(done.failed, 1)
  assert.equal(done.retryable, 0)
  for (const items of [[], [item('cancelled')], [item('uploading', { size: 0 })]]) {
    const { totalBytes, bar } = summarizeItems(items)
    assert.equal(totalBytes, 0)
    assert.deepEqual(bar, { ready: 0, active: 0, failed: 0, duplicate: 0 })
  }
})

test('并发空位按队列顺序补齐，避开在传和本轮已选的同键任务', () => {
  const running = item('uploading', { id: 'run', key: 'x' })
  const queue = ['x', 'a', 'a', 'b'].map((key, id) => item('queued', { id: String(id), key }))
  const items = [...queue, item('failed'), running]
  assert.deepEqual(pickNextToStart(items, 1), [])
  assert.deepEqual(pickNextToStart(items, 3), queue.slice(0, 2))
  const picked = pickNextToStart(items, 4, row => row.key)
  assert.deepEqual(picked, [queue[1], queue[3]])
  assert.equal(picked[0], queue[1])
})

test('速率忽略过期样本、首秒突发和字节回退，窗口边界计入', () => {
  const samples = [{ at: 0, bytes: 0 }, { at: 999, bytes: 1000 }, { at: 8999, bytes: 5000 }]
  for (const size of [0, 1, 2]) assert.equal(estimateRate(samples.slice(0, size)), 0)
  assert.equal(estimateRate(samples), 500)
  assert.equal(estimateRate(samples, 7999), 0)
  assert.equal(estimateRate([{ at: 0, bytes: 0 }, { at: 1000, bytes: 42 }]), 42)
  assert.equal(estimateRate([...samples, { at: 10_000, bytes: 10 }]), 0)
})

test('剩余时间在有速度和余量时向上取整，秒、分钟、小时分界沿用原格式', () => {
  assert.equal(estimateRemainingSeconds(123, 0), null)
  assert.equal(estimateRemainingSeconds(0, 10), null)
  assert.equal(estimateRemainingSeconds(123, 10), 13)
  for (const [seconds, unit, value] of [
    [1, 'seconds', 5], [41, 'seconds', 45], [55, 'seconds', 55], [56, 'minutes', 1],
    [610, 'minutes', 11], [3599, 'minutes', 60], [3600, 'hours', 1], [5400, 'hours', 1.5],
  ]) assert.deepEqual(splitDuration(seconds), { unit, value })
})
