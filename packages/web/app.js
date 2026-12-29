const $ = s => document.querySelector(s)
const labels = {
  listed: '列表可见 · 未推理', not_listed: '列表不可见', list_error: '列表读取失败', list_limited: '列表查询受限',
  ready: '就绪', missing_key: '缺少密钥（离线只读可用）', cooldown: '冷却中', proxy_unreachable: '代理不可达',
  unchecked: '待探测', checking: '探测中', invalid_key: '凭据无效', model_unavailable: '模型不可用',
  unavailable: '不可用', unverified: '响应未核实', pi_error: '执行器异常', timeout: '响应超时',
  queued: '排队中', running: '执行中', needs_review: '待验收', done: '已结单', failed: '失败', cancelled: '已取消'
}
const cn = s => labels[s] || s
const escape = s => String(s ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
const cache = 'agent-factory-v1-last'
const VIEW_TABS = [
  ['#floor', '#floorTab'],
  ['#jobs', '#jobsTab'],
  ['#account', '#dataTab'],
  ['#showcase', '#showcaseTab'],
  ['#schedules', '#schedulesTab'],
  ['#progress', '#progressTab'],
  ['#skills', '#skillsTab'],
  ['#assets', '#assetsTab']
]
let last = '', offline = true, busy = false, previewUrl

function activateView(viewSel) {
  for (const [v, btnSel] of VIEW_TABS) {
    const viewEl = $(v)
    const btnEl = $(btnSel)
    if (viewEl) viewEl.hidden = v !== viewSel
    if (btnEl) btnEl.setAttribute('aria-pressed', String(v === viewSel))
  }
  window.dispatchEvent(new CustomEvent('factory:tab-changed', { detail: { view: viewSel } }))
}
window.factoryActivateView = activateView
for (const [v, btnSel] of VIEW_TABS) {
  $(btnSel)?.addEventListener('click', () => activateView(v))
}

const url = (id, file) => '/api/tasks/' + id + '/artifacts/' + encodeURIComponent(file)

async function request(path, data) {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), 8000)
  let result
  try {
    const res = await fetch('/api/' + path, {
      signal: ctrl.signal,
      ...(data !== undefined
        ? { method: 'POST', body: JSON.stringify(data), headers: { 'Content-Type': 'application/json', 'X-Factory': '1' } }
        : {})
    })
    result = await res.json().catch(() => ({}))
    if (!res.ok) throw Error(result?.error || '暂时无法完成操作')
  } finally {
    clearTimeout(timer)
  }
  return result
}

function card(t) {
  const actions = t.status === 'needs_review'
    ? '<button class="primary" data-op="approve">通过结单</button><button data-op="reject">打回</button>'
    : ['queued', 'running'].includes(t.status)
      ? '<button data-op="cancel">取消</button>'
      : ''
  const mHtml = window.factoryMetrics?.html?.(t, { variant: 'inline' }) || ''
  return '<article data-id="' + t.id + '"><div class="row"><b>' + escape(t.title) + '</b><span class="badge ' + t.status + '">' + (t.kind === 'ui' ? '界面验收' : cn(t.status)) + '</span></div>' +
    '<div class="meta">' + new Date(t.created_at).toLocaleString('zh-CN') + ' · ' + escape(t.cwd) + (t.tokens > 0 ? ' · ' + Number(t.tokens).toLocaleString('zh-CN') + ' 词元' : '') + (t.verify_exit_code != null ? ' · 验收退出码 ' + t.verify_exit_code : '') + '</div>' +
    mHtml +
    (t.summary ? '<p>' + escape(t.summary) + '</p>' : '') +
    (t.artifacts || []).map(a => '<div class="actions"><span>' + escape(a.filename) + '</span><button data-file="' + escape(a.filename) + '">看成品</button><a download href="' + url(t.id, a.filename) + '">下载</a></div>').join('') +
    (actions ? '<div class="actions">' + actions + '</div>' : '') +
    (t.kind === 'ui' ? '' : '<details><summary>任务与实时日志</summary><p>' + escape(t.prompt) + '</p><small>' + escape(t.verify_cmd) + '</small><pre>正在读取…</pre></details>') + '</article>'
}

function draw(data, old) {
  const [health, tasks] = data
  if (!Array.isArray(tasks) || !health?.pools?.[0]?.models) throw Error('invalid')
  $('#boot').hidden = !old
  if (old) $('#boot b').textContent = '连接中断'
  $('nav').hidden = false
  offline = old
  $('#link').textContent = old ? '离线' : '已连接'
  const pool = health.pools[0]
  const missing = pool.status === 'missing_key'
  const selected = $('#dispatch').elements.tier.value
  const choices = selected === 'auto' ? pool.models.filter(m => m.tier !== 'heavy') : pool.models.filter(m => m.tier === selected)
  const blocked = choices.length > 0 && choices.every(m => m.status === 'cooldown')
  $('#notice').textContent = old
    ? '服务离线 · 显示上次快照'
    : health.proxy === 'proxy_unreachable'
      ? '代理不可达'
      : blocked
        ? '所选模型正在冷却，请切换模型档位'
        : ''
  $('#submit').disabled = old || missing || blocked || health.proxy === 'proxy_unreachable'
  const stamp = JSON.stringify([data, old])
  if (stamp === last) return
  last = stamp
  const open = [...document.querySelectorAll('#jobs details[open]')].map(el => el.closest('article')?.dataset.id || el.id)
  $('#pools').innerHTML = pool.models.map((m, i) => '<details class="pool" id="pool' + i + '"><summary><b>' + escape(m.label || m.model) + '</b><span class="light ' + m.status + '">' + cn(m.status) + '</span><small>今日 ' + m.today + ' 次</small></summary>' +
    '<div class="meta">' + escape(m.model.split('/')[1] || m.model) + (m.listed == null ? '' : m.listed ? ' · 列表可见' : ' · 列表不可见') + ' · 累计 ' + m.calls + ' 次' + (m.cooldown_until > Date.now() ? ' · 冷却至 ' + new Date(m.cooldown_until).toLocaleString('zh-CN') : '') + '</div></details>').join('')
  $('#board').innerHTML = [
    ['待验收', ['needs_review'], '暂无待验收成品'],
    ['执行中 / 排队中', ['running', 'queued'], '队列空闲'],
    ['已归档', ['done', 'failed', 'cancelled'], '还没有归档任务']
  ].map(([title, states, empty]) => {
    const rows = tasks.filter(t => states.includes(t.status))
    return '<div class="group"><h2>' + title + ' <span>' + rows.length + '</span></h2>' + (rows.map(card).join('') || '<div class="empty">' + empty + '</div>') + '</div>'
  }).join('')
  for (const d of document.querySelectorAll('#jobs details')) d.open = open.includes(d.closest('article')?.dataset.id || d.id)
  for (const b of document.querySelectorAll('#jobs article button')) b.disabled = old
}

