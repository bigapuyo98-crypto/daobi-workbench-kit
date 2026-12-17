export const WORKBENCH_KIT_NAME = '@daobi/workbench-kit'
export { decodePreviewText, prettyPrintJson } from './primitives/media/textPreview'

export type WorkbenchSkin = 'edu' | 'sales'
export type WorkbenchThemeMode = 'light' | 'dark'

export { default as EmptyState } from './components/EmptyState.vue'
export { default as UploadTaskPanelView, type UploadTaskPanelLabels } from './primitives/upload/UploadTaskPanelView.vue'
export * from './primitives/upload/uploadProgress'

export {
  createAuthRefreshQueue, isStreamAuthError, StreamAuthError,
  type AuthRefreshQueueOptions, type RefreshAccessTokenOptions, type TokenRefreshResult,
} from './primitives/auth/createAuthRefreshQueue'

export { default as FacetFilterBar } from './primitives/cards/FacetFilterBar.vue'
export { default as FaveToggle } from './primitives/cards/FaveToggle.vue'
export { default as FileCollectionShell } from './primitives/cards/FileCollectionShell.vue'
export { default as FileViewToggle, type FileViewMode } from './primitives/cards/FileViewToggle.vue'
export { default as MasonryCardWall } from './primitives/cards/MasonryCardWall.vue'
export { useFaveBurst, type FaveBurstRun } from './primitives/motion/useFaveBurst'

export {
  acceptsMaterialFile,
  materialFileKey,
  materialFileSizeError,
  selectMaterialFiles,
  type MaterialFileLimits,
} from './primitives/upload/materialFiles'

export {
  collectDroppedFiles,
  setRelativePath,
  traverseEntry,
} from './primitives/upload/collectDroppedFiles'

export {
  useMaterialUploadQueue,
  type MaterialTransport,
  type MaterialUploadItem,
  type MaterialUploadRow,
  type MaterialUploadStatus,
} from './primitives/upload/useMaterialUploadQueue'

export { default as MaterialUploadList } from './primitives/upload/MaterialUploadList.vue'
export { default as MaterialUploader, type MaterialUploaderExpose } from './primitives/upload/MaterialUploader.vue'
export { default as ProgressRing } from './primitives/upload/ProgressRing.vue'

export { default as DocumentCardImage } from './primitives/media/DocumentCardImage.vue'
export {
  createProtectedMediaPool,
  documentCardPool,
  sharedMediaPool,
  type ActiveMediaUrl,
  type LoadedMediaResource,
  type LoadMediaBlobOptions,
  type MediaFailurePolicy,
  type MediaPriority,
  type MediaUrlLease,
  type MediaVariant,
  type ProtectedMediaPool,
  type ProtectedMediaPoolConfig,
  type ReadMediaResource,
  type RetainMediaUrlOptions,
} from './primitives/media/mediaPool'
export {
  applyProtectedFile, isRasterProtectedFile, RESOURCE_PREVIEW_EVENT, responseFileName,
  type LoadedProtectedFile, type ResourcePreviewDetail,
} from './primitives/media/protectedResource'
export {
  acquireProtectedViewerUrl, clearProtectedMediaFailures, hydrateProtectedMedia, releaseProtectedMediaRoot, rewriteProtectedMediaHtml,
  type HydrateProtectedMediaOptions, type ProtectedMediaRequest, type ProtectedViewerUrl,
  type ProtectedViewerUrlOptions, type RewriteProtectedMediaOptions,
} from './primitives/media/protectedRichMedia'
export { useProtectedImageRecovery, type ProtectedImageRecoveryOptions } from './primitives/media/useProtectedImageRecovery'
export { default as MediaImage } from './primitives/media/MediaImage.vue'
export { observeElementVisibility } from './primitives/media/observeElementVisibility'
export {
  convertImageBlobToPng, copyImageBlobToClipboard, normalizeImageBlobToPng,
  type ClipboardCopyEnv, type ImageBlobSource,
} from './primitives/media/copyImageToClipboard'
export {
  useImageCopyAction, type ImageCopyLabels, type ImageCopyOptions, type ImageCopyState,
} from './primitives/media/useImageCopyAction'

export { default as PanelResizeHandle } from './primitives/shell/PanelResizeHandle.vue'
export { useArtifactDrawerController, type ArtifactDrawerOptions } from './primitives/shell/useArtifactDrawerController'
export {
  default as SettingsModalShell,
  type SettingsModalNavItem,
  type SettingsModalNavGroup,
  type SettingsModalShellLabels,
} from './primitives/shell/SettingsModalShell.vue'
export {
  useModalShell,
  type ModalShellLabels,
  type ModalShellOptions,
  type ModalShellController,
} from './primitives/shell/useModalShell'
export { useTextChangeMotion } from './primitives/motion/useTextChangeMotion'
export {
  default as CollapsibleText,
  type CollapsibleTextLabels,
} from './primitives/shell/CollapsibleText.vue'
