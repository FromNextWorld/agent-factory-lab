import { createHash } from 'node:crypto'

export const stages = [
  ['曝光', 'impressions', 'views'],
  ['封面与开场', 'ctr', 'retention_2s', 'retention_5s'],
  ['中段与完播', 'completion_rate', 'avg_watch_sec'],
  ['互动与转粉', 'likes', 'comments', 'favorites', 'shares', 'net_followers']
]

export const labels = {
  impressions: '曝光',
  views: '播放',
  ctr: '封面点击率',
  retention_2s: '2 秒留存',
  retention_5s: '5 秒留存',
  completion_rate: '完播率',
  avg_watch_sec: '平均观看秒数',
  likes: '点赞',
  comments: '评论',
  favorites: '收藏',
  shares: '分享',
  coins: '投币',
  danmaku: '弹幕',
  net_followers: '净增粉',
  daily_active: '日活',
  new_users: '新注册',
  sessions: '互动会话',
  cli_pct: '命令行占比',
  web_pct: '网页占比'
}

export const pct = ['ctr', 'retention_2s', 'retention_5s', 'completion_rate', 'cli_pct', 'web_pct']
export const fields = stages.flatMap(([, ...keys]) => keys)
const SITE_KEYS = ['daily_active', 'new_users', 'sessions', 'cli_pct', 'web_pct']
const EXTRA_WORK_KEYS = ['coins', 'danmaku']

export function normalize(raw, site = false) {
  const out = {}
  if (!raw || typeof raw !== 'object') return out
  for (const key of site ? SITE_KEYS : [...fields, ...EXTRA_WORK_KEYS]) {
    const v = raw[key]
    const rate = pct.includes(key)
    if (v == null || typeof v === 'boolean') continue
    let n = v
    if (typeof v === 'string') {
      const str = v.trim().replaceAll('％', '%')
      if (rate ? !/^\d+(\.\d+)?%$/.test(str) : !/^[-+]?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(str)) continue
      n = Number(str.replaceAll(',', '').replace('%', ''))
    }
    if (
      !Number.isFinite(n) ||
      Math.abs(n) > Number.MAX_SAFE_INTEGER ||
      (n < 0 && key !== 'net_followers') ||
      (rate && n > 100) ||
      (!rate && key !== 'avg_watch_sec' && !Number.isInteger(n))
    ) continue
    out[key] = n
  }
  return out
}

export const digest = s => createHash('sha256').update(JSON.stringify(s)).digest('hex')

export function compare(values, peers) {
  const result = {}
  for (const [key, value] of Object.entries(values)) {
    const sample = peers.map(p => p[key]).filter(Number.isFinite).slice(0, 10).sort((a, b) => a - b)
    const n = sample.length
    const i = Math.floor(n / 2)
    const median = n < 3 ? null : n % 2 ? sample[i] : (sample[i - 1] + sample[i]) / 2
    result[key] = {
      value,
      n,
      median,
      delta: median == null ? null : Number((value - median).toFixed(4)),
      relative_pct: median > 0 ? Number((((value - median) * 100) / median).toFixed(2)) : null
    }
  }
  return result
}

export function evidence(stats) {
  const lines = []
  for (const [stage, ...keys] of [
    ['封面', 'ctr', 'impressions'],
    ['开场', 'retention_2s', 'retention_5s', 'views'],
    ['中段', 'completion_rate', 'avg_watch_sec'],
    ['转粉', 'net_followers', 'likes', 'comments', 'favorites', 'shares']
  ]) {
    const found = keys.filter(k => stats[k])
    const detail = found.map(k => {
      const s = stats[k]
      const unit = pct.includes(k) ? '%' : ''
      return labels[k] + s.value + unit + (s.median == null ? '' : '（中位数 ' + s.median + unit + '，差 ' + s.delta + (unit ? ' 个百分点' : '') + '）')
    })
    lines.push(stage + ' · ' + (detail.join('、') || '缺少数据') + (found.length && !stats[keys[0]] ? '，缺少' + labels[keys[0]] : ''))
  }
  return lines
}

export function optionsFor(stats) {
  const choices = {
    ctr: '下一条仅调整封面标题',
    retention_2s: '下一条仅调整开场第一句',
    retention_5s: '下一条仅调整前五秒镜头顺序',
    completion_rate: '下一条仅调整中段时长',
    avg_watch_sec: '下一条仅调整中段节奏',
    net_followers: '下一条仅调整结尾关注提示'
  }
  const options = Object.keys(choices).filter(k => stats[k]?.n >= 3).map(k => choices[k])
  if (options.length) return options
  if (Object.values(stats).some(s => s.n >= 3)) {
    return ['缺少封面点击率、留存、完播和转粉的同口径样本，暂不建议调整。', '互动数据仅供参考，样本不足以判断封面、开场、中段与转粉表现。']
  }
  return ['样本不足，暂仅展示实测值。缺少同窗口可比数据。', '样本不足，暂仅展示实测值。无法判断各阶段的相对表现。']
}
