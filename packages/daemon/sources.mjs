import { existsSync, lstatSync, readFileSync } from 'node:fs'
import { safe } from './files.mjs'
import { labels, normalize } from './metrics.mjs'

export const platforms = {
  douyin: ['抖音', 'creator.douyin.com', '/creator-micro/content/manage', 'www.douyin.com'],
  bilibili: ['哔哩哔哩', 'member.bilibili.com', '/platform/upload-manager/article', 'www.bilibili.com'],
  xiaohongshu: ['小红书', 'creator.xiaohongshu.com', '/new/note-manager', 'www.xiaohongshu.com'],
  channels: ['微信视频号', 'channels.weixin.qq.com', '/platform/post/list', 'channels.weixin.qq.com'],
  site: ['自建站点']
}

export const tips = {
  ready: '已同步',
  logged_in: '已连接只读数据源',
  needs_login: '未配置平台登录态，支持通过截图或 JSON 导入',
  challenge_paused: '平台要求验证，已暂停自动采集',
  unconfigured: '未配置只读来源（支持 JSON / 截图录入）',
  error: '未取得可核验数据，保留上次结果'
}

const aliases = {
  播放量: 'views', 观看量: 'views', 阅读量: 'views', 浏览量: 'views',
  展现量: 'impressions', 曝光量: 'impressions',
  '2秒留存率': 'retention_2s', '5秒留存率': 'retention_5s',
  平均播放时长: 'avg_watch_sec', 平均观看时长: 'avg_watch_sec',
  封面点击率: 'ctr', 点赞数: 'likes', 评论数: 'comments', 收藏数: 'favorites',
  分享数: 'shares', 转发: 'shares',
  净增粉丝: 'net_followers', 涨粉: 'net_followers', 净涨粉: 'net_followers',
  作品涨粉: 'net_followers', 新增粉丝: 'net_followers', 新增关注: 'net_followers'
}
for (const [key, title] of Object.entries(labels)) aliases[title.replaceAll(' ', '')] = key

