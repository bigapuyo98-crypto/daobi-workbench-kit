import type { Tokens } from 'marked'
import hljs from 'highlight.js'

hljs.registerAliases('mermaid', { languageName: 'plaintext' })

let initPromise: Promise<typeof import('mermaid').default> | undefined

const MERMAID_LIGHT_THEME = {
  darkMode: false,
  background: '#ffffff',
  primaryColor: '#e2e8f0',
  primaryTextColor: '#334155',
  primaryBorderColor: '#94a3b8',
  secondaryColor: '#f1f5f9',
  secondaryTextColor: '#475569',
  secondaryBorderColor: '#cbd5e1',
  tertiaryColor: '#f8fafc',
  tertiaryTextColor: '#64748b',
  tertiaryBorderColor: '#e2e8f0',
  lineColor: '#94a3b8',
  textColor: '#334155',
  mainBkg: '#ffffff',
  nodeBorder: '#94a3b8',
  clusterBkg: '#f8fafc',
  clusterBorder: '#cbd5e1',
  titleColor: '#1e293b',
  edgeLabelBackground: '#ffffff',
  actorBorder: '#94a3b8',
  actorBkg: '#f1f5f9',
  actorTextColor: '#334155',
  actorLineColor: '#94a3b8',
  signalColor: '#94a3b8',
  labelBoxBkgColor: '#f1f5f9',
  labelBoxBorderColor: '#cbd5e1',
  labelTextColor: '#334155',
  loopTextColor: '#475569',
  noteBkgColor: '#f8fafc',
  noteTextColor: '#475569',
  noteBorderColor: '#cbd5e1',

  sectionBkgColor: '#f8fafc',
  altSectionBkgColor: '#ffffff',
  gridColor: '#e2e8f0',
  todayLineColor: '#64748b',
  taskBorderColor: '#94a3b8',
  taskBkgColor: '#e2e8f0',
  activeTaskBorderColor: '#64748b',
  activeTaskBkgColor: '#94a3b8',
  doneTaskBkgColor: '#cbd5e1',
  doneTaskBorderColor: '#94a3b8',
  critBkgColor: '#fecaca',
  critBorderColor: '#f87171',
  fontSize: '14px',
}

const MERMAID_DARK_THEME = {
  darkMode: true,
  background: '#1a1f28',
  primaryColor: '#475569',
  primaryTextColor: '#e2e8f0',
  primaryBorderColor: '#64748b',
  secondaryColor: '#334155',
  secondaryTextColor: '#cbd5e1',
  secondaryBorderColor: '#64748b',
  tertiaryColor: '#1e293b',
  tertiaryTextColor: '#94a3b8',
  tertiaryBorderColor: '#475569',
  lineColor: '#64748b',
  textColor: '#e2e8f0',
  mainBkg: '#1e293b',
  nodeBorder: '#64748b',
  clusterBkg: '#1a2332',
  clusterBorder: '#475569',
  titleColor: '#f1f5f9',
  edgeLabelBackground: '#1e293b',
  actorBorder: '#64748b',
  actorBkg: '#1e293b',
  actorTextColor: '#f1f5f9',
  actorLineColor: '#64748b',
  signalColor: '#64748b',
  labelBoxBkgColor: '#334155',
  labelBoxBorderColor: '#64748b',
  labelTextColor: '#e2e8f0',
  loopTextColor: '#cbd5e1',
  noteBkgColor: '#334155',
  noteTextColor: '#e2e8f0',
  noteBorderColor: '#64748b',

  sectionBkgColor: '#1a2332',
  altSectionBkgColor: '#1e293b',
  gridColor: '#334155',
  todayLineColor: '#94a3b8',
  taskBorderColor: '#64748b',
  taskBkgColor: '#475569',
  activeTaskBorderColor: '#94a3b8',
  activeTaskBkgColor: '#64748b',
  doneTaskBkgColor: '#334155',
  doneTaskBorderColor: '#64748b',
  critBkgColor: '#7f1d1d',
  critBorderColor: '#ef4444',
  fontSize: '14px',
}

function resolveMermaidThemeVariables() {
  const isDark = document.documentElement.getAttribute('theme-mode') === 'dark'
  return isDark ? MERMAID_DARK_THEME : MERMAID_LIGHT_THEME
}

