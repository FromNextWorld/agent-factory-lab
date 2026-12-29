// Clean text summary & deliverable reader using markdown.js (strictly text-node DOM).
const report = (() => {
  function cleanSummary(source) {
    return String(source ?? '')
      .replace(/`+([^`]+)`+/g, '$1')
      .replace(/\*\*|^#+\s+/gm, '')
      .replace(/\s+/g, ' ')
      .trim()
  }

  function brief(source, max = 0) {
    const s = cleanSummary(source)
    if (!max || s.length <= max) return s
    return s.slice(0, max - 1).trimEnd() + '…'
  }

  function view(doc, opts = {}) {
    const wrap = document.createElement('div')
    wrap.className = 'rp'
    if (doc?.body) {
      const mdBox = document.createElement('div')
      mdBox.className = 'md'
      if (typeof renderMarkdown === 'function') {
        mdBox.append(renderMarkdown(doc.body))
      } else {
        const p = document.createElement('pre')
        p.textContent = doc.body
        mdBox.append(p)
      }
      wrap.append(mdBox)
    }
    if (Array.isArray(doc?.pictures) && doc.pictures.length && typeof opts.picture === 'function') {
      const pics = document.createElement('div')
      pics.className = 'rp-pics'
      for (const pic of doc.pictures) {
        const img = document.createElement('img')
        img.src = opts.picture(pic.key)
        img.alt = pic.name || ''
        img.loading = 'lazy'
        pics.append(img)
      }
      wrap.append(pics)
    }
    if (Array.isArray(doc?.files) && doc.files.length) {
      const filesBox = document.createElement('div')
      filesBox.className = 'rp-files'
      for (const f of doc.files) {
        const d = document.createElement('details')
        d.className = 'rp-file-card'
        const s = document.createElement('summary')
        s.textContent = f.name || f.key
        const pre = document.createElement('pre')
        pre.textContent = f.content || ''
        d.append(s, pre)
        filesBox.append(d)
      }
      wrap.append(filesBox)
    }
    return wrap
  }

  return { cleanSummary, brief, view }
})()