export function parseStudioFollowers(text) {
  const src = String(text || '').replace(/[\u00a0\u200b]/g, ' ')
  const re = /(净增|新增|昨日|今日|本周|本月|涨幅|涨|掉|作品)?\s*(?:粉丝总数|总粉丝数?|粉丝数)(?:[\s:：|]|\n){0,8}/g
  for (const m of src.matchAll(re)) {
    if (m[1]) continue
    const start = m.index + m[0].length
    const tail = src.slice(start, start + 24).split('\n')[0].trim()
    if (/^[+\-−]/.test(tail)) continue
    const nm = /^(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s*(万|w|W)?(?:\s*(?:人|粉|个))?(?=$|[\s|,，。;；/（(])/.exec(tail)
    if (!nm) continue
    const base = Number(nm[1].replaceAll(',', ''))
    if (!Number.isFinite(base) || base < 0) continue
    if (!nm[2] && !Number.isInteger(base)) continue
    const val = nm[2] ? Math.round(base * 10000) : base
    if (Number.isSafeInteger(val) && val >= 0) return val
  }
  return null
}

export function parseRows(platform, rows) {
  const works = []
  for (const row of rows) {
    const record = {}
    const raw = {}
    for (const [head, value] of row.cells || []) {
      const name = String(head || '').replace(/\s/g, '')
      if (Object.hasOwn(aliases, name)) {
        const target = aliases[name]
        raw[target] = name.includes('时长')
          ? String(value).replace(/秒$/, '')
          : target === 'net_followers'
            ? String(value).trim().replace(/[人粉]$/, '')
            : value
      }
      record[name] = value
    }
    const date = record['发布时间'] || record['投稿时间']
    if (!/^\d{4}[-/]\d{2}[-/]\d{2} \d\d:\d\d(:\d\d)?$/.test(date || '')) continue
    const published = Date.parse(date.replaceAll('/', '-').replace(' ', 'T') + '+08:00')
    let link = ''
    let id = record['作品ID'] || record['视频ID'] || record['笔记ID']
    try {
      const u = new URL(row.url)
      const m = /^\/(?:video|opus|explore|discovery\/item|platform\/post\/detail)\/([a-zA-Z0-9_-]{5,64})\/?$/.exec(u.pathname)
      if (u.protocol === 'https:' && [platforms[platform][1], platforms[platform][3]].includes(u.host) && m) {
        link = u.origin + u.pathname
        id = m[1]
      }
    } catch {}
    const title = record['作品标题'] || record['标题'] || row.title
    if (!id || !title) continue
    const window = ({ 发布后24小时: '24h', 发布后48小时: '48h', 发布后7天: '7d' })[record['统计窗口']] || 'latest'
    works.push({ id, title, link, published, window, format: record['类型'] === '图文' ? '图文' : '视频', metrics: normalize(raw) })
  }
  return works
}

export async function siteData(root, env = process.env) {
  const file = env.FACTORY_SITE_FILE
  const endpoint = env.FACTORY_SITE_HTTP
  let data
  if (file) {
    if (!/^[a-zA-Z0-9_-]+\.json$/.test(file)) throw Error('站点统计文件名无效')
    let p = safe(root, 'data/analytics-input/' + file)
    if (!existsSync(p) && file === 'site-stats.json') p = safe(root, 'data/site-stats.json')
    if (!existsSync(p) || !lstatSync(p).isFile() || lstatSync(p).size > 32768) throw Error('站点统计文件不可读')
    data = JSON.parse(readFileSync(p, 'utf8').replace(/^\uFEFF/, ''))
  } else if (endpoint) {
    if (!/^http:\/\/127\.0\.0\.1:[1-9]\d{3,4}\/(?:analytics|site)\/(?:daily|stats)$/.test(endpoint)) {
      throw Error('仅允许回环只读统计端点')
    }
    const res = await fetch(endpoint, { method: 'GET', redirect: 'error', signal: AbortSignal.timeout(4000) })
    if (!res.ok) throw Error('站点统计端点异常')
    let bytes = 0
    const parts = []
    for await (const p of res.body) {
      bytes += p.length
      if (bytes > 32768) throw Error('响应体过大')
      parts.push(p)
    }
    data = JSON.parse(Buffer.concat(parts).toString('utf8').replace(/^\uFEFF/, ''))
  } else {
    const candidates = [safe(root, 'data/site-stats.json'), safe(root, 'data/analytics-input/site-stats.json')]
    const hit = candidates.find(p => existsSync(p) && lstatSync(p).isFile() && lstatSync(p).size <= 32768)
    if (!hit) return { status: 'unconfigured' }
    data = JSON.parse(readFileSync(hit, 'utf8').replace(/^\uFEFF/, ''))
  }
  const works = []
  const pushEntry = (idPrefix, title, format, value) => {
    if (!value || typeof value !== 'object' || !/^\d{4}-\d\d-\d\d$/.test(value?.date)) return
    const metrics = normalize(value, true)
    if (!Object.keys(metrics).length) return
    if (metrics.cli_pct != null && metrics.web_pct != null && Math.abs(metrics.cli_pct + metrics.web_pct - 100) > 0.1) return
    works.push({
      id: idPrefix + '-' + value.date,
      title,
      format,
      window: 'latest',
      link: '',
      published: Date.parse(value.date + 'T00:00:00+08:00'),
      metrics
    })
  }
  if (data?.site) pushEntry('site', '自建站点', 'site', data.site)
  else if (/^\d{4}-\d\d-\d\d$/.test(data?.date)) pushEntry('site', '自建站点', 'site', data)
  if (Array.isArray(data?.days)) {
    for (const row of data.days.slice(-14)) pushEntry('site', '自建站点', 'site', row)
  }
  return { status: works.length ? 'ready' : 'error', works }
}
