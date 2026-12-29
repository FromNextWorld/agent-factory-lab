(() => {
  const box = $('#assets')
  const kinds = { model: '模型', game: '游戏', video: '视频', image: '图片', audio: '音频', doc: '文档' }
  const states = { canonical: '定稿', wip: '制作中', archived: '已归档' }
  const kindName = k => kinds[k] || k || '未分类', stateName = s => states[s] || s || '未标状态'
  const safeHttps = u => typeof u === 'string' && u.startsWith('https://') ? u : ''
  let data = null, failed = '', reading = false, query = '', kind = '', state = '', opened = '', backTo = 0
  const words = a => [a.id, a.name, kindName(a.category), stateName(a.status), a.note, a.path, a.url, ...a.tags, ...a.parts.flatMap(p => [p.label, p.path, p.note])].join('\n').toLowerCase()

  function card(a) {
    const ext = safeHttps(a.url)
    return '<li><button type="button" class="lib-card' + (a.status === 'canonical' ? ' on' : '') + '" data-asset="' + escape(a.id) + '">' +
      '<span class="asset-badges"><span class="asset-kind">' + escape(kindName(a.category)) + '</span><span class="asset-state ' + escape(a.status) + '">' + escape(stateName(a.status)) + '</span></span>' +
      '<span class="lib-name">' + escape(a.name) + '</span>' +
      '<span class="lib-purpose">' + escape(a.note || '无说明') + '</span>' +
      '<span class="lib-used' + (ext ? ' on' : '') + '">' + (ext ? '含外部链接' : '指针记录') + (a.updated ? ' · ' + escape(a.updated) : '') + '</span></button></li>'
  }

  function shell() {
    box.innerHTML = '<div class="lib-top"><h2>资产索引</h2><small></small></div>' +
      '<p class="lib-lead">只读浏览资产指针快照（library/assets/registry.json），原文件留在各自项目目录中。</p>' +
      '<div class="lib-search"><input type="search" aria-label="搜索资产" placeholder="搜名字、标签或说明，比如：封面、对账、架构图" maxlength="60" autocomplete="off"></div>' +
      '<div class="lib-filters" role="group" aria-label="按类型和状态筛选"></div><div class="lib-results"></div>'
    const input = box.querySelector('input')
    input.value = query
    input.oninput = () => { query = input.value; results() }
  }

  function results() {
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean)
    const matched = data.items.filter(a => terms.every(t => words(a).includes(t)))
    const ofKind = matched.filter(a => !kind || a.category === kind)
    const ofState = matched.filter(a => !state || a.status === state)
    const rows = ofKind.filter(a => !state || a.status === state)
    const known = (names, key) => [...new Set([...Object.keys(names), ...data.items.map(a => a[key])])].filter(v => data.items.some(a => a[key] === v))
    const chip = (attr, value, on, label, count) => '<button type="button" class="chip" data-' + attr + '="' + escape(value) + '" aria-pressed="' + on + '">' + escape(label) + ' ' + count + '</button>'
    box.querySelector('.lib-filters').innerHTML =
      chip('kind', '', !kind, '全部类型', ofState.length) +
      known(kinds, 'category').map(k => chip('kind', k, kind === k, kindName(k), ofState.filter(a => a.category === k).length)).join('') +
      '<span class="lib-split"></span>' +
      chip('state', '', !state, '全部状态', ofKind.length) +
      known(states, 'status').map(s => chip('state', s, state === s, stateName(s), ofKind.filter(a => a.status === s).length)).join('')
    box.querySelector('.lib-results').innerHTML = rows.length
      ? '<section class="lib-group"><h3>资产清单<span>' + rows.length + '</span></h3><ul class="lib-list">' + rows.map(card).join('') + '</ul></section>'
      : '<div class="lib-empty"><b>' + (query.trim() ? '没找到「' + escape(query.trim()) + '」' : '暂无符合条件的资产') + '</b><p>可以清空筛选条件重新查看。</p><button type="button" data-reset>清空条件</button></div>'
  }

  function render() {
    if (opened) return
    if (!data) { box.innerHTML = '<h2>资产索引</h2><div class="' + (failed ? 'progress-missing' : 'empty') + '">' + escape(failed || '正在读取…') + '</div>'; return }
    if (!box.querySelector('.lib-results')) shell()
    box.querySelector('.lib-top small').textContent = '共 ' + data.items.length + ' 条' + (data.as_of ? ' · 快照 ' + data.as_of : '')
    results()
  }

  async function load() {
    if (reading) return
    reading = true
    if (!data) render()
    try { const fresh = await request('library/assets'); if (fresh.ok) { data = fresh; failed = '' } else failed = fresh.error }
    catch { failed = '暂时无法读取资产索引' }
    finally { reading = false; render() }
  }

  const place = (value, label) => '<div class="asset-path"><small>' + escape(label) + '</small><code>' + escape(value) + '</code><button type="button" data-copy-path>复制</button></div>'
  function detail(a) {
    box.innerHTML = '<button type="button" class="lib-back">← 返回列表</button>' +
      '<div class="lib-head"><span class="asset-badges"><span class="asset-kind">' + escape(kindName(a.category)) + '</span><span class="asset-state ' + escape(a.status) + '">' + escape(stateName(a.status)) + '</span></span>' +
      '<h2>' + escape(a.name) + '</h2><p>' + escape(a.note || '') + '</p></div>' +
      '<section class="asset-sec"><h3>位置指针</h3>' +
      (safeHttps(a.url) ? '<a class="primary" target="_blank" rel="noopener noreferrer" href="' + escape(a.url) + '">打开外部链接</a>' : '') +
      (a.path ? place(a.path, '示例相对路径指针（仅记录位置，不存储原件）') : '') + '</section>' +
      (a.parts.length ? '<section class="asset-sec"><h3>包含子项（' + a.parts.length + '）</h3><ul class="asset-parts">' + a.parts.map(p => '<li><b>' + escape(p.label) + '</b>' + (p.note ? '<p>' + escape(p.note) + '</p>' : '') + (p.path ? place(p.path, '子项指针') : '') + '</li>').join('') + '</ul></section>' : '') +
      (a.tags.length ? '<section class="asset-sec"><h3>标签</h3><div class="asset-badges">' + a.tags.map(t => '<button type="button" class="chip" data-tag="' + escape(t) + '">' + escape(t) + '</button>').join('') + '</div></section>' : '')
  }

  async function copy(button) {
    const code = button.previousElementSibling
    try { await navigator.clipboard.writeText(code.textContent); button.textContent = '已复制' }
    catch { button.textContent = '请手动复制' }
    setTimeout(() => { button.textContent = '复制' }, 2000)
  }

  box.onclick = e => {
    const b = e.target.closest('button'), d = b?.dataset
    if (!b) return
    if (d.asset !== undefined) { const a = data.items.find(x => x.id === d.asset); if (!a) return; backTo = scrollY; opened = a.id; detail(a) }
    else if (d.copyPath !== undefined) void copy(b)
    else if (b.classList.contains('lib-back')) { opened = ''; box.replaceChildren(); render(); scrollTo(0, backTo) }
    else if (d.tag !== undefined) { query = d.tag; kind = ''; state = ''; opened = ''; box.replaceChildren(); render() }
    else if (d.kind !== undefined) { kind = d.kind; results() }
    else if (d.state !== undefined) { state = d.state; results() }
    else if (d.reset !== undefined) { query = ''; kind = ''; state = ''; box.querySelector('input').value = ''; results() }
  }
  $('#assetsTab').addEventListener('click', load)
  if (new URLSearchParams(location.search).get('view') === 'assets') load()
})()
