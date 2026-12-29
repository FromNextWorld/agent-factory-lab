import { spawn, spawnSync } from 'node:child_process'
import { createInterface } from 'node:readline'
import { join } from 'node:path'
import { mkdirSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { root } from './config.mjs'
import { permitted, piModels, catalog, openaiBaseUrl } from './models.mjs'

export const cli = join(root, 'node_modules/@earendil-works/pi-coding-agent/dist/cli.js')
const RESERVED_ENV_KEYS = new Set([
  'HOME', 'USERPROFILE', 'PI_CODING_AGENT_DIR', 'PI_OFFLINE', 'PI_SKIP_VERSION_CHECK',
  'FACTORY_TIER', 'FACTORY_CHECK', 'FACTORY_MODEL', 'FACTORY_PROVIDER',
  'OPENAI_API_KEY', 'HTTP_PROXY', 'HTTPS_PROXY'
])

export function killTree(child) {
  if (!child?.pid) return
  try {
    if (process.platform === 'win32') {
      if (child.exitCode === null) {
        spawnSync(join(process.env.SystemRoot, 'System32', 'taskkill.exe'), ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore', windowsHide: true })
      }
    } else {
      process.kill(-child.pid, 'SIGKILL')
    }
  } catch {}
  try { child.kill('SIGKILL') } catch {}
}

export function launch({ cfg, provider, tier, model, cwd, home, checkOnly, extension, systemPrompt, extraEnv }) {
  if (!permitted(provider, tier, model)) throw Error('模型不可用')
  mkdirSync(home, { recursive: true })
  const env = {
    HOME: home,
    USERPROFILE: home,
    PI_CODING_AGENT_DIR: home,
    PI_OFFLINE: '1',
    PI_SKIP_VERSION_CHECK: '1',
    FACTORY_TIER: tier,
    FACTORY_CHECK: checkOnly ? '1' : '0',
    FACTORY_MODEL: model,
    FACTORY_PROVIDER: provider,
    PATH: process.env.PATH
  }
  for (const key of ['SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'COMSPEC']) {
    if (process.env[key]) env[key] = process.env[key]
  }
  if (extraEnv && typeof extraEnv === 'object') {
    for (const [k, v] of Object.entries(extraEnv)) {
      if (!RESERVED_ENV_KEYS.has(k) && typeof v === 'string') env[k] = v
    }
  }
  if (cfg.proxy) env.HTTPS_PROXY = env.HTTP_PROXY = cfg.proxy
  if (!checkOnly) env.OPENAI_API_KEY = cfg.keys.openai || ''
  writeFileSync(join(home, 'models.json'), JSON.stringify(piModels))
  writeFileSync(join(home, 'settings.json'), JSON.stringify({ retry: { enabled: false }, compaction: { enabled: true } }))
  const extPath = extension || join(root, 'packages/daemon/tools.mjs')
  const args = [
    '--import', pathToFileURL(join(root, 'packages/daemon/guard.mjs')).href, cli,
    '--offline', '--mode', 'rpc', '--no-session', '--no-builtin-tools', '--no-extensions', '--no-skills',
    '--no-prompt-templates', '--no-mcp', '--no-themes', '--no-context-files', '--extension', extPath,
    '--provider', provider, '--model', model
  ]
  if (typeof systemPrompt === 'string' && systemPrompt.trim()) {
    const sysPath = join(home, 'SYSTEM.md')
    writeFileSync(sysPath, systemPrompt)
    args.push('--system-prompt', sysPath)
  }
  return spawn(process.execPath, args, { cwd, env, windowsHide: true, detached: process.platform !== 'win32' })
}

export function classify(message) {
  if (/429|quota|rate.?limit|限额|额度/i.test(message)) return 'cooldown'
  if (/401|403|invalid.api.key/i.test(message)) return 'invalid_key'
  if (/404|unknown.model|model.not.found/i.test(message)) return 'model_unavailable'
  if (/proxy|ECONNREFUSED|fetch failed/i.test(message)) return 'proxy_unreachable'
  return 'unavailable'
}

export function rpc(options, start = launch) {
  const { provider, model, prompt, signal, log, checkOnly } = options
  const maxCalls = Number(options.maxCalls || 0)
  const maxTokens = Number(options.maxTokens || 0)
  const timeoutMs = Number(options.timeoutMs || 0) > 0 ? Number(options.timeoutMs) : (checkOnly ? 25000 : 600000)
  const promptPrefix = options.promptPrefix !== undefined ? options.promptPrefix : '仅在本任务目录内完成以下任务。请把成品写入文件。\n'
  const allowedLogTools = new Set(['read', 'write', 'edit', 'bash', ...(Array.isArray(options.toolNames) ? options.toolNames : [])])
  if (!permitted(provider, options.tier, model)) {
    return Promise.resolve({ status: 'denied', summary: '', error: '', calls: 0, tokens: 0, input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, cost_usd: 0 })
  }
  return new Promise(resolve => {
    const child = start(options)
    let finished = false, last, httpCalls = 0, assistantTurns = 0, tokens = 0, inputTokens = 0, outputTokens = 0, cacheReadTokens = 0, costUsd = 0, http = 0, started = false
    const callCount = () => Math.max(httpCalls, assistantTurns)
    const snapshotUsage = () => ({ calls: callCount(), tokens, input_tokens: inputTokens, output_tokens: outputTokens, cache_read_tokens: cacheReadTokens, cost_usd: costUsd })
    const timeout = setTimeout(() => finish('timeout'), timeoutMs)
    const cancel = () => finish('cancelled')
    function finish(status, summary = '', error = '') {
      if (finished) return
      finished = true
      clearTimeout(timeout)
      signal?.removeEventListener('abort', cancel)
      killTree(child)
      resolve({ status, summary, error, ...snapshotUsage() })
    }
    signal?.addEventListener('abort', cancel, { once: true })
    if (signal?.aborted) return cancel()
    child.on('error', () => finish('pi_error'))
    child.on('close', () => finish('pi_error'))
    child.stdin.on('error', () => finish('pi_error'))
    createInterface({ input: child.stderr }).on('line', s => {
      if (finished) return
      if (/^factory-limit calls$/.test(s)) return finish('limit_calls')
      const extra = /^factory-usage (\{.*\})$/.exec(s)
      if (extra) {
        try {
          const u = JSON.parse(extra[1]), n = k => Math.max(0, Number(u[k]) || 0)
          inputTokens += n('input'); cacheReadTokens += n('cached'); outputTokens += n('output')
          tokens += n('input') + n('cached') + n('output')
        } catch {}
        options.onUsage?.(snapshotUsage())
        if (maxTokens > 0 && tokens > maxTokens) return finish('limit_tokens')
        return
      }
      if (/^factory-status \d+$/.test(s)) {
        http = Number(s.split(' ')[1])
        httpCalls++
        options.onCall?.()
        options.onUsage?.(snapshotUsage())
        if (maxCalls > 0 && httpCalls > maxCalls) finish('limit_calls')
      }
    })
    const send = command => child.stdin.write(JSON.stringify(command) + '\n')
    createInterface({ input: child.stdout }).on('line', line => {
      if (finished) return
      let e
      try { e = JSON.parse(line) } catch { return }
      if (e.type === 'response') {
        if (!e.success) return finish(classify(e.error), '', String(e.error || ''))
        if (e.command === 'get_state' && !started) {
          const m = e.data?.model
          if (m?.provider !== provider || m.id !== model) return finish('model_unavailable')
          if (start === launch) {
            const spec = catalog.find(item => item.id === model)
            if (m.baseUrl !== openaiBaseUrl || m.api !== 'openai-responses' || m.contextWindow !== spec.contextWindow ||
              Object.entries(spec.cost).some(([k, v]) => m.cost?.[k] !== v)) {
              return finish('model_unavailable')
            }
          }
          if (checkOnly) return finish('configured')
          started = true
          send({ type: 'prompt', message: promptPrefix + prompt })
        }
      }
      if (e.type === 'tool_execution_start') {
        if (maxCalls > 0 && callCount() >= maxCalls) return finish('limit_calls')
        log?.('工具 · ' + (allowedLogTools.has(e.toolName) ? e.toolName : '未知'))
        options.onTool?.(e)
      }
      if (e.type === 'tool_execution_end') {
        log?.(e.isError ? '工具执行失败' : '工具执行完成')
        options.onTool?.(e)
      }
      if (e.type === 'message_start' && e.message?.role === 'assistant') log?.('模型生成中')
      if (e.type === 'message_end' && e.message?.role === 'assistant') {
        assistantTurns++
        last = e.message
        const u = last.usage || {}
        tokens += Number(u.totalTokens || u.total_tokens || 0)
        inputTokens += Number(u.input || u.inputTokens || u.input_tokens || 0)
        outputTokens += Number(u.output || u.outputTokens || u.output_tokens || 0)
        cacheReadTokens += Number(u.cacheRead || u.cacheReadTokens || u.cache_read_tokens || 0)
        const c = typeof u.cost === 'object' ? Number(u.cost?.total || 0) : Number(u.cost || 0)
        if (Number.isFinite(c) && c > 0) costUsd += c
        options.onUsage?.(snapshotUsage())
        if (maxCalls > 0 && callCount() > maxCalls) return finish('limit_calls')
        if (maxTokens > 0 && tokens > maxTokens) return finish('limit_tokens')
      }
      if (e.type === 'agent_end') {
        const msg = e.messages?.filter(x => x.role === 'assistant').at(-1) || last
        if (start === launch && !http && msg?.stopReason === 'stop') return finish('unverified')
        if (!started || !msg || msg.stopReason !== 'stop' || http >= 400) {
          return finish(classify(http + ' ' + (msg?.errorMessage || '')), '', String(msg?.errorMessage || ''))
        }
        const summary = msg.content?.filter(x => x.type === 'text').map(x => x.text).join('\n') || ''
        finish('ready', summary)
      }
    })
    send({ type: 'get_state' })
  })
}
