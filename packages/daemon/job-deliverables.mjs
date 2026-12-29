// Whitelist-only deliverable manifest writer and read-only text/image reader for job runs.
import { randomBytes } from 'node:crypto'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync
} from 'node:fs'
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { safe, valid } from './files.mjs'
import { idPattern } from './jobs.mjs'
import { redactMultiline, sanitizeText } from './sanitize.mjs'

export const DELIVERABLES_FILENAME = 'deliverables.json'
export const RUN_ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/i
const FILE_KEY_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/i

export const DELIVERABLE_LIMITS = Object.freeze({
  max_body_chars: 64 * 1024,
  max_file_chars: 64 * 1024,
  max_total_chars: 200 * 1024,
  max_files: 24,
  max_manifest_bytes: 512 * 1024,
  max_read_file_bytes: 256 * 1024,
  max_image_bytes: 5 * 1024 * 1024
})

const FORBIDDEN_SEGMENT_RE = /^(?:\.ssh|\.git|\.env(?:\..+)?|auth\.json|local-config\.json|id_rsa.*|id_ed25519.*)$/i
const FORBIDDEN_FILE_RE = /(?:cookie|\.(?:pem|key|pfx|p12|sqlite|sqlite3|db|db-shm|db-wal)$|secret|credential)/i
const IMAGE_MIMES = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' }

export class DeliverableForbiddenError extends Error {
  constructor(message = '拒绝访问非法的成品路径') {
    super(message)
    this.name = 'DeliverableForbiddenError'
    this.status = 403
  }
}

export const isValidJobId = jobId => typeof jobId === 'string' && idPattern.test(jobId)
export const isValidRunId = runId => typeof runId === 'string' && RUN_ID_RE.test(runId)

export function isForbiddenSecretPath(pathStr) {
  const s = String(pathStr ?? '')
  if (!s || s.includes('\0')) return true
  const segs = s.split(/[\\/]+/).filter(Boolean)
  for (const seg of segs) {
    if (FORBIDDEN_SEGMENT_RE.test(seg)) return true
  }
  const base = segs.at(-1) || ''
  return FORBIDDEN_FILE_RE.test(base)
}

function isContainedPath(targetReal, rootReal) {
  const rel = relative(rootReal, targetReal)
  if (!rel) return true
  if (isAbsolute(rel)) return false
  return !rel.split(sep).includes('..')
}

function atomicWriteJson(targetPath, data) {
  mkdirSync(dirname(targetPath), { recursive: true })
  const tmpPath = `${targetPath}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`
  try {
    writeFileSync(tmpPath, JSON.stringify(data, null, 2) + '\n', 'utf8')
    renameSync(tmpPath, targetPath)
  } catch (err) {
    try { unlinkSync(tmpPath) } catch {}
    throw err
  }
}

export function writeDeliverableManifest({
  dataDir,
  jobId = '',
  runId,
  title,
  body,
  files = [],
  dryRun = false,
  factoryReport = true,
  secrets = []
}) {
  if (!isValidRunId(runId)) throw Error('runId 非法')
  const absDataDir = resolve(dataDir)
  mkdirSync(absDataDir, { recursive: true })
  const dataReal = realpathSync.native(absDataDir)
  const runDir = safe(dataReal, 'runs/' + runId)
  mkdirSync(runDir, { recursive: true })
  const manifestFiles = []
  for (let i = 0; i < Math.min(files.length, DELIVERABLE_LIMITS.max_files); i++) {
    const rawRel = typeof files[i] === 'string' ? files[i] : files[i]?.rel
    if (!rawRel || !valid(rawRel) || isForbiddenSecretPath(rawRel)) continue
    const full = safe(dataReal, rawRel)
    if (!existsSync(full)) continue
    manifestFiles.push({
      key: `f${i + 1}`,
      name: sanitizeText(basename(rawRel), 120) || `file-${i + 1}`,
      rel_path: rawRel
    })
  }
  const safeTitle = sanitizeText(redactMultiline(String(title ?? ''), { secrets }), 120)
  const safeBody = redactMultiline(String(body ?? ''), { secrets, maxLen: DELIVERABLE_LIMITS.max_body_chars })
  if (!safeTitle || !safeBody.trim()) throw Error('title 和 body 不能为空')
  const manifest = {
    version: 1,
    job_id: String(jobId || ''),
    run_id: runId,
    dry_run: dryRun === true,
    factory_report: factoryReport === true,
    recorded_at: new Date().toISOString(),
    title: safeTitle,
    body: safeBody,
    files: manifestFiles
  }
  const targetPath = safe(runDir, DELIVERABLES_FILENAME)
  atomicWriteJson(targetPath, manifest)
  return { path: targetPath, manifest }
}

