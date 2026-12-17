import { cpSync, readdirSync } from 'node:fs'
import { build } from 'vite'
import vue from '@vitejs/plugin-vue'

// 浏览器只访问本次构建的静态页面，依赖转换与交互计时分开。
const outDir = 'node_modules/.kit-fixtures'
const input = readdirSync('tests').filter(name => name.endsWith('.fixture.html')).map(name => 'tests/' + name)
await build({
  configFile: false,
  plugins: [vue()],
  build: { outDir, target: 'esnext', rollupOptions: { input } },
})
for (const asset of ['build/pdf.worker.min.mjs', 'cmaps', 'standard_fonts', 'wasm', 'iccs']) {
  cpSync('node_modules/pdfjs-dist/' + asset, outDir + '/pdfjs/' + asset, { recursive: true })
}
