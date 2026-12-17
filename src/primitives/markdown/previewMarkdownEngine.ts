import hljs from 'highlight.js'
import { Marked, Renderer } from 'marked'
import markedKatex from 'marked-katex-extension'

import { domPurifyAllowedUriRegexp } from './markdownSanitizer.ts'
import { preprocessMathDelimiters } from './chatMarkdownEngine.ts'

const PREVIEW_IMAGE_ATTRIBUTES = 'loading="lazy" decoding="async" fetchpriority="low"'
const HIGHLIGHT_AUTO_MAX_CHARS = 32_768

export function isSafePreviewImageHref(href: unknown): href is string {
  if (typeof href !== 'string') return false
  const trimmed = href.trim()
  if (!trimmed || trimmed.startsWith('#')) return false
  return domPurifyAllowedUriRegexp.test(trimmed)
}

export function createPreviewMarkdownEngine({ escapeHTML, safeMarkdownToHTML, sanitizeDocumentPreviewHTML }: {
  escapeHTML: (text: string) => string
  safeMarkdownToHTML: (text: string) => string
  sanitizeDocumentPreviewHTML: (html: string) => string
}) {
  function highlightPreviewCode(source: string, lang?: string): string {
    if (lang && hljs.getLanguage(lang)) {
      try {
        return hljs.highlight(source, { language: lang }).value
      } catch {
        // 超长代码直接转义，避免自动识别阻塞预览。
      }
    }
    if (source.length > HIGHLIGHT_AUTO_MAX_CHARS) {
      return escapeHTML(source)
    }
    return hljs.highlightAuto(source).value
  }

  function createPreviewMarkdownRenderer(): Renderer {
    const renderer = new Renderer()
    renderer.image = ({ href, title, text }) => {
      if (!isSafePreviewImageHref(href)) return ''
      const safeHref = href.trim().replace(/"/g, '&quot;')
      const safeTitle = title ? ` title="${escapeHTML(title)}"` : ''
      return `<img src="${safeHref}" alt="${escapeHTML(text || '')}"${safeTitle} class="markdown-image" ${PREVIEW_IMAGE_ATTRIBUTES}>`
    }
    renderer.code = ({ text, lang }) => {
      const source = typeof text === 'string' ? text : ''
      return `<pre><code class="hljs">${highlightPreviewCode(source, lang)}</code></pre>`
    }
    return renderer
  }

  const previewMarked = new Marked({
    breaks: true,
    gfm: true,
    renderer: createPreviewMarkdownRenderer(),
  })
  previewMarked.use(markedKatex({ throwOnError: false, nonStandard: true }))

  return function renderDocumentPreviewMarkdown(
    markdown: string,
    sanitize: (html: string) => string = sanitizeDocumentPreviewHTML,
  ): string {
    const mathSafe = preprocessMathDelimiters(markdown)
    return sanitize(previewMarked.parse(safeMarkdownToHTML(mathSafe)) as string)
  }
}
