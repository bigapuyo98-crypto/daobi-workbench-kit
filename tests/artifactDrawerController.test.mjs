import assert from 'node:assert/strict'
import test from 'node:test'
import { ref } from 'vue'
import { useArtifactDrawerController } from '../src/primitives/shell/useArtifactDrawerController.ts'

test('无文件时忽略点击，流式消息切换后用最新标识切换侧栏或定位索引 0', () => {
  const calls = []
  const hasArtifacts = ref(false)
  const messageId = ref('streaming')
  const drawer = useArtifactDrawerController({
    hasArtifacts, messageId, embeddedMode: () => false,
    sandboxPanel: {
      toggleArtifacts: id => calls.push(['toggle', id]),
      open: (...args) => calls.push(args),
    },
  })
  drawer.openArtifactDrawer(0)
  assert.deepEqual(calls, [])
  hasArtifacts.value = true
  drawer.openArtifactDrawer()
  messageId.value = 'persisted'
  drawer.openArtifactDrawer(0)
  assert.deepEqual(calls, [
    ['toggle', 'streaming'], ['artifacts', { messageId: 'persisted', previewIndex: 0 }],
  ])
  assert.equal(drawer.showArtifactDrawer.value, false)
  assert.equal(drawer.artifactPreviewIndex.value, null)
})

test('嵌入或缺少侧栏时只操作抽屉，列表入口清除先前的预览定位', () => {
  for (const embedded of [true, false]) {
    const hasArtifacts = ref(false)
    const drawer = useArtifactDrawerController({
      hasArtifacts, messageId: ref('id'), embeddedMode: () => embedded,
      sandboxPanel: embedded ? { open: assert.fail, toggleArtifacts: assert.fail } : null,
    })
    drawer.openArtifactDrawer()
    assert.equal(drawer.showArtifactDrawer.value, false)
    hasArtifacts.value = true
    drawer.openArtifactDrawer(0)
    assert.equal(drawer.showArtifactDrawer.value, true)
    assert.equal(drawer.artifactPreviewIndex.value, 0)
    drawer.showArtifactDrawer.value = false
    drawer.openArtifactDrawer()
    assert.equal(drawer.showArtifactDrawer.value, true)
    assert.equal(drawer.artifactPreviewIndex.value, null)
  }
})
