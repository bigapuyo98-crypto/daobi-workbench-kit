import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const srcTheme = resolve(root, 'src/theme')
const distDir = resolve(root, 'dist')
const distTheme = resolve(distDir, 'theme')

mkdirSync(distTheme, { recursive: true })
cpSync(srcTheme, distTheme, { recursive: true })

// Ensure ./style.css always exists as a valid export even before SFC styles are added.
const styleCss = resolve(distDir, 'style.css')
if (!existsSync(styleCss)) {
  writeFileSync(styleCss, '/* @daobi/workbench-kit component styles */\n', 'utf8')
}
