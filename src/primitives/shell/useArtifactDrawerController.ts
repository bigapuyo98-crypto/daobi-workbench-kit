import { ref, type Ref } from 'vue'

export interface ArtifactDrawerOptions {
  hasArtifacts: Readonly<Ref<boolean>>
  messageId: Readonly<Ref<string>>
  embeddedMode: () => boolean | undefined
  sandboxPanel: {
    toggleArtifacts: (messageId: string) => void
    open: (tab: 'artifacts', focus: { messageId: string; previewIndex: number }) => void
  } | null
}

export function useArtifactDrawerController(options: ArtifactDrawerOptions) {
  const showArtifactDrawer = ref(false)
  const artifactPreviewIndex = ref<number | null>(null)

  function openArtifactDrawer(previewIndex: number | null = null) {
    if (!options.hasArtifacts.value) return
    const panel = options.sandboxPanel
    if (panel && !options.embeddedMode()) {
      const messageId = options.messageId.value
      if (previewIndex === null) panel.toggleArtifacts(messageId)
      else panel.open('artifacts', { messageId, previewIndex })
      return
    }
    artifactPreviewIndex.value = previewIndex
    showArtifactDrawer.value = true
  }

  return { showArtifactDrawer, artifactPreviewIndex, openArtifactDrawer }
}
