import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = dirname(dirname(dirname(fileURLToPath(import.meta.url))))
const MODEL_ID_RE = /^[a-z0-9][a-z0-9._-]{0,79}$/i

const DEFAULTS = Object.freeze([
  { tier: 'main', id: 'gpt-5.4', label: '主力 · Main', input: 2.5, output: 15, cacheRead: 0.25 },
  { tier: 'light', id: 'gpt-5.4-mini', label: '轻量 · Light', input: 0.75, output: 4.5, cacheRead: 0.075 },
  { tier: 'heavy', id: 'gpt-5.4-pro', label: '攻坚 · Heavy', input: 10, output: 40, cacheRead: 1.0 }
])

function readOverrideFile() {
  if (process.env.FACTORY_ISOLATED_TEST === '1') return {}
  const file = join(repoRoot, 'data', 'models.json')
  if (!existsSync(file)) return {}
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  } catch {
    return {}
  }
}

function cleanBaseUrl(raw) {
  const value = typeof raw === 'string' && raw.trim() ? raw.trim().replace(/\/+$/, '') : 'https://api.openai.com/v1'
  try {
    const u = new URL(value)
    if (u.protocol === 'https:' && !u.username && !u.password) return u.href.replace(/\/+$/, '')
  } catch {}
  return 'https://api.openai.com/v1'
}

export function buildCatalog(env = process.env, fileOverrides = readOverrideFile()) {
  const baseUrl = cleanBaseUrl(env.FACTORY_OPENAI_BASE_URL || fileOverrides.baseUrl)
  const items = DEFAULTS.map(def => {
    const envId = env['FACTORY_MODEL_' + def.tier.toUpperCase()]?.trim()
    const ov = fileOverrides[def.tier] && typeof fileOverrides[def.tier] === 'object' ? fileOverrides[def.tier] : {}
    const rawId = envId || (typeof ov.id === 'string' ? ov.id.trim() : '') || def.id
    const id = MODEL_ID_RE.test(rawId) ? rawId : def.id
    const labelPrefix = def.tier === 'main' ? '主力' : def.tier === 'light' ? '轻量' : '攻坚'
    const label = (typeof ov.label === 'string' && ov.label.trim())
      ? ov.label.trim().slice(0, 40)
      : `${labelPrefix} · ${id}`
    const num = (v, fallback) => Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : fallback
    return Object.freeze({
      tier: def.tier,
      id,
      label,
      contextWindow: num(ov.contextWindow, 1000000),
      cost: Object.freeze({
        input: num(ov.input, def.input),
        output: num(ov.output, def.output),
        cacheRead: num(ov.cacheRead, def.cacheRead)
      })
    })
  })
  return { baseUrl, catalog: Object.freeze(items) }
}

const resolved = buildCatalog()
export const openaiBaseUrl = resolved.baseUrl
export const catalog = resolved.catalog
export const allModels = catalog
export const modelNames = Object.freeze(catalog.map(m => m.id))

export function routeFor(tier) {
  switch (tier) {
    case 'auto': return catalog.slice(0, 2)
    case 'openai-first':
    case 'main': return [catalog[0]]
    case 'light': return [catalog[1]]
    case 'heavy': return [catalog[2]]
    default: return []
  }
}

export function permitted(provider, tier, model) {
  return provider === 'openai' && routeFor(tier).some(m => m.id === model)
}

export const piModels = {
  providers: {
    openai: {
      api: 'openai-responses',
      baseUrl: openaiBaseUrl,
      models: catalog.map(({ id, label, contextWindow, cost }) => ({
        id,
        name: label,
        contextWindow,
        cost: { ...cost, cacheWrite: 0 },
        maxTokens: 16384,
        api: 'openai-responses',
        input: ['text', 'image'],
        reasoning: false
      }))
    }
  }
}
