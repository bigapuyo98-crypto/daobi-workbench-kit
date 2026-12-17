import assert from 'node:assert/strict'
import test from 'node:test'
import { startMediaTestBrowser } from './startMediaTestBrowser.mjs'

const inCI = Boolean(process.env.CI) && process.env.CI !== 'false'
const options = {
  skip: !inCI && (!process.env.WEKNORA_TEST_CHROMIUM || !process.env.WEKNORA_TEST_PLAYWRIGHT),
  timeout: 45_000,
}

test('字号缩放后图片加载和容器变宽不改变卡片间距、顺序与焦点', options, async t => {
  const page = await startMediaTestBrowser(t, '', '/tests/cards.fixture.html')
  const developmentRequests = await page.evaluate(() => performance.getEntriesByType('resource')
    .map(entry => new URL(entry.name).pathname)
    .filter(path => ['@vite', '@fs', 'src', 'node_modules'].includes(path.split('/')[1])))
  assert.deepEqual(developmentRequests, [], '公开组件交互应直接消费静态资源')
  const wall = page.getByRole('region', { name: '样例卡片' })
  const buttons = wall.getByRole('button')
  await buttons.nth(1).focus()
  const order = await buttons.allTextContents()
  const measure = async (zoom, width, imageHeight, columns) => {
    const boxes = await wall.evaluate(async (root, { zoom, width, imageHeight }) => {
      document.documentElement.style.zoom = String(zoom)
      root.style.width = `${width}px`
      const card = root.firstElementChild
      card.style.height = 'auto'
      const image = card.querySelector('img') ?? card.appendChild(new Image())
      image.style.cssText = 'display:block;width:81.25px'
      const canvas = document.createElement('canvas')
      canvas.width = 2
      canvas.height = imageHeight
      image.src = canvas.toDataURL()
      await image.decode()
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(resolve))))
      return [...root.children].map(item => item.getBoundingClientRect().toJSON())
    }, { zoom, width, imageHeight })
    assert.equal(new Set(boxes.map(box => box.x)).size, columns, `缩放 ${zoom}，容器 ${width}px`)
    for (let i = columns; i < boxes.length; i++) {
      const above = boxes[i - columns]
      assert.equal(boxes[i].x, above.x)
      const gap = boxes[i].top - above.bottom
      assert.ok(Math.abs(gap - 12 * zoom) < 0.1, `缩放 ${zoom}，第 ${i + 1} 张上方间距 ${gap}px`)
    }
    assert.deepEqual(await buttons.allTextContents(), order)
    assert.ok(await buttons.nth(1).evaluate(button => button === document.activeElement))
    return boxes[0].height
  }
  for (const zoom of [1, 0.875, 1.125]) {
    const before = await measure(zoom, 420, 1, 2)
    const after = await measure(zoom, 420, 3, 2)
    assert.ok(Math.abs(after - before - 81.25 * zoom) < 0.1)
    await measure(zoom, 640, 3, 3)
  }
})