export const MERMAID_CONFIG = {
  startOnLoad: false,

  layout: 'dagre' as const,
  look: 'classic' as const,
  theme: 'base' as const,
  securityLevel: 'strict' as const,
  fontFamily: 'PingFang SC, Microsoft YaHei, sans-serif',
  flowchart: {
    useMaxWidth: true,
    htmlLabels: true,
    curve: 'basis',
    padding: 16,
  },
  sequence: {
    useMaxWidth: true,
    diagramMarginX: 12,
    diagramMarginY: 12,
    actorMargin: 56,
    width: 156,
    height: 68,
    boxMargin: 10,
  },
  gantt: {
    useMaxWidth: true,
    leftPadding: 80,
    gridLineStartPadding: 40,
    barHeight: 22,
    barGap: 6,
    topPadding: 56,
  },
  er: {
    useMaxWidth: true,
  },
  journey: {
    useMaxWidth: true,
  },
}

function highlightCode(text: string, lang?: string | null) {
  const language = (lang || '').trim()
  if (language && hljs.getLanguage(language)) {
    try {
      const result = hljs.highlight(text, { language })
      return { html: result.value, language: result.language || language }
    } catch {
      // 指定语言无法解析时继续自动识别。
    }
  }
  const auto = hljs.highlightAuto(text, language ? [language] : undefined)
  return { html: auto.value, language: auto.language || language || 'plaintext' }
}

export function ensureMermaidInitialized() {
  return initPromise ??= import('mermaid').then(({ default: mermaid }) => {
    mermaid.initialize({ ...MERMAID_CONFIG, themeVariables: resolveMermaidThemeVariables() } as Parameters<typeof mermaid.initialize>[0])
    return mermaid
  })
}

let mermaidCount = 0

export const renderMermaidToSvg = async (code: string, id?: string): Promise<string | null> => {
  if (!code.trim()) return null
  try {
    const mermaid = await ensureMermaidInitialized()
    await mermaid.parse(code)

    const renderId = `${id || 'mermaid'}-${++mermaidCount}`
    const { svg } = await mermaid.render(renderId, code)
    return svg
  } catch (e) {
    console.error('Mermaid rendering error:', e)
    return null
  }
}

function mermaidSourceFromElement(el: HTMLElement): string {
  const codeEl = el.querySelector('code')
  return (codeEl?.textContent ?? el.textContent ?? '').trim()
}

export async function appendMermaidSvgCache(
  codes: string[],
  cache: readonly string[],
  idPrefix: string,
): Promise<string[]> {
  const next = cache.slice()
  while (next.length < codes.length) {
    const i = next.length
    const svg = await renderMermaidToSvg(codes[i], `${idPrefix}-${i}`)
    next.push(svg || '')
  }
  return next
}

export const renderMermaidInContainer = async (
  rootElement: HTMLElement | null | undefined,
) => {
  if (!rootElement) return

  const mermaid = await ensureMermaidInitialized()

  const mermaidElements = rootElement.querySelectorAll<HTMLElement>(
    'pre[data-mermaid="false"], .chat-mermaid-block__canvas[data-mermaid="false"]',
  )
  for (const el of mermaidElements) {
    try {
      if (el.querySelector('svg')) {
        el.setAttribute('data-mermaid', 'true')
        continue
      }
      const code = mermaidSourceFromElement(el)
      if (!code) continue
      await mermaid.parse(code)
      const renderId = `mermaid-render-${++mermaidCount}`
      const { svg } = await mermaid.render(renderId, code)
      el.classList.add('mermaid')
      el.innerHTML = svg
      el.setAttribute('data-mermaid', 'true')
    } catch (e) {
      console.error('Mermaid rendering error:', e)
      continue
    }
  }
}

export function createMermaidCodeRendererFactory({ buildCodeBlockHtml, buildMermaidBlockHtml }: {
  buildCodeBlockHtml: (lang: string, highlighted: string, highlightLang: string) => string
  buildMermaidBlockHtml: (innerHtml: string, attributes: string) => string
}) {
  return (idPrefix: string) => {
    return ({ text, lang }: Tokens.Code) => {
      const { html: highlighted, language: highlightLang } = highlightCode(text, lang)
      if (lang === 'mermaid') {
        const id = `${idPrefix}-${++mermaidCount}`
        const inner = `<code class="hljs language-${highlightLang}">${highlighted}</code>`
        return buildMermaidBlockHtml(inner, `id="${id}" data-mermaid="false"`)
      }
      return buildCodeBlockHtml(lang || highlightLang, highlighted, highlightLang)
    }
  }
}
