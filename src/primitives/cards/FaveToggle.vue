<script setup lang="ts">
import { ref } from 'vue'
import { useFaveBurst } from '../motion/useFaveBurst'

const props = defineProps<{
  label: string
  pressed: boolean
  disabled?: boolean
  busy?: boolean
  count?: number
}>()
const emit = defineEmits<{ toggle: [play: (result: Promise<boolean>) => Promise<void>] }>()
const icon = ref<HTMLElement>()
const glyph = ref<HTMLElement>()
const burst = useFaveBurst()

function activate() {
  if (props.disabled || props.busy) return
  const select = !props.pressed
  emit('toggle', async result => {
    const run = select ? burst.playSelect(icon.value, glyph.value) : burst.playDeselect(glyph.value, icon.value)
    try {
      if (await result !== select) run.cancel()
    } catch (error) {
      run.cancel()
      throw error
    }
  })
}
</script>

<template>
  <button type="button" :aria-label="label" :aria-pressed="pressed" :disabled="disabled"
    :aria-busy="busy" :aria-disabled="disabled || busy" @click.stop="activate">
    <span ref="icon" class="fave-toggle__icon" aria-hidden="true">
      <span ref="glyph"><slot name="icon" :pressed="pressed" /></span>
    </span>
    <span v-if="count !== undefined" class="fave-toggle__count">{{ count }}</span>
  </button>
</template>

<style scoped>
.fave-toggle__icon { position: relative; display: inline-flex; align-items: center; justify-content: center; overflow: visible; }
.fave-toggle__icon > span { display: inline-flex; }
.fave-toggle__count { font-variant-numeric: tabular-nums; }
</style>
