import './isolate.mjs'
import { chromium } from 'playwright-core'
import { strict as assert } from 'node:assert'
import { join } from 'node:path'
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { root } from '../packages/daemon/config.mjs'
import { catalog } from '../packages/daemon/models.mjs'
import { harness } from './harness.mjs'
import { seedDemoWorkspace } from '../scripts/seed-demo.mjs'

const [, , HEAVY] = catalog.map(m => m.id)
const viewports = [
  { width: 1280, height: 800 },
  { width: 390, height: 844 }
]

const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--headless=new', '--mute-audio', '--disable-background-networking', '--disable-component-update', '--no-first-run', '--disable-sync']
})

async function checkLayout(page, width) {
  const report = await page.evaluate(() => {
    const doc = document.documentElement
    const brokenImgs = [...document.querySelectorAll('img')].filter(img => img.complete && img.naturalWidth === 0 && img.offsetParent !== null).map(i => i.src)
    return { scrollWidth: doc.scrollWidth, clientWidth: doc.clientWidth, brokenImgs }
  })
  assert.equal(report.clientWidth, width, 'clientWidth mismatch')
  assert.ok(report.scrollWidth <= report.clientWidth + 1, `horizontal overflow at ${width}: ${report.scrollWidth} > ${report.clientWidth}`)
  assert.deepEqual(report.brokenImgs, [], `broken images at ${width}: ${JSON.stringify(report.brokenImgs)}`)
}

async function openPage(base, viewport, fn, { allowNetworkAbort = false } = {}) {
  const page = await browser.newPage({ viewport, serviceWorkers: 'block' })
  page.setDefaultTimeout(9000)
  const errors = []
  const failed404 = []
  page.on('pageerror', e => errors.push('pageerror:' + e.message))
  page.on('console', m => {
    if (m.type() === 'error') {
      if (allowNetworkAbort && m.text().includes('net::ERR_FAILED')) return
      errors.push('console:' + m.text())
    }
  })
  page.on('response', r => {
    if (r.status() >= 400 && !allowNetworkAbort) failed404.push(`${r.status()} ${r.url()}`)
  })
  try {
    await page.route('**/*', r => r.request().url().startsWith(base + '/') ? r.continue() : r.abort())
    await page.goto(base + '/')
    await page.waitForFunction(() => document.querySelector('#link')?.textContent === '已连接')
    await fn(page)
    assert.deepEqual(errors, [], 'browser console/page errors: ' + JSON.stringify(errors))
    assert.deepEqual(failed404, [], '404/error responses: ' + JSON.stringify(failed404))
  } finally {
    await page.close()
  }
}

