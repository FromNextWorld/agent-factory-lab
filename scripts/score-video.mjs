// CLI helper: submit a pre-publish video scoring request to the local Agent Factory daemon.
import { port } from '../packages/daemon/config.mjs'

const args = process.argv.slice(2)
const readArg = name => {
  const idx = args.indexOf('--' + name)
  return idx >= 0 && args[idx + 1] ? args[idx + 1] : ''
}

const title = readArg('title') || '35秒实测：用双反转结构把完播率拉高到42%！'
const platform = readArg('platform') || 'douyin'
const duration = Number(readArg('duration') || 35)
const summary = readArg('summary') || '前 3 秒直接抛出改版前后完播率对比，结尾提供复盘清单并引导评论与关注。'
const baseUrl = process.env.FACTORY_URL || `http://127.0.0.1:${port}`

const res = await fetch(`${baseUrl}/api/video-scores/evaluate`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'X-Factory': '1' },
  body: JSON.stringify({
    title,
    platform,
    duration_sec: Number.isFinite(duration) ? duration : 35,
    loudness_lufs: -15.0,
    script_summary: summary,
    has_dedicated_cover: true
  })
})
const doc = await res.json()
console.log(JSON.stringify(doc, null, 2))
if (!res.ok || !doc.ok) process.exitCode = 1
