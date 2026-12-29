// Benchmark showcase library + pre-publish video score & 48h reconciliation board.
(() => {
  const box = $('#showcase')
  function add(parent, tag, text = '', cls = '') {
    const el = document.createElement(tag)
    el.textContent = text
    if (cls) el.className = cls
    parent.append(el)
    return el
  }

  function caseInfo(r) {
    const note = r.note || '', identity = [r.platform, r.title, note].join(' ')
    const brands = [[/App\s*Store|差评/i, 'store', 'App Store'], [/哔哩|B\s*站|bilibili/i, 'bili', 'B 站'], [/抖音|douyin/i, 'douyin', '抖音'], [/小红书|xhs/i, 'red', '小红书']]
    const brand = brands.find(([re]) => re.test(r.platform)) || brands.find(([re]) => re.test(identity))
    const fields = {}, parts = note.split(/(?:^|[；;。\n]\s*)(核验日期|表现\/现象|现象|表现|可借鉴点|摘录|用户原话)\s*[:：]?\s*/)
    for (let i = 1; i < parts.length; i += 2) fields[parts[i]] = [fields[parts[i]], parts[i + 1].trim()].filter(Boolean).join('；')
    const fact = [parts[0], fields['表现/现象'], fields.表现, fields.现象].filter(Boolean).join('；')
    const metrics = []
    for (const m of ((r.title || '') + ' ' + fact).matchAll(/([\d,]+(?:\.\d+)?)\s*([万亿wW]?)\s*(点赞|赞|分享|收藏|评论|转发|播放|浏览|投币)/g)) {
      const text = m[1] + ' ' + (m[2] || '').replace(/w/i, '万') + m[3].replace('点赞', '赞')
      if (!metrics.includes(text)) metrics.push(text)
    }
    return {
      brand: brand?.[1] || 'other',
      platform: r.platform || brand?.[2] || '案例',
      date: fields.核验日期,
      fact,
      tip: fields.可借鉴点,
      metrics,
      hero: metrics[0] || (brand?.[1] === 'store' ? '差评避坑' : '拆解案例')
    }
  }

  function handoffDraft(text) {
    const form = $('#dispatch'), field = form?.elements?.prompt, told = $('#handed')
    if (!form || !field) return
    field.value = text
    if (told) { told.textContent = '已由案例库自动填入派单草稿，确认模型档位与验收命令后点「提交任务」。'; told.hidden = false }
    $('#jobsTab')?.click()
    field.focus()
  }

  function row(list, r) {
    const card = add(list, 'article'), head = add(card, 'div', '', 'piece')
    const info = r.kind === 'case' ? caseInfo(r) : null
    const pic = add(head, 'span', '', 'piece-pic ' + (info?.brand || 'other'))
    add(pic, 'span', info?.platform || r.platform || '工作室')
    add(pic, 'strong', info?.hero || ({ pending: '待发', published: '已发', tool: '工具' }[r.kind] || '案例'))
    if (info) head.classList.add('case-head')
    const body = add(head, 'div')
    add(body, 'b', r.title)
    add(body, 'small', [info?.platform || r.platform || '多平台', info?.date ? '核验 ' + info.date : '编号 ' + r.id].filter(Boolean).join(' · '))

    if (r.kind === 'case') {
      if (info.metrics.length) {
        const chips = add(card, 'div', '', 'case-metrics')
        for (const m of info.metrics) add(chips, 'span', m)
      }
      if (info.tip) {
        const tip = add(card, 'div', '', 'case-tip')
        add(tip, 'b', '可借鉴点')
        add(tip, 'div', info.tip)
      }
      if (r.draft) {
        const btn = add(card, 'button', '照着做 · 填入派活单', 'case-dispatch')
        btn.type = 'button'
        btn.onclick = () => handoffDraft(r.draft)
      }
    } else if (r.note) {
      add(card, 'p', r.note)
    }

    if ((r.kind === 'pending' || r.kind === 'published') && window.factoryVideoScore) {
      const vs = window.factoryVideoScore
      const linked = vs.findForShowcase(r)
      const vsRow = add(card, 'div', '', 'vs-inline-row')
      if (linked) {
        const vm = vs.verdictMeta(linked.verdict), rm = vs.reconMeta(linked.reconciliation?.status)
        add(vsRow, 'span', `${vm.label} ${linked.total_score}分`, 'vs-verdict-pill ' + vm.cls)
        if (linked.reconciliation?.status && linked.reconciliation.status !== 'unlinked') {
          add(vsRow, 'span', rm.label, 'vs-recon-pill ' + rm.cls)
        }
        const openBtn = add(vsRow, 'button', '看体检单', 'vs-btn is-primary')
        openBtn.type = 'button'
        openBtn.onclick = () => vs.openModal(linked)
      }
      const evalBtn = add(vsRow, 'button', linked ? '重测' : '发前打分预测', 'vs-btn' + (linked ? ' is-subtle' : ' is-primary'))
      evalBtn.type = 'button'
      const statusNote = add(vsRow, 'span', '', 'vs-inline-status')
      evalBtn.onclick = async () => {
        evalBtn.disabled = true; evalBtn.textContent = '打分中…'; statusNote.textContent = ''
        try {
          const doc = await vs.evaluate({
            deliverable_id: r.id,
            title: r.title,
            platform: r.platform || 'multi',
            stage: r.kind === 'published' ? 'published' : 'pre_publish',
            script_summary: r.note || '',
            duration_sec: 42,
            loudness_lufs: -15.2
          })
          if (doc?.scorecard) { vs.openModal(doc.scorecard); await load() }
        } catch (err) {
          statusNote.textContent = err?.message || '打分失败'
          evalBtn.textContent = linked ? '重测' : '发前打分预测'
          evalBtn.disabled = false
        }
      }
    }
  }

  function renderScoreBoard(parent, scores, summary) {
    const vs = window.factoryVideoScore
    if (!vs) return
    const board = add(parent, 'section', '', 'vs-board')
    board.id = 'videoScoreBoard'
    board.setAttribute('aria-label', '视频发前打分与预测')
    const head = add(board, 'div', '', 'vs-board-head')
    const titleWrap = add(head, 'div')
    add(titleWrap, 'h2', '视频发前多模态打分与 48h 对账校准')
    add(titleWrap, 'small', '发前硬门禁（响度/前0.8s/画幅/标题/合规）+ 四维 100 分 + 同号基线预测与 48h 实测校准')
    const stats = add(head, 'div', '', 'vs-board-stats')
    add(stats, 'span', `共 ${summary.total || 0} 条`, 'vs-stat-chip')
    if (summary.pass_strong) add(stats, 'span', `冲高潜 ${summary.pass_strong}`, 'vs-stat-chip is-strong')
    if (summary.fix_first) add(stats, 'span', `先改 ${summary.fix_first}`, 'vs-stat-chip is-fix')
    if (summary.reconciled) add(stats, 'span', `已对账 ${summary.reconciled}`, 'vs-stat-chip')
    if (!scores.length) {
      add(board, 'p', '暂无打分记录。点击下方待发/已发成品卡片上的「发前打分预测」即可体验完整体检单。', 'vs-empty')
      return
    }
    const grid = add(board, 'div', '', 'vs-grid')
    for (const sc of scores) {
      const vm = vs.verdictMeta(sc.verdict), rm = vs.reconMeta(sc.reconciliation?.status)
      const card = add(grid, 'div', '', 'vs-card ' + vm.cls)
      const top = add(card, 'div', '', 'vs-card-top')
      const meta = add(top, 'div', '', 'vs-card-meta')
      add(meta, 'b', sc.title || '未命名视频', 'vs-card-title')
      add(meta, 'small', [sc.platform_label || sc.platform, sc.account_name, sc.media_mode_label].filter(Boolean).join(' · '), 'vs-card-sub')
      const pills = add(card, 'div', '', 'vs-card-pills')
      add(pills, 'span', `${vm.label} ${sc.total_score}分`, 'vs-verdict-pill ' + vm.cls)
      add(pills, 'span', rm.label, 'vs-recon-pill ' + rm.cls)
      add(pills, 'span', vs.fmtCostLine(sc), 'vs-cost-pill')
      if (sc.prediction) add(card, 'div', `${sc.prediction.tier} · ${sc.prediction.net_followers_text}`, 'vs-card-pred')
      const acts = add(card, 'div', '', 'vs-card-actions')
      const viewBtn = add(acts, 'button', '看体检单', 'vs-btn is-primary')
      viewBtn.type = 'button'
      viewBtn.onclick = () => vs.openModal(sc)
    }
  }

  async function load() {
    box.textContent = '正在加载案例库与打分记录…'
    try {
      const [{ items }, scoreDoc] = await Promise.all([
        request('showcase'),
        window.factoryVideoScore?.fetchScores ? window.factoryVideoScore.fetchScores() : Promise.resolve({ items: [], summary: { total: 0 } })
      ])
      const scores = Array.isArray(scoreDoc?.items) ? scoreDoc.items : []
      const summary = scoreDoc?.summary || { total: scores.length }
      box.replaceChildren()
      const controls = add(box, 'div', '', 'case-controls')
      const search = add(controls, 'input')
      search.type = 'search'
      search.placeholder = '搜索爆款案例、待发作品或可借鉴点'
      search.setAttribute('aria-label', '搜索案例与作品')
      const tabs = add(controls, 'div', '', 'case-tabs')
      const results = add(box, 'div', '', 'case-results')
      const groups = [['pending', '待发成品'], ['case', '爆款与差评拆解库'], ['published', '已发示范作品']]
      let selected = 'all'
      const render = () => {
        results.replaceChildren()
        const q = search.value.trim().toLowerCase()
        const matches = items.filter(r => [r.title, r.note, r.platform, r.id].join(' ').toLowerCase().includes(q))
        const scoreMatches = scores.filter(sc => !q || [sc.title, sc.platform_label, sc.account_name, sc.summary_one_line].join(' ').toLowerCase().includes(q))
        for (const b of tabs.children) {
          b.setAttribute('aria-pressed', String(selected === b.dataset.id))
          b.textContent = b.dataset.id === 'scores'
            ? b.dataset.name + ' ' + scoreMatches.length
            : b.dataset.name + ' ' + matches.filter(r => b.dataset.id === 'all' || r.kind === b.dataset.id).length
        }
        if (selected === 'scores' || selected === 'all') renderScoreBoard(results, scoreMatches, summary)
        if (selected === 'scores') return
        const filtered = selected === 'all' ? matches : matches.filter(r => r.kind === selected)
        for (const [kind, name] of groups) {
          const rows = filtered.filter(r => r.kind === kind)
          if (!rows.length) continue
          const group = add(results, 'section', '', kind)
          const title = add(group, 'h2', name)
          add(title, 'span', String(rows.length))
          const list = add(group, 'div', '', 'pieces')
          rows.forEach(r => row(list, r))
        }
      }
      for (const [id, name] of [['all', '全部'], ['scores', '视频打分'], ...groups]) {
        const b = add(tabs, 'button')
        b.type = 'button'
        b.dataset.id = id
        b.dataset.name = name
        b.onclick = () => { selected = id; render() }
      }
      search.oninput = render
      render()
    } catch {
      box.textContent = '暂时无法加载案例库，请稍后重试。'
    }
  }

  window.addEventListener('factory:tab-changed', e => { if (e.detail?.view === '#showcase') void load() })
  if (!$('#showcase').hidden) void load()
})()
