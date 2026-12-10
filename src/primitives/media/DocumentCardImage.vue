<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import {
  isDocumentCardImage,
  retainDocumentCardImage,
  type ReadDocumentCardImage,
} from './documentCardImages'
import { observeDocumentCardImage } from './observeDocumentCardImage'

const props = defineProps<{
  documentId: string
  fileType?: string
  fileName?: string
  accessScope?: AbortSignal | null
  read: ReadDocumentCardImage
}>()

const element = ref<HTMLElement | null>(null)
const visible = ref(false)
const url = ref('')
const ready = ref(false)
const raster = computed(() => isDocumentCardImage(props.fileType, props.fileName))
let image: ReturnType<typeof retainDocumentCardImage>

watch(() => raster.value ? element.value : null, (target, _, onCleanup) => {
  if (!target) return
  const stop = observeDocumentCardImage(target, (intersects) => { visible.value = intersects })
  onCleanup(() => {
    stop?.()
    visible.value = false
  })
}, { flush: 'post' })

watch([visible, raster, () => props.accessScope, () => props.documentId, () => props.read],
  ([inView, supported, scope, documentId, read], _, onCleanup) => {
    if (!inView || !supported || !scope || !documentId) return
    image = retainDocumentCardImage(scope, documentId, read, nextUrl => {
      ready.value = false
      url.value = nextUrl
    })
    onCleanup(() => {
      image?.release()
      image = undefined
    })
  },
)

function isCurrentImage(event: Event) {
  return (event.currentTarget as HTMLImageElement).getAttribute('src') === url.value
}

function onImageLoad(event: Event) {
  if (isCurrentImage(event)) ready.value = true
}

function onImageError(event: Event) {
  if (isCurrentImage(event)) image?.rejectImage()
}
</script>

<template>
  <span ref="element" class="wb-document-card-image">
    <img v-if="url" v-show="ready" :key="url" :src="url" alt="" draggable="false"
      @load="onImageLoad" @error="onImageError" />
    <slot v-if="!ready" />
  </span>
</template>

<style scoped>
.wb-document-card-image,
.wb-document-card-image > img {
  display: block;
  width: 100%;
  height: 100%;
}

.wb-document-card-image > img {
  object-fit: contain;
}
</style>
