import { FileViewToggle, type FileViewMode } from '@daobi/workbench-kit'

type ToggleProps = InstanceType<typeof FileViewToggle>['$props']
const modes: FileViewMode[] = ['list', 'grid']
const basic: ToggleProps = { modelValue: modes[0] }
const localized: ToggleProps = { modelValue: modes[1], listLabel: 'List', gridLabel: 'Grid', groupLabel: 'View' }

// @ts-expect-error 视图由调用方指定。
const missing: ToggleProps = {}
// @ts-expect-error 仅支持列表和缩略预览。
const invalid: ToggleProps = { modelValue: 'table' }
