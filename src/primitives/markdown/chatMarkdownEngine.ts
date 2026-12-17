import { marked, type Renderer, type Tokens } from 'marked'
import markedKatex from 'marked-katex-extension'

export type CachedMermaidSvgHtml = string | readonly (string | null | undefined)[] | null | undefined

interface ChatMarkdownHost<Reference> {
  stripIncompleteCitationTag(text: string): string
  preserveCitationTags(text: string): { text: string; tags: string[] }
  normalizeSandboxArtifactRefs(text: string): string
  restoreCitationTags(text: string, tags: string[]): string
  joinCitationTagsToPreviousLine(text: string): string
  extractCitationHtmlPlaceholders(text: string, refs?: Reference[] | null): { content: string; htmlSnippets: string[] }
  restoreCitationHtmlPlaceholders(html: string, snippets: string[]): string
  collapseStandaloneCitationParagraphs(html: string): string
}

const STREAMING_IMAGE_PLACEHOLDER =
  '<span class="streaming-image-loading"><span class="streaming-image-loading__skeleton"></span></span>'

let markedConfigured = false

export type ImageRendererArgs = {
  href: string
  title: string | null
  text: string
}

export type ChatMarkdownRendererOptions = {
  codeRenderer?: Renderer['code']
  imageRenderer?: (args: ImageRendererArgs) => string
  invalidImageHtml?: (href: string) => string
  isValidImageUrl?: (href: string) => boolean
}

export type RenderChatMarkdownOptions<Reference> = {
  renderer: Renderer
  escapeMarkdown: (markdown: string) => string
  sanitizeHtml: (html: string) => string
  streaming?: boolean
  collapseStandaloneCitations?: boolean
  knowledgeReferences?: Reference[] | null
  cachedMermaidSvgHtml?: CachedMermaidSvgHtml
  injectCachedMermaidSvg?: (html: string, cachedSvgHtml?: CachedMermaidSvgHtml) => string
  prepareMarkdown?: (markdown: string, cachedSvgHtml?: CachedMermaidSvgHtml) => string
}

export function configureMarkedForChatMarkdown(): void {
  if (markedConfigured) return
  marked.use({ breaks: true, gfm: true })
  marked.use(markedKatex({ throwOnError: false, nonStandard: true }))
  markedConfigured = true
}

function markdownCodeAt(markdown: string, index: number) {
  const { block, inline } = marked.Lexer.rules
  const tail = markdown.slice(index)
  if (index === 0 || markdown[index - 1] === '\n') {
    const code = block.gfm.fences.exec(tail) || block.gfm.code.exec(tail)
    if (code) return code[0]
  }
  return inline.gfm.code.exec(tail)?.[0]
}

// 使用与解析器一致的围栏和行内代码规则，宿主只清理正文。最终 HTML 仍整段消毒。
export function cleanMarkdownProse(markdown: string, clean: (text: string) => string): string {
  const starts = /^ {0,3}(?:`{3,}|~{3,})|^ {4}|^\t|`+/gm
  let result = ''
  let offset = 0
  for (let match = starts.exec(markdown); match; match = starts.exec(markdown)) {
    const code = markdownCodeAt(markdown, match.index)
    if (!code) continue
    if (offset < match.index) result += clean(markdown.slice(offset, match.index))
    result += code
    offset = starts.lastIndex = match.index + code.length
  }
  return offset < markdown.length ? result + clean(markdown.slice(offset)) : result
}

export function preprocessMathDelimiters(rawText: string): string {
  if (!rawText || typeof rawText !== 'string') return ''
  return rawText
    .replace(/\\\[([\s\S]*?)\\\]/g, '$$$$$1$$$$')
    .replace(/\\\(([\s\S]*?)\\\)/g, '$$$1$$')
}

export function replaceIncompleteImageWithPlaceholder(content: string): string {
  if (!content) return ''

  const lastImgStart = content.lastIndexOf('![')
  if (lastImgStart < 0) return content

  const tail = content.slice(lastImgStart)
  const hasBracketClose = tail.includes(']')
  const hasParenOpen = tail.includes('(')
  const hasParenClose = tail.includes(')')

  if (!hasBracketClose || (hasParenOpen && !hasParenClose)) {
    return content.slice(0, lastImgStart) + STREAMING_IMAGE_PLACEHOLDER
  }

  return content
}

const LEGACY_IMAGE_BLOCK_RE = /<image\b([^>]*)>([\s\S]*?)<\/images?>/gi
const LEGACY_IMAGES_WRAPPER_RE = /<\/?images\b[^>]*>/gi
const LEGACY_IMAGE_ORIGINAL_RE = /<image_original>([\s\S]*?)<\/image_original>/i
const LEGACY_IMAGE_CAPTION_RE = /<image_caption>([\s\S]*?)<\/image_caption>/i
const LEGACY_IMAGE_OCR_RE = /<image_ocr>([\s\S]*?)<\/image_ocr>/i
const COMPLETE_MARKDOWN_CODE_RE = /(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]*`)/g
const IMAGE_URL_SCHEME = '(?:https?|resource|storage|local|minio|s3|cos|tos|oss|obs|ks3)'
const FULLWIDTH_IMAGE_OPEN_RE = new RegExp(`(!\\[[^\\]\\n]*\\])（(?=${IMAGE_URL_SCHEME}://)`, 'gi')
const FULLWIDTH_IMAGE_CLOSE_RE = new RegExp(
  `(!\\[[^\\]\\n]*\\]\\(${IMAGE_URL_SCHEME}://[^）\\n]*?)）`,
  'gi',
)

export function normalizeFullwidthMarkdownImageParentheses(content: string): string {
  if (!content || (!content.includes('（') && !content.includes('）'))) return content

  const parts = content.split(COMPLETE_MARKDOWN_CODE_RE)
  for (let i = 0; i < parts.length; i += 2) {
    parts[i] = parts[i]
      .replace(FULLWIDTH_IMAGE_OPEN_RE, '$1(')
      .replace(FULLWIDTH_IMAGE_CLOSE_RE, '$1)')
  }
  return parts.join('')
}

function legacyImageField(body: string, pattern: RegExp): string {
  const value = body.match(pattern)?.[1] || ''
  return value.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim()
}

function escapeMarkdownImageAlt(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/\[/g, '\\[').replace(/\]/g, '\\]')
}