async function testWorkshopAnalyticsShowcaseAndAllTabs() {
  const h = await harness()
  try {
    cpSync(join(root, 'library'), join(h.dir, 'library'), { recursive: true })
    cpSync(join(root, 'progress'), join(h.dir, 'progress'), { recursive: true })
    cpSync(join(root, 'jobs'), join(h.dir, 'jobs'), { recursive: true })
    await seedDemoWorkspace(h.dir)

    // Inject hostile XSS fixture into isolated temp dir
    mkdirSync(join(h.dir, 'library/skills/hostile'), { recursive: true })
    writeFileSync(
      join(h.dir, 'library/skills/hostile/SKILL.md'),
      '---\nname: hostile\ndescription: <img src=x onerror="window.pwned=1">\n---\n<script>window.pwned=1</script>\n[bad](javascript:window.pwned=1)\n'
    )

    await openPage(h.base, { width: 1280, height: 800 }, async p => {
      // 1. Default isometric workshop floor (#floor)
      await p.locator('#floor svg.sc').waitFor()
      await p.locator('#floor .fl-line').waitFor()
      await checkLayout(p, 1280)

      // Open deliverable modal from workshop shelf
      await p.locator('#floor [data-deliverable-job]').first().click()
      await p.locator('dialog[open] .rp').waitFor()
      await p.click('#close')

      // 2. Inbox drawer
      await p.click('#inboxBtn')
      await p.locator('#inboxDrawer:not([hidden])').waitFor()
      await p.click('#inboxClose')

      // 3. Analytics tab (#account)
      await p.click('#dataTab')
      await p.locator('#followerBoard .flw-card').first().waitFor()
      await p.locator('#redblackBoard .rb-card').first().waitFor()
      await p.locator('#works article.work').first().waitFor()
      await checkLayout(p, 1280)

      // 4. Showcase & Video Score tab (#showcase)
      await p.click('#showcaseTab')
      await p.locator('#videoScoreBoard .vs-card').first().waitFor()
      await p.locator('#videoScoreBoard .vs-btn').first().click()
      await p.locator('#videoScoreDialog[open]').waitFor()
      await p.locator('#videoScoreDialog .vs-dlg-close').click()
      await checkLayout(p, 1280)

      // 5. Schedules, Progress, Skills (with XSS), Assets
      await p.click('#schedulesTab')
      await p.locator('#schedules article.job').first().waitFor()
      await p.click('#progressTab')
      await p.locator('#progress .progress-item').first().waitFor()
      await p.click('#skillsTab')
      await p.locator('[data-skill=hostile]').click()
      await p.locator('#skills .md').waitFor()
      assert.equal(await p.locator('#skills .md :is(script,iframe,img,a)').count(), 0)
      assert.equal(await p.evaluate(() => window.pwned), undefined)
      await p.click('#assetsTab')
      await p.locator('#assets [data-asset]').first().waitFor()

      // Check all key tabs at mobile 390x844
      await p.setViewportSize({ width: 390, height: 844 })
      for (const tabSel of ['#floorTab', '#jobsTab', '#dataTab', '#showcaseTab', '#schedulesTab', '#progressTab', '#skillsTab', '#assetsTab']) {
        await p.click(tabSel)
        await p.waitForTimeout(150)
        await checkLayout(p, 390)
      }
    })
    console.log('UI 全 8 页签（等轴测车间、数据漏斗红黑榜、视频打分、收件箱、XSS 防护、双视口）通过')
  } finally { await h.close() }
}

async function testDispatchAndOffline() {
  const h = await harness([429, 200])
  try {
    await openPage(h.base, { width: 1280, height: 800 }, async p => {
      await p.click('#jobsTab')
      assert.equal(await p.locator('[name=tier]').count(), 4)
      assert.equal(await p.locator('[name=tier]:checked').inputValue(), 'auto')
      assert.equal(await p.locator('#pools details').count(), 3)
      await p.fill('#dispatch textarea', '模拟界面验收')
      await p.click('#dispatch .advanced summary')
      await p.fill('[name=verify_cmd]', 'test -s result.txt')
      await p.click('#submit')
      const card = p.locator('#board article').first()
      await card.locator('[data-op=approve]').waitFor()
      await card.locator('[data-file]').click()
      await p.getByText('本地模拟成品').waitFor()
      await p.click('#close')
      const [dl] = await Promise.all([p.waitForEvent('download'), card.locator('a').click()])
      assert.equal(readFileSync(await dl.path(), 'utf8'), '本地模拟成品')
      await card.locator('[data-op=approve]').click()
      await p.getByText('已结单', { exact: true }).waitFor()

      await p.check('[value=heavy]')
      await p.fill('#dispatch textarea', '手动攻坚模拟')
      await p.click('#submit')
      await card.locator('[data-op=approve]').waitFor()
      assert.equal(h.hits.at(-1), 'openai/' + HEAVY)
      assert.equal(await p.locator('[name=tier]:checked').inputValue(), 'auto')

      for (const vp of viewports) {
        await p.setViewportSize(vp)
        await checkLayout(p, vp.width)
      }

      await p.route('**/api/**', r => r.abort())
      await p.getByText('服务离线 · 显示上次快照').waitFor()
    }, { allowNetworkAbort: true })
    console.log('UI 派活、冷却降级、验收下载、攻坚档与离线快照通过')
  } finally { await h.close() }
}

try {
  await testWorkshopAnalyticsShowcaseAndAllTabs()
  await testDispatchAndOffline()
  console.log('全部无头静音 Chrome 界面测试通过')
} finally {
  await browser.close()
}
