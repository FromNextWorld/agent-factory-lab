(() => {
  const box = $('#schedules')
  let data = null, loading = false, busyJob = '', errorText = ''

  function renderJob(j) {
    const isRunning = j.state === 'running' || busyJob === j.id
    const last = j.last
    const canLocal = j.machine === 'local'
    return '<article class="job ' + escape(j.state) + '" data-job-id="' + escape(j.id) + '">' +
      '<div class="row"><b>' + escape(j.name) + '</b><span class="badge ' + (j.state === 'failed' ? 'failed' : '') + '">' + escape(j.state_text) + '</span></div>' +
      '<div class="meta">节点：' + escape(j.machine_label) + ' · 排班：' + escape(j.schedule_text) + ' · 下次：' + escape(j.next_run_text) + '</div>' +
      (last ? '<p>' + escape(last.status === 'failed' ? (last.reason || '运行失败') : (last.summary || '运行成功')) + '</p>' : '<p class="meta">尚无运行记录</p>') +
      (canLocal ? '<div class="actions">' +
        '<button type="button" data-job-act="run" data-job-id="' + escape(j.id) + '"' + (isRunning ? ' disabled' : '') + '>' + (isRunning ? '运行中…' : '试跑一次') + '</button>' +
        '<button type="button" data-job-act="toggle" data-job-id="' + escape(j.id) + '" data-next="' + (!j.enabled) + '">' + (j.enabled ? '暂停排班' : '启用排班') + '</button>' +
      '</div>' : '') +
      (j.runs?.length ? '<details><summary>最近运行记录（' + j.runs.length + '）</summary><pre>' +
        j.runs.map(r => r.started_text + ' · ' + r.status_text + ' · ' + (r.summary || r.reason || '')).join('\n') + '</pre></details>' : '') +
    '</article>'
  }

  function render() {
    const tab = $('#schedulesTab')
    const attn = data?.summary?.attention || 0
    if (tab) {
      tab.classList.toggle('attention', attn > 0)
      const sp = tab.querySelector('span')
      if (sp) sp.textContent = attn > 0 ? '排班 ' + attn : '排班'
    }
    if (!data) {
      box.innerHTML = '<h2>定时任务</h2><div class="empty">' + escape(errorText || '正在读取定时任务…') + '</div>'
      return
    }
    box.innerHTML =
      '<div class="panel-head"><div><h2>定时任务 <span>' + (data.jobs?.length || 0) + '</span></h2>' +
      '<small>固定脚本在仓库 jobs/ 目录登记，启停覆盖写入 gitignored 的 data/jobs-overrides.json</small></div></div>' +
      (errorText ? '<div class="panel-note">' + escape(errorText) + '</div>' : '') +
      (data.jobs?.length ? '<div class="sch-list">' + data.jobs.map(renderJob).join('') + '</div>' : '<div class="empty">当前没有已登记的定时任务</div>')
  }

  async function load() {
    if (loading) return
    loading = true
    try { data = await request('jobs'); errorText = '' }
    catch { errorText = '暂时无法读取定时任务' }
    finally { loading = false; render() }
  }

  box.onclick = async e => {
    const b = e.target.closest('[data-job-act]')
    if (!b) return
    const id = b.dataset.jobId, act = b.dataset.jobAct
    errorText = ''
    try {
      if (act === 'run') {
        busyJob = id; render()
        await request('jobs/' + encodeURIComponent(id) + '/run', {})
        await new Promise(ok => setTimeout(ok, 600))
      } else if (act === 'toggle') {
        await request('jobs/' + encodeURIComponent(id) + '/toggle', { enabled: b.dataset.next === 'true' })
      }
    } catch (err) { errorText = err.message }
    finally { busyJob = ''; await load() }
  }

  $('#schedulesTab').addEventListener('click', load)
  load()
  setInterval(load, 15000)
})()
