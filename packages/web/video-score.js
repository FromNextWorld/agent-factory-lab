// Pre-publish video scoring, follower-tier prediction, and 48h reconciliation UI modal.
(() => {
  const VERDICT_META = {
    pass_strong: { label: '合格 · 冲高潜', cls: 'is-strong' },
    pass: { label: '合格 · 可发', cls: 'is-pass' },
    fix_first: { label: '暂缓 · 先改再发', cls: 'is-fix' }
  }
  const RECON_META = {
    unlinked: { label: '待发布对账', cls: 'is-unlinked' },
    observing: { label: '观察中', cls: 'is-observing' },
    beat: { label: '超预期', cls: 'is-beat' },
    matched: { label: '预测命中', cls: 'is-matched' },
    missed: { label: '低于预期', cls: 'is-missed' }
  }
  const CHECK_LABELS = { pass: '通过', warn: '提醒', fail: '拦截', skipped: '跳过' }
  const SVG_NS = 'http://www.w3.org/2000/svg'

  let state = { ok: true, items: [], summary: { total: 0, pass_strong: 0, pass: 0, fix_first: 0, reconciled: 0, observing: 0 } }
  let dialogEl = null, dialogBody = null, dialogTitle = null

  const el = (tag, cls = '', text = null) => {
    const node = document.createElement(tag)
    if (cls) node.className = cls
    if (text != null) node.textContent = text
    return node
  }
  const svgEl = (tag, attrs = {}) => {
    const node = document.createElementNS(SVG_NS, tag)
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v))
    return node
  }
  const normTitle = raw => String(raw || '').normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '')
  const verdictMeta = v => VERDICT_META[v] || VERDICT_META.fix_first
  const reconMeta = s => RECON_META[s] || RECON_META.unlinked
  const fmtCostLine = card => `${card?.cost_rmb_text || '免费'} · ${card?.model_label || '规则引擎'} · ${card?.duration_text || '即时'}`

  function emit() {
    window.dispatchEvent(new CustomEvent('factory:video-scores-changed', { detail: state }))
  }

  function findForShowcase(item) {
    if (!item || !Array.isArray(state.items)) return null
    if (item.id) {
      const byId = state.items.find(s => s.deliverable_id && s.deliverable_id === item.id)
      if (byId) return byId
    }
    const nt = normTitle(item.title)
    if (nt.length >= 3) return state.items.find(s => normTitle(s.title) === nt) || null
    return null
  }

  function findForWork(work) {
    if (!work || !Array.isArray(state.items)) return null
    if (work.wid != null) {
      const byWid = state.items.find(s => (s.wid != null && Number(s.wid) === Number(work.wid)) || (s.reconciliation?.actual?.wid != null && Number(s.reconciliation.actual.wid) === Number(work.wid)))
      if (byWid) return byWid
    }
    const nt = normTitle(work.title)
    if (nt.length >= 3) return state.items.find(s => normTitle(s.title) === nt) || null
    return null
  }

  async function fetchScores() {
    try {
      const doc = await request('video-scores')
      if (doc?.ok && Array.isArray(doc.items)) { state = doc; emit() }
    } catch {}
    return state
  }

  async function evaluate(payload) {
    const doc = await request('video-scores/evaluate', payload || {})
    if (doc?.scorecard) {
      const rest = state.items.filter(it => it.id !== doc.scorecard.id)
      state = { ok: true, items: [doc.scorecard, ...rest], summary: doc.summary || state.summary }
      emit()
    }
    return doc
  }

  async function reconcile() {
    const doc = await request('video-scores/reconcile', {})
    if (doc?.ok) { state = doc; emit() }
    return doc
  }

  function ensureDialog() {
    if (dialogEl) return dialogEl
    const host = document.querySelector('main') || document.body
    dialogEl = el('dialog', 'vs-dialog')
    dialogEl.id = 'videoScoreDialog'
    dialogEl.setAttribute('aria-label', '视频发前体检单')
    const head = el('header', 'vs-dlg-head')
    dialogTitle = el('b', 'vs-dlg-title', '视频发前体检单')
    const closeBtn = el('button', 'vs-dlg-close', '关闭')
    closeBtn.type = 'button'
    closeBtn.onclick = () => dialogEl.close()
    head.append(dialogTitle, closeBtn)
    dialogBody = el('div', 'vs-dlg-body')
    dialogEl.append(head, dialogBody)
    host.append(dialogEl)
    return dialogEl
  }

  function makeBarRow(dim) {
    const row = el('div', 'vs-dim-row')
    const top = el('div', 'vs-dim-head')
    top.append(el('span', 'vs-dim-label', dim.label), el('strong', 'vs-dim-score', `${dim.score}/${dim.max}`))
    const pct = dim.max > 0 ? Math.max(0, Math.min(100, Math.round((dim.score / dim.max) * 100))) : 0
    const tone = pct >= 80 ? 'is-high' : pct >= 60 ? 'is-mid' : 'is-low'
    const svg = svgEl('svg', { class: 'vs-bar-svg', width: '100%', height: '10', 'aria-hidden': 'true' })
    svg.append(svgEl('rect', { class: 'vs-bar-track', x: '0', y: '0', width: '100%', height: '10', rx: '5' }))
    if (pct > 0) svg.append(svgEl('rect', { class: 'vs-bar-fill ' + tone, x: '0', y: '0', width: pct + '%', height: '10', rx: '5' }))
    row.append(top, svg)
    return row
  }

  function openModal(card) {
    if (!card) return
    const dlg = ensureDialog()
    dialogTitle.textContent = card.title || '视频发前体检单'
    dialogBody.replaceChildren()
    const vm = verdictMeta(card.verdict)
    const rm = reconMeta(card.reconciliation?.status)

    const hero = el('div', 'vs-hero')
    hero.append(
      el('span', 'vs-verdict-pill ' + vm.cls, `${vm.label} ${card.total_score}分`),
      el('span', 'vs-cost-pill', fmtCostLine(card)),
      el('span', 'vs-mode-pill ' + (card.media_mode === 'full_video' ? 'is-full' : 'is-meta'), card.media_mode_label || '规则与文案预检')
    )
    const sub = el('div', 'vs-submeta', [card.platform_label || card.platform, card.account_name, card.stage === 'published' ? '已发复盘' : '发前预审'].filter(Boolean).join(' · '))
    dialogBody.append(hero, sub)
    if (card.summary_one_line) dialogBody.append(el('p', 'vs-summary', card.summary_one_line))

    const gateSec = el('section', 'vs-sec')
    gateSec.append(el('h3', '', '发前硬门禁检查'))
    const gateList = el('div', 'vs-checks')
    for (const c of card.hard_checks || []) {
      const chip = el('div', 'vs-check is-' + c.status)
      chip.append(el('b', 'vs-check-head', `${CHECK_LABELS[c.status] || c.status} · ${c.label}`), el('span', 'vs-check-detail', c.detail || ''))
      gateList.append(chip)
    }
    gateSec.append(gateList)
    dialogBody.append(gateSec)

    const dimSec = el('section', 'vs-sec')
    dimSec.append(el('h3', '', `四维得分（总分 ${card.total_score}/100）`))
    const dimWrap = el('div', 'vs-dims')
    for (const d of card.dimensions || []) dimWrap.append(makeBarRow(d))
    dimSec.append(dimWrap)
    dialogBody.append(dimSec)

    if (card.prediction) {
      const p = card.prediction
      const predSec = el('section', 'vs-sec vs-pred-box')
      predSec.append(el('h3', '', `预测表现 · ${p.tier || ''}`))
      const kpis = el('div', 'vs-pred-grid')
      kpis.append(el('div', 'vs-pred-kpi', p.net_followers_text || '—'), el('div', 'vs-pred-kpi', p.save_comment_pct_text || '—'))
      predSec.append(kpis, el('small', 'vs-pred-base', [p.baseline_label, p.baseline_note].filter(Boolean).join(' · ')))
      dialogBody.append(predSec)
    }

    const fixSec = el('section', 'vs-sec vs-fix-box')
    fixSec.append(el('h3', '', '发前优化建议'))
    if (Array.isArray(card.strengths) && card.strengths.length) {
      const stWrap = el('div', 'vs-strengths')
      for (const s of card.strengths) stWrap.append(el('span', 'vs-strength-chip', '亮点：' + s))
      fixSec.append(stWrap)
    }
    const ul = el('ul', 'vs-fix-list')
    for (const f of card.top_fixes || ['保持当前节奏与封面清晰度即可发布']) ul.append(el('li', '', f))
    fixSec.append(ul)
    dialogBody.append(fixSec)

    const rec = card.reconciliation || { status: 'unlinked', headline: '发布后 48h 自动对账。' }
    const recSec = el('section', 'vs-sec vs-recon-box ' + rm.cls)
    const recHead = el('div', 'vs-recon-head')
    recHead.append(el('h3', '', '48h 实测对账校准'), el('span', 'vs-recon-pill ' + rm.cls, rm.label))
    recSec.append(recHead, el('p', 'vs-recon-headline', rec.headline || ''))
    if (rec.actual) {
      const cmp = el('div', 'vs-compare-grid')
      const predCol = el('div', 'vs-compare-col')
      predCol.append(el('b', '', '发前预测'), el('span', '', card.prediction?.net_followers_text || '—'), el('span', '', card.prediction?.save_comment_pct_text || '—'))
      const actCol = el('div', 'vs-compare-col')
      actCol.append(
        el('b', '', `实测（${rec.actual.window || '48h'}）`),
        el('span', '', `播放 ${rec.actual.views ?? '—'} · 净增粉 ${rec.actual.net_followers != null ? '+' + rec.actual.net_followers : '—'}`),
        el('span', '', `评藏深度率 ${rec.actual.save_comment_pct != null ? rec.actual.save_comment_pct.toFixed(2) + '%' : '—'}`)
      )
      cmp.append(predCol, actCol)
      recSec.append(cmp)
    }
    const reconBtn = el('button', 'vs-recon-btn', '立即重新对账')
    reconBtn.type = 'button'
    reconBtn.onclick = async () => {
      reconBtn.disabled = true
      try {
        const updated = await reconcile()
        const fresh = updated?.items?.find(x => x.id === card.id)
        if (fresh) openModal(fresh)
      } finally { reconBtn.disabled = false }
    }
    recSec.append(reconBtn)
    dialogBody.append(recSec)

    if (!dlg.open) dlg.showModal()
  }

  window.factoryVideoScore = { fetchScores, evaluate, reconcile, findForShowcase, findForWork, verdictMeta, reconMeta, fmtCostLine, openModal }
})()
