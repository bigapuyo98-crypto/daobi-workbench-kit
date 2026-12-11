<template>
  <Teleport to="body">
    <Transition name="settings-modal-shell">
      <div v-if="visible" class="settings-modal-shell settings-overlay" :class="overlayClass" :style="{ zIndex }"
        @click.self="emit('close')">
        <div class="settings-modal">
          <div v-if="loading" class="editor-initializing" role="status" :aria-label="resolvedLabels.loading">
            <TLoading size="medium" :text="resolvedLabels.loading" />
          </div>

          <button class="close-btn" type="button" @click="emit('close')" :aria-label="resolvedLabels.close">
            <svg width="20" height="20" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
              <path d="M15 5L5 15M5 5L15 15" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
            </svg>
          </button>

          <div class="settings-container">
            <aside class="settings-sidebar">
              <div class="sidebar-header">
                <h2 class="sidebar-title">{{ title }}</h2>
                <slot name="sidebar-header-extra" />
              </div>
              <nav class="settings-nav" :data-guide="navGuide || undefined">
                <slot name="nav">
                  <template v-for="group in navGroups" :key="group.key">
                    <div class="nav-group-title">{{ group.label }}</div>
                    <div v-for="item in group.items" :key="item.key" :class="['nav-item', { active: modelValue === item.key }]"
                      :data-guide="navItemGuidePrefix ? `${navItemGuidePrefix}-${item.key}` : undefined"
                      @click="emit('update:modelValue', item.key)">
                      <slot name="nav-icon" :item="item" :active="modelValue === item.key" />
                      <span class="nav-label">{{ item.label }}</span>
                      <span v-if="showBadge(item)" :class="['nav-badge', item.badgeClass]">{{ item.badge }}</span>
                    </div>
                  </template>
                </slot>
              </nav>
            </aside>

            <div class="settings-content">
              <div class="settings-body">
                <slot />
              </div>
              <div v-if="$slots.footer || $slots['footer-note']" class="settings-footer">
                <slot name="footer-note" />
                <div class="settings-footer-actions">
                  <slot name="footer" />
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { Loading as TLoading } from 'tdesign-vue-next'

export interface SettingsModalNavItem {
  key: string
  label: string
  icon?: string
  badge?: number | string | null
  /** 额外的徽标 class，例如 'nav-badge-count' */
  badgeClass?: string
  /** 徽标为 0 时是否仍显示 */
  showZeroBadge?: boolean
  [extra: string]: unknown
}

export interface SettingsModalNavGroup {
  key: string
  label: string
  items: SettingsModalNavItem[]
}

export interface SettingsModalShellLabels {
  loading: string
  close: string
}

const props = withDefaults(
  defineProps<{
    visible: boolean
    title: string
    /** 当前分区 key（v-model） */
    modelValue?: string
    navGroups?: SettingsModalNavGroup[]
    loading?: boolean
    zIndex?: number
    overlayClass?: string
    navGuide?: string
    navItemGuidePrefix?: string
    labels?: Partial<SettingsModalShellLabels>
  }>(),
  {
    modelValue: '',
    navGroups: () => [],
    loading: false,
    zIndex: 1100,
    overlayClass: '',
    navGuide: '',
    navItemGuidePrefix: '',
  },
)

const resolvedLabels = computed(() => ({
  loading: props.labels?.loading ?? '加载中...',
  close: props.labels?.close ?? '关闭',
}))

const emit = defineEmits<{
  (e: 'update:modelValue', key: string): void
  (e: 'close'): void
}>()

function showBadge(item: SettingsModalNavItem): boolean {
  if (item.badge == null || item.badge === '') return false
  if (typeof item.badge === 'number' && item.badge <= 0) return !!item.showZeroBadge
  return true
}
</script>

<style>
.settings-modal-shell.settings-overlay {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.5);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  backdrop-filter: blur(4px);
  overscroll-behavior: none;
}

.settings-modal-shell .settings-modal {
  position: relative;
  width: 100%;
  max-width: 1080px;
  height: 780px;
  max-height: calc(100vh - 40px);
  background: var(--wb-surface-panel);
  border-radius: var(--wb-radius-modal);
  box-shadow: var(--wb-shadow-modal);
  overflow: hidden;
  display: flex;
  flex-direction: column;
}

.settings-modal-shell .editor-initializing {
  position: absolute;
  inset: 0;
  z-index: 20;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--wb-surface-panel);
}

.settings-modal-shell .close-btn {
  position: absolute;
  top: 16px;
  right: 16px;
  width: 32px;
  height: 32px;
  border: none;
  background: transparent;
  border-radius: var(--wb-radius-control-sm);
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--wb-text-secondary);
  transition: background var(--wb-motion-base) ease, color var(--wb-motion-base) ease;
  z-index: 10;
}

.settings-modal-shell .close-btn:hover {
  background: var(--wb-surface-panel-hover);
  color: var(--wb-text-primary);
}

.settings-modal-shell .settings-container {
  display: flex;
  height: 100%;
  width: 100%;
  overflow: hidden;
}

