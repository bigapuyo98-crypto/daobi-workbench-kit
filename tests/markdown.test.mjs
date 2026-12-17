import assert from 'node:assert/strict'
import test from 'node:test'
import {
  createChatMarkdownEngine, createChatMarkdownRenderer, createPreviewMarkdownEngine,
  isSafePreviewImageHref, markdownDomPurifyConfig, MERMAID_CONFIG,
} from '../src/markdown.ts'

const same = text => text
const renderChatMarkdown = createChatMarkdownEngine({
  stripIncompleteCitationTag: same, normalizeSandboxArtifactRefs: same,
  preserveCitationTags: text => ({ text, tags: [] }), restoreCitationTags: same,
  joinCitationTagsToPreviousLine: same, collapseStandaloneCitationParagraphs: same,
  extractCitationHtmlPlaceholders: content => ({ content, htmlSnippets: [] }),
  restoreCitationHtmlPlaceholders: same,
})

test('渲染前使用宿主清理后的正文，渲染后再交给宿主消毒', () => {
  const html = renderChatMarkdown('原始文本', {
    renderer: createChatMarkdownRenderer(),
    escapeMarkdown: () => '**已清理**',
    sanitizeHtml: value => value.replace('已清理', '已消毒'),
  })
  assert.match(html, /<strong>已消毒<\/strong>/)
  assert.doesNotMatch(html, /原始文本/)
})

test('预览保留公式、高亮和合法图片，拒绝危险图片地址', () => {
  const render = createPreviewMarkdownEngine({ escapeHTML: same, safeMarkdownToHTML: same, sanitizeDocumentPreviewHTML: same })
  const html = render('$x$\n\n![说明](https://example.org/a.png)\n\n~~~js\nconst n = 1\n~~~')
  assert.match(html, /class="katex"/)
  assert.match(html, /hljs-keyword/)
  assert.match(html, /loading="lazy"/)
  assert.ok(markdownDomPurifyConfig.ALLOWED_ATTR.includes('loading'))
  assert.equal(isSafePreviewImageHref('javascript:alert(1)'), false)
  assert.doesNotMatch(render('![图片](javascript:alert(1))'), /<img/)
})

test('图表手动渲染，保留严格模式、布局与主题', () => {
  const { layout, look, theme, securityLevel, startOnLoad } = MERMAID_CONFIG
  assert.deepEqual([layout, look, theme, securityLevel, startOnLoad], ['dagre', 'classic', 'base', 'strict', false])
})
