<template>
  <div class="wb-empty-state" :class="{ 'wb-empty-state--compact': compact }">
    <div v-if="$slots.icon || image" class="wb-empty-state__icon">
      <slot name="icon">
        <img v-if="image" :src="image" alt="" aria-hidden="true" />
      </slot>
    </div>
    <div class="wb-empty-state__title">{{ title }}</div>
    <div v-if="description || $slots.description" class="wb-empty-state__desc">
      <slot name="description">{{ description }}</slot>
    </div>
    <div v-if="$slots.default" class="wb-empty-state__actions">
      <slot />
    </div>
  </div>
</template>

<script setup lang="ts">
withDefaults(
  defineProps<{
    title: string
    description?: string
    image?: string
    compact?: boolean
  }>(),
  { description: '', image: '', compact: false },
)
</script>

<style scoped>
.wb-empty-state {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  text-align: center;
  padding: var(--wb-space-empty-y) var(--wb-space-empty-x);
}

.wb-empty-state--compact {
  padding: var(--wb-space-empty-compact-y) var(--wb-space-empty-compact-x);
}

.wb-empty-state__icon {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 64px;
  height: 64px;
  margin-bottom: var(--wb-space-4);
  border-radius: 50%;
  background: var(--wb-surface-secondary);
  color: var(--wb-text-muted);
  font-size: 30px;
}

.wb-empty-state__icon img {
  width: 40px;
  height: 40px;
}

.wb-empty-state--compact .wb-empty-state__icon {
  width: 48px;
  height: 48px;
  margin-bottom: var(--wb-space-3);
  font-size: 22px;
}

.wb-empty-state__title {
  color: var(--wb-text-primary);
  font-size: var(--wb-text-lg);
  font-weight: var(--wb-weight-title);
  line-height: 22px;
}

.wb-empty-state__desc {
  margin-top: 6px;
  max-width: 360px;
  color: var(--wb-text-secondary);
  font-size: var(--wb-text-md);
  line-height: 20px;
}

.wb-empty-state__actions {
  display: flex;
  align-items: center;
  gap: var(--wb-space-3);
  margin-top: var(--wb-space-5);
}
</style>
