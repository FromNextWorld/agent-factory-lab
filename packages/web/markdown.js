// Untrusted Markdown renderer: parses into an allowlisted AST and inserts text nodes only.
const markdown = (() => {
  const tags = new Set(['h3', 'h4', 'h5', 'h6', 'p', 'ul', 'ol', 'li', 'blockquote', 'pre', 'code', 'strong', 'em', 'del', 'hr', 'div', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'a', 'file', 'image'])
  const node = (tag, kids = [], extra = {}) => ({ tag, kids, ...extra })
  const inlineRule = /(`+)([^`]|[^`][\s\S]*?[^`])\1(?!`)|(!?)\[((?:[^\[\]]|\[[^\[\]]*\])*)\]\(\s*<?([^\s()<>]*(?:\([^\s()]*\)[^\s()<>]*)*)>?(?:\s+"[^"]*")?\s*\)|\*\*(?=\S)([\s\S]*?\S)\*\*|~~(?=\S)([^~]+)~~|(?<![\w*])\*(?=[^\s*])([^*\n]*[^\s*])\*(?![\w*])|(https?:\/\/[^\s<>"'`，。；、（）《》「」）]+)/
  const web = href => {
    try {
      const u = new URL(href)
      return /^https?:$/.test(u.protocol) && !u.username && !u.password && !/^(localhost|127\.|\[)/.test(u.hostname) ? u.href : ''
    } catch { return '' }
  }
  function link(label, target) {
    if (/^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith('//')) {
      const href = web(target)
      return href ? node('a', label, { href }) : node('code', label)
    }
    if (!target || /^[#/\\]/.test(target)) return node('strong', label)
    try { return node('file', label, { path: decodeURI(target.replace(/[?#].*$/, '')) }) } catch { return node('strong', label) }
  }
  function inline(source) {
    const out = []
    let rest = source
    while (rest) {
      const m = inlineRule.exec(rest)
      if (!m) { out.push(rest); break }
      if (m.index) out.push(rest.slice(0, m.index))
      rest = rest.slice(m.index + m[0].length)
      if (m[1]) out.push(node('code', [m[2].trim() || m[2]]))
      else if (m[5] !== undefined) {
        const target = link(m[3] ? [m[4] || '图片'] : inline(m[4]), m[5])
        out.push(m[3] && target.tag === 'file' ? { ...target, tag: 'image' } : target)
      } else if (m[6]) out.push(node('strong', inline(m[6])))
      else if (m[7]) out.push(node('del', inline(m[7])))
      else if (m[8]) out.push(node('em', inline(m[8])))
      else { const href = web(m[9]); out.push(href ? node('a', [m[9]], { href }) : m[9]) }
    }
    return out
  }
  const fence = /^\s*(`{3,}|~{3,})(.*)$/, heading = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/, rule = /^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/
  const bullet = /^(\s*)([-*+]|\d{1,4}[.)])(\s+)(.*)$/, quote = /^\s{0,3}>\s?/
  const divider = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/
  const cells = l => {
    const out = [''], s = l.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '')
    let code = false
    for (let i = 0; i < s.length; i++) {
      if (s[i] === '\\' && s[i + 1] === '|') { out[out.length - 1] += '|'; i++ }
      else if (s[i] === '|' && !code) out.push('')
      else { if (s[i] === '`') code = !code; out[out.length - 1] += s[i] }
    }
    return out.map(c => c.trim())
  }
  const indent = l => l.length - l.trimStart().length
  function blocks(lines, depth = 0) {
    const out = []
    if (depth > 12) return [node('pre', [lines.join('\n')])]
    const isTable = i => lines[i].includes('|') && i + 1 < lines.length && lines[i + 1].includes('-') && lines[i + 1].includes('|') && divider.test(lines[i + 1])
    for (let i = 0; i < lines.length;) {
      const l = lines[i]
      if (!l.trim()) { i++; continue }
      let m = fence.exec(l)
      if (m) {
        const code = [], pad = indent(l), end = new RegExp('^\\s*' + m[1][0] + '{' + m[1].length + ',}\\s*$')
        for (i++; i < lines.length && !end.test(lines[i]); i++) code.push(lines[i].slice(Math.min(pad, indent(lines[i]))))
        i++
        out.push(node('pre', [code.join('\n')]))
        continue
      }
      if ((m = heading.exec(l))) { out.push(node('h' + Math.min(6, m[1].length + 2), inline(m[2]))); i++; continue }
      if (rule.test(l)) { out.push(node('hr')); i++; continue }
      if (quote.test(l)) {
        const inner = []
        for (; i < lines.length && lines[i].trim() && (quote.test(lines[i]) || (!bullet.test(lines[i]) && !heading.test(lines[i]) && !fence.test(lines[i]))); i++) inner.push(lines[i].replace(quote, ''))
        out.push(node('blockquote', blocks(inner, depth + 1)))
        continue
      }
      if (isTable(i)) {
        const row = (line, tag) => node('tr', cells(line).map(c => node(tag, inline(c)))), head = row(l, 'th'), body = []
        for (i += 2; i < lines.length && lines[i].trim() && lines[i].includes('|'); i++) body.push(row(lines[i], 'td'))
        out.push(node('div', [node('table', [node('thead', [head]), node('tbody', body)])], { scroll: true }))
        continue
      }
      if ((m = bullet.exec(l))) {
        const base = indent(l), ordered = /\d/.test(m[2]), items = [], start = parseInt(m[2])
        while (i < lines.length && (m = bullet.exec(lines[i])) && indent(lines[i]) < base + 2 && /\d/.test(m[2]) === ordered && !rule.test(lines[i])) {
          const inner = [m[4]], at = indent(lines[i])
          for (i++; i < lines.length; i++) {
            const next = lines[i]
            if (!next.trim()) {
              const after = lines.slice(i + 1).find(x => x.trim())
              if (after === undefined || indent(after) <= at) break
              inner.push(''); continue
            }
            if (indent(next) <= at && (bullet.test(next) || heading.test(next) || fence.test(next) || quote.test(next) || rule.test(next))) break
            inner.push(next.slice(Math.min(indent(next), at + m[2].length + Math.min(m[3].length, 4))))
          }
          while (i < lines.length && !lines[i].trim() && lines.slice(i + 1).find(x => x.trim())?.match(bullet)) i++
          const kids = blocks(inner, depth + 1)
          items.push(node('li', kids[0]?.tag === 'p' ? [...kids[0].kids, ...kids.slice(1)] : kids))
        }
        out.push(node(ordered ? 'ol' : 'ul', items, ordered && start !== 1 ? { start } : {}))
        continue
      }
      const para = []
      for (; i < lines.length && lines[i].trim() && !(para.length && (fence.test(lines[i]) || heading.test(lines[i]) || quote.test(lines[i]) || bullet.test(lines[i]) || rule.test(lines[i]) || isTable(i))); i++) para.push(lines[i].trim())
      out.push(node('p', inline(para.join('\n'))))
    }
    return out
  }
  const parse = source => blocks(String(source).replace(/\r\n?/g, '\n').replaceAll('\t', '    ').split('\n'))
  function build(tree, hooks = {}) {
    const make = n => {
      if (typeof n === 'string') return document.createTextNode(n)
      if (!tags.has(n.tag)) return document.createTextNode('')
      let el
      if (n.tag === 'file' || n.tag === 'image') {
        el = hooks.file?.(n.path, n.tag === 'image') || document.createElement('code')
        if (n.tag === 'image' && el.tagName === 'IMG') { el.alt = n.kids.join(''); return el }
      } else el = document.createElement(n.tag)
      if (n.tag === 'a') { el.href = n.href; el.target = '_blank'; el.rel = 'noopener noreferrer' }
      if (n.scroll) el.className = 'md-table'
      if (n.start) el.start = n.start
      el.append(...n.kids.map(make))
      return el
    }
    const box = document.createElement('div')
    box.className = 'md'
    box.append(...tree.map(make))
    return box
  }
  return { parse, render: (source, hooks = {}) => build(parse(source), hooks), build, tags }
})()