function legacyImageBlockToMarkdown(attributes: string, body: string): string {
  const original = body.match(LEGACY_IMAGE_ORIGINAL_RE)?.[1]?.trim()
  if (original) return original

  const urlMatch = attributes.match(/\burl\s*=\s*(["'])(.*?)\1/i)
  const url = urlMatch && urlMatch[2].trim()
  const label = legacyImageField(body, LEGACY_IMAGE_CAPTION_RE) || legacyImageField(body, LEGACY_IMAGE_OCR_RE)
  if (!url) return label

  const alt = escapeMarkdownImageAlt(label || 'image')
  return `![${alt}](${url})`
}

function normalizeLegacyImageSegment(content: string): string {
  return content
    .replace(
      LEGACY_IMAGE_BLOCK_RE,
      (_match, attributes: string, body: string) => legacyImageBlockToMarkdown(attributes, body),
    )
    .replace(LEGACY_IMAGES_WRAPPER_RE, '')
}

export function normalizeLegacyImageContextMarkup(content: string, streaming = false): string {
  if (!content) return content
  const hasLegacyImageTag = /<\/?images?\b/i.test(content)
  const partialTagPattern = /(^|\n)[ \t]*<i(?:m(?:a(?:g(?:e(?:[ \t][^>\n]*)?)?)?)?)?$/i
  const hasPartialStreamingTag = streaming && partialTagPattern.test(content)
  if (!hasLegacyImageTag && !hasPartialStreamingTag) return content

  const parts = content.split(COMPLETE_MARKDOWN_CODE_RE)
  for (let i = 0; i < parts.length; i += 2) {
    parts[i] = normalizeLegacyImageSegment(parts[i])
  }
  if (streaming) {
    const tailIndex = parts.length - 1
    let tail = parts[tailIndex]
    const openingMatches = Array.from(tail.matchAll(/<image(?:\s|>)/gi))
    const lastOpening = openingMatches[openingMatches.length - 1]
    if (lastOpening?.index !== undefined) {
      tail = tail.slice(0, lastOpening.index) + STREAMING_IMAGE_PLACEHOLDER
    } else {
      tail = tail.replace(partialTagPattern, `$1${STREAMING_IMAGE_PLACEHOLDER}`)
    }
    parts[tailIndex] = tail
  }
  return parts.join('')
}

export function stripTrailingStreamingHorizontalRule(content: string): string {
  return content.replace(
    /(^|\n)[ \t]{0,3}(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/,
    '$1',
  )
}

function maskMatches(text: string, regex: RegExp): string {
  return text.replace(regex, (match) => match.replace(/[^\n]/g, '\u0000'))
}

function isOdd(text: string, marker: RegExp): boolean {
  const matches = text.match(marker)
  return matches ? matches.length % 2 === 1 : false
}

function maskStreamingCode(text: string, fenced: boolean): string {
  const marker = fenced ? '```' : '`'
  const masked = maskMatches(text, fenced ? /```[\s\S]*?```/g : /`[^`\n]*`/g)
  if (!isOdd(masked, fenced ? /```/g : /`/g)) return masked
  const open = masked.lastIndexOf(marker)
  return masked.slice(0, open) + masked.slice(open).replace(/[^\n]/g, '\u0000')
}

export function closeDanglingStreamingEmphasis(text: string): string {
  if (!text || !/[*~`]/.test(text)) return text

  let masked = maskStreamingCode(text, true)
  const appendInlineCode = isOdd(masked, /`/g)
  masked = maskStreamingCode(masked, false)
  const trailing = !appendInlineCode && masked.match(/[*~]+[ \t]*$/)
  const working = trailing ? text.slice(0, -trailing[0].length) : text
  if (trailing) masked = masked.slice(0, working.length)

  masked = masked.replace(/^(\s*)([*+-])(\s)/gm, (_m, p1, _p2, p3) => `${p1}\u0000${p3}`)

  const needStrike = isOdd(masked, /~~/g)
  const withoutBold = maskMatches(masked, /\*\*/g)
  const needBold = isOdd(masked, /\*\*/g)
  const needItalic = isOdd(withoutBold, /\*/g)

  return appendStreamingClosers(working, appendInlineCode, needItalic, needBold, needStrike)
}

function appendStreamingClosers(text: string, code: boolean, italic: boolean, bold: boolean, strike: boolean): string {
  const closers = (code ? '`' : '') + (italic ? '*' : '') + (bold ? '**' : '') + (strike ? '~~' : '')
  const body = text.trimEnd()
  return body + closers + text.slice(body.length)
}

const FLANKING_BOLD = /(?<!\*)\*\*(?=\S)([^*\n]*?\p{P})\*\*(?=[\p{L}\p{N}])/gu
const FLANKING_STRIKE = /(?<!~)~~(?=\S)([^~\n]*?\p{P})~~(?=[\p{L}\p{N}])/gu
const FLANKING_ITALIC = /(?<![*\p{L}\p{N}])\*(?=\S)([^*\n]*?\p{P})\*(?=[\p{L}\p{N}])/gu

const FLANKING_BOLD_OPEN = /(?<=[\p{L}\p{N}])\*\*(?=\p{P})([^*\n]+?)\*\*/gu
const FLANKING_STRIKE_OPEN = /(?<=[\p{L}\p{N}])~~(?=\p{P})([^~\n]+?)~~/gu

function repairFlankingEmphasisSegment(segment: string): string {
  return segment
    .replace(FLANKING_BOLD, '<strong>$1</strong>')
    .replace(FLANKING_BOLD_OPEN, '<strong>$1</strong>')
    .replace(FLANKING_STRIKE, '<del>$1</del>')
    .replace(FLANKING_STRIKE_OPEN, '<del>$1</del>')
    .replace(FLANKING_ITALIC, '<em>$1</em>')
}

export function repairFlankingEmphasis(text: string): string {
  if (!text || !/[*~]/.test(text)) return text
  const parts = text.split(/(```[\s\S]*?```|`[^`\n]*`)/g)
  for (let i = 0; i < parts.length; i += 2) {
    parts[i] = repairFlankingEmphasisSegment(parts[i])
  }
  return parts.join('')
}

export function stripTrailingStreamingListMarker(text: string): string {
  return text.replace(/(^|\n)[ \t]*(?:[-*+]|[-=]{2,}|\d{1,9}[.)]?)[ \t]*$/, '$1')
}

const TAIL_TEXT_RE = />([^<>]+)</g

export function applyStreamingTailFade(html: string, tailLength = 24): string {
  if (!html) return html

  let lastMatch: RegExpExecArray | null = null
  let match: RegExpExecArray | null
  TAIL_TEXT_RE.lastIndex = 0
  while ((match = TAIL_TEXT_RE.exec(html)) !== null) {
    if (match[1].trim()) lastMatch = match
  }
  if (!lastMatch) return html

  const text = lastMatch[1]

  const textStart = lastMatch.index + 1
  const textEnd = textStart + text.length
  const chars = Array.from(text)
  const tailChars = chars.slice(Math.max(0, chars.length - tailLength))
  const tail = tailChars.join('')

  const tailTrimmed = tail.replace(/^\s+/, '')
  if (!tailTrimmed) return html
  const head = text.slice(0, text.length - tailTrimmed.length)
  const wrapped = `${head}<span class="stream-fade-tail">${tailTrimmed}</span>`
  return html.slice(0, textStart) + wrapped + html.slice(textEnd)
}

export function createChatMarkdownRenderer(options: ChatMarkdownRendererOptions = {}): Renderer {
  const renderer = new marked.Renderer()

  const { imageRenderer } = options
  if (imageRenderer) {
    renderer.image = ({ href, title, text }: Tokens.Image) => {
      if (!href.trim()) return ''
      if (options.isValidImageUrl && !options.isValidImageUrl(href)) {
        return options.invalidImageHtml?.(href) ?? ''
      }
      return imageRenderer({ href, title: title || null, text })
    }
  }

  if (options.codeRenderer) {
    renderer.code = options.codeRenderer
  }

  return renderer
}

export function wrapChatMarkdownTables(html: string): string {
  if (!html || !html.includes('<table')) return html
  return html.replace(
    /<table\b[\s\S]*?<\/table>/gi,
    (tableHtml) => `<div class="chat-markdown-table">${tableHtml}</div>`,
  )
}

const STANDALONE_STRONG_PARAGRAPH_RE =
  /<p>\s*<strong>((?:(?!<\/strong>)[\s\S])*?)<\/strong>\s*<\/p>/g

export function markStandaloneStrongParagraphs(html: string): string {
  if (!html || !html.includes('<strong>')) return html
  return html.replace(
    STANDALONE_STRONG_PARAGRAPH_RE,
    (match: string, inner: string, offset: number, full: string) => {
      if (/<li>\s*$/.test(full.slice(0, offset))) return match
      return `<p class="md-strong-title"><strong>${inner}</strong></p>`
    },
  )
}

export function createChatMarkdownEngine<Reference>(host: ChatMarkdownHost<Reference>) {
  return function renderChatMarkdown(rawMarkdown: unknown, options: RenderChatMarkdownOptions<Reference>): string {
    const rawText = String(rawMarkdown || '')
    if (!rawText.trim()) return ''

    configureMarkedForChatMarkdown()

    const streamingSafeText = options.streaming
      ? stripTrailingStreamingListMarker(stripTrailingStreamingHorizontalRule(rawText))
      : rawText
    const imageContextSafeText = normalizeLegacyImageContextMarkup(
      streamingSafeText,
      Boolean(options.streaming),
    )
    const citationSafeText = host.stripIncompleteCitationTag(imageContextSafeText)
    const { text: tagSafe, tags } = host.preserveCitationTags(citationSafeText)
    const normalizedImageMarkdown = normalizeFullwidthMarkdownImageParentheses(tagSafe)

    const artifactSafe = host.normalizeSandboxArtifactRefs(normalizedImageMarkdown)
    const imageSafe = replaceIncompleteImageWithPlaceholder(artifactSafe)
    const mathSafe = preprocessMathDelimiters(imageSafe)
    const restoredTags = host.restoreCitationTags(mathSafe, tags)
    const inlineTags = host.joinCitationTagsToPreviousLine(restoredTags)

    const balancedInline = options.streaming
      ? stripTrailingStreamingListMarker(closeDanglingStreamingEmphasis(inlineTags))
      : inlineTags
    const preparedMarkdown = options.prepareMarkdown
      ? options.prepareMarkdown(balancedInline, options.cachedMermaidSvgHtml)
      : balancedInline
    const flankingSafeMarkdown = repairFlankingEmphasis(preparedMarkdown)

    const { content: markdownWithPlaceholders, htmlSnippets } =
      host.extractCitationHtmlPlaceholders(flankingSafeMarkdown, options.knowledgeReferences)
    const escapedMarkdown = cleanMarkdownProse(markdownWithPlaceholders, options.escapeMarkdown)
    const html = marked.parse(escapedMarkdown, {
      renderer: options.renderer,
      breaks: true,
      async: false,
    }) as string
    const restoredHtml = host.restoreCitationHtmlPlaceholders(html, htmlSnippets)
    const citationHtml = options.collapseStandaloneCitations === false
      ? restoredHtml
      : host.collapseStandaloneCitationParagraphs(restoredHtml)
    const tableWrappedHtml = wrapChatMarkdownTables(citationHtml)
    const strongTitleHtml = markStandaloneStrongParagraphs(tableWrappedHtml)
    const sanitized = options.sanitizeHtml(strongTitleHtml)
    const withMermaid = options.injectCachedMermaidSvg
      ? options.injectCachedMermaidSvg(sanitized, options.cachedMermaidSvgHtml)
      : sanitized
    return options.streaming ? applyStreamingTailFade(withMermaid) : withMermaid
  }
}
