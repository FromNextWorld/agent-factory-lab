window.factoryMetrics = (() => {
  const USD_TO_CNY = 7.2
  const esc = s => String(s ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
  const fmtInt = n => Number(n || 0).toLocaleString('zh-CN')

  function hasMetrics(item) {
    if (!item || typeof item !== 'object') return false
    return Boolean(item.cost_usd != null || item.cost_source || item.cost_text || item.model_label || item.model_used || item.duration_text || item.duration_ms != null || Number(item.tokens) > 0)
  }

  function costTone(item) {
    const src = String(item?.cost_source || '')
    if (src === 'free') return 'is-free'
    if (src === 'estimated' || src === 'partial') return 'is-est'
    if (src === 'unknown') return 'is-unk'
    return 'is-paid'
  }

  function formatCny(usd) {
    if (typeof usd !== 'number' || !Number.isFinite(usd) || usd < 0) return ''
    const n = usd * USD_TO_CNY
    if (n > 0 && n < 0.001) return '< ¥0.01'
    return '¥' + (n + 1e-12).toFixed(n > 0 && n < 0.1 ? 3 : 2)
  }

  function costLabel(item) {
    const src = item?.cost_source, text = String(item?.cost_text || '').trim()
    if (src === 'unknown') return '未计价'
    if (src === 'free') return /^(待执行|进行中|免费)$/.test(text) ? text : '免费'
    const prefix = src === 'estimated' || /^估/.test(text) ? '估 ' : ''
    const suffix = src === 'partial' || text.endsWith('+') ? '+' : ''
    if (item?.cost_usd > 0 && formatCny(item.cost_usd)) return prefix + formatCny(item.cost_usd) + suffix
    return text && !text.includes('$') ? text : '未计价'
  }

  const modelLabel = item => item?.model_label || item?.model_used || '未知模型'
  const durationLabel = item => item?.duration_text || '未记录'

  function html(item, opts = {}) {
    if (!hasMetrics(item)) return ''
    const variant = opts.variant || 'inline'
    const cost = costLabel(item), model = modelLabel(item), dur = durationLabel(item), tone = costTone(item)
    return '<div class="fm-strip is-' + esc(variant) + '">' +
      '<em class="fm-chip is-cost ' + tone + '">花费 ' + esc(cost) + '</em>' +
      '<em class="fm-chip is-model">模型 ' + esc(model) + '</em>' +
      '<em class="fm-chip is-dur">耗时 ' + esc(dur) + '</em></div>'
  }

  function dom(item) {
    if (!hasMetrics(item)) return null
    const mk = (tag, cls, txt) => { const n = document.createElement(tag); if (cls) n.className = cls; if (txt != null) n.textContent = txt; return n }
    const wrap = mk('div', 'fm-hero')
    const p1 = mk('div', 'fm-pill'); p1.append(mk('small', '', '花费'), mk('b', '', costLabel(item)))
    const p2 = mk('div', 'fm-pill'); p2.append(mk('small', '', '模型'), mk('b', '', modelLabel(item)))
    const p3 = mk('div', 'fm-pill'); p3.append(mk('small', '', '耗时'), mk('b', '', durationLabel(item)))
    wrap.append(p1, p2, p3)
    const tokens = Number(item?.tokens || 0)
    if (tokens > 0) wrap.append(mk('div', 'fm-hero-sub', fmtInt(tokens) + ' token'))
    return wrap
  }

  return { USD_TO_CNY, hasMetrics, costTone, formatCny, costLabel, modelLabel, durationLabel, html, dom }
})()
