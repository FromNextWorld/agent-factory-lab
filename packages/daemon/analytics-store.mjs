import { normalize, digest, compare } from './metrics.mjs'
import { platforms, tips } from './sources.mjs'

const span = { '24h': 86400000, '48h': 172800000, '7d': 604800000 }
const SHANGHAI_OFFSET_MS = 8 * 3600000
const shanghaiDay = ms => new Date(ms + SHANGHAI_OFFSET_MS).toISOString().slice(0, 10)

const validAccountKey = k => typeof k === 'string' && (
  /^[0-9a-f]{64}$/.test(k) ||
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(k) ||
  (/^[a-z][a-z0-9_-]{0,63}$/i.test(k) && !/\d{5,}/.test(k))
)

function cleanAccountLabel(clean, raw, fallback = '') {
  const masked = clean(String(raw || ''))
    .replace(/https?:\/\/\S+|\S+@\S+|\d{5,}/gi, '')
    .replace(/[\x00-\x1f<>]/g, ' ')
    .trim()
    .slice(0, 40)
  return masked || fallback
}

function normalizePlatform(raw) {
  const s = String(raw || '').trim().toLowerCase()
  if (s === 'weixin' || s === 'wechat' || s === 'channels' || s === '视频号' || s === '微信视频号') return 'channels'
  if (s === 'douyin' || s === 'dy' || s === '抖音') return 'douyin'
  if (s === 'xiaohongshu' || s === 'xhs' || s === '小红书') return 'xiaohongshu'
  if (s === 'bilibili' || s === 'bili' || s === 'b站' || s === '哔哩哔哩') return 'bilibili'
  return ''
}

export function parsePublishedHint(hint, windowTag, now = Date.now()) {
  const minAge = span[windowTag] || span['48h']
  const fallback = now - minAge
  const s = String(hint || '').trim()
  if (!s) return fallback
  let parsed = null
  const full = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?/.exec(s)
  if (full) {
    const iso = `${full[1]}-${full[2].padStart(2, '0')}-${full[3].padStart(2, '0')}T${(full[4] || '12').padStart(2, '0')}:${(full[5] || '00').padStart(2, '0')}:${(full[6] || '00').padStart(2, '0')}+08:00`
    const ts = Date.parse(iso)
    if (Number.isFinite(ts)) parsed = ts
  }
  if (parsed == null) {
    const md = /^(\d{1,2})[-/月](\d{1,2})日?(?:[ T](\d{1,2}):(\d{2}))?/.exec(s)
    if (md) {
      const curYear = new Date(now + SHANGHAI_OFFSET_MS).getUTCFullYear()
      const iso = `${curYear}-${md[1].padStart(2, '0')}-${md[2].padStart(2, '0')}T${(md[3] || '12').padStart(2, '0')}:${(md[4] || '00').padStart(2, '0')}:00+08:00`
      let ts = Date.parse(iso)
      if (Number.isFinite(ts) && ts > now + 86400000) {
        ts = Date.parse(`${curYear - 1}-${md[1].padStart(2, '0')}-${md[2].padStart(2, '0')}T${(md[3] || '12').padStart(2, '0')}:${(md[4] || '00').padStart(2, '0')}:00+08:00`)
      }
      if (Number.isFinite(ts)) parsed = ts
    }
  }
  if (parsed == null) {
    const relDays = /^(\d+)\s*天前/.exec(s)
    if (relDays) parsed = now - Number(relDays[1]) * 86400000
    const relHours = /^(\d+)\s*小时前/.exec(s)
    if (relHours) parsed = now - Number(relHours[1]) * 3600000
    if (/昨天/.test(s)) parsed = now - 86400000
    if (/前天/.test(s)) parsed = now - 2 * 86400000
  }
  if (!Number.isSafeInteger(parsed) || parsed < 946684800000 || parsed > fallback) return fallback
  return parsed
}

