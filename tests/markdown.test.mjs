import assert from 'node:assert/strict'
import test from 'node:test'
import {
  createChatMarkdownEngine, createChatMarkdownRenderer, createPreviewMarkdownEngine,
  applyStreamingTailFade, closeDanglingStreamingEmphasis, normalizeLegacyImageContextMarkup,
  replaceIncompleteImageWithPlaceholder, createMermaidCodeRendererFactory, appendMermaidSvgCache, renderMermaidInContainer,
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

test('正文执行宿主清理，行内代码和围栏示例保持原文且不可执行', () => {
  const clean = text => text.replaceAll('()', '').replace(/<iframe>.*?<\/iframe>/g, '')
  const markdown = '正文() <iframe>隐藏</iframe> `run()` \n\n~~~html\n<iframe>示例()</iframe>\n~~~'
  const html = renderChatMarkdown(markdown, { renderer: createChatMarkdownRenderer(), escapeMarkdown: clean, sanitizeHtml: same })
  assert.doesNotMatch(html, /正文\(\)|隐藏|<iframe>/)
  assert.ok(html.includes('<code>run()</code>'))
  assert.ok(html.includes('&lt;iframe&gt;示例()&lt;/iframe&gt;'))
  const preview = createPreviewMarkdownEngine({ escapeHTML: same, safeMarkdownToHTML: clean, sanitizeDocumentPreviewHTML: same })
  assert.ok(preview(markdown).includes('示例()'))
  for (const text of ['``a`run()``', '~~~js\nrun()', '````js\n```\nrun()\n````']) {
    assert.ok(renderChatMarkdown(text, {renderer: createChatMarkdownRenderer(), escapeMarkdown: clean, sanitizeHtml: same}).includes('run()'))
  }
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

test('流式尾部保留列表、代码和未闭合强调的边界', () => {
  for (const [input, output] of [
    ['**标题 ', '**标题** '], ['*斜体', '*斜体*'], ['~~删除', '~~删除~~'], ['* 项目', '* 项目'],
    ['尾部**', '尾部'], ['`x*y', '`x*y`'], ['```js\n*x', '```js\n*x'], ['`*`', '`*`'],
  ]) assert.equal(closeDanglingStreamingEmphasis(input), output)
  const html = renderChatMarkdown('**开头\n---', {
    renderer: createChatMarkdownRenderer(), escapeMarkdown: same, sanitizeHtml: same, streaming: true,
    prepareMarkdown: same, injectCachedMermaidSvg: same, collapseStandaloneCitations: false,
  })
  assert.match(html, /stream-fade-tail.*开头/)
  assert.doesNotMatch(html, /<hr/)
  assert.equal(applyStreamingTailFade('<br>'), '<br>')
  assert.equal(applyStreamingTailFade('<p>甲乙</p>', 1), '<p>甲<span class="stream-fade-tail">乙</span></p>')
})

test('流式图片保留文字、代码例子和未闭合占位', () => {
  const render = normalizeLegacyImageContextMarkup
  assert.equal(render('<images><image url="local://a"><image_caption>原[图]</image_caption></image></images>'), '![原\\[图\\]](local://a)')
  assert.equal(render('<image><image_ocr> 识别 </image_ocr></image>'), '识别')
  assert.equal(render('<image><image_original>![图](url)</image_original></image>'), '![图](url)')
  assert.match(render('<image url="local://a">', true), /streaming-image-loading/)
  assert.match(render('<ima', true), /streaming-image-loading/)
  for (const value of ['![', '![文本](未完']) assert.match(replaceIncompleteImageWithPlaceholder(value), /streaming-image-loading/)
  assert.equal(replaceIncompleteImageWithPlaceholder('![文本](完整)'), '![文本](完整)')
  const renderer = createChatMarkdownRenderer({ imageRenderer: ({ href }) => '图' + href,
    isValidImageUrl: url => url.startsWith('local:'), invalidImageHtml: () => '拒绝' })
  const html = renderChatMarkdown('![甲](local://a) ![乙](other) ![丙]()', { renderer, escapeMarkdown: same, sanitizeHtml: same })
  assert.equal(html.trim(), '<p>图local://a 拒绝 </p>')
})

test('代码高亮、图表占位、缓存和空图表各走对应路径', async () => {
  const code = createMermaidCodeRendererFactory({buildCodeBlockHtml: (lang, body) => lang + body,
    buildMermaidBlockHtml: (body, attrs) => attrs + body })('样本')
  assert.match(code({lang:'js', text:'let a = 1'}), /hljs-keyword/)
  const renderer = createChatMarkdownRenderer({ codeRenderer: code })
  assert.match(renderChatMarkdown('~~~js\nlet a = 1\n~~~', { renderer, escapeMarkdown: same, sanitizeHtml: same }), /hljs-keyword/)
  assert.match(code({lang:'mermaid', text:'A-->B'}), /data-mermaid="false"/)
  assert.match(code({text:'甲'}), /甲/)
  assert.match(code({lang:'unknown', text:'<b>'}), /&lt;b&gt;/)
  assert.deepEqual(await appendMermaidSvgCache(['旧', ' '], ['已有图'], 'file'), ['已有图', ''])
  await renderMermaidInContainer(null)
  const changes = []
  const rendered = { querySelector: () => ({}), setAttribute: (...pair) => changes.push(pair) }
  const empty = { querySelector: () => null, textContent: ' ' }
  await renderMermaidInContainer({ querySelectorAll: () => [rendered, empty] })
  assert.deepEqual(changes, [['data-mermaid', 'true']])
  const render = createPreviewMarkdownEngine({escapeHTML: same, safeMarkdownToHTML: same, sanitizeDocumentPreviewHTML: same})
  assert.match(render('~~~\n' + 'a'.repeat(33000) + '\n~~~'), /a{33000}/)
  assert.match(render('~~~\n123\n~~~'), /123/)
})

test('Mermaid 初始化实际注入宿主深色主题', async t => {
  const { ensureMermaidInitialized } = await import('../src/markdown.ts')
  await import('mermaid')
  globalThis.document = { documentElement: { getAttribute: name => name === 'theme-mode' ? 'dark' : null } }
  t.after(() => { delete globalThis.document })
  const mermaid = await ensureMermaidInitialized()
  const theme = mermaid.mermaidAPI.getConfig().themeVariables
  assert.equal(theme.primaryColor, '#475569')
  assert.equal(theme.mainBkg, '#1e293b')
})

test('严格清洗后的图表须使用 SVG 文本标签', () => {
  assert.equal(MERMAID_CONFIG.htmlLabels, false)
})
