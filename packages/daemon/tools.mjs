import { Type } from 'typebox'
import { mkdirSync, readFileSync, writeFileSync, statSync } from 'node:fs'
import { dirname } from 'node:path'
import { safe, shell } from './files.mjs'

export default function install(pi) {
  const str = Type.String(), root = process.cwd()
  const add = (name, description, fields, run) => pi.registerTool({
    name,
    label: name,
    description,
    parameters: Type.Object(fields),
    async execute(_id, args, signal) {
      try {
        const result = await run(args, signal)
        return { content: [{ type: 'text', text: result || '完成' }], details: {} }
      } catch {
        throw Error('操作失败，请检查相对路径、文件大小和命令范围')
      }
    }
  })
  function read(path) {
    const p = safe(root, path)
    if (statSync(p).size > 256000) throw Error()
    return readFileSync(p, 'utf8')
  }
  function write(path, content) {
    if (Buffer.byteLength(content) > 1000000) throw Error()
    const p = safe(root, path)
    mkdirSync(dirname(p), { recursive: true })
    writeFileSync(p, content)
    return '已写入 ' + path
  }
  add('read', 'Read UTF-8 text using a relative path', { path: str }, a => read(a.path))
  add('write', 'Write UTF-8 text using a relative path', { path: str, content: str }, a => write(a.path, a.content))
  add('edit', 'Replace one unique substring', { path: str, oldText: str, newText: str }, a => {
    const parts = read(a.path).split(a.oldText)
    if (!a.oldText || parts.length !== 2) throw Error()
    return write(a.path, parts.join(a.newText))
  })
  add('bash', 'Safe Bash subset: pwd, ls, cat FILE, mkdir DIR, test -f/-e/-s FILE, wc -l/-c FILE, grep -qF TEXT FILE, node --check FILE; chain with &&.', { command: str }, async (a, signal) => {
    const r = await shell(a.command, root, signal)
    return 'exit ' + r.code + '\n' + r.out
  })
}