test('卡片原语在桌面浏览器中的公开交互', options, async t => {
  const page = await startMediaTestBrowser(t, '', '/tests/cards.fixture.html')
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.waitForFunction(() => window.sample)
  assert.deepEqual(await page.evaluate(() => {
    const kit = window.kit
    return [typeof kit.useFaveBurst, 'createFaveBurstController' in kit]
  }), ['function', false])

  await t.test('文件视图按列表、缩略预览排列，键盘和点击更新外层视图且不提交表单', async () => {
    const group = page.getByRole('group', { name: '文件视图' })
    const buttons = group.getByRole('button')
    assert.deepEqual(await buttons.evaluateAll(nodes => nodes.map(el => [
      el.type, el.title, el.getAttribute('aria-label'), el.getAttribute('aria-pressed'),
    ])), [
      ['button', '列表', '列表', 'true'],
      ['button', '缩略预览', '缩略预览', 'false'],
    ])
    const [list, grid] = [buttons.first(), buttons.last()]
    await list.focus()
    await page.keyboard.press('Tab')
    assert.ok(await grid.evaluate(el => el === document.activeElement && el.matches(':focus-visible')))
    await page.keyboard.press('Space')
    assert.equal(await page.evaluate(() => sample.viewMode), 'grid')
    assert.equal(await group.getByRole('button', { pressed: true }).getAttribute('title'), '缩略预览')
    await page.keyboard.press('Shift+Tab')
    await page.keyboard.press('Enter')
    assert.equal(await page.evaluate(() => sample.viewMode), 'list')
    await grid.click()
    assert.deepEqual(await page.evaluate(() => [sample.viewMode, sample.submits]), ['grid', 0])
    await page.evaluate(() => { sample.viewMode = 'list' })
    assert.equal(await group.getByRole('button', { pressed: true }).getAttribute('title'), '列表')
  })

  await t.test('两套皮肤下文件视图保留紧凑图标、选中背景与键盘焦点', async () => {
    const group = page.getByRole('group', { name: '文件视图' })
    const viewport = page.viewportSize()
    await page.setViewportSize({ width: 390, height: 844 })
    await group.getByRole('button').first().focus()
    await page.keyboard.press('Tab')
    for (const skin of ['edu', 'sales']) {
      for (const mode of ['light', 'dark']) {
        const style = await group.evaluate((root, { skin, mode }) => {
          document.documentElement.dataset.wbSkin = skin
          document.documentElement.setAttribute('theme-mode', mode)
          const active = getComputedStyle(root.querySelector('[aria-pressed="true"]'))
          const focused = getComputedStyle(root.querySelector('button:focus-visible'))
          return {
            width: root.offsetWidth, right: root.getBoundingClientRect().right,
            icons: [...root.querySelectorAll('svg')].filter(el => el.getBoundingClientRect().width > 0).length,
            active: active.backgroundColor, inactive: focused.backgroundColor,
            focus: parseFloat(focused.outlineWidth), outline: focused.outlineColor,
          }
        }, { skin, mode })
        assert.ok(style.width <= 64 && style.right <= 390)
        assert.equal(style.icons, 2)
        assert.notEqual(style.active, style.inactive)
        assert.ok(style.focus >= 2 && style.outline !== style.inactive)
      }
    }
    await page.setViewportSize(viewport)
  })

  await t.test('文件视图名称跟随调用方语言切换', async () => {
    await page.evaluate(() => {
      sample.viewLabels = { groupLabel: 'File view', listLabel: 'List', gridLabel: 'Thumbnails' }
    })
    const buttons = page.getByRole('group', { name: 'File view' }).getByRole('button')
    assert.deepEqual(await buttons.evaluateAll(nodes => nodes.map(el => [el.title, el.getAttribute('aria-label')])), [
      ['List', 'List'], ['Thumbnails', 'Thumbnails'],
    ])
  })

  await t.test('单选保持焦点，弱化项仍可选择，不提交外层表单', async () => {
    const group = page.getByRole('group', { name: '分组' })
    const buttons = group.getByRole('button')
    assert.deepEqual(await buttons.allTextContents(), ['全部', '第一组', '第二组'])
    assert.equal(await group.getByText('分组', { exact: true }).count(), 1)
    assert.deepEqual(await buttons.evaluateAll(nodes => nodes.map(el => [el.type, el.disabled, el.getAttribute('aria-pressed')])), [
      ['button', false, 'true'], ['button', false, 'false'], ['button', false, 'false'],
    ])
    const muted = buttons.nth(2)
    assert.ok(await muted.evaluate(el => Number(getComputedStyle(el).opacity) < 1))
    await muted.press('Space')
    assert.deepEqual(await group.getByRole('button', { pressed: true }).allTextContents(), ['第二组'])
    assert.equal(await muted.evaluate(el => document.activeElement === el), true)
    await buttons.first().press('Enter')
    assert.equal(await page.evaluate(() => sample.filter), '')
    await buttons.nth(1).click()
    assert.deepEqual(await page.evaluate(() => [sample.filter, sample.submits]), ['a', 0])
  })

  await t.test('按钮只为主动生效的一次操作播放，保留键盘、计数与隔离', async () => {
    const first = page.getByRole('button', { name: '切换甲' })
    const second = page.getByRole('button', { name: '切换乙' })
    assert.equal(await first.count(), 1)
    assert.equal(await first.getAttribute('type'), 'button')
    assert.equal(await first.getAttribute('aria-pressed'), 'false')
    assert.equal(await first.textContent(), '未选')
    assert.equal(await second.textContent(), '未选0')
    await page.evaluate(() => { sample.disabled = true })
    assert.equal(await first.evaluate(el => el.disabled), true)
    await first.evaluate(el => el.click())
    await page.evaluate(() => { sample.disabled = false; sample.busy = true })
    await first.press('Enter')
    assert.equal(await first.evaluate(el => el === document.activeElement), true)
    assert.equal(await first.getAttribute('aria-busy'), 'true')
    assert.equal(await first.getAttribute('aria-disabled'), 'true')
    assert.equal(await page.evaluate(() => sample.attempts), 0)
    await page.evaluate(() => { sample.busy = false; sample.selected = true })
    assert.equal(await first.getAttribute('aria-pressed'), 'true')
    assert.equal(await second.textContent(), '已选1')
    assert.equal(await page.evaluate(() => document.getAnimations().length), 0)
    await first.press('Space')
    assert.equal(await first.getAttribute('aria-pressed'), 'false')
    assert.deepEqual(await first.evaluate(el => {
      const host = el.querySelector('.fave-toggle__icon')
      return [el.getAnimations({ subtree: true }).length, host.firstElementChild.getAnimations().length]
    }), [1, 1])
    await second.click()
    assert.equal(await second.locator('.fave-burst-spark').count(), 7)
    assert.equal(await second.locator('.fave-toggle__icon > .fave-burst-layer').count(), 1)
    assert.equal(await first.locator('.fave-burst-spark').count(), 0)
    assert.deepEqual(await page.evaluate(() => [sample.attempts, sample.opens]), [2, 0])
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await second.click()
    await first.press('Enter')
    assert.equal(await first.getAttribute('aria-pressed'), 'true')
    assert.equal(await page.evaluate(() => document.getAnimations().length), 0)
    assert.equal(await page.locator('.fave-burst-layer').count(), 0)
    await page.emulateMedia({ reducedMotion: 'no-preference' })
  })

  await t.test('调用方可只处理选择；保存回滚、异常和卸载均清理正在播放的动效', async () => {
    const first = page.getByRole('button', { name: '切换甲' })
    const layer = first.locator('.fave-burst-layer')
    await page.evaluate(() => {
      sample.selected = false
      window.activate = () => { sample.filter = 'b' }
    })
    await first.click()
    assert.equal(await page.evaluate(() => sample.filter), 'b')
    assert.equal(await layer.count(), 0)
    for (const outcome of ['rollback', 'reject', 'unmount']) {
      await page.evaluate(() => {
        window.activate = play => {
          sample.selected = true
          window.pending = Promise.withResolvers()
          window.played = play(pending.promise).catch(error => error.message)
        }
      })
      await first.click()
      assert.equal(await layer.count(), 1)
      const animations = await first.evaluateHandle(el => el.getAnimations({ subtree: true }))
      assert.equal(await animations.evaluate(list => list.length), 8)
      const result = await page.evaluate(outcome => {
        sample.selected = false
        if (outcome === 'unmount') sample.visible = false
        if (outcome === 'reject') pending.reject(new Error('保存失败'))
        else pending.resolve(outcome === 'unmount')
        return window.played
      }, outcome)
      assert.equal(result, outcome === 'reject' ? '保存失败' : undefined)
      assert.equal(await animations.evaluate(list => list.every(anim => anim.playState === 'idle')), true)
      assert.equal(await page.locator('.fave-burst-layer').count(), 0)
      await animations.dispose()
    }
    assert.equal(await first.count(), 0)
    assert.equal(await page.evaluate(() => sample.opens), 0)
  })

  await t.test('两套皮肤的明暗模式均按触发按钮前景和面板令牌渲染粒子', async () => {
    await page.evaluate(() => {
      sample.visible = true
      window.activate = play => { sample.selected = true; return play(Promise.resolve(true)) }
    })
    for (const skin of ['edu', 'sales']) {
      for (const mode of ['light', 'dark']) {
        const colors = await page.evaluate(async ({ skin, mode }) => {
          const root = document.documentElement
          root.dataset.wbSkin = skin
          root.setAttribute('theme-mode', mode)
          const pairs = []
          for (const button of document.querySelectorAll('.actions button')) {
            sample.selected = false
            await nextTick()
            button.click()
            await nextTick()
            const [first, second] = button.querySelectorAll('.fave-burst-spark')
            const color = getComputedStyle(button).color
            const panel = getComputedStyle(root).getPropertyValue('--wb-surface-panel').trim()
            const expected = document.createElement('span')
            expected.style.backgroundColor = `color-mix(in srgb, ${color} 80%, ${panel})`
            button.append(expected)
            pairs.push({ color, panel, first: getComputedStyle(first).backgroundColor, second: getComputedStyle(second).backgroundColor, mixed: getComputedStyle(expected).backgroundColor })
            expected.remove()
          }
          return pairs
        }, { skin, mode })
        assert.notEqual(colors[0].first, colors[1].first, `${skin}/${mode} 不同用途保留不同前景色`)
        for (const { color, panel, first, second, mixed } of colors) {
          assert.ok(panel)
          assert.equal(first, color)
          assert.equal(second, mixed)
        }
      }
    }
  })

  await t.test('卡片按源序轮转，容器缩放、视口变化、卡片变高和列表重排均保留焦点', async () => {
    const wall = page.getByRole('region', { name: '样例卡片' })
    const cards = wall.getByRole('article')
    const buttons = wall.getByRole('button')
    assert.deepEqual(await cards.allTextContents(), ['编号 1', '编号 2', '编号 3', '编号 4', '编号 5', '编号 6'])
    const measure = () => wall.evaluate(async root => {
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(resolve))))
      const box = root.getBoundingClientRect()
      return [...root.children].map(card => {
        const rect = card.getBoundingClientRect()
        return [rect.x - box.x, rect.y - box.y, rect.width]
      })
    })
    assert.deepEqual(await measure(), [[0,0,200],[220,0,200],[440,0,200],[0,92,200],[220,132,200],[440,82,200]])
    await buttons.first().focus()
    for (let i = 2; i <= 4; i++) {
      await page.keyboard.press('Tab')
      assert.equal(await page.evaluate(() => document.activeElement.textContent), `编号 ${i}`)
    }
    await page.evaluate(() => { sample.width = 420 })
    assert.deepEqual(await measure(), [[0,0,200],[220,0,200],[0,92,200],[220,132,200],[0,174,200],[220,249,200]])
    await page.evaluate(() => { sample.items[0].height = 110 })
    assert.deepEqual((await measure()).slice(2), [[0,122,200],[220,132,200],[0,204,200],[220,249,200]])
    await page.evaluate(() => { sample.width = 640 })
    assert.deepEqual((await measure())[3], [0,122,200])
    await page.setViewportSize({ width: 850, height: 800 })
    assert.deepEqual((await measure())[3], [330,132,310])
    await page.evaluate(() => { sample.items.shift() })
    assert.deepEqual((await measure())[2], [0,132,310])
    assert.equal(await page.evaluate(() => document.activeElement.textContent), '编号 4')
  })
  assert.deepEqual(errors, [])
})
