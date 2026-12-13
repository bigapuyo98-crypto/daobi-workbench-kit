import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import test from 'node:test'

const ROOT = resolve(import.meta.dirname, '..')
const SRC_ROOT = join(ROOT, 'src')
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
const PEER_DEPS = new Set(Object.keys(pkg.peerDependencies ?? {}))

function walk(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) walk(full, out)
    else out.push(full)
  }
  return out
}

function collectImports(source) {
  const specs = []
  const re = /\b(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]/g
  let match
  while ((match = re.exec(source))) {
    specs.push(match[1])
  }
  return specs
}

function parseCssVarGraph(cssTexts) {
  const graph = new Map()
  const declRe = /(--[\w-]+)\s*:\s*([^;]+);/g
  const varRe = /var\(\s*(--[\w-]+)/g
  for (const text of cssTexts) {
    let m
    while ((m = declRe.exec(text))) {
      const name = m[1]
      const value = m[2]
      const refs = graph.get(name) ?? new Set()
      let vm
      while ((vm = varRe.exec(value))) {
        refs.add(vm[1])
      }
      graph.set(name, refs)
    }
  }
  return graph
}

function checkThemeContract(cssTexts) {
  const graph = parseCssVarGraph(cssTexts)
  const violations = []
  for (const [name, refs] of graph.entries()) {
    if (name.startsWith('--wb-')) {
      for (const ref of refs) {
        if (/^--(?:kh|sd|app)-/.test(ref)) {
          violations.push(`反向引用违规: ${name} -> ${ref}`)
        }
      }
    }
  }
  // DFS cycle detection
  const visiting = new Set()
  const visited = new Set()
  function dfs(node, trail) {
    if (visiting.has(node)) {
      violations.push(`CSS 变量成环: ${[...trail, node].join(' -> ')}`)
      return
    }
    if (visited.has(node)) return
    visiting.add(node)
    for (const next of graph.get(node) ?? []) {
      dfs(next, [...trail, node])
    }
    visiting.delete(node)
    visited.add(node)
  }
  for (const node of graph.keys()) dfs(node, [])
  return violations
}

test('依赖白名单：src 禁止 @/ 别名，外部 import 必须在 peerDependencies 中声明', () => {
  const codeFiles = walk(SRC_ROOT).filter((f) => /\.(ts|tsx|vue|mjs|js)$/.test(f))
  for (const file of codeFiles) {
    const rel = relative(ROOT, file)
    const text = readFileSync(file, 'utf8')
    for (const spec of collectImports(text)) {
      assert.ok(!spec.startsWith('@/'), `${rel} 禁止使用应用别名: ${spec}`)
      assert.ok(!spec.startsWith('tdesign-vue-next/'), `${rel} 必须从 TDesign 顶层导入: ${spec}`)
      if (spec.startsWith('.') || spec.startsWith('/')) continue
      const pkgName = spec.startsWith('@')
        ? spec.split('/').slice(0, 2).join('/')
        : spec.split('/')[0]
      assert.ok(
        PEER_DEPS.has(pkgName),
        `${rel} 引入未在 peerDependencies 声明的包: ${pkgName} (${spec})`,
      )
    }
  }
})

test('模板守卫：Vue SFC 禁止隐式使用全局 TDesign 图标和加载组件', () => {
  const vueFiles = walk(SRC_ROOT).filter((f) => f.endsWith('.vue'))
  for (const file of vueFiles) {
    const rel = relative(ROOT, file)
    const text = readFileSync(file, 'utf8')
    assert.doesNotMatch(text, /<t-(?:icon|loading)\b/i, `${rel} 不得隐式使用全局 TDesign 组件，请显式导入或改用 slot`)
  }
})

test('样式守卫：全包禁止 700+ 重黑字重与界面 emoji/勾叉符号', () => {
  const styleFiles = walk(SRC_ROOT).filter((f) => /\.(css|less|vue)$/.test(f))
  for (const file of styleFiles) {
    const rel = relative(ROOT, file)
    const text = readFileSync(file, 'utf8')
    assert.doesNotMatch(
      text,
      /font-weight\s*:\s*(?:[7-9]\d{2}|1000|bold(?:er)?)\b/i,
      `${rel} 禁止使用 700+ 重黑字重`,
    )
    assert.doesNotMatch(
      text,
      /[\p{Extended_Pictographic}\u2713\u2714\u2717\u2718]/u,
      `${rel} 禁止使用 emoji 或勾叉符号`,
    )
  }
})

test('分皮肤守卫：sales 皮肤禁止教辅红色或旧绿色', () => {
  const salesSkin = readFileSync(join(SRC_ROOT, 'theme/skins/sales.css'), 'utf8')
  assert.doesNotMatch(salesSkin, /#(?:b42332|07c05f)\b/i, 'sales.css 不得包含 #b42332 或 #07c05f')
})

function assertDecoupledStyles(rel, text) {
  if (!/\.(css|less|vue|ts|tsx|mjs|js)$/.test(rel)) return
  assert.doesNotMatch(
    text,
    /var\(\s*--(?:sd|kh|app)-/,
    `${rel} 禁止右值引用应用旧变量 (--sd-*/--kh-*/--app-*)`,
  )
  if (rel.startsWith('src/components/') || rel.startsWith('src/primitives/')) {
    assert.doesNotMatch(
      text,
      /var\(\s*--td-/,
      `${rel} 禁止组件/原语绕过 --wb-* 直接引用 --td-*`,
    )
    assert.doesNotMatch(
      text,
      /--(?:sd|kh|app)-[\w-]+\s*:/,
      `${rel} 禁止组件/原语声明应用旧变量`,
    )
  }
}

test('样式解耦守卫：全包禁止右值引用旧前缀变量，组件与原语禁止引用 --td-* 或声明旧前缀变量', () => {
  for (const file of walk(SRC_ROOT)) {
    assertDecoupledStyles(relative(ROOT, file).split(sep).join('/'), readFileSync(file, 'utf8'))
  }
})

test('动效脚本不能通过内联样式绕过共享令牌', () => {
  const file = 'src/primitives/motion/useFaveBurst.ts'
  const check = value => assertDecoupledStyles(file, `dot.style.backgroundColor = '${value}'`)
  assert.throws(() => check('var(--td-error-color, currentColor)'), /直接引用 --td-/)
  for (const prefix of ['sd', 'kh', 'app']) {
    assert.throws(() => check(`var( --${prefix}-accent)`), /右值引用应用旧变量/)
  }
  assert.throws(() => assertDecoupledStyles(file, `el.style.cssText = '--sd-accent: currentColor'`), /声明应用旧变量/)
  check('color-mix(in srgb, currentColor 80%, var(--wb-surface-panel))')
})

test('主题变量契约：--wb-* 单向解析且全图无环，反向引用反例必须被拦截', () => {
  const cssFiles = walk(join(SRC_ROOT, 'theme')).filter((f) => f.endsWith('.css'))
  const texts = cssFiles.map((f) => readFileSync(f, 'utf8'))
  assert.deepEqual(checkThemeContract(texts), [])

  // 反例：--wb-* 反向引用 --sd-* 必须报错
  const badReverse = checkThemeContract([...texts, ':root { --wb-bad: var(--sd-accent); }'])
  assert.ok(badReverse.some((msg) => msg.includes('反向引用违规')), '反向引用反例未触发拦截')

  // 反例：变量成环必须报错
  const badCycle = checkThemeContract([
    ':root { --wb-a: var(--wb-b); --wb-b: var(--wb-a); }',
  ])
  assert.ok(badCycle.some((msg) => msg.includes('CSS 变量成环')), '变量成环反例未触发拦截')
})

const themeCss = (file) => readFileSync(join(SRC_ROOT, 'theme', file), 'utf8')

function skinTokens(skin, mode) {
  const selectorPrefix = ':root[data-wb-skin'
  const skinSelector = `${selectorPrefix}="${skin}"]`
  const modeSelector = `[theme-mode="${mode}"]`
  const selectors = new Set([':root', skinSelector, skinSelector + modeSelector, selectorPrefix + ']' + modeSelector])
  const tokens = new Map()
  for (const file of ['base.css', `skins/${skin}.css`, 'tdesign.css', 'legacy.css']) {
    const css = themeCss(file).replace(/\/\*[\s\S]*?\*\//g, '')
    for (const [, selectorList, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (!selectorList.split(',').some((selector) => selectors.has(selector.trim()))) continue
      for (const [, name, value] of body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) {
        tokens.set(name, value.trim())
      }
    }
  }
  return tokens
}

function computedToken(tokens, name) {
  const value = tokens.get(name)
  assert.notEqual(value, undefined, `未定义主题变量 ${name}`)
  return value.replace(/var\(\s*(--[\w-]+)\s*\)/g, (_, dependency) => computedToken(tokens, dependency))
}

test('迁移的工作台与登录旧令牌只直接读取共享令牌', () => {
  const legacy = themeCss('legacy.css')
  for (const [, name, value] of legacy.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) {
    assert.match(value.trim(), /^var\(--wb-[\w-]+\)$/, name)
  }
  for (const skin of ['edu', 'sales']) {
    for (const mode of ['light', 'dark']) {
      const tokens = skinTokens(skin, mode)
      tokens.set('--wb-surface-page', '#123456')
      assert.equal(computedToken(tokens, '--kh-ui-paper'), '#123456', `${skin}/${mode}`)
      if (skin === 'sales') assert.equal(computedToken(tokens, '--sd-surface-page'), '#123456')
      tokens.set('--wb-login-accent', '#123456')
      assert.equal(computedToken(tokens, '--kh-color-accent'), '#123456', `${skin}/${mode}`)
      assert.notEqual(computedToken(tokens, '--kh-ui-accent'), '#123456', `${skin}/${mode}`)
    }
  }
})

test('设置壳与现有 TDesign 消费者共用两种皮肤的明暗取值', () => {
  for (const [skin, mode, sidebar, hover, success] of [
    ['edu', 'light', '#f9f9f9', '#f3f3f3', '#00a870'],
    ['edu', 'dark', '#181818', '#2c2c2c', '#059465'],
    ['sales', 'light', '#f7f9fb', '#f1f5f9', '#00a870'],
    ['sales', 'dark', '#181818', '#2c2c2c', '#059465'],
  ]) {
    const tokens = skinTokens(skin, mode)
    for (const [shared, alias, expected] of [
      ['--wb-surface-modal-sidebar', '--td-bg-color-settings-modal', sidebar],
      ['--wb-surface-panel-hover', '--td-bg-color-container-hover', hover],
      ['--wb-color-success', '--td-success-color', success],
    ]) {
      assert.equal(computedToken(tokens, shared), expected, `${skin}/${mode} ${shared}`)
      assert.equal(tokens.get(alias), `var(${shared})`, `${skin}/${mode} ${alias}`)
    }
  }
})

test('保留两端卡片、焦点和教辅写真登录的明暗差异', () => {
  for (const [mode, eduFocus, eduError, salesAccent] of [
    ['light', 'oklch(43% 0.14 25)', 'oklch(47% 0.18 25)', '#2b7a78'],
    ['dark', 'oklch(85% 0.11 25)', 'oklch(79% 0.1 25)', '#80c7bf'],
  ]) {
    const edu = skinTokens('edu', mode)
    const sales = skinTokens('sales', mode)
    assert.equal(computedToken(edu, '--kh-ui-radius'), '18px')
    assert.equal(computedToken(sales, '--kh-ui-radius'), '12px')
    assert.equal(computedToken(edu, '--kh-ui-focus'), eduFocus)
    assert.equal(computedToken(sales, '--kh-ui-focus'), salesAccent)
    assert.equal(computedToken(edu, '--kh-color-paper'), 'oklch(28% 0.06 25)')
    assert.equal(computedToken(edu, '--kh-color-ink'), 'oklch(23% 0.015 25)')
    assert.equal(computedToken(edu, '--kh-color-accent'), 'oklch(57% 0.22 25)')
    assert.equal(computedToken(edu, '--kh-color-error'), eduError)
    assert.equal(computedToken(sales, '--kh-color-accent'), salesAccent)
    assert.equal(sales.get('--sd-font-family'), 'var(--wb-font-family)')
  }
})
