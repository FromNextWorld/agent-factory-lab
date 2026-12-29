import './isolate.mjs'
import { createInterface } from 'node:readline'
import { writeFileSync } from 'node:fs'

const [base, provider, id] = process.argv.slice(2)
const send = e => console.log(JSON.stringify(e))

for await (const line of createInterface({ input: process.stdin })) {
  const cmd = JSON.parse(line)
  if (cmd.type === 'get_state') {
    send({ type: 'response', command: cmd.type, success: true, data: { model: { provider, id } } })
  }
  if (cmd.type === 'prompt') {
    const r = await fetch(base + '/v1/responses', {
      method: 'POST',
      body: JSON.stringify({ provider, id })
    })
    process.stderr.write('factory-status ' + r.status + '\n')
    if (r.ok) {
      send({ type: 'tool_execution_start', toolName: 'write' })
      writeFileSync('result.txt', '本地模拟成品')
      send({ type: 'tool_execution_end' })
    }
    const message = {
      role: 'assistant',
      stopReason: r.ok ? 'stop' : 'error',
      usage: { totalTokens: 7 },
      errorMessage: r.status + ' ' + await r.text(),
      content: [{ type: 'text', text: '本地模拟完成' }]
    }
    send({ type: 'message_end', message })
    send({ type: 'agent_end', messages: [message] })
  }
}
