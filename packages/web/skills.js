(() => {
  const box = $('#skills')
  let data = null, failed = '', reading = false, query = '', group = '', opened = null, seq = 0, backTo = 0
  const fileUrl = (id, path) => '/api/library/file?id=' + encodeURIComponent(id) + '&path=' + encodeURIComponent(path)
  const size = n => n < 1024 ? n + ' 字节' : n < 1048576 ? Math.round(n / 1024) + ' KB' : (n / 1048576).toFixed(1) + ' MB'
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e }
  const words = s => [s.title, s.name, s.group, s.purpose, s.description].join('\n').toLowerCase()

  function card(s) {
    const u = s.usage || { total: 0, recent_7d: 0, adopt: 0 }
    const badge = u.total > 0
      ? '<span class="skill-usage-row"><span class="skill-usage-badge hot">已用 ' + u.total + ' 次</span>' + (u.adopt > 0 ? '<span class="skill-usage-sub">采纳 ' + u.adopt + ' 次</span>' : '') + '</span>'
      : '<span class="skill-usage-row"><span class="skill-usage-badge zero">只读示例</span></span>'
    return '<li><button type="button" class="lib-card" data-skill="' + escape(s.id) + '">' +
      '<span class="lib-name">' + escape(s.title) + '</span><span class="lib-id">' + escape(s.name) + '</span>' +
      '<span class="lib-purpose">' + escape(s.purpose) + '</span>' + badge + '</button></li>'
  }

  function shell() {
    box.innerHTML = '<div class="lib-top"><h2>Skill 库</h2><small></small></div>' +
      '<p class="lib-lead">只读浏览仓库 library/skills/ 下的可复用说明书与附带脚本，不跟随符号链接。</p>' +
      '<div class="lib-search"><input type="search" aria-label="搜索 Skill" placeholder="搜名字或用途，比如：窄屏、静音、假说" maxlength="60" autocomplete="off"></div>' +
      '<div class="lib-filters" role="group" aria-label="按分类筛选"></div><div class="lib-results"></div>'
    box.querySelector('input').value = query
    box.querySelector('input').oninput = e => { query = e.target.value; results() }
  }

  function results() {
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean)
    const matched = data.skills.filter(s => terms.every(t => words(s).includes(t)))
    const rows = group ? matched.filter(s => s.group === group) : matched
    box.querySelector('.lib-filters').innerHTML =
      '<button type="button" class="chip" data-group="" aria-pressed="' + (!group) + '">全部 ' + matched.length + '</button>' +
      data.groups.map(g => '<button type="button" class="chip" data-group="' + escape(g) + '" aria-pressed="' + (group === g) + '">' + escape(g) + ' ' + matched.filter(s => s.group === g).length + '</button>').join('')
    if (!rows.length) {
      box.querySelector('.lib-results').innerHTML = '<div class="lib-empty"><b>' + (query.trim() ? '没找到「' + escape(query.trim()) + '」' : '暂无 Skill') + '</b><p>可以清空筛选条件重新查看。</p><button type="button" data-reset>清空条件</button></div>'
      return
    }
    box.querySelector('.lib-results').innerHTML = data.groups.filter(g => rows.some(s => s.group === g)).map(g =>
      '<section class="lib-group"><h3>' + escape(g) + '<span>' + rows.filter(s => s.group === g).length + '</span></h3><ul class="lib-list">' + rows.filter(s => s.group === g).map(card).join('') + '</ul></section>').join('')
  }

  function render() {
    if (opened) return
    if (!data) { box.innerHTML = '<h2>Skill 库</h2><div class="' + (failed ? 'progress-missing' : 'empty') + '">' + escape(failed || '正在读取…') + '</div>'; return }
    if (!box.querySelector('.lib-results')) shell()
    box.querySelector('.lib-top small').textContent = '共 ' + data.skills.length + ' 个' + (data.as_of ? ' · 更新 ' + data.as_of : '')
    results()
  }

  async function load() {
    if (reading) return
    reading = true
    if (!data) render()
    try { const fresh = await request('library/skills'); if (fresh.ok) { data = fresh; failed = '' } else failed = fresh.error }
    catch { failed = '暂时无法读取 Skill 库' }
    finally { reading = false; render() }
  }

  const body = (skill, source) => markdown.render(source, {
    file(path) {
      const f = skill.files.find(x => x.path === path)
      if (!f) return null
      const b = el('button', 'md-file'); b.type = 'button'; b.onclick = () => preview(skill, f.path)
      return b
    }
  })

  async function preview(skill, path) {
    const mine = ++seq, out = $('#preview'), show = (...n) => { if (mine === seq) out.replaceChildren(...n) }
    $('#filename').textContent = path
    show(el('p', 'meta', '正在读取…'))
    if (!$('dialog').open) $('dialog').showModal()
    try {
      const res = await fetch(fileUrl(skill.id, path), { signal: AbortSignal.timeout(8000) })
      if (!res.ok) throw Error('无法读取该文件')
      const source = await res.text()
      show(/\.md$/i.test(path) ? body(skill, source) : el('pre', '', source))
    } catch (e) { show(el('p', 'meta', e.message || '读取失败')) }
  }

  async function open(id) {
    const mine = ++seq
    if (!opened) backTo = scrollY
    opened = id
    box.innerHTML = '<button type="button" class="lib-back">← 返回列表</button><div class="empty">正在读取…</div>'
    try {
      const s = await request('library/skill?id=' + encodeURIComponent(id))
      if (mine !== seq) return
      const others = s.files.filter(f => f.path !== 'SKILL.md')
      box.innerHTML = '<button type="button" class="lib-back">← 返回列表</button>' +
        '<div class="lib-head"><h2>' + escape(s.title) + '</h2><span class="lib-id">' + escape(s.name) + '</span><p>' + escape(s.purpose) + '</p></div>' +
        '<dl class="lib-facts"><div><dt>分类</dt><dd>' + escape(s.group) + '</dd></div><div><dt>文件数</dt><dd>' + s.files.length + '</dd></div></dl>' +
        '<div class="lib-doc"><article class="lib-body"></article><aside><details open class="lib-files"><summary><b>附带文件 ' + others.length + ' 个</b></summary>' +
        (others.length ? '<ul>' + others.map(f => '<li><button type="button" data-file="' + escape(f.path) + '"><span>' + escape(f.path) + '</span><small>' + size(f.size) + '</small></button></li>').join('') + '</ul>' : '<p class="meta">只有 SKILL.md 正文</p>') +
        '</details></aside></div>'
      box.querySelector('.lib-body').append(s.has_body ? body(s, s.body) : el('p', 'meta', '无正文'))
    } catch { if (mine === seq) box.innerHTML = '<button type="button" class="lib-back">← 返回列表</button><div class="progress-missing">暂时读不到这个 Skill</div>' }
  }

  box.onclick = e => {
    const b = e.target.closest('button')
    if (!b) return
    if (b.dataset.skill) open(b.dataset.skill)
    else if (b.classList.contains('lib-back')) { seq++; opened = null; box.replaceChildren(); render(); scrollTo(0, backTo) }
    else if (b.dataset.file) preview({ id: opened, name: opened, files: [{ path: b.dataset.file }] }, b.dataset.file)
    else if (b.dataset.group !== undefined) { group = b.dataset.group; results() }
    else if (b.dataset.reset !== undefined) { query = ''; group = ''; box.querySelector('input').value = ''; results() }
  }
  $('#skillsTab').addEventListener('click', load)
  if (new URLSearchParams(location.search).get('view') === 'skills') load()
})()
