// Multi-platform analytics dashboard: follower board, 48h/7d red/black board, mobile ingest, 6-metric funnel diagnosis.
(() => {
  const stateLabels = { ready: '已同步', logged_in: '已连接', needs_login: '待导入', challenge_paused: '验证暂停', error: '同步异常', unconfigured: '未配置' }
  const kinds = { public: '公开数据', creator_studio: '创作者后台', first_party: '自建站点', mobile_snapshot: '截图/接口录入' }
  const windows = { latest: '最新累计', '24h': '发布后 24 小时', '48h': '发布后 48 小时', '7d': '发布后 7 天' }
  const lineLabels = { '48h': '48h 生死线', '7d': '7d 资产线', both: '双线经验' }
  const tierLabels = { strong: '转粉突出', average: '转粉均衡', low: '待优化' }
  const workTileKeys = ['net_followers', 'save_comment_pct', 'favorites', 'comments', 'likes', 'views']
  const metricLabels = { net_followers: '净增粉', save_comment_pct: '评藏深度率', views: '播放', likes: '点赞', comments: '评论', favorites: '收藏', shares: '分享', engagement_pct: '总互动率' }
  const platShort = { bilibili: 'B站', douyin: '抖音', xiaohongshu: '小红书', channels: '视频号', site: '站点' }
  const time = ms => new Date(ms).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })
  const fmtInt = n => n == null ? '—' : Number(n).toLocaleString('zh-CN')
  const fmtPct = n => n == null ? '—' : Number(n).toFixed(1) + '%'
  const fmtPct2 = n => n == null ? '—' : Number(n).toFixed(2) + '%'
  const fmtMetric = (k, n) => k === 'engagement_pct' ? fmtPct(n) : k === 'save_comment_pct' ? fmtPct2(n) : k === 'net_followers' ? (n == null ? '—' : (n > 0 ? '+' : '') + fmtInt(n) + ' 粉') : fmtInt(n)
  const fmtDuration = sec => {
    if (!Number.isFinite(sec) || sec <= 0) return ''
    const s = Math.floor(sec), m = Math.floor(s / 60), r = s % 60
    return m + ':' + String(r).padStart(2, '0')
  }

  let data = null, reading = false, chartMetric = 'net_followers', chartPlatform = 'all', selectedWid = 0
  let ingestOpen = false, ingestBusy = false, addingRb = false, editingRbId = ''

  function ensureSection(id, cls, label, anchorSel, position = 'before') {
    let el = $('#' + id)
    if (!el) {
      const anchor = $(anchorSel)
      if (!anchor) return null
      el = document.createElement('section')
      el.id = id
      el.className = cls
      el.setAttribute('aria-label', label)
      anchor[position](el)
    }
    return el
  }

  function sparkSvg(history) {
    if (!Array.isArray(history) || history.length < 2) return ''
    const vals = history.map(h => Number(h.followers)).filter(Number.isFinite)
    if (vals.length < 2) return ''
    const min = Math.min(...vals), max = Math.max(...vals), span = Math.max(1, max - min)
    const H = 30, pad = 4, usable = H - pad * 2
    const pts = history.map((h, i) => ({
      x: Number(((i / (history.length - 1)) * 96 + 2).toFixed(2)),
      y: Number((H - pad - ((Number(h.followers) - min) / span) * usable).toFixed(1))
    }))
    let segs = ''
    for (let i = 1; i < pts.length; i++) {
      segs += '<line class="flw-spark-line" x1="' + pts[i - 1].x + '%" y1="' + pts[i - 1].y + '" x2="' + pts[i].x + '%" y2="' + pts[i].y + '"></line>'
    }
    const dots = pts.map((p, i) => '<circle class="flw-spark-dot" cx="' + p.x + '%" cy="' + p.y + '" r="3"><title>' + escape(history[i].day + ' · ' + fmtInt(history[i].followers) + ' 粉') + '</title></circle>').join('')
    return '<svg class="flw-spark" width="100%" height="' + H + '" aria-hidden="true">' + segs + dots + '</svg>' +
      '<div class="flw-ends"><span>' + escape(history[0].day) + '</span><span>' + escape(history.at(-1).day) + '</span></div>'
  }

  function renderFollowerBoard() {
    const el = ensureSection('followerBoard', 'follower-board', '核心涨粉看板', '#sources', 'before')
    if (!el) return
    const accounts = Array.isArray(data?.accounts) ? data.accounts : []
    if (!accounts.length) {
      el.innerHTML = '<div class="flw-head"><h3>核心涨粉看板</h3><small>粉丝总数与日 / 7 日趋势</small></div><div class="empty">尚无粉丝快照，可通过「导入 48h/7d 数据图」或接口写入数据。</div>'
      return
    }
    el.innerHTML = '<div class="flw-head"><h3>核心涨粉看板</h3><small>已记录 ' + accounts.length + ' 个渠道账号 · 按北京时间每日快照对比</small></div><div class="flw-grid">' +
      accounts.map(a => {
        const d1 = a.delta_1d == null ? '<span class="flw-delta is-base">首日基线</span>' : a.delta_1d > 0 ? '<span class="flw-delta is-up">今日 +' + fmtInt(a.delta_1d) + '</span>' : a.delta_1d < 0 ? '<span class="flw-delta is-down">今日 ' + fmtInt(a.delta_1d) + '</span>' : '<span class="flw-delta is-flat">今日持平</span>'
        const d7 = a.delta_7d == null ? '<span class="flw-d7 is-muted">近 7 日待积累</span>' : a.delta_7d > 0 ? '<span class="flw-d7 is-up">近 7 日 +' + fmtInt(a.delta_7d) + '</span>' : '<span class="flw-d7 is-flat">近 7 日 ' + fmtInt(a.delta_7d) + '</span>'
        return '<div class="flw-card"><div class="flw-card-head"><b>' + escape((a.platform_name || a.platform) + ' · ' + a.account_name) + '</b><span class="flw-tier">' + escape(kinds[a.source_tier] || '创作者后台') + '</span></div>' +
          '<div class="flw-total">' + fmtInt(a.followers) + '<span>粉丝</span></div><div class="flw-deltas">' + d1 + d7 + '</div>' + sparkSvg(a.history) +
          '<div class="flw-meta">更新 ' + escape(time(a.observed)) + '</div></div>'
      }).join('') + '</div>'
  }

  function renderMobileIngestPanel() {
    let el = $('#mobileIngestPanel')
    if (!el) {
      el = ensureSection('mobileIngestPanel', 'mobile-ingest-panel', '导入 48h/7d 数据图', '#feedback', 'after')
      if (!el) return
      el.innerHTML =
        '<div class="mi-head"><div><h3>导入 48h / 7d 数据图</h3><small>支持 1–4 张创作者数据截图（离线模拟或配置 OPENAI_API_KEY 调用视觉端点），不触发任何网页登录弹窗。</small></div><button type="button" class="rb-btn" data-mi-close="1">收起</button></div>' +
        '<div class="mi-grid">' +
          '<label class="mi-field">统计窗口<select id="miWindow"><option value="48h">48h 生死线</option><option value="7d">7d 资产线</option></select></label>' +
          '<label class="mi-field">平台提示<select id="miPlatform"><option value="">自动识别</option><option value="douyin">抖音</option><option value="xiaohongshu">小红书</option><option value="channels">微信视频号</option><option value="bilibili">哔哩哔哩</option></select></label>' +
          '<label class="mi-field">账号名<input id="miAccount" type="text" value="Studio-Bot" maxlength="40" placeholder="Studio-Bot"></label>' +
          '<label class="mi-field">选择 1–4 张截图<input id="miFiles" type="file" accept="image/png,image/jpeg,image/webp" multiple></label>' +
        '</div>' +
        '<div class="mi-actions"><button type="button" class="primary" id="miSubmitBtn" data-mi-submit="1">提数入库</button><small id="miHint">支持 PNG / JPEG / WEBP，无外网密钥时自动启用离线模拟解析。</small></div>'
    }
    el.hidden = !ingestOpen
    const btn = $('#miSubmitBtn')
    if (btn) { btn.disabled = ingestBusy; btn.textContent = ingestBusy ? '解析入库中…' : '提数入库' }
  }

  function renderRedblackBoard() {
    const el = ensureSection('redblackBoard', 'redblack-board', '选题红黑榜', '#sources', 'before')
    if (!el || !data?.redblack) return
    const rb = data.redblack
    const red = rb.red || [], black = rb.black || [], cands = rb.candidates || []
    const cardHtml = item => {
      if (editingRbId === item.id) {
        return '<div class="rb-card is-' + item.verdict + '"><textarea class="rb-edit-input" rows="3" maxlength="280" data-rb-edit-text="' + escape(item.id) + '">' + escape(item.conclusion) + '</textarea>' +
          '<div class="rb-card-actions"><button type="button" class="primary rb-btn" data-rb-save-edit="' + escape(item.id) + '">保存</button><button type="button" class="rb-btn" data-rb-cancel="1">取消</button></div></div>'
      }
      return '<div class="rb-card is-' + item.verdict + '"><div class="rb-card-meta"><span class="rb-pill is-' + item.verdict + '">' + escape(item.tag) + '</span><span class="rb-line-tag">' + escape(lineLabels[item.line_type] || '双线') + '</span></div>' +
        '<p class="rb-text">' + escape(item.conclusion) + '</p>' +
        '<div class="rb-card-actions"><button type="button" class="rb-btn" data-rb-edit="' + escape(item.id) + '">改字</button><button type="button" class="rb-btn is-del" data-rb-delete="' + escape(item.id) + '">删除</button></div></div>'
    }
    const addForm = addingRb
      ? '<div class="rb-add-form"><div class="rb-form-row"><select id="rbAddVerdict"><option value="red">红榜（可续拍）</option><option value="black">黑榜（避坑）</option></select>' +
        '<select id="rbAddLine"><option value="both">双线经验</option><option value="48h">48h 生死线</option><option value="7d">7d 资产线</option></select>' +
        '<input id="rbAddTag" type="text" maxlength="32" placeholder="短标签，如 晚间档"></div>' +
        '<textarea id="rbAddConclusion" rows="2" maxlength="280" placeholder="一句话写清数据现象 → 下次动作"></textarea>' +
        '<div class="rb-card-actions"><button type="button" class="primary rb-btn" data-rb-save-add="1">保存入榜</button><button type="button" class="rb-btn" data-rb-cancel="1">取消</button></div></div>'
      : ''
    const candHtml = cands.length
      ? '<div class="rb-cands"><div class="rb-cands-head"><b>自动候选结论（待确认）</b><small>基于 48h 播放/完播 与 7d 藏赞比/净增粉自动生成</small></div>' +
        cands.map(c => '<div class="rb-cand is-' + c.verdict + '"><p class="rb-text">' + escape(c.conclusion) + '</p><div class="rb-card-actions">' +
          '<button type="button" class="primary rb-btn" data-rb-confirm="' + escape(c.candidate_key) + '">确认入榜</button>' +
          '<button type="button" class="rb-btn" data-rb-dismiss="' + escape(c.candidate_key) + '">忽略</button></div></div>').join('') + '</div>'
      : ''
    el.innerHTML =
      '<div class="rb-head"><div><h3>选题红黑榜（48h 生死线 · 7d 资产线）</h3><small class="rb-rubric">' + escape(rb.rules?.line_48h + '；' + rb.rules?.line_7d) + '</small></div>' +
      '<div class="rb-head-actions"><button type="button" class="rb-btn" data-rb-toggle-add="1">新增一条经验</button><button type="button" class="rb-btn" data-rb-copy-md="1">复制策划 Markdown</button></div></div>' +
      addForm +
      '<div class="rb-cols">' +
        '<div class="rb-col is-red"><div class="rb-col-title">红榜 · 可续拍放大 <span>' + red.length + '</span></div>' + (red.map(cardHtml).join('') || '<div class="rb-empty">暂无红榜经验</div>') + '</div>' +
        '<div class="rb-col is-black"><div class="rb-col-title">黑榜 · 下次必避坑 <span>' + black.length + '</span></div>' + (black.map(cardHtml).join('') || '<div class="rb-empty">暂无黑榜经验</div>') + '</div>' +
      '</div>' + candHtml
  }

  function renderSources() {
    const el = $('#sources')
    if (!el || !data?.sources) return
    el.innerHTML = data.sources.map(s =>
      '<div class="source"><div class="row"><b>' + escape(s.name) + '</b><span class="light ' + escape(s.status) + '">' + escape(stateLabels[s.status] || s.status) + '</span></div>' +
      '<div class="meta">' + escape(kinds[s.source_tier] || s.source_tier) + (s.last_sync ? ' · ' + escape(time(s.last_sync)) : '') + '</div>' +
      '<small>' + escape(s.hint || '') + '</small></div>'
    ).join('')
  }

  function valOf(w, k) {
    if (k === 'save_comment_pct') return w.auto_analysis?.save_comment_pct ?? null
    if (k === 'engagement_pct') return w.auto_analysis?.engagement_pct ?? null
    return w.metrics?.[k] ?? null
  }

  function renderCompareAndWorks() {
    const cmpEl = ensureSection('worksCompare', 'works-compare', '作品转化横向对比', '#works', 'before')
    const worksEl = $('#works')
    if (!worksEl || !cmpEl) return
    const allWorks = (data?.works || []).filter(w => w.platform !== 'site')
    const platformsPresent = [...new Set(allWorks.map(w => w.platform))]
    const filtered = chartPlatform === 'all' ? allWorks : allWorks.filter(w => w.platform === chartPlatform)

    if (!allWorks.length) {
      cmpEl.hidden = true
      worksEl.innerHTML = '<div class="empty">暂无作品快照，可点击上方「导入 48h/7d 数据图」或通过 API 写入作品指标。</div>'
      return
    }
    cmpEl.hidden = false
    const vals = filtered.map(w => valOf(w, chartMetric)).filter(Number.isFinite)
    const maxVal = Math.max(1, ...vals)
    const sortedVals = vals.slice().sort((a, b) => a - b)
    const medianVal = sortedVals.length >= 2 ? sortedVals[Math.floor(sortedVals.length / 2)] : null
    const medPct = medianVal != null ? Math.min(98, Math.max(2, (medianVal / maxVal) * 100)) : null

    cmpEl.innerHTML =
      '<div class="cmp-head"><div><h3>作品 6 指标横向对比</h3><small>按同口径中位数标绿/标橙，点击条目定位下方详细漏斗诊断</small></div>' +
      '<div class="cmp-controls"><div class="cmp-switch">' +
        [['all', '全部平台'], ...platformsPresent.map(p => [p, platShort[p] || p])].map(([p, lbl]) =>
          '<button type="button" class="chip" data-cmp-plat="' + escape(p) + '" aria-pressed="' + String(chartPlatform === p) + '">' + escape(lbl) + '</button>'
        ).join('') +
      '</div><div class="cmp-switch">' +
        ['net_followers', 'save_comment_pct', 'views', 'engagement_pct'].map(k =>
          '<button type="button" class="chip" data-cmp-metric="' + k + '" aria-pressed="' + String(chartMetric === k) + '">' + escape(metricLabels[k]) + '</button>'
        ).join('') +
      '</div></div></div>' +
      '<div class="cmp-list">' + filtered.map(w => {
        const v = valOf(w, chartMetric)
        const pct = v != null && Number.isFinite(v) ? Math.max(3, Math.min(100, (v / maxVal) * 100)) : 0
        const tone = medianVal == null || v == null ? 'is-neutral' : v >= medianVal ? 'is-above' : 'is-below'
        const dur = fmtDuration(w.duration_sec)
        const vsCard = window.factoryVideoScore?.findForWork?.(w)
        const scoreStrip = vsCard
          ? '<div class="cmp-score-strip"><div class="cmp-score-badges"><span class="vs-verdict-pill ' + window.factoryVideoScore.verdictMeta(vsCard.verdict).cls + '">发前 ' + vsCard.total_score + '分</span>' +
            '<span class="vs-recon-pill ' + window.factoryVideoScore.reconMeta(vsCard.reconciliation?.status).cls + '">' + escape(window.factoryVideoScore.reconMeta(vsCard.reconciliation?.status).label) + '</span></div>' +
            '<div class="cmp-score-btns"><button type="button" class="vs-btn is-subtle" data-open-score="' + escape(vsCard.id) + '">看对账单</button></div></div>'
          : ''
        return '<div class="cmp-item"><button type="button" class="cmp-row' + (selectedWid === w.wid ? ' is-active' : '') + '" data-select-wid="' + w.wid + '">' +
          '<div class="work-thumb plat-' + escape(w.platform) + '"><span class="work-thumb-fallback">' + escape(platShort[w.platform] || w.platform) + '</span>' + (dur ? '<span class="work-thumb-dur">' + dur + '</span>' : '') + '</div>' +
          '<div class="cmp-row-main"><div class="cmp-row-head"><span class="cmp-row-title">' + escape(w.title) + '</span><span class="cmp-row-val ' + tone + '">' + escape(fmtMetric(chartMetric, v)) + '</span></div>' +
          '<div class="cmp-row-metrics"><span>播放 <b>' + fmtInt(w.metrics?.views) + '</b></span><span>点赞 <b>' + fmtInt(w.metrics?.likes) + '</b></span><span>评论 <b>' + fmtInt(w.metrics?.comments) + '</b></span><span>收藏 <b>' + fmtInt(w.metrics?.favorites) + '</b></span><span>净增粉 <b>' + (w.metrics?.net_followers != null ? '+' + fmtInt(w.metrics.net_followers) : '—') + '</b></span></div>' +
          '<svg class="cmp-bar-svg" width="100%" height="12" aria-hidden="true"><rect class="cmp-track-bg" x="0" y="2" width="100%" height="8" rx="4"></rect>' +
          (pct > 0 ? '<rect class="cmp-bar-fill ' + tone + '" x="0" y="2" width="' + pct.toFixed(1) + '%" height="8" rx="4"></rect>' : '') +
          (medPct != null ? '<line class="cmp-median-line" x1="' + medPct.toFixed(1) + '%" y1="0" x2="' + medPct.toFixed(1) + '%" y2="12"></line>' : '') +
          '</svg></div></button>' + scoreStrip + '</div>'
      }).join('') + '</div>'

    worksEl.innerHTML = filtered.map(w => {
      const aa = w.auto_analysis
      const tiles = workTileKeys.map(k => {
        const val = valOf(w, k)
        const stat = aa?.metrics?.[k]
        const deltaHtml = stat?.relative_pct != null
          ? '<span class="pm-delta ' + (stat.relative_pct >= 0 ? 'is-above' : 'is-below') + '">' + (stat.relative_pct >= 0 ? '+' : '') + Math.round(stat.relative_pct) + '%</span>'
          : ''
        return '<div class="pm-item"><div class="pm-head"><span>' + escape(metricLabels[k]) + '</span>' + deltaHtml + '</div>' +
          '<strong class="pm-val">' + escape(fmtMetric(k, val)) + '</strong>' +
          '<small class="pm-med">' + (stat?.median != null ? '同号中位 ' + escape(fmtMetric(k, stat.median)) : '待积累对照样本') + '</small></div>'
      }).join('')
      const diagHtml = aa
        ? '<div class="auto-diag tier-' + escape(aa.tier) + '"><div class="auto-diag-head"><span class="auto-tier tier-' + escape(aa.tier) + '">' + escape(tierLabels[aa.tier] || '均衡') + '</span><b>6 指标转化诊断</b><small>对照同口径 ' + aa.peer_count + ' 条作品</small></div>' +
          '<div class="auto-diag-headline">' + escape(aa.headline) + '</div><div class="auto-diag-tip">' + escape(aa.suggestion) + '</div></div>'
        : ''
      const stageHtml = (data.stages || []).map(([name, ...keys]) =>
        '<div class="stage"><b>' + escape(name) + '</b>' + keys.map(k =>
          '<div class="pair"><span>' + escape(data.labels?.[k] || k) + '</span><strong>' + escape(w.metrics?.[k] == null ? '—' : (data.pct?.includes(k) ? w.metrics[k] + '%' : fmtInt(w.metrics[k]))) + '</strong></div>'
        ).join('') + '</div>'
      ).join('')
      return '<article class="work' + (selectedWid === w.wid ? ' is-selected' : '') + '" data-wid="' + w.wid + '">' +
        '<div class="work-head"><div class="work-thumb plat-' + escape(w.platform) + '"><span class="work-thumb-fallback">' + escape(platShort[w.platform] || w.platform) + '</span></div>' +
        '<div><div class="row"><b><span class="acct-pill is-studio">' + escape(w.account_name || 'Studio-Bot') + '</span>' + escape(w.title) + '</b><span class="badge">' + escape(windows[w.window] || w.window) + '</span></div>' +
        '<div class="meta">' + escape(w.platform_name) + ' · ' + escape(kinds[w.source_tier] || w.source_tier) + ' · 更新 ' + escape(time(w.observed)) + '</div></div></div>' +
        '<div class="public-metrics-card"><div class="public-metrics-grid">' + tiles + '</div></div>' +
        diagHtml +
        '<details class="work-funnel-more"><summary>查看四阶段完整转化漏斗</summary><div class="stages">' + stageHtml + '</div></details></article>'
    }).join('')
  }

  function render() {
    if (!data) return
    renderFollowerBoard()
    renderRedblackBoard()
    renderMobileIngestPanel()
    renderSources()
    renderCompareAndWorks()
  }

  async function load() {
    if (reading) return
    reading = true
    try {
      const [doc] = await Promise.all([request('analytics'), window.factoryVideoScore?.fetchScores?.() || Promise.resolve()])
      data = doc
      render()
    } catch {
      $('#feedback').textContent = '暂时无法读取多平台数据看板'
    } finally {
      reading = false
    }
  }

  async function fileToBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result || ''))
      reader.onerror = () => reject(Error('读取图片失败'))
      reader.readAsDataURL(file)
    })
  }

  $('#openMobileIngest')?.addEventListener('click', () => { ingestOpen = !ingestOpen; renderMobileIngestPanel() })
  $('#sync')?.addEventListener('click', async () => {
    $('#feedback').textContent = '正在同步只读数据并执行 48h 对账…'
    try { await request('analytics/sync', {}); await load(); $('#feedback').textContent = '同步完成。' }
    catch (err) { $('#feedback').textContent = err?.message || '同步失败' }
  })

  $('#account')?.addEventListener('click', async e => {
    const t = e.target.closest('button')
    if (!t) return
    if (t.dataset.miClose) { ingestOpen = false; renderMobileIngestPanel(); return }
    if (t.dataset.miSubmit) {
      const files = [...($('#miFiles')?.files || [])]
      if (!files.length) { $('#feedback').textContent = '请先选择 1–4 张截图文件'; return }
      ingestBusy = true; renderMobileIngestPanel()
      try {
        const images = []
        for (const f of files.slice(0, 4)) images.push({ name: f.name, mime: f.type, data_base64: await fileToBase64(f) })
        const res = await request('analytics/mobile-snapshot', {
          window_hint: $('#miWindow')?.value || '48h',
          platform_hint: $('#miPlatform')?.value || '',
          account_hint: $('#miAccount')?.value || 'Studio-Bot',
          images
        })
        $('#feedback').textContent = `导入成功（${res.mode}）：更新 ${res.works_upserted} 条作品快照。`
        ingestOpen = false
        await load()
      } catch (err) { $('#feedback').textContent = err?.message || '截图导入失败' }
      finally { ingestBusy = false; renderMobileIngestPanel() }
      return
    }
    if (t.dataset.rbToggleAdd) { addingRb = !addingRb; editingRbId = ''; renderRedblackBoard(); return }
    if (t.dataset.rbCancel) { addingRb = false; editingRbId = ''; renderRedblackBoard(); return }
    if (t.dataset.rbCopyMd) {
      try {
        const r = await fetch('/api/analytics/redblack?format=md')
        const md = await r.text()
        await navigator.clipboard?.writeText?.(md)
        $('#feedback').textContent = '已复制红黑榜策划 Markdown。'
      } catch { $('#feedback').textContent = '复制失败，请检查剪贴板权限。' }
      return
    }
    if (t.dataset.rbSaveAdd) {
      try {
        data.redblack = await request('analytics/redblack', {
          action: 'add',
          verdict: $('#rbAddVerdict').value,
          line_type: $('#rbAddLine').value,
          tag: $('#rbAddTag').value,
          conclusion: $('#rbAddConclusion').value
        })
        addingRb = false; renderRedblackBoard()
      } catch (err) { $('#feedback').textContent = err?.message || '保存失败' }
      return
    }
    if (t.dataset.rbEdit) { editingRbId = t.dataset.rbEdit; addingRb = false; renderRedblackBoard(); return }
    if (t.dataset.rbSaveEdit) {
      const txt = $('#account').querySelector('[data-rb-edit-text="' + CSS.escape(t.dataset.rbSaveEdit) + '"]')?.value || ''
      try {
        data.redblack = await request('analytics/redblack', { action: 'edit', id: t.dataset.rbSaveEdit, conclusion: txt })
        editingRbId = ''; renderRedblackBoard()
      } catch (err) { $('#feedback').textContent = err?.message || '保存失败' }
      return
    }
    if (t.dataset.rbDelete) {
      try { data.redblack = await request('analytics/redblack', { action: 'delete', id: t.dataset.rbDelete }); renderRedblackBoard() }
      catch (err) { $('#feedback').textContent = err?.message || '删除失败' }
      return
    }
    if (t.dataset.rbConfirm) {
      try { data.redblack = await request('analytics/redblack', { action: 'confirm', candidate_key: t.dataset.rbConfirm }); renderRedblackBoard() }
      catch (err) { $('#feedback').textContent = err?.message || '确认失败' }
      return
    }
    if (t.dataset.rbDismiss) {
      try { data.redblack = await request('analytics/redblack', { action: 'dismiss', candidate_key: t.dataset.rbDismiss }); renderRedblackBoard() }
      catch (err) { $('#feedback').textContent = err?.message || '忽略失败' }
      return
    }
    if (t.dataset.cmpPlat) { chartPlatform = t.dataset.cmpPlat; renderCompareAndWorks(); return }
    if (t.dataset.cmpMetric) { chartMetric = t.dataset.cmpMetric; renderCompareAndWorks(); return }
    if (t.dataset.selectWid) {
      selectedWid = Number(t.dataset.selectWid)
      renderCompareAndWorks()
      $('#works').querySelector('[data-wid="' + selectedWid + '"]')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
      return
    }
    if (t.dataset.openScore) {
      const doc = await window.factoryVideoScore?.fetchScores?.()
      const card = doc?.items?.find(x => x.id === t.dataset.openScore)
      if (card) window.factoryVideoScore.openModal(card)
    }
  })

  window.addEventListener('factory:tab-changed', e => { if (e.detail?.view === '#account') void load() })
  if (!$('#account').hidden) void load()
})()
