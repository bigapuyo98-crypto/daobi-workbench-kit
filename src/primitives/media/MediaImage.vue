<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowReactive, shallowRef, watch } from 'vue'
import { sharedMediaPool, type ActiveMediaUrl, type MediaUrlLease, type MediaVariant, type ReadMediaResource } from './mediaPool'
import { observeElementVisibility } from './observeElementVisibility'

const props = withDefaults(defineProps<{
  resourceKey: string
  accessScope?: AbortSignal | null
  read: ReadMediaResource
  variant?: MediaVariant
  eager?: boolean
  allowPlaceholder?: boolean
  alt?: string
  objectFit?: 'contain' | 'cover'
}>(), { variant: 'original', alt: '', objectFit: 'contain' })

type Frame = {
  variant: MediaVariant
  placeholder: boolean
  ready: boolean
  image?: ActiveMediaUrl
  lease?: MediaUrlLease
}

const element = ref<HTMLElement | null>(null)
const visible = ref(false)
const failed = ref(false)
const shown = shallowRef<Frame>()
const pending = shallowRef<Frame>()
const images = computed(() => [shown.value, pending.value].flatMap(frame => frame?.image ? [{ frame, image: frame.image }] : []))

function remove(frame: Frame | undefined) {
  if (!frame) return
  if (shown.value === frame) shown.value = undefined
  if (pending.value === frame) pending.value = undefined
  frame.lease?.release()
}

function clear() {
  remove(pending.value)
  remove(shown.value)
  failed.value = false
}

function publish(frame: Frame) {
  frame.ready = true
  if (pending.value !== frame) return
  const previous = shown.value
  pending.value = undefined
  shown.value = frame
  remove(previous)
}

function fail(frame: Frame) {
  remove(frame)
  if (!frame.placeholder && !shown.value) failed.value = true
}

function retain(scope: AbortSignal, variant: MediaVariant, placeholder: boolean) {
  const frame = shallowReactive<Frame>({ variant, placeholder, ready: false })
  if (placeholder) shown.value = frame
  else pending.value = frame
  const current = () => frame === shown.value || frame === pending.value
  const lease = sharedMediaPool.retainUrl(scope, props.resourceKey, {
    variant, read: props.read, priority: props.eager ? 'high' : 'normal',
    onUpdate(value) {
      if (!current()) return
      if (!value) {
        remove(frame)
        return
      }
      frame.image = value
      const previous = shown.value
      if (frame === pending.value && previous?.image?.url === value.url) {
        frame.ready = previous.ready
        pending.value = undefined
        shown.value = frame
        remove(previous)
      }
    },
    onError() { if (current()) fail(frame) },
  })
  if (current()) frame.lease = lease
  else lease.release()
}

function request(scope: AbortSignal, variant: MediaVariant) {
  const displayed = shown.value?.image?.resource.variant
  if (displayed === 'original' || pending.value?.image?.resource.variant === 'original' || pending.value?.variant === variant) return
  remove(pending.value)
  if (displayed === variant && !shown.value?.placeholder) return
  failed.value = false
  if (!shown.value && props.allowPlaceholder && variant !== 'thumb' && !sharedMediaPool.peekBlob(scope, props.resourceKey, variant)) {
    const thumb = sharedMediaPool.peekBlob(scope, props.resourceKey, 'thumb')
    if (thumb?.variant === 'thumb' && !thumb.cropped) retain(scope, 'thumb', true)
  }
  retain(scope, variant, false)
}

function onImageError(frame: Frame) {
  if (frame !== shown.value && frame !== pending.value) return
  frame.lease?.reject()
  fail(frame)
}

watch([element, () => props.eager], ([target, eager], _, onCleanup) => {
  if (!target) return
  visible.value = eager || typeof IntersectionObserver === 'undefined'
  if (visible.value) return
  const stop = observeElementVisibility(target, intersects => { visible.value = intersects })
  onCleanup(() => stop?.())
}, { flush: 'post' })

watch([visible, () => props.accessScope, () => props.resourceKey, () => props.read, () => props.variant],
  ([inView, scope, key, read, variant], [, oldScope, oldKey, oldRead]) => {
    if (!inView || !scope || scope.aborted || !key) {
      clear()
      return
    }
    if (scope !== oldScope || key !== oldKey || read !== oldRead) clear()
    request(scope, variant)
  },
)

onBeforeUnmount(clear)
</script>

<template>
  <span ref="element" class="wb-media-image">
    <img v-for="{ frame, image } in images" v-show="frame === shown && frame.ready" :key="image.url"
      :src="image.url" :alt="alt" :style="{ objectFit }" decoding="async" draggable="false"
      @load="publish(frame)" @error="onImageError(frame)" />
    <template v-if="!shown?.ready">
      <slot v-if="failed" name="error"><slot /></slot>
      <slot v-else name="loading"><slot /></slot>
    </template>
  </span>
</template>

<style scoped>
.wb-media-image,
.wb-media-image > img {
  display: block;
  width: 100%;
  height: 100%;
}
</style>