.settings-modal-shell .settings-sidebar {
  width: 208px;
  background-color: var(--wb-surface-modal-sidebar);
  border-right: 1px solid var(--wb-border-default);
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.settings-modal-shell .sidebar-header {
  padding: 16px 14px 12px;
  border-bottom: 1px solid var(--wb-border-default);
  flex-shrink: 0;
}

.settings-modal-shell .sidebar-title {
  margin: 0;
  font-size: var(--wb-text-lg);
  font-weight: 600;
  color: var(--wb-text-primary);
}

.settings-modal-shell .settings-nav {
  flex: 1;
  padding: 8px 8px 12px;
  overflow-y: auto;
  min-height: 0;
}

.settings-modal-shell .settings-nav::-webkit-scrollbar {
  width: 6px;
}

.settings-modal-shell .settings-nav::-webkit-scrollbar-track {
  background: var(--wb-surface-secondary);
}

.settings-modal-shell .settings-nav::-webkit-scrollbar-thumb {
  background: var(--wb-scrollbar-thumb);
  border-radius: 3px;
}

.settings-modal-shell .settings-nav::-webkit-scrollbar-thumb:hover {
  background: var(--wb-scrollbar-thumb-hover);
}

.settings-modal-shell .nav-group-title {
  padding: 8px 14px 2px;
  color: var(--wb-text-muted);
  font-size: var(--wb-text-xs);
  font-weight: 600;
  letter-spacing: 0.02em;
}

.settings-modal-shell .settings-nav > .nav-group-title:first-child {
  padding-top: 2px;
}

.settings-modal-shell .nav-item {
  display: flex;
  align-items: center;
  padding: 6px 12px;
  margin-bottom: 2px;
  border-radius: var(--wb-radius-control-sm);
  cursor: pointer;
  transition: background-color var(--wb-motion-base) ease, color var(--wb-motion-base) ease;
  font-size: var(--wb-text-md);
  color: var(--wb-text-primary);
  user-select: none;
}

.settings-modal-shell .nav-item:hover {
  background-color: var(--wb-surface-panel-hover);
  color: var(--wb-text-primary);
}

.settings-modal-shell .nav-item.active {
  background-color: var(--wb-surface-secondary);
  color: var(--wb-color-primary);
  font-weight: 500;
}

.settings-modal-shell .nav-icon {
  margin-right: 9px;
  font-size: var(--wb-text-lg);
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  color: inherit;
}

.settings-modal-shell .nav-icon.nav-icon-img {
  width: 16px;
  height: 16px;
}

.settings-modal-shell .nav-icon.nav-icon-emoji {
  font-size: var(--wb-text-md);
  line-height: 1;
}

.settings-modal-shell .nav-label {
  flex: 1;
}

.settings-modal-shell .nav-badge {
  flex-shrink: 0;
  margin-left: 2px;
  padding: 0 6px;
  border-radius: var(--wb-radius-md);
  background: var(--wb-surface-secondary);
  color: var(--wb-text-secondary);
  font-size: var(--wb-text-badge);
  line-height: 16px;
  font-weight: 500;
  text-align: center;
}

.settings-modal-shell .nav-badge.nav-badge-count {
  min-width: 20px;
}

.settings-modal-shell .settings-content {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  background-color: var(--wb-surface-panel);
}

.settings-modal-shell .settings-body {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow-y: auto;
}

.settings-modal-shell .settings-body::-webkit-scrollbar {
  width: 6px;
}

.settings-modal-shell .settings-body::-webkit-scrollbar-track {
  background: var(--wb-surface-panel);
}

.settings-modal-shell .settings-body::-webkit-scrollbar-thumb {
  background: var(--wb-scrollbar-thumb);
  border-radius: 3px;
}

.settings-modal-shell .settings-body::-webkit-scrollbar-thumb:hover {
  background: var(--wb-scrollbar-thumb-hover);
}

.settings-modal-shell .settings-footer {
  padding: 12px 40px;
  border-top: 1px solid var(--wb-border-default);
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 16px;
  flex-shrink: 0;
  background-color: var(--wb-surface-panel);
}

.settings-modal-shell .settings-footer-note {
  margin: 0;
  margin-right: auto;
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: flex-start;
  gap: 6px;
  font-size: var(--wb-text-sm);
  line-height: 20px;
  color: var(--wb-text-secondary);
}

.settings-modal-shell .settings-footer-note strong {
  margin-right: 4px;
  color: var(--wb-text-primary);
  font-weight: 500;
}

.settings-modal-shell .settings-footer-note__icon {
  flex-shrink: 0;
  margin-top: 2px;
  font-size: var(--wb-text-md);
  color: var(--wb-color-success);
}

.settings-modal-shell .settings-footer-actions {
  display: flex;
  gap: 12px;
  flex-shrink: 0;
}

.settings-modal-shell-leave-active {
  transition: opacity var(--wb-motion-base) ease;
}

.settings-modal-shell-leave-active .settings-modal {
  transition: transform var(--wb-motion-base) ease, opacity var(--wb-motion-base) ease;
}

.settings-modal-shell-leave-to {
  opacity: 0;
}

.settings-modal-shell-leave-to .settings-modal {
  transform: scale(0.95);
  opacity: 0;
}

@media (prefers-reduced-motion: reduce) {
  .settings-modal-shell .close-btn,
  .settings-modal-shell .nav-item,
  .settings-modal-shell-leave-active,
  .settings-modal-shell-leave-active .settings-modal {
    transition: none;
  }
}
</style>
