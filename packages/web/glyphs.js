const glyphPaths = {
  factory: 'M3 20V10l6 3V10l6 3V6h6v14H3zm4-3h2v-2H7v2zm4 0h2v-2h-2v2zm4 0h2v-2h-2v2z',
  send: 'M4 12l16-8-6 16-3-7z',
  spark: 'M12 3l2 6 6 3-6 3-2 6-2-6-6-3 6-3z',
  clock: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 8v4l3 2',
  chart: 'M4 20V4M4 20h16M8 16v-4M12 16V8M16 16v-6',
  book: 'M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3zM5 17a3 3 0 0 1 3-3h11M9 8h6',
  box: 'M3 8l9-5 9 5v8l-9 5-9-5zM3 8l9 5 9-5M12 13v8',
  film: 'M4 5h16v14H4zM8 5v14M16 5v14M4 9h4M4 15h4M16 9h4M16 15h4',
  bell: 'M18 15H6l1.5-2.5V9a4.5 4.5 0 0 1 9 0v3.5L18 15zM10 18a2 2 0 0 0 4 0',
  check: 'M5 12.5l4.5 4.5L19 7',
  play: 'M8 5l11 7-11 7z',
  tool: 'M14 6a4 4 0 0 1 5-2l-2.5 2.5 1 2 2 1L22 7a4 4 0 0 1-6 5l-8 8-3-3 8-8a4 4 0 0 1 1-3z',
  plan: 'M4 4h16v16H4zM4 9h16M9 9v11',
  doc: 'M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h6',
  news: 'M4 5h13v14H6a2 2 0 0 1-2-2V5zm13 4h3v8a2 2 0 0 1-2 2h-1M8 9h5M8 13h5',
  image: 'M4 5h16v14H4zM8.5 10.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM4 16l4-4 3 3 4-4 5 5'
}
const glyph = name => '<svg class="gl" viewBox="0 0 24 24" aria-hidden="true"><path d="' + (glyphPaths[name] || glyphPaths.doc) + '"/></svg>'
const tile = (name, tone = 0) => '<span class="gl-tile c' + (tone % 6) + '">' + glyph(name) + '</span>'
for (const el of document.querySelectorAll('[data-glyph]')) el.insertAdjacentHTML('afterbegin', glyph(el.dataset.glyph))
