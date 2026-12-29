import { parseArgs } from 'node:util'
import { context, check } from './paths.mjs'
import { syncSkills } from './sync.mjs'
import { reuse } from './reuse.mjs'
import { gate, lockExam } from './exam-lock.mjs'

const commands = {
  config: [],
  sync: ['skill', 'apply'],
  'reuse find': ['task', 'query'],
  'reuse open': ['task', 'ref'],
  'reuse use': ['task', 'ref', 'action', 'proof'],
  'reuse check': ['task'],
  'lock-exam': ['task', 'exam'],
  'verify-exam': ['task', 'pin'],
  gate: ['task', 'pin']
}

function run(args) {
  const command = args[0] === 'reuse' ? args.splice(0, 2).join(' ') : args.shift()
  if (!command || command === '--help') return { commands, optional: ['config', 'tenant'] }
  check(Object.hasOwn(commands, command), 'Unknown command')
  const keys = ['config', 'tenant', ...commands[command]]
  const options = Object.fromEntries(keys.map(key =>
    [key, { type: key === 'apply' ? 'boolean' : 'string', multiple: key === 'exam' }]))
  const { values } = parseArgs({ args, options })
  const ctx = context(values)
  switch (command) {
    case 'config': return { tenant: ctx.tenant, site: ctx.site, targets: ctx.targets }
    case 'sync': return syncSkills(ctx, values.skill, values.apply)
    case 'lock-exam': return lockExam(ctx, values.task, values.exam)
    case 'verify-exam':
    case 'gate': return gate(ctx, values.task, values.pin, command === 'gate')
    default: return reuse(ctx, command.split(' ')[1], values)
  }
}

try {
  console.log(JSON.stringify(run(process.argv.slice(2))))
} catch (error) {
  const message = error.exitCode ? error.message : 'Check arguments, files and exclusive access'
  console.error(JSON.stringify({ error: message }))
  process.exitCode = error.exitCode ?? 1
}