let snapshot
try { snapshot = JSON.parse(localStorage.getItem(cache)); if (snapshot) draw(snapshot, true) } catch { snapshot = null }

async function refresh() {
  if (busy) return
  busy = true
  try {
    const fresh = await Promise.all([request('health'), request('tasks')])
    draw(fresh, false)
    snapshot = fresh
    try { localStorage.setItem(cache, JSON.stringify(snapshot)) } catch {}
    for (const d of document.querySelectorAll('#jobs article details[open]')) await logs(d)
  } catch {
    if (snapshot) draw(snapshot, true)
    else {
      $('#notice').textContent = '服务未连接 · 暂无快照'
      $('#link').textContent = '离线'
      $('#boot b').textContent = '暂时无法连接'
      $('#submit').disabled = true
      offline = true
    }
  } finally {
    busy = false
  }
}

async function logs(d) {
  const pre = d.querySelector('pre')
  const id = d.closest('article').dataset.id
  try {
    const entries = await request('tasks/' + id + '/events?after=' + (pre.dataset.seq || 0))
    if (!pre.dataset.seq) pre.textContent = ''
    for (const e of entries) {
      pre.textContent += new Date(e.ts).toLocaleTimeString('zh-CN') + ' ' + e.message.split(' · ').map(cn).join(' · ') + '\n'
      pre.dataset.seq = e.seq
    }
  } catch {
    pre.textContent = '日志暂不可用'
    delete pre.dataset.seq
  }
}

$('#board').addEventListener('toggle', e => { if (e.target.open && !offline) logs(e.target) }, true)
$('#dispatch').onchange = () => { if (snapshot) draw(snapshot, offline) }
$('#dispatch').onsubmit = async e => {
  e.preventDefault()
  $('#error').textContent = ''
  $('#submit').disabled = true
  try {
    await request('tasks', Object.fromEntries(new FormData(e.target)))
    e.target.elements.prompt.value = ''
    if (e.target.elements.tier.value === 'heavy') e.target.elements.tier.value = 'auto'
    await refresh()
    window.dispatchEvent(new CustomEvent('factory:tasks-changed'))
  } catch (err) {
    $('#error').textContent = err.message
  } finally {
    if (snapshot) draw(snapshot, offline)
  }
}

$('#board').onclick = async e => {
  const b = e.target.closest('button')
  if (!b) return
  const id = b.closest('article').dataset.id
  const file = b.dataset.file
  try {
    if (file) {
      const r = await fetch(url(id, file))
      if (!r.ok) throw Error('无法读取成品')
      const box = $('#preview')
      $('#filename').textContent = file
      box.replaceChildren()
      const task = Array.isArray(snapshot?.[1]) ? snapshot[1].find(x => x.id === id) : null
      if (task) {
        const metaEl = document.createElement('p')
        metaEl.className = 'fl-dlg-meta'
        metaEl.textContent = [task.title, cn(task.status), new Date(task.created_at).toLocaleString('zh-CN')].filter(Boolean).join(' · ')
        box.append(metaEl)
        const mEl = window.factoryMetrics?.dom?.(task, { variant: 'hero' })
        if (mEl) box.append(mEl)
      }
      if (/\.(png|jpe?g|webp)$/i.test(file)) {
        const img = document.createElement('img')
        img.src = previewUrl = URL.createObjectURL(await r.blob())
        box.append(img)
      } else {
        const text = document.createElement('pre')
        text.textContent = (await r.text()).slice(0, 100000)
        box.append(text)
      }
      $('dialog').showModal()
    } else {
      await request('tasks/' + id + '/' + b.dataset.op, {})
      await refresh()
      window.dispatchEvent(new CustomEvent('factory:tasks-changed'))
    }
  } catch (err) {
    $('#error').textContent = err.message
  }
}

$('#close').onclick = () => $('dialog').close()
$('dialog').onclose = () => { if (previewUrl) URL.revokeObjectURL(previewUrl) }

const startView = new URLSearchParams(location.search).get('view')
const viewMap = { floor: '#floor', jobs: '#jobs', data: '#account', analytics: '#account', showcase: '#showcase', schedules: '#schedules', progress: '#progress', skills: '#skills', assets: '#assets' }
if (startView && viewMap[startView]) activateView(viewMap[startView])

refresh()
setInterval(refresh, 4000)
