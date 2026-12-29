// Isometric 3D factory workshop floor renderer.
const factoryScene = (() => {
  const C = 0.866, CELL = 1.6, EDGE = 0.3, THICK = 0.3
  const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches
  const n = v => Math.round(v * 10) / 10
  const textWidth = (s, size) => [...s].reduce((w, c) => w + (c.charCodeAt(0) > 255 ? 1 : 0.58), 0) * size

  function pen(k) {
    const xy = (x, y, z = 0) => [(x - y) * C * k, (x + y) * 0.5 * k - z * k]
    const p = (x, y, z) => xy(x, y, z).map(n).join(',')
    const face = (cls, ...points) => '<polygon class="' + cls + '" points="' + points.join(' ') + '"/>'
    const flat = (cls, x, y, w, d, z = 0) => face(cls, p(x, y, z), p(x + w, y, z), p(x + w, y + d, z), p(x, y + d, z))
    const wallL = (cls, y, x0, x1, z0, z1) => face(cls, p(x0, y, z0), p(x1, y, z0), p(x1, y, z1), p(x0, y, z1))
    const wallR = (cls, x, y0, y1, z0, z1) => face(cls, p(x, y0, z0), p(x, y1, z0), p(x, y1, z1), p(x, y0, z1))
    const box = (cls, x, y, z, w, d, h) => '<g class="' + cls + '">' + wallL('l', y + d, x, x + w, z, z + h) + wallR('r', x + w, y, y + d, z, z + h) + flat('t', x, y, w, d, z + h) + '</g>'
    const disc = (cls, x, y, z, r) => {
      const [cx, cy] = xy(x, y, z)
      return '<ellipse class="' + cls + '" cx="' + n(cx) + '" cy="' + n(cy) + '" rx="' + n(r * 1.2247 * k) + '" ry="' + n(r * 0.7071 * k) + '"/>'
    }
    const tank = (cls, x, y, z, r, h) => {
      const [cx, cy] = xy(x, y, z), rx = r * 1.2247 * k, ry = r * 0.7071 * k, H = h * k
      return '<g class="' + cls + '"><path class="l" d="M' + n(cx - rx) + ' ' + n(cy) + 'v' + n(-H) + 'h' + n(2 * rx) + 'v' + n(H) + 'a' + n(rx) + ' ' + n(ry) + ' 0 0 1 ' + n(-2 * rx) + ' 0z"/>' +
        '<path class="r" d="M' + n(cx + rx * 0.25) + ' ' + n(cy + ry * 0.97) + 'v' + n(-H) + 'h' + n(rx * 0.75) + 'v' + n(H - ry * 0.97) + 'a' + n(rx) + ' ' + n(ry) + ' 0 0 1 ' + n(-rx * 0.75) + ' ' + n(ry * 0.97) + 'z"/>' + disc('t', x, y, z + h, r) + '</g>'
    }
    return { k, xy, p, face, flat, wallL, wallR, box, disc, tank }
  }

  const disc = (d, x, y, r) => d.disc('sc-shade', x, y, 0, r)
  function tree(d, x, y, s = 1) {
    const [cx, cy] = d.xy(x, y), k = d.k * s
    return disc(d, x, y, 0.13 * s) + '<g class="sc-tree"><rect class="trunk" x="' + n(cx - 0.02 * k) + '" y="' + n(cy - 0.2 * k) + '" width="' + n(0.04 * k) + '" height="' + n(0.2 * k) + '"/>' +
      '<ellipse class="a" cx="' + n(cx) + '" cy="' + n(cy - 0.32 * k) + '" rx="' + n(0.15 * k) + '" ry="' + n(0.18 * k) + '"/><ellipse class="b" cx="' + n(cx - 0.035 * k) + '" cy="' + n(cy - 0.37 * k) + '" rx="' + n(0.1 * k) + '" ry="' + n(0.12 * k) + '"/></g>'
  }
  function robot(d, x, y, mood) {
    const [cx, cy] = d.xy(x, y), u = d.k * 0.01
    const r = (cls, x0, y0, w, h, rx) => '<rect class="' + cls + '" x="' + n(cx + x0 * u) + '" y="' + n(cy + y0 * u) + '" width="' + n(w * u) + '" height="' + n(h * u) + '" rx="' + n(rx * u) + '"/>'
    const eye = x0 => mood === 'sleep' ? r('eye', x0 - 1, -23, 5, 1.4, 0.7) : r('eye', x0, -25.5, 3.2, 4.6, 1.6)
    const bubble = mood === 'sleep' ? 'z' : mood === 'bad' ? '?' : ''
    return disc(d, x, y, 0.09) + '<g class="sc-robot is-' + mood + '">' + r('leg', -6, -5, 4, 6, 1.5) + r('leg', 2, -5, 4, 6, 1.5) + r('body', -8, -17, 16, 13, 4) + r('arm', -11.5, -15, 4, 9, 2) + r('arm', 7.5, -15, 4, 9, 2) +
      r('body', -9.5, -31, 19, 14, 5.5) + r('visor', -7, -28, 14, 8, 3.6) + eye(-4.4) + eye(1.4) + r('leg', -0.8, -36, 1.6, 5, 0.8) +
      '<circle class="tip" cx="' + n(cx) + '" cy="' + n(cy - 37 * u) + '" r="' + n(2.2 * u) + '"/>' +
      (bubble ? '<text class="think" x="' + n(cx + 12 * u) + '" y="' + n(cy - 33 * u) + '" font-size="' + n(Math.max(9, 15 * u)) + '">' + bubble + '</text>' : '') + '</g>'
  }
  function carton(d, x, y, z, s = 0.17) {
    return d.box('sc-carton', x, y, z, s, s, s * 0.85) + d.flat('tape', x + s * 0.4, y, s * 0.2, s, z + s * 0.85)
  }
  function teeth(d, x, y, w, depth, z, count, rise) {
    const step = w / count
    let out = ''
    for (let i = 0; i < count; i++) {
      const a = x + i * step, b = a + step
      out += d.face('roof', d.p(a, y, z), d.p(b, y, z + rise), d.p(b, y + depth, z + rise), d.p(a, y + depth, z)) +
        d.face('l', d.p(a, y + depth, z), d.p(b, y + depth, z), d.p(b, y + depth, z + rise)) +
        d.face('glass', d.p(b, y, z), d.p(b, y + depth, z), d.p(b, y + depth, z + rise), d.p(b, y, z + rise))
    }
    return out
  }
  function smoke(d, x, y, z) {
    const [cx, cy] = d.xy(x, y, z)
    return '<g class="sc-smoke">' + [0, 1, 2].map(i => '<circle class="s' + i + '" cx="' + n(cx) + '" cy="' + n(cy) + '" r="' + n(0.075 * d.k) + '"/>').join('') + '</g>'
  }
  function beacon(d, x, y, z, state) {
    const [cx, cy] = d.xy(x, y, z), k = d.k
    return '<g class="sc-beacon is-' + state + '"><rect class="pole" x="' + n(cx - 0.012 * k) + '" y="' + n(cy - 0.17 * k) + '" width="' + n(0.024 * k) + '" height="' + n(0.17 * k) + '"/>' +
      '<circle class="halo" cx="' + n(cx) + '" cy="' + n(cy - 0.21 * k) + '" r="' + n(0.15 * k) + '"/><circle class="bulb" cx="' + n(cx) + '" cy="' + n(cy - 0.21 * k) + '" r="' + n(0.058 * k) + '"/></g>'
  }
  function plan(d, x, y, small) {
    const w = small ? 0.62 : 1, h = small ? 0.34 : 0.52, depth = small ? 0.52 : 0.78
    return '<g class="sc-ghost">' + d.flat('base', x - 0.04, y - 0.04, w + 0.08, depth + 0.08) + d.wallL('w', y + depth, x, x + w, 0, h) + d.wallR('w', x + w, y, y + depth, 0, h) + d.flat('w', x, y, w, depth, h) +
      d.wallL('w', y + depth, x + w * 0.62, x + w * 0.88, 0, h * 0.62) + '</g>'
  }
  function workshop(d, x, y, job, moving) {
    const mood = job.state === 'running' ? 'busy' : ['failed', 'missed', 'stuck'].includes(job.state) ? 'bad' : job.asleep ? 'sleep' : 'idle'
    const color = ' c' + job.color, front = y + 0.78
    let out = d.face('sc-shade', d.p(x + 1, y), d.p(x + 1.42, y + 0.16), d.p(x + 1.42, y + 0.9), d.p(x + 1, front))
    if (job.has.script) out += disc(d, x + 1.24, y + 0.1, 0.17) + d.tank('sc-metal', x + 1.22, y + 0.08, 0, 0.13, 0.5)
    out += d.box('sc-plinth', x - 0.03, y - 0.03, 0, 1.06, 0.84, 0.05) + d.box('sc-hall' + color, x, y, 0.05, 1, 0.78, 0.6)
    for (let i = 0; i < 3; i++) out += d.wallL('sc-win', front, x + 0.09 + i * 0.16, x + 0.21 + i * 0.16, 0.3, 0.51)
    out += d.wallL('sc-gate', front, x + 0.62, x + 0.9, 0.05, 0.46) + d.wallL('sc-gate-in', front, x + 0.65, x + 0.87, 0.05, job.state === 'running' ? 0.42 : 0.14)
    for (let i = 0; i < 3; i++) out += d.wallR('sc-win', x + 1, y + 0.09 + i * 0.23, y + 0.25 + i * 0.23, 0.38, 0.54)
    out += d.wallL('sc-band', front, x, x + 1, 0.585, 0.65) + d.wallR('sc-band', x + 1, y, front, 0.585, 0.65)
    if (job.has.model) {
      out += d.box('sc-chimney', x + 0.1, y + 0.1, 0.62, 0.13, 0.13, 0.66)
      if (job.state === 'running') out += smoke(d, x + 0.165, y + 0.165, 1.32)
    }
    out += '<g class="sc-hall' + color + '">' + teeth(d, x, y, 1, 0.78, 0.65, 3, 0.23) + '</g>'
    out += beacon(d, x + 0.96, y + 0.72, 0.72, job.state)
    if (job.has.web) {
      out += d.box('sc-hall' + color, x + 1, y + 0.34, 0, 0.3, 0.4, 0.26) + d.wallR('sc-win', x + 1.3, y + 0.42, y + 0.66, 0.09, 0.19)
      const [cx, cy] = d.xy(x + 1.15, y + 0.54, 0.26), k = d.k
      out += '<g class="sc-dish"><path class="leg" d="M' + n(cx) + ' ' + n(cy) + 'v' + n(-0.1 * k) + '"/><ellipse class="bowl" cx="' + n(cx) + '" cy="' + n(cy - 0.17 * k) + '" rx="' + n(0.125 * k) + '" ry="' + n(0.09 * k) + '" transform="rotate(-32 ' + n(cx) + ' ' + n(cy - 0.17 * k) + ')"/>' +
        '<circle class="tip" cx="' + n(cx + 0.075 * k) + '" cy="' + n(cy - 0.245 * k) + '" r="' + n(0.022 * k) + '"/></g>'
    }
    out += d.box('sc-belt', x + 0.65, front, 0, 0.22, 0.4, 0.07)
    for (let i = 1; i < 5; i++) out += d.flat('sc-roll', x + 0.67, front + i * 0.08, 0.18, 0.018, 0.07)
    if (job.state === 'running' && moving) {
      const [ax, ay] = d.xy(0, 0), [bx, by] = d.xy(0, 0.36)
      out += '<g>' + carton(d, x + 0.69, front - 0.02, 0.07, 0.14) + '<animateTransform attributeName="transform" type="translate" from="' + n(ax) + ' ' + n(ay) + '" to="' + n(bx) + ' ' + n(by) + '" dur="2.6s" repeatCount="indefinite"/></g>'
    }
    out += robot(d, x + 0.3, front + 0.26, mood)
    if (job.made) {
      out += d.box('sc-pallet', x + 0.56, front + 0.4, 0, 0.42, 0.26, 0.035)
      out += carton(d, x + 0.77, front + 0.42, 0.035)
      if (job.made > 1) out += carton(d, x + 0.58, front + 0.44, 0.035)
      if (job.made > 2) out += carton(d, x + 0.67, front + 0.43, 0.18)
    }
    return out
  }
  function shed(d, x, y, job) {
    const a = x + 0.2, b = y + 0.2
    return d.face('sc-shade', d.p(a + 0.62, b), d.p(a + 0.86, b + 0.1), d.p(a + 0.86, b + 0.6), d.p(a + 0.62, b + 0.52)) + d.box('sc-plinth', a - 0.03, b - 0.03, 0, 0.68, 0.58, 0.04) +
      d.box('sc-hall c' + job.color, a, b, 0.04, 0.62, 0.52, 0.3) + d.wallL('sc-gate', b + 0.52, a + 0.34, a + 0.54, 0.04, 0.25) + d.wallL('sc-win', b + 0.52, a + 0.08, a + 0.26, 0.14, 0.25) + d.wallR('sc-win', a + 0.62, b + 0.12, b + 0.4, 0.14, 0.25) +
      d.box('sc-cap', a - 0.05, b - 0.05, 0.34, 0.72, 0.62, 0.05) + d.tank('sc-metal', a + 0.18, b + 0.2, 0.39, 0.08, 0.1) + beacon(d, a + 0.55, b + 0.44, 0.39, job.state)
  }
  function sign(d, x, y, job, size, wide) {
    const planned = job.look === 'plan', low = job.look !== 'hall'
    const [cx, cy] = d.xy(x + 0.5, y + 0.4, low ? 0.5 : 1.08)
    const small = planned ? size - 1 : size, sub = wide || ['failed', 'missed', 'stuck', 'running'].includes(job.state) ? job.sub : ''
    const w = Math.max(textWidth(job.short, small) + (planned ? 0 : small * 0.95), textWidth(sub, small - 2)) + small * 1.3
    const h = (sub ? small * 2.45 : small * 1.65) + 2
    const top = cy - h - 6, left = cx - w / 2, name = planned ? cx : cx + small * 0.42
    return '<g class="sc-sign is-' + job.state + (planned ? ' is-plan' : '') + '"><path class="stem" d="M' + n(cx - 5) + ' ' + n(top + h - 1) + 'h10l-5 7z"/><rect x="' + n(left) + '" y="' + n(top) + '" width="' + n(w) + '" height="' + n(h) + '" rx="' + n(Math.min(9, h / 2)) + '"/>' +
      (planned ? '' : '<circle class="dot" cx="' + n(cx - textWidth(job.short, small) / 2 - small * 0.22) + '" cy="' + n(top + small * 0.95) + '" r="' + n(small * 0.29) + '"/>') +
      '<text class="name" x="' + n(name) + '" y="' + n(top + small * 1.3) + '" font-size="' + small + '">' + escape(job.short) + '</text>' +
      (sub ? '<text class="sub" x="' + n(cx) + '" y="' + n(top + small * 2.2) + '" font-size="' + (small - 2) + '">' + escape(sub) + '</text>' : '') + '</g>'
  }
  const grid = count => { const cols = Math.max(1, Math.ceil(Math.sqrt(count))); return [cols, Math.max(1, Math.ceil(count / cols))] }
  function site(d, s, selected, wide, size) {
    const [cols, rows] = grid(s.jobs.length), W = cols * CELL + EDGE, D = rows * CELL + EDGE, moving = !still()
    const spots = []
    for (let a = 0; a < cols; a++) for (let b = 0; b < rows; b++) spots.push([a, b])
    spots.sort((a, b) => (b[0] + b[1]) - (a[0] + a[1]) || Math.abs(a[0] - a[1]) - Math.abs(b[0] - b[1]))
    const placed = s.jobs.map((job, i) => ({ job, at: spots[i] })).sort((a, b) => (a.at[0] + a.at[1]) - (b.at[0] + b.at[1]) || a.at[0] - b.at[0])
    let out = '<g class="sc-ground">' + d.box('sc-slab', -EDGE, -EDGE, -THICK, W, D, THICK)
    for (let b = 1; b < rows; b++) out += d.flat('road', -EDGE, b * CELL - 0.23, W, 0.15) + '<path class="lane" d="M' + d.p(-EDGE + 0.1, b * CELL - 0.155) + 'L' + d.p(W - EDGE - 0.1, b * CELL - 0.155) + '"/>'
    const [tx, ty] = d.xy(-EDGE + 0.14, D - EDGE, -THICK * 0.74)
    out += '<text class="site" transform="matrix(' + C + ' .5 0 1 ' + n(tx) + ' ' + n(ty) + ')" font-size="' + n(0.2 * d.k) + '">' + escape(s.name) + '</text></g>'
    out += tree(d, -0.16, -0.16) + tree(d, -0.17, D - EDGE * 2 + 0.1, 0.9) + tree(d, W - EDGE * 2 + 0.08, -0.14, 1.1)
    for (const { job, at } of placed) {
      const x = at[0] * CELL, y = at[1] * CELL
      out += '<g class="sc-job look-' + job.look + ' is-' + job.state + (job.key === selected ? ' is-on' : '') + '" data-job="' + escape(job.key) + '" role="button" tabindex="0" aria-pressed="' + (job.key === selected) + '" aria-label="' + escape(job.name + '，' + job.said) + '">' +
        d.flat('sc-pad', x - 0.09, y - 0.07, 1.46, 1.42) + (job.look === 'plan' ? plan(d, job.has.model ? x : x + 0.2, job.has.model ? y : y + 0.2, !job.has.model) : job.has.model ? workshop(d, x, y, job, moving) : shed(d, x, y, job)) + '</g>'
    }
    out += placed.map(({ job, at }) => '<g class="sc-tag" data-job="' + escape(job.key) + '">' + sign(d, at[0] * CELL, at[1] * CELL, job, size, wide) + '</g>').join('')
    return out
  }
  function reach(s) {
    const [cols, rows] = grid(s.jobs.length), W = cols * CELL, D = rows * CELL
    return { left: (D + EDGE) * C, right: (W + EDGE) * C, top: EDGE, bottom: (W + D) * 0.5 + THICK }
  }
  function draw(sites, width, selected) {
    const wide = width >= 760, r = sites.map(reach), head = wide ? 1.35 : 1.3
    let ks, at, height
    if (wide && sites.length > 1) {
      const overlap = 0.5, total = r.reduce((w, a) => w + a.left + a.right, 0) - overlap * (sites.length - 1)
      const k = Math.min(96, (width - 28) / total)
      ks = r.map(() => k)
      height = Math.max(...r.map(a => a.bottom)) * k + head * k + 26
      let x = (width - total * k) / 2
      at = r.map(a => { const o = [x + a.left * k, height - 14 - a.bottom * k]; x += (a.left + a.right - overlap) * k; return o })
    } else {
      ks = r.map(a => Math.min(96, (width - 12) / (a.left + a.right)))
      let y = 0
      at = r.map((a, i) => { const k = ks[i]; y += (i ? 0.55 : head) * k + 16; const o = [width / 2 + (a.left - a.right) * k / 2, y]; y += a.bottom * k; return o })
      height = y + 14
    }
    const size = wide ? 13 : width >= 350 ? 11.5 : 9.5
    return '<svg class="sc" width="' + width + '" height="' + Math.ceil(height) + '" viewBox="0 0 ' + width + ' ' + Math.ceil(height) + '" role="group" aria-label="厂区，点一栋厂房看它的产线">' +
      sites.map((s, i) => '<g transform="translate(' + n(at[i][0]) + ' ' + n(at[i][1]) + ')">' + site(pen(ks[i]), s, selected, wide, size) + '</g>').join('') + '</svg>'
  }
  return { draw }
})()
