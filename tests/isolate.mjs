// Every test process has a strict loopback-only network boundary and no real credentials.
import net from 'node:net'
delete process.env.OPENAI_API_KEY
delete process.env.HTTPS_PROXY
delete process.env.HTTP_PROXY
process.env.FACTORY_ISOLATED_TEST = '1'
const connect = net.Socket.prototype.connect
net.Socket.prototype.connect = function (...args) {
  const [target] = Array.isArray(args[0]) ? args[0] : args
  const host = typeof target === 'object' ? target.host : args[1]
  const local = host === '127.0.0.1' || host === '::1' || host === 'localhost'
  if (!local) throw Error('隔离测试禁止连接外部地址: ' + host)
  return connect.apply(this, args)
}
