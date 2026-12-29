// Server-synced approval & alert inbox drawer.
(() => {
  const btn = $('#inboxBtn'), badge = $('#inboxCount'), backdrop = $('#inboxBackdrop'), drawer = $('#inboxDrawer')
  const drawerCount = $('#inboxDrawerCount'), markAllBtn = $('#inboxMarkAll'), closeBtn = $('#inboxClose'), filtersEl = $('#inboxFilters'), bodyEl = $('#inboxBody')
  if (!btn || !drawer || !bodyEl) return

  const tabButtonMap = {
    floor: '#floorTab',
    jobs: '#jobsTab',
    account: '#dataTab',
    showcase: '#showcaseTab',
    schedules: '#schedulesTab',
    progress: '#progressTab'
  }
  const sectionSpecs = [
    ['alert', '异常提醒'],
    ['report', '未看报告'],
    ['review', '待审批验收']
  ]
  const filterSpecs = [
    ['all', '全部'],
    ['review', '待审批'],
    ['report', '未看报告'],
    ['alert', '异常提醒']
  ]

  let state = null, isOpen = false, busy = false, loading = false, activeFilter = 'all', statusMsg = ''

  function emit() {
    window.dispatchEvent(new CustomEvent('factory:inbox-changed', { detail: state }))
  }

  function renderHeader() {
    const total = state?.counts?.total || 0
    btn.classList.toggle('has-unread', total > 0)
    if (badge) { badge.hidden = total <= 0; badge.textContent = String(total) }
    if (drawerCount) { drawerCount.hidden = total <= 0; drawerCount.textContent = String(total) }
    if (markAllBtn) { markAllBtn.hidden = total <= 0; markAllBtn.disabled = busy || total <= 0 }
  }

  function navigateToItem(item) {
    if (!item) return
    if (item.category === 'report' && item.job_id && item.run_id && typeof window.factoryOpenDeliverable === 'function') {
      closeDrawer()
      window.factoryOpenDeliverable(item.job_id, item.run_id)
      return
    }
    closeDrawer()
    const sel = tabButtonMap[item.target_tab]
    if (sel) $(sel)?.click()
  }

  async function markRead(ids, source = 'drawer') {
    const list = [...new Set((Array.isArray(ids) ? ids : [ids]).filter(Boolean))]
    if (!list.length) return state
    busy = true; statusMsg = ''; renderHeader()
    try {
      state = await request('inbox/read', { ids: list, source })
      renderHeader(); if (isOpen) renderDrawer(); emit()
    } catch (err) {
      statusMsg = err?.message || '标记已读失败'
      if (isOpen) renderDrawer()
    } finally {
      busy = false; renderHeader()
    }
    return state
  }

  async function markAll(source = 'drawer') {
    if (busy || !(state?.counts?.total > 0)) return state
    busy = true; statusMsg = ''; renderHeader()
    try {
      state = await request('inbox/read', { mark_all: true, source })
      renderHeader(); if (isOpen) renderDrawer(); emit()
    } catch (err) {
      statusMsg = err?.message || '操作失败'
      if (isOpen) renderDrawer()
    } finally {
      busy = false; renderHeader()
    }
    return state
  }

  async function refresh() {
    if (loading) return state
    loading = true
    try {
      const doc = await request('inbox')
      if (doc?.ok) {
        state = doc
        statusMsg = ''
        renderHeader()
        if (isOpen) renderDrawer()
        emit()
      }
    } catch {}
    finally { loading = false }
    return state
  }

  function renderItemRow(item, isRecent) {
    const card = document.createElement('article')
    card.className = 'inbox-item is-' + item.category + (isRecent ? ' is-read' : '')
    const top = document.createElement('div')
    top.className = 'inbox-item-top'
    const tag = document.createElement('span')
    tag.className = 'inbox-tag is-' + item.category
    tag.textContent = item.kind_label || item.category
    const time = document.createElement('small')
    time.textContent = item.started_text || ''
    top.append(tag, time)

    const titleBtn = document.createElement('button')
    titleBtn.type = 'button'
    titleBtn.className = 'inbox-item-title'
    titleBtn.textContent = item.title || '未命名提醒'
    titleBtn.onclick = () => navigateToItem(item)

    card.append(top, titleBtn)
    if (item.summary) {
      const sum = document.createElement('p')
      sum.className = 'inbox-item-summary'
      sum.textContent = item.summary
      card.append(sum)
    }

    const acts = document.createElement('div')
    acts.className = 'inbox-item-actions'
    const primary = document.createElement('button')
    primary.type = 'button'
    primary.className = 'inbox-act-btn' + (isRecent ? '' : ' is-primary')
    primary.textContent = item.category === 'report' ? '看全文' : '去处理'
    primary.onclick = () => navigateToItem(item)
    acts.append(primary)

    if (!isRecent) {
      const dismiss = document.createElement('button')
      dismiss.type = 'button'
      dismiss.className = 'inbox-act-btn'
      dismiss.textContent = '标为已看'
      dismiss.onclick = () => void markRead([item.id], 'drawer')
      acts.append(dismiss)
    }
    card.append(acts)
    return card
  }

  function renderDrawer() {
    filtersEl.replaceChildren()
    const counts = state?.counts || { total: 0, reports: 0, reviews: 0, alerts: 0 }
    const countOf = k => k === 'all' ? counts.total : k === 'report' ? counts.reports : k === 'review' ? counts.reviews : counts.alerts
    for (const [k, lbl] of filterSpecs) {
      const chip = document.createElement('button')
      chip.type = 'button'
      chip.className = 'chip'
      chip.setAttribute('aria-pressed', String(activeFilter === k))
      const n = countOf(k)
      chip.textContent = n > 0 ? lbl + ' ' + n : lbl
      chip.onclick = () => { activeFilter = k; renderDrawer() }
      filtersEl.append(chip)
    }

    bodyEl.replaceChildren()
    if (statusMsg) {
      const err = document.createElement('div')
      err.className = 'panel-note'
      err.textContent = statusMsg
      bodyEl.append(err)
    }
    const unread = state?.unread || []
    const visibleSpecs = activeFilter === 'all' ? sectionSpecs : sectionSpecs.filter(([cat]) => cat === activeFilter)
    let rendered = 0
    for (const [cat, label] of visibleSpecs) {
      const rows = unread.filter(x => x.category === cat)
      if (!rows.length) continue
      rendered += rows.length
      const sec = document.createElement('section')
      sec.className = 'inbox-sec is-' + cat
      const head = document.createElement('div')
      head.className = 'inbox-sec-head'
      const h3 = document.createElement('h3')
      h3.textContent = label
      const pill = document.createElement('span')
      pill.textContent = String(rows.length)
      head.append(h3, pill)
      const list = document.createElement('div')
      list.className = 'inbox-list'
      for (const r of rows) list.append(renderItemRow(r, false))
      sec.append(head, list)
      bodyEl.append(sec)
    }
    if (!rendered) {
      const empty = document.createElement('div')
      empty.className = 'inbox-empty'
      empty.textContent = '当前筛选下没有未处理提醒'
      bodyEl.append(empty)
    }
  }

  function openDrawer(filter = 'all') {
    activeFilter = ['all', 'review', 'report', 'alert'].includes(filter) ? filter : 'all'
    isOpen = true
    backdrop.hidden = false
    drawer.hidden = false
    btn.setAttribute('aria-expanded', 'true')
    renderDrawer()
    void refresh()
  }

  function closeDrawer() {
    isOpen = false
    backdrop.hidden = true
    drawer.hidden = true
    btn.setAttribute('aria-expanded', 'false')
  }

  btn.onclick = () => isOpen ? closeDrawer() : openDrawer('all')
  closeBtn.onclick = closeDrawer
  backdrop.onclick = closeDrawer
  markAllBtn.onclick = () => void markAll('drawer')

  window.factoryInbox = { get: () => state, open: openDrawer, close: closeDrawer, refresh, markRead, markAll, navigateToItem }
  window.addEventListener('factory:tasks-changed', () => { void refresh() })
  refresh()
  setInterval(refresh, 15000)
})()
