// Standalone isometric workshop floor view: factory buildings, production stations, today's shifts, and deliverables shelf.
(() => {
  const box = $('#floor')
  const cacheKey = 'agent-factory-floor-v1'
  let data = null, tasks = [], stale = false, reading = false, picked = '', openSeq = 0
  const drawn = {}, acting = new Set(), actionErr = new Map()
  try {
    const saved = JSON.parse(localStorage.getItem(cacheKey) || 'null')
    if (saved?.data?.jobs) { data = saved.data; tasks = saved.tasks || []; stale = true }
  } catch {}

  const icons = {
    input: 'M12 3v11m-4-4 4 4 4-4M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4',
    model: 'M7 7h10v10H7zM10 3v4M14 3v4M10 17v4M14 17v4M3 10h4M3 14h4M17 10h4M17 14h4',
    check: 'M12 3l7 3v5c0 4.5-3 8.5-7 10-4-1.5-7-5.5-7-10V6zM9 12l2 2 4-4',
    write: 'M12 16V5m-4 4 4-4 4 4M5 20h14',
    ship: 'M3 8l9-5 9 5v8l-9 5-9-5zM3 8l9 5 9-5M12 13v8',
    script: 'M4 5h16v14H4zM7 9l3 3-3 3M13 15h4'
  }
  const icon = name => '<svg class="fl-ic" viewBox="0 0 24 24" aria-hidden="true"><path d="' + (icons[name] || icons.script) + '"/></svg>'
  const states = { stuck: '没送出去', failed: '出错了', missed: '漏跑了', running: '正在做', ok: '正常', never: '待首班', disabled: '停工' }
  const runStates = { ok: '成功', failed: '失败', running: '运行中', skipped: '跳过' }
  const fmt = (ms, options) => new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false, ...options }).format(ms)
  const clock = ms => fmt(ms, { hour: '2-digit', minute: '2-digit' })
  const day = ms => fmt(ms, { month: 'numeric', day: 'numeric' })
  const near = (ms, now) => day(ms) === day(now) ? '今天' : day(ms) === day(now + 86400000) ? '明天' : day(ms) === day(now - 86400000) ? '昨天' : day(ms)
  const stamp = (ms, now) => near(ms, now) + ' ' + clock(ms)
  const short = n => n >= 1e8 ? (n / 1e8).toFixed(1) + ' 亿' : n >= 1e4 ? (n / 1e4).toFixed(n >= 1e6 ? 0 : 1) + ' 万' : String(n)
  const until = (ms, now) => {
    const m = Math.max(0, Math.round((ms - now) / 60000))
    return m < 1 ? '马上开始' : m < 60 ? '还有 ' + m + ' 分钟' : m < 1440 ? '还有 ' + Math.floor(m / 60) + ' 小时' + (m % 60 ? ' ' + (m % 60) + ' 分' : '') : '还有 ' + Math.floor(m / 1440) + ' 天'
  }
  const key = j => j.id + '@' + j.machine
  const chore = j => !j.model_tier
  const troubled = j => j.state === 'failed' || j.state === 'missed' || j.state === 'stuck'
  const dead = s => s.errors > 0 && s.errors >= s.count
  const tidy = (s, max = 0) => report.brief(report.cleanSummary(s), max)
  const headlineOf = r => tidy(r.title).split(/\s*[·•｜|]\s*/).slice(1).join(' · ') || tidy(r.title)
  const planned = j => !j.enabled && !j.last
  const sign = j => j.short || [...j.name.replace(/（.*?）|\(.*?\)/g, '').trim()].slice(0, 6).join('')
  const stateText = j => planned(j) ? '待投产' : states[j.state] || j.state
  const pill = j => '<span class="fl-pill is-' + j.state + '"><i aria-hidden="true"></i>' + stateText(j) + '</span>'
  const goods = r => r.status === 'ok' && r.has_deliverable
  const readButton = (jobId, runId) => '<button type="button" class="fl-read" data-deliverable-job="' + escape(jobId) + '" data-deliverable-run="' + escape(runId) + '">看全文</button>'

  const toneOf = j => {
    const ids = [...new Set(data.jobs.slice().sort((a, b) => b.enabled - a.enabled || a.id.localeCompare(b.id)).map(o => o.id))]
    return ids.indexOf(j.id) % 6
  }

  function building(j, now) {
    const tools = new Set(j.tools || []), hour = Number(clock(now).slice(0, 2))
    const next = j.next_run ? near(j.next_run, now).replace('今天', '') + ' ' + clock(j.next_run) : ''
    const doneToday = j.runs.filter(r => r.started_at >= data.day_start && goods(r)).length
    const sub = j.state === 'running' ? '正在做' : troubled(j) ? states[j.state] : !j.enabled ? (planned(j) ? '' : '停工') : doneToday && !chore(j) ? clock(j.last.started_at) + ' 已出货' : next.trim() + ' 开工'
    return {
      key: key(j), name: j.name, short: sign(j), state: j.state, said: stateText(j), sub, color: toneOf(j),
      look: planned(j) ? 'plan' : j.enabled ? 'hall' : 'off', made: chore(j) ? 0 : doneToday, asleep: hour < 7 || hour >= 22,
      has: { model: !chore(j), web: tools.has('read_job_file') || tools.has('fetch_web'), script: tools.has('run_command') }
    }
  }

  function sites(now) {
    const rank = j => troubled(j) ? 0 : j.state === 'running' ? 1 : j.enabled && !chore(j) ? 2 : j.enabled ? 3 : j.last ? 4 : 5
    return [...new Set(data.jobs.map(j => j.machine))].sort((a, b) => (a !== 'local') - (b !== 'local')).map(machine => {
      const jobs = data.jobs.filter(j => j.machine === machine).sort((a, b) => rank(a) - rank(b) || a.id.localeCompare(b.id))
      return { name: jobs[0].machine_label, jobs: jobs.map(j => building(j, now)) }
    })
  }

  function headline(now) {
    const bad = data.jobs.filter(troubled).length + data.errors.length
    const running = data.jobs.filter(j => j.state === 'running')
    const made = data.jobs.filter(j => !chore(j)).reduce((n, j) => n + j.runs.filter(r => r.started_at >= data.day_start && goods(r)).length, 0)
    const next = data.jobs.filter(j => j.next_run && !chore(j)).sort((a, b) => a.next_run - b.next_run)[0]
    const inbox = window.factoryInbox?.get?.()
    const review = inbox?.counts ? inbox.counts.reviews : tasks.filter(t => t.status === 'needs_review').length
    const title = bad ? bad + ' 处需人工介入' : running.length ? running.map(sign).slice(0, 2).join('、') + ' 正在生产' : '可视化车间运转正常'
    const summary = data.summary || {}
    const todayCostText = summary.today_cost_text || '¥0.00'
    return '<div class="fl-now' + (bad ? ' is-bad' : '') + '"><h2>' + escape(title) + '</h2>' +
      '<p>' + (next ? '下一班 <b>' + escape(stamp(next.next_run, now) + ' ' + sign(next)) + '</b>，' + until(next.next_run, now) : '当前队列已就绪，点击建筑查看工位') + '</p>' +
      '<ul><li><b>' + made + '</b>今日出货</li><li><b>' + escape(todayCostText) + '</b>今日估算花费</li><li><b>' + short(data.jobs.reduce((n, j) => n + j.today.tokens, 0)) + '</b>今日 token</li>' +
      (review ? '<li class="is-warn"><button type="button" data-open-inbox="review"><b>' + review + '</b>待审批验收</button></li>' : '') + '</ul></div>'
  }

  function station(s, job) {
    const count = s.count === null || s.count === undefined ? '' : String(s.count)
    const tone = dead(s) ? 'bad' : s.count > 0 ? 'used' : 'idle'
    const note = dead(s) ? '出错 ' + s.errors + ' 次' : s.kind === 'model' && job.last ? short(job.last.tokens) + ' token' : s.detail || ''
    return '<li class="fl-station is-' + tone + '"><span class="fl-node">' + icon(s.kind) + (count ? '<b>' + count + '</b>' : '') + '</span>' +
      '<strong>' + escape(s.label) + '</strong><em>' + escape(note) + '</em></li>'
  }

  function actionButtons(j) {
    const busy = acting.has(j.id), running = j.state === 'running', k = key(j)
    return '<div class="fl-actions">' +
      '<button type="button" class="fl-btn' + (j.enabled ? '' : ' is-subtle') + '" data-job-act="run" data-job-id="' + escape(j.id) + '" data-job-key="' + escape(k) + '"' + (busy || running ? ' disabled' : '') + '>' + (running ? '正在做…' : j.enabled ? '立即运行' : '试跑一次') + '</button>' +
      '<button type="button" class="fl-btn ' + (j.enabled ? 'is-subtle' : 'is-primary') + '" data-job-act="toggle" data-job-id="' + escape(j.id) + '" data-job-enable="' + (j.enabled ? '0' : '1') + '" data-job-key="' + escape(k) + '"' + (busy ? ' disabled' : '') + '>' + (j.enabled ? '暂停排班' : '启用排班') + '</button>' +
      '</div>'
  }

  function detail(j, now) {
    const last = j.last, source = last ? last.reason || last.summary || '' : ''
    const text = tidy(source, last?.has_deliverable && last.status === 'ok' ? 120 : 0)
    const history = j.runs.slice().reverse()
    const errMsg = actionErr.get(j.id) || ''
    const lastMetrics = last ? (window.factoryMetrics?.html?.(last, { variant: 'inline' }) || '') : ''
    const runsList = j.runs.length
      ? '<details class="fl-runs-details" open><summary>最近 ' + j.runs.length + ' 次运行记录</summary><ul class="fl-runs-list">' +
        j.runs.map(r => {
          const mHtml = window.factoryMetrics?.html?.(r, { variant: 'compact' }) || ''
          const btn = r.has_deliverable ? '<button type="button" class="job-mini-deliv" data-deliverable-job="' + escape(j.id) + '" data-deliverable-run="' + escape(r.run_id) + '">看全文</button>' : ''
          return '<li class="r-' + r.status + '"><div class="fl-run-top"><span>' + escape(stamp(r.started_at, now)) + (r.trigger === 'manual' ? ' · 手动' : '') + '</span><span class="job-hist-right">' + btn + '<b>' + escape(runStates[r.status] || r.status) + '</b></span></div>' + mHtml + '</li>'
        }).join('') + '</ul></details>'
      : ''
    return '<article class="fl-line is-' + j.state + ' c' + toneOf(j) + '"><header><div><h2>' + escape(j.name) + '</h2>' +
      '<p>' + escape(j.machine_label) + ' · ' + escape(j.schedule_text) + ' · ' + escape(j.model_label) + (j.next_run ? ' · 下次 ' + escape(stamp(j.next_run, now)) : '') + '</p></div>' +
      '<div class="fl-head-actions">' + pill(j) + actionButtons(j) + '</div></header>' +
      (errMsg ? '<p class="fl-act-err" role="alert">' + escape(errMsg) + '</p>' : '') +
      '<ol class="fl-belt" aria-label="生产工位流转">' + (j.stations || []).map(s => station(s, j)).join('') + '</ol>' +
      (j.missed_text ? '<p class="fl-problem">' + escape(j.missed_text) + '</p>' : '') +
      '<div class="fl-last">' + (last
        ? '<div class="fl-result' + (last.status === 'failed' ? ' fl-problem' : '') + '"><small>' + escape(stamp(last.started_at, now)) + ' ' + (runStates[last.status] || '') + '</small>' +
          lastMetrics + (text ? '<p>' + escape(text) + '</p>' : '') + (last.has_deliverable ? readButton(j.id, last.run_id) : '') + '</div>' +
          '<div class="fl-days"><small>最近 ' + history.length + ' 次</small><ol>' + history.map(r => '<li class="r-' + r.status + '" title="' + escape(stamp(r.started_at, now) + ' ' + (runStates[r.status] || '')) + '"></li>').join('') + '</ol></div>'
        : '<div class="fl-result"><p>产线已就绪，点击「立即运行」触发首班出货。</p></div>') + '</div>' + runsList + '</article>'
  }

  function shelf(now) {
    const rows = data.jobs.flatMap(j => j.runs.filter(goods).map(r => ({ j, r }))).sort((a, b) => b.r.started_at - a.r.started_at).slice(0, 8)
    const inside = ({ j, r }) => '<span class="fl-cover c' + toneOf(j) + '">' + glyph(j.model_tier ? 'news' : 'tool') + '<q>' + escape(headlineOf(r)) + '</q><i>' + escape(sign(j)) + '</i></span><small>' + escape(stamp(r.started_at, now)) + '</small>'
    return '<section class="fl-shelf"><h2>最近出货成品</h2>' + (rows.length
      ? '<ul>' + rows.map(x => '<li><button type="button" class="fl-good" data-deliverable-job="' + escape(x.j.id) + '" data-deliverable-run="' + escape(x.r.run_id) + '">' + inside(x) + '</button></li>').join('') + '</ul>'
      : '<p class="fl-empty">产线完成后登记的成品清单会展示在这里。</p>') + '</section>'
  }

  function timeline(now, width) {
    const rows = data.jobs.filter(j => j.enabled || j.today.runs)
    if (!rows.length || width < 150) return ''
    const label = width < 560 ? 66 : 104, pad = 16, top = 26, h = 40, plot = width - label - pad, height = top + rows.length * h + 4
    const x = t => label + Math.max(0, Math.min(1, (t - data.day_start) / 86400000)) * plot, nx = x(now)
    let out = '<svg class="fl-time" width="' + width + '" height="' + height + '" viewBox="0 0 ' + width + ' ' + height + '" role="img" aria-label="今日班次与实跑时间线">'
    rows.forEach((j, i) => {
      out += '<rect class="lane" x="' + label + '" y="' + (top + i * h + 5) + '" width="' + plot + '" height="' + (h - 10) + '" rx="8"/>' +
        '<rect class="past" x="' + label + '" y="' + (top + i * h + 5) + '" width="' + Math.max(0, nx - label) + '" height="' + (h - 10) + '" rx="8"/>'
    })
    for (let hour = 0; hour <= 24; hour += width < 560 ? 6 : 3) {
      const gx = x(data.day_start + hour * 3600000)
      out += '<text class="axis" x="' + gx + '" y="13" text-anchor="' + (hour === 24 ? 'end' : hour ? 'middle' : 'start') + '">' + hour + ' 点</text>' + (hour % 24 ? '<line class="grid" x1="' + gx + '" x2="' + gx + '" y1="' + top + '" y2="' + height + '"/>' : '')
    }
    rows.forEach((j, i) => {
      const y = top + i * h + h / 2
      out += '<text class="name" x="0" y="' + (y + 4) + '">' + escape(sign(j)) + '</text>'
      for (const t of (j.today.slots || []).slice(0, 12)) {
        if (!(j.today.bars || []).some(b => Math.abs(b.started_at - t) < 900000)) {
          out += '<g class="slot"><rect x="' + (x(t) - 19) + '" y="' + (y - 10) + '" width="38" height="20" rx="10"/><text x="' + x(t) + '" y="' + (y + 4) + '">' + clock(t) + '</text></g>'
        }
      }
      for (const b of j.today.bars || []) {
        const w = Math.max(22, x(b.ended_at) - x(b.started_at)), from = Math.min(x(b.started_at), label + plot - w)
        out += '<g class="bar r-' + b.status + '"><rect x="' + from + '" y="' + (y - 11) + '" width="' + w + '" height="22" rx="7"/><path d="' + (b.status === 'failed' ? 'M-3.5 -3.5l7 7m0-7l-7 7' : b.status === 'running' ? 'M-2.5 -4l6 4-6 4z' : 'M-4 0l3 3 5-6') + '" transform="translate(' + (from + w / 2) + ' ' + y + ')"/></g>'
      }
    })
    return '<section class="fl-shift"><h2>今日班次时间线</h2>' + out + '<line class="now" x1="' + nx + '" x2="' + nx + '" y1="' + (top - 6) + '" y2="' + height + '"/></svg></section>'
  }

  async function openDeliverable(jobId, runId) {
    const seq = ++openSeq
    const dlg = $('dialog'), head = $('#filename'), preview = $('#preview')
    if (!dlg || !head || !preview) return
    head.textContent = '成品全文'
    preview.innerHTML = '<p class="fl-dlg-meta">正在读取成品全文…</p>'
    if (!dlg.open) dlg.showModal()
    try {
      const doc = await request('jobs/' + encodeURIComponent(jobId) + '/runs/' + encodeURIComponent(runId) + '/deliverable')
      if (seq !== openSeq || !dlg.open) return
      head.textContent = doc.title || doc.job_name || '成品全文'
      const nodes = []
      const metaEl = document.createElement('p')
      metaEl.className = 'fl-dlg-meta'
      metaEl.textContent = [doc.job_name, doc.dry_run ? '试运行预览' : '已交付'].filter(Boolean).join(' · ')
      nodes.push(metaEl)
      const metricsEl = window.factoryMetrics?.dom?.(doc, { variant: 'hero' })
      if (metricsEl) nodes.push(metricsEl)
      nodes.push(report.view(doc, {
        picture: k => '/api/jobs/' + encodeURIComponent(jobId) + '/runs/' + encodeURIComponent(runId) + '/deliverable/' + encodeURIComponent(k)
      }))
      preview.replaceChildren(...nodes)
      window.factoryInbox?.markRead?.(['report:' + runId], 'deliverable')
    } catch (err) {
      preview.innerHTML = '<p class="fl-dlg-err">' + escape(err?.message || '暂时无法读取成品全文') + '</p>'
    }
  }
  window.factoryOpenDeliverable = openDeliverable

  function render() {
    if (!box || box.hidden) return
    if (!data?.jobs) {
      box.innerHTML = '<div class="empty">正在连接可视化车间…</div>'
      return
    }
    const now = data.now || Date.now()
    const current = data.jobs.find(j => key(j) === picked) || data.jobs.find(troubled) || data.jobs.find(j => j.enabled && !chore(j)) || data.jobs[0]
    if (current) picked = key(current)
    const width = Math.max(280, Math.floor(box.clientWidth || 960))
    const hour = Number(clock(now).slice(0, 2))
    const sky = hour >= 19 || hour < 6 ? 'is-night' : hour >= 17 || hour < 8 ? 'is-dusk' : ''
    const stampKey = JSON.stringify([data.jobs.map(j => [j.id, j.state, j.enabled, j.last?.run_id]), picked, width, stale, [...acting], [...actionErr.entries()]])
    if (drawn.last === stampKey) return
    drawn.last = stampKey
    box.innerHTML =
      (stale ? '<div class="fl-stale">当前显示缓存快照，正在重连车间服务…</div>' : '') +
      '<div class="fl-yard ' + sky + '">' + headline(now) + factoryScene.draw(sites(now), width, picked) + '</div>' +
      (current ? detail(current, now) : '') +
      shelf(now) +
      timeline(now, Math.max(240, width - 48))
  }

  async function load() {
    if (reading) return
    reading = true
    try {
      const [j, t] = await Promise.all([request('jobs'), request('tasks')])
      data = j; tasks = t; stale = false
      try { localStorage.setItem(cacheKey, JSON.stringify({ data, tasks })) } catch {}
    } catch {
      if (data) stale = true
    } finally {
      reading = false
      render()
    }
  }

  box.onclick = async e => {
    const inboxTrigger = e.target.closest('[data-open-inbox]')
    if (inboxTrigger) { window.factoryInbox?.open?.(inboxTrigger.dataset.openInbox); return }
    const delivBtn = e.target.closest('[data-deliverable-job]')
    if (delivBtn) { void openDeliverable(delivBtn.dataset.deliverableJob, delivBtn.dataset.deliverableRun); return }
    const actBtn = e.target.closest('[data-job-act]')
    if (actBtn) {
      const id = actBtn.dataset.jobId, act = actBtn.dataset.jobAct
      acting.add(id); actionErr.delete(id); render()
      try {
        if (act === 'run') await request('jobs/' + encodeURIComponent(id) + '/run', {})
        else await request('jobs/' + encodeURIComponent(id) + '/toggle', { enabled: actBtn.dataset.jobEnable === '1' })
        await new Promise(ok => setTimeout(ok, 400))
      } catch (err) { actionErr.set(id, err?.message || '操作失败') }
      finally { acting.delete(id); await load() }
      return
    }
    const jobEl = e.target.closest('[data-job]')
    if (jobEl) { picked = jobEl.dataset.job; drawn.last = ''; render() }
  }

  window.addEventListener('resize', () => { drawn.last = ''; render() })
  window.addEventListener('factory:tab-changed', e => { if (e.detail?.view === '#floor') { drawn.last = ''; load() } })
  window.addEventListener('factory:inbox-changed', () => { drawn.last = ''; render() })
  load()
  setInterval(load, 10000)
})()
