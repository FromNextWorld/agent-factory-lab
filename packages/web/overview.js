(() => {
  const CACHE_KEY = 'agent-factory-lab-overview-v1'
  const SHANGHAI_OFFSET_MS = 8 * 3600 * 1000
  const DEFAULT_SHOW = 10
  const STATUS_FILTERS = [['all', '全部'], ['active', '进行中'], ['done', '已完成']]
  const SOURCE_FILTERS = [['all', '全部'], ['factory', '工厂车间'], ['local', '本机节点'], ['workstation', '工作站'], ['remote', '远端节点']]

  let quotaData = null, recentData = null, statusFilter = 'all', sourceFilter = 'all', expanded = false
  let loading = false, refreshing = false, quotaError = '', lastQuotaKey = '', lastRecentKey = ''
  let editingCreditId = null, creditSaving = false, creditError = ''

  const fmtTime = ms => {
    if (!ms || !Number.isFinite(Number(ms))) return ''
    try { const iso = new Date(Number(ms) + SHANGHAI_OFFSET_MS).toISOString(); return iso.slice(5, 10) + ' ' + iso.slice(11, 16) } catch { return '' }
  }
  const pctNumText = val => val == null || !Number.isFinite(Number(val)) ? '—' : (Number.isInteger(Number(val)) ? String(Number(val)) : Number(val).toFixed(1)) + '%'
  const fmtMoney = (amount, unit) => {
    const n = Number(amount)
    if (!Number.isFinite(n)) return ''
    if (unit === 'USD') return window.factoryMetrics.formatCny(n) + ' ($' + n.toFixed(2) + ')'
    if (unit === 'CNY') return '¥' + n.toFixed(2)
    return Math.round(n).toLocaleString('zh-CN') + ' ' + unit
  }
  const isWarnItem = item => item?.status === 'on_hold' || (Array.isArray(item?.windows) && item.windows.some(w => w?.exhausted || w?.verdict === 'fast'))

  function renderWindow(w) {
    const tone = escape(w.tone || 'muted'), badge = escape(w.badge || '未读到')
    const hasUsed = w.usedPct != null && Number.isFinite(Number(w.usedPct))
    const clampedUsedPct = hasUsed ? Number(Math.max(0, Math.min(100, Number(w.usedPct))).toFixed(2)) : 0
    const hasTick = w.elapsedPct != null && Number.isFinite(Number(w.elapsedPct))
    const tickPct = hasTick ? Number(Math.min(99, Math.max(1, Number(w.elapsedPct))).toFixed(2)) : 0
    const hint = w.hint ? '<div class="window-hint">' + escape(w.hint) + '</div>' : ''
    return '<div class="window-block"><div class="window-head"><span class="window-name">' + escape(w.label || '窗口') + '</span>' +
      '<span class="window-right"><strong class="qp-used-pct">' + escape(hasUsed ? '已用 ' + pctNumText(w.usedPct) : '未读到') + '</strong><span class="pace-badge ' + tone + '">' + badge + '</span></span></div>' +
      '<svg class="qp-bar-svg" width="100%" height="14" aria-hidden="true"><rect class="qp-track-bg" x="0" y="3" width="100%" height="8" rx="4"></rect>' +
      (clampedUsedPct > 0 ? '<rect class="qp-bar-fill ' + tone + '" x="0" y="3" width="' + clampedUsedPct + '%" height="8" rx="4"></rect>' : '') +
      (hasTick ? '<line class="qp-time-tick-halo" x1="' + tickPct + '%" y1="0" x2="' + tickPct + '%" y2="14"></line><line class="qp-time-tick" x1="' + tickPct + '%" y1="0" x2="' + tickPct + '%" y2="14"></line>' : '') +
      '</svg>' + hint + '</div>'
  }

  function renderQuotaCard(item) {
    if (item.status === 'on_hold') {
      return '<div class="quota-card is-warn is-on-hold" data-source-id="' + escape(item.source_id) + '">' +
        '<div class="quota-head"><b>' + escape(item.label) + '</b><span class="pace-badge warn">账号受限 (on hold)</span></div>' +
        '<div class="quota-note on-hold">' + escape(item.note || '已暂停自动探测') + '</div></div>'
    }
    const windows = Array.isArray(item.windows) ? item.windows : []
    return '<div class="quota-card' + (isWarnItem(item) ? ' is-warn' : '') + '" data-source-id="' + escape(item.source_id) + '">' +
      '<div class="quota-head"><b>' + escape(item.label) + '</b>' + (item.updated_at ? '<small class="quota-ts">更新 ' + escape(fmtTime(item.updated_at)) + '</small>' : '') + '</div>' +
      (item.note ? '<div class="quota-note' + (item.status === 'sleeping' ? ' sleeping' : '') + '">' + escape(item.note) + '</div>' : '') +
      windows.map(renderWindow).join('') + '</div>'
  }

  function renderCreditCard(c) {
    const isWarn = Boolean(c.expiring_soon || c.low_balance), isEditing = editingCreditId === c.id
    const hero = c.status === 'waiting' ? '<div class="credit-hero is-muted">等待工作站同步</div>'
      : c.balance != null ? '<div class="credit-hero' + (c.low_balance ? ' is-warn' : '') + '">剩 ' + escape(fmtMoney(c.balance, c.unit)) + '</div>'
      : '<div class="credit-hero is-muted">待校准余量</div>'
    const hasMeter = c.remaining_pct != null && Number.isFinite(Number(c.remaining_pct))
    const remPct = hasMeter ? Number(Math.max(0, Math.min(100, Number(c.remaining_pct))).toFixed(2)) : 0
    const form = isEditing ? '<form class="credit-form" data-credit-form="' + escape(c.id) + '" autocomplete="off">' +
      '<label>剩余额度（' + escape(c.unit) + '）<input type="number" name="balance" step="any" min="0" max="10000000" value="' + escape(c.balance ?? '') + '"></label>' +
      '<label>总额（' + escape(c.unit) + '）<input type="number" name="total" step="any" min="0.01" max="10000000" value="' + escape(c.total ?? '') + '"></label>' +
      '<label>到期日<input type="text" name="due_date" maxlength="10" value="' + escape(c.due_date || '') + '" placeholder="YYYY-MM-DD"></label>' +
      '<label>备注<input type="text" name="note" maxlength="120" value="' + escape(c.user_note || '') + '"></label>' +
      (creditError ? '<div class="credit-form-err" role="alert">' + escape(creditError) + '</div>' : '') +
      '<div class="credit-form-actions"><button type="submit" class="qp-mini-btn primary"' + (creditSaving ? ' disabled' : '') + '>' + (creditSaving ? '保存中…' : '保存') + '</button>' +
      '<button type="button" class="qp-mini-btn" data-credit-cancel>取消</button></div></form>' : ''
    return '<div class="credit-card' + (isWarn ? ' is-warn' : '') + '" data-credit-id="' + escape(c.id) + '">' +
      '<div class="credit-head"><b>' + escape(c.title) + '</b><span class="scope-pill">' + escape(c.scope_tag || '') + '</span></div>' +
      hero +
      (hasMeter ? '<svg class="credit-bar-svg" width="100%" height="8" aria-hidden="true"><rect class="qp-track-bg" x="0" y="0" width="100%" height="8" rx="4"></rect><rect class="qp-bar-fill ' + (c.low_balance ? 'warn' : 'good') + '" x="0" y="0" width="' + remPct + '%" height="8" rx="4"></rect></svg>' : '') +
      (c.status_hint ? '<div class="credit-status">' + escape(c.status_hint) + '</div>' : '') +
      (c.sub_note ? '<div class="credit-sub">' + escape(c.sub_note) + '</div>' : '') +
      (c.user_note ? '<div class="credit-user-note">备注：' + escape(c.user_note) + '</div>' : '') +
      '<div class="credit-foot"><span class="credit-cycle' + (c.pill_amber ? ' is-amber' : '') + '">' + escape(c.cycle_label || '') + '</span>' +
      '<div class="credit-actions">' + (c.editable ? '<button type="button" class="qp-mini-btn" data-credit-edit="' + escape(c.id) + '">' + (isEditing ? '收起' : '校准') + '</button>' : '') + '</div></div>' + form + '</div>'
  }

  async function saveCredit(form) {
    const id = form.dataset.creditForm
    if (!id || creditSaving) return
    const balRaw = form.elements.balance.value.trim(), totRaw = form.elements.total.value.trim()
    const payload = { id, due_date: form.elements.due_date.value.trim(), note: form.elements.note.value.trim(), balance: balRaw === '' ? null : Number(balRaw), total: totRaw === '' ? null : Number(totRaw) }
    creditSaving = true; creditError = ''; renderQuotaPanel(true)
    try {
      const doc = await request('quota-pace/credits', payload)
      quotaData = { ...(quotaData || {}), credits: doc.credits, summary: doc.summary }
      editingCreditId = null; creditError = ''
    } catch (err) { creditError = err?.message || '保存失败' }
    finally { creditSaving = false; renderQuotaPanel(true) }
  }

  function renderQuotaPanel(force = false) {
    const el = $('#quotaPanel')
    if (!el || (!force && editingCreditId)) return
    const key = JSON.stringify([quotaData, refreshing, quotaError, editingCreditId, creditSaving, creditError])
    if (!force && key === lastQuotaKey) return
    lastQuotaKey = key
    const syncBits = []
    if (quotaData?.local_last_refresh_at) syncBits.push('本机 ' + fmtTime(quotaData.local_last_refresh_at))
    if (quotaData?.workstation_last_sync_at) syncBits.push('工作站 ' + fmtTime(quotaData.workstation_last_sync_at))
    const meta = syncBits.length ? syncBits.join(' · ') : '0-Token 自动监控 · 每 30 分钟 / 每天 10:00 (UTC+8)'
    const summary = quotaData?.summary
    const subs = [...(quotaData?.subscriptions || [])].sort((a, b) => Number(isWarnItem(b)) - Number(isWarnItem(a)))
    const credits = quotaData?.credits || []
    el.innerHTML =
      '<div class="panel-head"><div><h2>各家 Harness 用量与额度池</h2><small>' + escape(meta) + '</small></div>' +
      '<button id="refreshQuota" type="button"' + (refreshing ? ' disabled' : '') + '>' + (refreshing ? '刷新中…' : '刷新用量') + '</button></div>' +
      '<div class="qp-verdict ' + (summary?.tone === 'warn' ? 'is-warn' : 'is-good') + '" role="status">' + escape(summary?.text || '正在读取用量与额度池…') + '</div>' +
      (quotaError ? '<div class="panel-note">' + escape(quotaError) + '</div>' : '') +
      '<div class="qp-section-head"><h3>多节点订阅对话限额</h3><small>条长 = 已用比例，竖线 = 时间已过比例</small></div>' +
      (subs.length ? '<div class="quota-grid">' + subs.map(renderQuotaCard).join('') + '</div>' : '<div class="empty">正在读取…</div>') +
      (credits.length ? '<div class="qp-section-head"><h3>API 预算与额度池</h3><small>支持在线校准余量与到期日</small></div><div class="credits-grid">' + credits.map(renderCreditCard).join('') + '</div>' : '')
    const btn = $('#refreshQuota')
    if (btn) btn.onclick = async () => {
      if (refreshing) return
      refreshing = true; quotaError = ''; renderQuotaPanel(true)
      try { await request('quota-pace/refresh?wait=1', {}); quotaData = await request('quota-pace') } catch { quotaError = '暂时无法刷新用量，保留当前读数' }
      finally { refreshing = false; renderQuotaPanel(true) }
    }
    el.querySelectorAll('[data-credit-edit]').forEach(b => { b.onclick = () => { editingCreditId = editingCreditId === b.dataset.creditEdit ? null : b.dataset.creditEdit; creditError = ''; renderQuotaPanel(true) } })
    el.querySelectorAll('[data-credit-cancel]').forEach(b => { b.onclick = () => { editingCreditId = null; creditError = ''; renderQuotaPanel(true) } })
    el.querySelectorAll('form[data-credit-form]').forEach(f => { f.onsubmit = e => { e.preventDefault(); void saveCredit(f) } })
  }

  function renderRecentPanel(force = false) {
    const el = $('#recentPanel')
    if (!el) return
    const key = JSON.stringify([recentData, statusFilter, sourceFilter, expanded])
    if (!force && key === lastRecentKey) return
    lastRecentKey = key
    const allItems = Array.isArray(recentData?.items) ? recentData.items : []
    const counts = recentData?.counts || { by_source: {} }
    const filtered = allItems.filter(item => (sourceFilter === 'all' || item.source === sourceFilter) && (statusFilter === 'all' || item.status_group === statusFilter))
    const visible = expanded ? filtered : filtered.slice(0, DEFAULT_SHOW)
    const statusBar = '<div class="recent-counts">' + [['working', '进行中'], ['needs_you', '待拍板'], ['done', '已完成']].map(([st, lbl]) => {
      const n = allItems.filter(item => (sourceFilter === 'all' || item.source === sourceFilter) && item.status === st).length
      return '<span>' + lbl + ' <b>' + n + '</b></span>'
    }).join('') + '</div>'
    const bySource = counts.by_source || {}
    const hint = '车间 ' + (bySource.factory || 0) + ' · 本机 ' + (bySource.local || 0) + ' · 工作站 ' + (bySource.workstation || 0) + ' · 远端 ' + (bySource.remote || 0)
    el.innerHTML =
      '<div class="panel-head"><div><h2>跨节点最近任务 <span>' + filtered.length + '</span></h2><small>' + escape(hint) + '</small></div></div>' +
      statusBar +
      '<div class="filter-bar"><div class="filter-group">' +
        STATUS_FILTERS.map(([v, l]) => '<button type="button" class="chip" data-status-filter="' + v + '" aria-pressed="' + String(statusFilter === v) + '">' + l + '</button>').join('') +
      '</div><div class="filter-group">' +
        SOURCE_FILTERS.map(([v, l]) => '<button type="button" class="chip" data-source-filter="' + v + '" aria-pressed="' + String(sourceFilter === v) + '">' + l + '</button>').join('') +
      '</div></div>' +
      (visible.length ? '<ul class="recent-list">' + visible.map(item => '<li class="recent-item"><div class="recent-top"><b>' + escape(item.title) + '</b><span class="recent-badge ' + escape(item.status) + '">' + escape(item.status_label) + '</span></div>' +
        '<div class="recent-meta"><span class="actor-tag">' + escape(item.actor || item.source_label) + '</span><span>' + escape(fmtTime(item.updated_at)) + '</span></div>' +
        (item.summary ? '<div class="recent-summary">' + escape(item.summary) + '</div>' : '') + '</li>').join('') + '</ul>' : '<div class="empty">当前筛选下暂无任务</div>') +
      (filtered.length > DEFAULT_SHOW ? '<div class="recent-more"><button id="toggleRecent" type="button">' + (expanded ? '收起' : '展开全部（' + filtered.length + ' 条）') + '</button></div>' : '')
    el.querySelectorAll('[data-status-filter]').forEach(b => { b.onclick = () => { statusFilter = b.dataset.statusFilter; expanded = false; renderRecentPanel(true) } })
    el.querySelectorAll('[data-source-filter]').forEach(b => { b.onclick = () => { sourceFilter = b.dataset.sourceFilter; expanded = false; renderRecentPanel(true) } })
    const t = $('#toggleRecent')
    if (t) t.onclick = () => { expanded = !expanded; renderRecentPanel(true) }
  }

  async function loadOverview() {
    if (loading) return
    loading = true
    try {
      const [q, r] = await Promise.all([request('quota-pace'), request('recent-work?limit=50')])
      quotaData = q; recentData = r; quotaError = ''
      try { localStorage.setItem(CACHE_KEY, JSON.stringify({ quotaData, recentData })) } catch {}
      renderQuotaPanel(); renderRecentPanel()
    } catch {
      if (!quotaData && !recentData) { quotaError = '暂时无法读取概览数据'; renderQuotaPanel(); renderRecentPanel() }
    } finally { loading = false }
  }

  try { const cached = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null'); if (cached) { quotaData = cached.quotaData; recentData = cached.recentData } } catch {}
  renderQuotaPanel(true); renderRecentPanel(true); loadOverview()
  setInterval(loadOverview, 15000)
  window.addEventListener('factory:tasks-changed', () => { void loadOverview() })
})()