export function analyticsStore(store, clean = String) {
  const { db, run } = store
  db.exec(
    'CREATE TABLE IF NOT EXISTS data_sources(platform TEXT PRIMARY KEY,status TEXT,source_tier TEXT,studio_status TEXT,last_sync INTEGER,last_attempt INTEGER,hint TEXT);' +
    'CREATE TABLE IF NOT EXISTS works(wid INTEGER PRIMARY KEY,platform TEXT,account_key TEXT,work_id TEXT,title TEXT,published INTEGER,link TEXT,format TEXT,source_tier TEXT,UNIQUE(platform,account_key,work_id,source_tier));' +
    'CREATE TABLE IF NOT EXISTS work_metric_snapshots(snapshot_id INTEGER PRIMARY KEY,wid INTEGER,window TEXT,source_tier TEXT,observed INTEGER,metrics TEXT,fingerprint TEXT,UNIQUE(wid,window,fingerprint));' +
    'CREATE TABLE IF NOT EXISTS account_follower_snapshots(snapshot_id INTEGER PRIMARY KEY,platform TEXT,account_key TEXT,account_name TEXT,followers INTEGER,following INTEGER,source_tier TEXT,day TEXT,observed INTEGER,UNIQUE(platform,account_key,day));' +
    'CREATE TABLE IF NOT EXISTS analytics_reports(report_id INTEGER PRIMARY KEY,wid INTEGER,window TEXT,snapshot_id INTEGER,task_id TEXT UNIQUE,state TEXT,stats TEXT,summary TEXT,created INTEGER,UNIQUE(wid,window));' +
    'CREATE TABLE IF NOT EXISTS analytics_runs(day TEXT PRIMARY KEY);' +
    "CREATE TABLE IF NOT EXISTS analytics_circuit_breakers(platform TEXT PRIMARY KEY,day TEXT NOT NULL,code TEXT DEFAULT '',triggered_at INTEGER NOT NULL);" +
    "CREATE TABLE IF NOT EXISTS analytics_redblack(id TEXT PRIMARY KEY,verdict TEXT NOT NULL,tag TEXT NOT NULL,line_type TEXT NOT NULL,title TEXT DEFAULT '',evidence TEXT DEFAULT '',action_rule TEXT DEFAULT '',conclusion TEXT NOT NULL,status TEXT NOT NULL,source_kind TEXT NOT NULL,work_key TEXT DEFAULT '',sort_order INTEGER DEFAULT 0,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL)"
  )
  const workCols = new Set(db.prepare('PRAGMA table_info(works)').all().map(c => c.name))
  for (const [name, def] of [
    ['account_name', "TEXT DEFAULT ''"],
    ['published_hint', "TEXT DEFAULT ''"],
    ['duration_sec', 'INTEGER'],
    ['cover_pic', "TEXT DEFAULT ''"]
  ]) {
    if (!workCols.has(name)) db.exec(`ALTER TABLE works ADD COLUMN ${name} ${def}`)
  }
  const all = (sql, ...p) => db.prepare(sql).all(...p)
  const one = (sql, ...p) => db.prepare(sql).get(...p)

  for (const platform of Object.keys(platforms)) {
    const status = platform === 'site' ? 'unconfigured' : 'needs_login'
    run(
      'INSERT OR IGNORE INTO data_sources(platform,status,source_tier,studio_status,hint) VALUES(?,?,?,?,?)',
      platform, status, platform === 'site' ? 'first_party' : 'creator_studio', status, tips[status]
    )
  }

  const source = k => one('SELECT * FROM data_sources WHERE platform=?', k)

  function tripCircuit(platform, code = '412', nowMs = Date.now()) {
    if (!Object.hasOwn(platforms, platform)) return
    run(
      'INSERT INTO analytics_circuit_breakers(platform,day,code,triggered_at) VALUES(?,?,?,?) ' +
      'ON CONFLICT(platform) DO UPDATE SET day=excluded.day,code=excluded.code,triggered_at=excluded.triggered_at',
      platform, shanghaiDay(nowMs), String(code || '412').slice(0, 32), nowMs
    )
  }

  function isCircuitOpen(platform, nowMs = Date.now()) {
    const row = one('SELECT day FROM analytics_circuit_breakers WHERE platform=?', platform)
    return Boolean(row && row.day === shanghaiDay(nowMs))
  }

  function clearCircuit(platform) {
    run('DELETE FROM analytics_circuit_breakers WHERE platform=?', platform)
  }

  function saveFollowers(platform, accountKey, accountName, { followers, following = null, source_tier = 'public', observed = Date.now(), day } = {}) {
    if (!Object.hasOwn(platforms, platform) || platform === 'site') throw Error('无效平台')
    if (!['public', 'creator_studio', 'first_party'].includes(source_tier)) throw Error('无效来源层级')
    if (!validAccountKey(accountKey)) throw Error('账号标识无效')
    if (!Number.isSafeInteger(followers) || followers < 0) throw Error('粉丝数无效')
    if (following != null && (!Number.isSafeInteger(following) || following < 0)) throw Error('关注数无效')
    if (!Number.isSafeInteger(observed) || observed <= 0) throw Error('采集时间无效')
    const dayStr = typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day) && !Number.isNaN(Date.parse(day + 'T00:00:00Z'))
      ? day
      : shanghaiDay(observed)
    const name = cleanAccountLabel(clean, accountName, platforms[platform][0])
    const prevFollow = following == null
      ? one('SELECT following FROM account_follower_snapshots WHERE platform=? AND account_key=? AND following IS NOT NULL ORDER BY observed DESC,snapshot_id DESC LIMIT 1', platform, accountKey)?.following ?? null
      : null
    const effFollowing = following ?? prevFollow
    run(
      'INSERT INTO account_follower_snapshots(platform,account_key,account_name,followers,following,source_tier,day,observed) VALUES(?,?,?,?,?,?,?,?) ' +
      'ON CONFLICT(platform,account_key,day) DO UPDATE SET account_name=excluded.account_name,followers=excluded.followers,' +
      'following=COALESCE(excluded.following,account_follower_snapshots.following),source_tier=excluded.source_tier,observed=excluded.observed',
      platform, accountKey, name, followers, effFollowing, source_tier, dayStr, observed
    )
    return { platform, account_key: accountKey, account_name: name, followers, following: effFollowing, source_tier, day: dayStr, observed }
  }

  function save(platform, tier, result, studioStatus = result.status) {
    if (!Object.hasOwn(platforms, platform) || !['public', 'creator_studio', 'first_party', 'mobile_snapshot'].includes(tier)) throw Error('无效来源')
    const now = Date.now()
    const rawStatus = result.status === 'challenge' ? 'challenge_paused' : result.status
    const effStudioStatus = studioStatus === 'challenge' ? 'challenge_paused' : studioStatus
    let count = 0
    db.exec('BEGIN IMMEDIATE')
    try {
      const canSaveWorks = rawStatus === 'ready' || (rawStatus === 'challenge_paused' && Array.isArray(result.works) && result.works.length > 0)
      for (const item of canSaveWorks ? result.works : []) {
        const { id, published, link = '', format, window } = item
        const observed = item.observed ?? now
        const itemTier = ['public', 'creator_studio', 'first_party', 'mobile_snapshot'].includes(item.source_tier) ? item.source_tier : tier
        if (
          typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(id) ||
          !['视频', '图文', 'site'].includes(format) ||
          !Number.isSafeInteger(published) || published < 946684800000 ||
          !Number.isSafeInteger(observed) || observed > now + 60000 || published > observed ||
          !['latest', '24h', '48h', '7d'].includes(window) ||
          (window !== 'latest' && observed - published < span[window])
        ) continue
        if (link) {
          const u = new URL(link)
          if (u.protocol !== 'https:' || ![platforms[platform][1], platforms[platform][3]].includes(u.host) || u.username || u.password || u.search || u.hash || !u.pathname.endsWith('/' + id)) continue
        }
        const title = clean(String(item.title || '')).replace(/https?:\/\/\S+|\S+@\S+|\d{11,}/gi, '…').replace(/[\x00-\x1f]/g, ' ').trim().slice(0, 100)
        const account = item.account || platform
        if (!title || !account) continue
        const metrics = normalize(item.metrics, platform === 'site')
        if (!Object.keys(metrics).length) continue
        const accountName = item.account_name ? cleanAccountLabel(clean, item.account_name, '') : ''
        const publishedHint = item.published_hint ? clean(String(item.published_hint)).replace(/[\x00-\x1f]/g, ' ').trim().slice(0, 40) : ''
        const durationSec = Number.isSafeInteger(item.duration_sec) && item.duration_sec >= 0 ? item.duration_sec : null
        const wid = one(
          'INSERT INTO works(platform,account_key,account_name,work_id,title,published,published_hint,duration_sec,cover_pic,link,format,source_tier) VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ' +
          'ON CONFLICT(platform,account_key,work_id,source_tier) DO UPDATE SET title=excluded.title,link=excluded.link,' +
          "account_name=CASE WHEN excluded.account_name<>'' THEN excluded.account_name ELSE works.account_name END," +
          "published_hint=CASE WHEN excluded.published_hint<>'' THEN excluded.published_hint ELSE works.published_hint END," +
          'duration_sec=COALESCE(excluded.duration_sec,works.duration_sec) RETURNING wid',
          platform, account, accountName, id, title, published, publishedHint, durationSec, '', link, format, itemTier
        ).wid
        const prev = one('SELECT metrics FROM work_metric_snapshots WHERE wid=? AND window=? ORDER BY observed DESC,snapshot_id DESC LIMIT 1', wid, window)
        const nextJson = JSON.stringify(metrics)
        if (prev?.metrics !== nextJson) {
          run(
            'INSERT OR IGNORE INTO work_metric_snapshots(wid,window,source_tier,observed,metrics,fingerprint) VALUES(?,?,?,?,?,?)',
            wid, window, itemTier, observed, nextJson, digest([metrics, observed])
          )
        }
        count++
      }
      if (rawStatus === 'challenge_paused') tripCircuit(platform, result.halted_code || 'challenge_paused', now)
      const hasFollowers = Number(result.followers_synced) > 0 || Number.isSafeInteger(result.followers)
      const status = rawStatus === 'challenge_paused'
        ? 'challenge_paused'
        : rawStatus === 'logged_in'
          ? 'logged_in'
          : count || (hasFollowers && rawStatus === 'ready')
            ? 'ready'
            : rawStatus === 'ready' ? 'error' : rawStatus
      const customHint = typeof result.hint === 'string' && result.hint.trim()
        ? clean(result.hint.trim()).replace(/[\x00-\x1f]/g, ' ').trim().slice(0, 80)
        : ''
      run(
        'UPDATE data_sources SET status=?,source_tier=?,studio_status=?,last_sync=coalesce(?,last_sync),last_attempt=?,hint=? WHERE platform=?',
        status, tier, effStudioStatus, status === 'ready' ? now : null, now, customHint || tips[status] || tips.error, platform
      )
      db.exec('COMMIT')
      return count
    } catch (e) {
      db.exec('ROLLBACK')
      throw e
    }
  }

  function upsertMobileWorks(rawItems, { now = Date.now() } = {}) {
    if (!Array.isArray(rawItems) || !rawItems.length) {
      return { total: 0, works_upserted: 0, snapshots_written: 0, unchanged: 0, items: [] }
    }
    let worksUpserted = 0
    let snapshotsWritten = 0
    let unchanged = 0
    const touchedPlatforms = new Set()
    const outItems = []
    db.exec('BEGIN IMMEDIATE')
    try {
      for (const raw of rawItems) {
        const platform = normalizePlatform(raw?.platform)
        if (!platform) continue
        const windowTag = raw?.window_tag === '7d' ? '7d' : raw?.window_tag === '48h' ? '48h' : ''
        if (!windowTag) continue
        const title = clean(String(raw?.title || '')).replace(/https?:\/\/\S+|\S+@\S+|\d{11,}/gi, '…').replace(/[\x00-\x1f]/g, ' ').trim().slice(0, 100)
        if (!title) continue
        const accountName = cleanAccountLabel(clean, raw?.account_name, 'Studio-Bot')
        const existingAcct = one('SELECT account_key FROM account_follower_snapshots WHERE platform=? AND account_name=? ORDER BY observed DESC LIMIT 1', platform, accountName)
        const accountKey = existingAcct?.account_key || digest('mobile-acct:' + platform + ':' + accountName)
        const canonicalTitle = title.toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '') || title.toLowerCase()
        const rawWorkId = typeof raw?.work_id === 'string' ? raw.work_id.trim() : ''
        const workId = /^[A-Za-z0-9_-]{1,64}$/.test(rawWorkId) ? rawWorkId : 'mob_' + digest([platform, accountKey, canonicalTitle]).slice(0, 20)
        const publishedHint = clean(String(raw?.published_hint || '')).replace(/[\x00-\x1f]/g, ' ').trim().slice(0, 40)
        const published = parsePublishedHint(publishedHint, windowTag, now)
        const metrics = normalize(raw.metrics || raw, false)
        if (!Object.keys(metrics).length) continue
        const wid = one(
          'INSERT INTO works(platform,account_key,account_name,work_id,title,published,published_hint,duration_sec,cover_pic,link,format,source_tier) VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ' +
          'ON CONFLICT(platform,account_key,work_id,source_tier) DO UPDATE SET title=excluded.title,' +
          "account_name=CASE WHEN excluded.account_name<>'' THEN excluded.account_name ELSE works.account_name END," +
          "published_hint=CASE WHEN excluded.published_hint<>'' THEN excluded.published_hint ELSE works.published_hint END RETURNING wid",
          platform, accountKey, accountName, workId, title, published, publishedHint, raw.duration_sec ?? null, '', '', '视频', 'mobile_snapshot'
        ).wid
        worksUpserted++
        touchedPlatforms.add(platform)
        const prev = one('SELECT metrics FROM work_metric_snapshots WHERE wid=? AND window=? ORDER BY observed DESC,snapshot_id DESC LIMIT 1', wid, windowTag)
        const nextJson = JSON.stringify(metrics)
        if (prev?.metrics !== nextJson) {
          run(
            'INSERT OR IGNORE INTO work_metric_snapshots(wid,window,source_tier,observed,metrics,fingerprint) VALUES(?,?,?,?,?,?)',
            wid, windowTag, 'mobile_snapshot', now, nextJson, digest([metrics, now])
          )
          snapshotsWritten++
        } else {
          unchanged++
        }
        outItems.push({ wid, platform, account_name: accountName, work_id: workId, title, window_tag: windowTag, metrics })
      }
      for (const platform of touchedPlatforms) {
        const cur = source(platform)
        if (!cur || cur.status !== 'ready') {
          run(
            'UPDATE data_sources SET status=?,source_tier=?,last_sync=?,last_attempt=?,hint=? WHERE platform=?',
            'ready', 'mobile_snapshot', now, now, '已通过手机截图/结构化接口录入', platform
          )
        } else {
          run('UPDATE data_sources SET last_sync=?,last_attempt=? WHERE platform=?', now, now, platform)
        }
      }
      db.exec('COMMIT')
      return { total: outItems.length, works_upserted: worksUpserted, snapshots_written: snapshotsWritten, unchanged, items: outItems }
    } catch (err) {
      db.exec('ROLLBACK')
      throw err
    }
  }

  function listAccounts() {
    const keys = all('SELECT DISTINCT platform,account_key FROM account_follower_snapshots ORDER BY platform,account_key')
    return keys.map(({ platform, account_key }) => {
      const hist = all(
        'SELECT day,followers,following,account_name,source_tier,observed FROM account_follower_snapshots WHERE platform=? AND account_key=? ORDER BY day ASC LIMIT 30',
        platform, account_key
      )
      if (!hist.length) return null
      const latest = hist.at(-1)
      const prev1 = hist.length >= 2 ? hist.at(-2) : null
      const target7Ms = Date.parse(latest.day + 'T00:00:00Z') - 7 * 86400000
      let prev7 = null
      for (const row of hist) {
        if (Date.parse(row.day + 'T00:00:00Z') <= target7Ms) prev7 = row
      }
      if (!prev7 && hist.length >= 4) prev7 = hist[0]
      return {
        platform,
        platform_name: platforms[platform]?.[0] || platform,
        account_key,
        account_name: latest.account_name || platforms[platform]?.[0] || 'Studio-Bot',
        source_tier: latest.source_tier || 'public',
        followers: latest.followers,
        following: latest.following ?? null,
        observed: latest.observed,
        delta_1d: prev1 ? latest.followers - prev1.followers : null,
        delta_7d: prev7 && prev7 !== latest ? latest.followers - prev7.followers : null,
        history: hist.map(h => ({ day: h.day, followers: h.followers }))
      }
    }).filter(Boolean)
  }

  function listWorks() {
    const rows = all(
      'SELECT w.*, s.snapshot_id, s.window, s.observed, s.metrics ' +
      'FROM works w JOIN work_metric_snapshots s ON s.snapshot_id = (' +
        'SELECT s2.snapshot_id FROM work_metric_snapshots s2 WHERE s2.wid = w.wid ' +
        "ORDER BY CASE s2.window WHEN '7d' THEN 4 WHEN '48h' THEN 3 WHEN '24h' THEN 2 ELSE 1 END DESC, s2.observed DESC, s2.snapshot_id DESC LIMIT 1" +
      ') ORDER BY w.published DESC, w.wid DESC LIMIT 120'
    )
    return rows.map(row => {
      let metrics = {}
      try { metrics = JSON.parse(row.metrics || '{}') } catch {}
      const report = one('SELECT report_id,task_id,state,stats,summary,created FROM analytics_reports WHERE wid=? AND window=?', row.wid, row.window) || null
      return {
        wid: row.wid,
        snapshot_id: row.snapshot_id,
        platform: row.platform,
        platform_name: platforms[row.platform]?.[0] || row.platform,
        account_key: row.account_key,
        account_name: row.account_name || 'Studio-Bot',
        work_id: row.work_id,
        title: row.title,
        published: row.published,
        published_hint: row.published_hint || '',
        duration_sec: row.duration_sec ?? null,
        cover_url: '',
        link: row.link || '',
        format: row.format || '视频',
        source_tier: row.source_tier || 'creator_studio',
        window: row.window,
        observed: row.observed,
        metrics,
        report: report
          ? {
              report_id: report.report_id,
              task_id: report.task_id,
              state: report.state,
              summary: report.summary,
              created: report.created
            }
          : null
      }
    })
  }

  function statsFor(snapshotId) {
    const row = one('SELECT s.snapshot_id,s.wid,s.window,s.source_tier,s.metrics,w.platform,w.account_key FROM work_metric_snapshots s JOIN works w ON w.wid=s.wid WHERE s.snapshot_id=?', snapshotId)
    if (!row) return null
    let metrics = {}
    try { metrics = JSON.parse(row.metrics || '{}') } catch {}
    const peerRows = all(
      'SELECT s.metrics FROM work_metric_snapshots s JOIN works w ON w.wid=s.wid ' +
      'WHERE w.platform=? AND w.account_key=? AND s.window=? AND s.wid<>? ORDER BY s.observed DESC LIMIT 10',
      row.platform, row.account_key, row.window, row.wid
    )
    const peers = peerRows.map(r => { try { return JSON.parse(r.metrics || '{}') } catch { return {} } })
    return { row, metrics, stats: compare(metrics, peers) }
  }

  return {
    db,
    run,
    all,
    one,
    source,
    tripCircuit,
    isCircuitOpen,
    clearCircuit,
    saveFollowers,
    save,
    upsertMobileWorks,
    listAccounts,
    listWorks,
    statsFor
  }
}
