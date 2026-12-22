import { createPrivateKey, createPublicKey, randomBytes, generateKeyPairSync } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRelay } from './server.mjs'
import { bindIdentity } from '../src/net/identity.ts'
import { practice } from '../src/net/protocol.ts'

const root = fileURLToPath(new URL('./.local/', import.meta.url))
const config = join(root, 'config.json')
const keyPath = join(root, 'identity.pem')
const seedPath = join(root, 'identity.ml-dsa-65')
async function identity(key, seed) {
  try {
    if (key.asymmetricKeyType !== 'ed25519' || seed.length !== 32)
      throw Error('需使用 0.7.4 双签名节点身份。')
    const bytes = key.export({ format: 'der', type: 'pkcs8' })
    try {
      const secret = await crypto.subtle.importKey('pkcs8', bytes, 'Ed25519', false, ['sign'])
      return await bindIdentity(
        'relay',
        secret,
        Buffer.from(createPublicKey(key).export({ format: 'jwk' }).x, 'base64url'),
        seed,
      )
    } finally {
      bytes.fill(0)
    }
  } finally {
    seed.fill(0)
  }
}
async function init() {
  if (existsSync(keyPath) || existsSync(seedPath) || existsSync(config))
    throw new Error('已有节点身份或配置，已保留原文件。')
  mkdirSync(root, { recursive: true, mode: 0o700 })
  const { privateKey } = generateKeyPairSync('ed25519')
  const seed = randomBytes(32)
  const node = await identity(privateKey, Buffer.from(seed))
  const settings = {
    host: '127.0.0.1',
    port: 9443,
    path: '/relay',
    certificate: 'cert.pem',
    tlsKey: 'tls-key.pem',
    worlds: [practice],
    accounts: 'any',
    capacity: 32,
    maxCalls: 8,
    ttl: 1800,
    bytesPerSecond: 131072,
  }
  const options = { flag: 'wx', mode: 0o600 }
  writeFileSync(keyPath, privateKey.export({ format: 'pem', type: 'pkcs8' }), options)
  try {
    writeFileSync(seedPath, seed, options)
  } finally {
    seed.fill(0)
  }
  writeFileSync(config, JSON.stringify(settings, null, 2) + '\n', options)
  console.log('中继指纹', node.key)
  console.log('已创建', config, '。请先配置 TLS 证书、私钥和可接入范围。')
}
async function start() {
  if (!existsSync(config)) throw new Error('请先执行 npm run relay:init')
  const { host, port, certificate, tlsKey, worlds, accounts, capacity, maxCalls, ttl, bytesPerSecond, path } =
    JSON.parse(readFileSync(config, 'utf8'))
  if (!host || typeof host !== 'string' || !Number.isInteger(port) || port < 1 || port > 65535)
    throw new Error('请明确填写监听地址与端口。')
  if (!existsSync(seedPath)) throw Error('缺少 ML-DSA-65 身份文件，旧中继请保留原目录并另行初始化 0.7.4。')
  const key = await identity(createPrivateKey(readFileSync(keyPath)), readFileSync(seedPath))
  const tls = { cert: readFileSync(resolve(root, certificate)), key: readFileSync(resolve(root, tlsKey)) }
  const node = createRelay({ key, tls, worlds, accounts, capacity, maxCalls, ttl, bytesPerSecond, path })
  await node.listen(port, host)
  console.log('仅提供信令 · 监听', host, port, path, '· 中继指纹', node.id)
  const close = () => {
    void node.close().then(() => console.log('已停止中继，临时登记已清空。'))
  }
  process.once('SIGINT', close)
  process.once('SIGTERM', close)
}
try {
  if (process.argv[2] === '--init') await init()
  else await start()
} catch (e) {
  console.error('中继启动失败。', e.code === 'ENOENT' ? '请核对配置中的密钥、证书文件名。' : e.message)
  process.exitCode = 1
}
