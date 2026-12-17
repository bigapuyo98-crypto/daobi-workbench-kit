import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { resolve } from 'node:path'

export default defineConfig({
  plugins: [vue()],
  build: {
    lib: {
      entry: {
        index: resolve(__dirname, 'src/index.ts'),
        markdown: resolve(__dirname, 'src/markdown.ts'),
        pdf: resolve(__dirname, 'src/pdf.ts'),
      },
      formats: ['es'],
      fileName: (_format, name) => name + '.js',
    },
    cssCodeSplit: false,
    rollupOptions: {
      external: /^(?:vue|tdesign-vue-next|tdesign-icons-vue-next|pdfjs-dist|marked|marked-katex-extension|katex|dompurify|highlight\.js|mermaid)(?:\/|$)/,
      output: {
        assetFileNames: (assetInfo) => {
          if (assetInfo.names?.some((n) => n.endsWith('.css'))) return 'style.css'
          return 'assets/[name]-[hash][extname]'
        },
      },
    },
  },
})
