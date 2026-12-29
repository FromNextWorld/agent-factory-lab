(() => {
  const groups = [['live', '已上线', 'check'], ['testing', '验证中', 'play'], ['building', '开发中', 'tool'], ['planned', '规划中', 'plan']]
  const readingOrder = ['testing', 'building', 'planned', 'live']
  let data = null, filter = 'all', stale = false, reading = false, drawn = ''
  const time = value => new Date(value).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })
  const item = x => '<li class="progress-item"><b>' + escape(x.name) + '</b><p>' + escape(x.summary) + '</p>' +
    (x.link ? '<a target="_blank" rel="noopener noreferrer" href="' + escape(x.link) + '">打开链接</a>' : '') + '</li>'

  function render() {
    const key = JSON.stringify([data, filter, stale])
    if (key === drawn) return
    drawn = key
    const box = $('#progress')
    if (!data?.ok) {
      box.innerHTML = '<h2>功能进度看板</h2><div class="progress-missing" role="alert"><b>未读到</b><p>' + escape(data?.error || '暂无数据') + '</p></div>'
      return
    }
    const rows = id => data.items.filter(x => x.status === id)
    const total = data.items.length, live = rows('live').length
    const stat = ([id, label, pic]) => '<button type="button" class="progress-stat ' + id + '" data-progress="' + id + '" aria-pressed="' + (filter === id) + '">' + glyph(pic) + '<strong>' + rows(id).length + '</strong><span>' + label + '</span></button>'
    const wall = groups.map(([id, label]) => rows(id).map(x => '<i class="' + id + '" title="' + escape(label + '：' + x.name) + '"></i>').join('')).join('')
    box.innerHTML = '<div class="progress-top"><div><h2>功能进度 · ' + total + ' 项（' + live + ' 项已上线）</h2><small>数据截至 ' + time(data.as_of) + '（北京时间） · 来源 progress/roadmap.json</small></div>' +
      '<button type="button" class="chip" data-progress="all" aria-pressed="' + (filter === 'all') + '">看全部</button></div>' +
      (stale ? '<div class="panel-note" role="status">未读到最新数据，以下是上次读到的内容</div>' : '') +
      '<div class="progress-wall" aria-hidden="true">' + wall + '</div>' +
      '<div class="progress-stats" role="group" aria-label="按进度筛选">' + groups.map(stat).join('') + '</div>' +
      readingOrder.map(id => groups.find(g => g[0] === id)).filter(([id]) => filter === 'all' || filter === id).map(([id, label]) =>
        '<section class="progress-group ' + id + '"><h3>' + label + ' · ' + rows(id).length + '</h3>' +
        (rows(id).length ? '<ul class="progress-list">' + rows(id).map(item).join('') + '</ul>' : '<div class="empty">这一档目前没有条目</div>') + '</section>').join('')
  }

  async function load() {
    if (reading || $('#progress').hidden) return
    reading = true
    try { data = await request('progress'); stale = false }
    catch { if (data?.ok) stale = true; else data = { ok: false, error: '暂时无法读取功能进度' } }
    finally { reading = false }
    render()
  }

  $('#progress').onclick = e => {
    const id = e.target.closest('[data-progress]')?.dataset.progress
    if (!id) return
    filter = id; render()
  }
  $('#progressTab').addEventListener('click', load)
  if (new URLSearchParams(location.search).get('view') === 'progress') load()
})()