function loadManifest(base, jobId, runId) {
  if (!isValidJobId(jobId) || !isValidRunId(runId)) return null
  const baseReal = existsSync(base) ? realpathSync.native(resolve(base)) : null
  if (!baseReal) return null
  let dataDir
  let runDir
  let manifestPath
  try {
    dataDir = safe(baseReal, 'data/job-state/' + jobId)
    runDir = safe(dataDir, 'runs/' + runId)
    manifestPath = safe(runDir, DELIVERABLES_FILENAME)
  } catch {
    return null
  }
  const lst = lstatSync(manifestPath, { throwIfNoEntry: false })
  if (!lst || lst.isSymbolicLink() || !lst.isFile() || lst.size > DELIVERABLE_LIMITS.max_manifest_bytes) return null
  try {
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8').replace(/^\uFEFF/, ''))
    if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) return null
    return { manifest, dataReal: realpathSync.native(dataDir) }
  } catch {
    return null
  }
}

export function deliverableSummary(base, jobId, runId) {
  const loaded = loadManifest(base, jobId, runId)
  if (!loaded) return null
  const { manifest } = loaded
  const files = Array.isArray(manifest.files) ? manifest.files : []
  const pic = files.find(f => Object.hasOwn(IMAGE_MIMES, extname(f?.rel_path || '').toLowerCase()))
  return {
    title: sanitizeText(manifest.title || '', 120),
    factory_report: manifest.factory_report === true || Boolean(manifest.body && manifest.body.length > 60),
    cover: pic?.key || ''
  }
}

export function readDeliverable(base, jobId, runId, { jobName = '', clean = String, secrets = [] } = {}) {
  const loaded = loadManifest(base, jobId, runId)
  if (!loaded) return null
  const { manifest, dataReal } = loaded
  const bodyRaw = redactMultiline(clean(String(manifest.body || '')), { secrets })
  const truncated = bodyRaw.length > DELIVERABLE_LIMITS.max_body_chars
  const body = truncated ? bodyRaw.slice(0, DELIVERABLE_LIMITS.max_body_chars) : bodyRaw
  const files = []
  const pictures = []
  for (const entry of Array.isArray(manifest.files) ? manifest.files.slice(0, DELIVERABLE_LIMITS.max_files) : []) {
    if (!entry || !FILE_KEY_RE.test(entry.key || '') || !valid(entry.rel_path || '') || isForbiddenSecretPath(entry.rel_path)) continue
    let full
    try { full = safe(dataReal, entry.rel_path) } catch { continue }
    const lst = lstatSync(full, { throwIfNoEntry: false })
    if (!lst || lst.isSymbolicLink() || !lst.isFile() || !isContainedPath(realpathSync.native(full), dataReal)) continue
    const ext = extname(entry.rel_path).toLowerCase()
    if (Object.hasOwn(IMAGE_MIMES, ext)) {
      pictures.push({ key: entry.key, name: sanitizeText(entry.name || basename(entry.rel_path), 120), size: lst.size })
    } else if (lst.size <= DELIVERABLE_LIMITS.max_read_file_bytes) {
      const content = redactMultiline(clean(readFileSync(full, 'utf8')), { secrets, maxLen: DELIVERABLE_LIMITS.max_file_chars })
      files.push({ key: entry.key, name: sanitizeText(entry.name || basename(entry.rel_path), 120), size: lst.size, content })
    }
  }
  return {
    ok: true,
    job_id: jobId,
    job_name: jobName || manifest.job_id || jobId,
    run_id: runId,
    dry_run: manifest.dry_run === true,
    recorded_at: manifest.recorded_at || '',
    title: sanitizeText(clean(manifest.title || ''), 120),
    body,
    truncated,
    files,
    pictures
  }
}

export function readDeliverablePicture(base, jobId, runId, pictureKey) {
  if (!FILE_KEY_RE.test(pictureKey || '')) return null
  const loaded = loadManifest(base, jobId, runId)
  if (!loaded) return null
  const { manifest, dataReal } = loaded
  const entry = (Array.isArray(manifest.files) ? manifest.files : []).find(f => f?.key === pictureKey)
  if (!entry || !valid(entry.rel_path || '') || isForbiddenSecretPath(entry.rel_path)) return null
  const ext = extname(entry.rel_path).toLowerCase()
  const type = IMAGE_MIMES[ext]
  if (!type) return null
  const full = safe(dataReal, entry.rel_path)
  const lst = lstatSync(full, { throwIfNoEntry: false })
  if (!lst || lst.isSymbolicLink() || !lst.isFile() || !isContainedPath(realpathSync.native(full), dataReal)) return null
  if (lst.size > DELIVERABLE_LIMITS.max_image_bytes) return { too_large: true }
  return { type, bytes: readFileSync(full) }
}
