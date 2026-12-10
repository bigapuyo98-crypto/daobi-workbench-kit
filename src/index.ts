export const WORKBENCH_KIT_NAME = '@daobi/workbench-kit'

export type WorkbenchSkin = 'edu' | 'sales'
export type WorkbenchThemeMode = 'light' | 'dark'

export { default as EmptyState } from './components/EmptyState.vue'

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
