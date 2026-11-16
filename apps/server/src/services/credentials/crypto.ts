import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const KEY_BYTES = 32
const KEY_FILE = '.secret-key'
const PREFIX = 'v1'

export class SecretBox {
  private readonly key: Buffer

  constructor(dataDir: string) {
    const keyPath = join(dataDir, KEY_FILE)
    if (existsSync(keyPath)) {
      this.key = Buffer.from(readFileSync(keyPath, 'utf8').trim(), 'base64')
    } else {
      mkdirSync(dataDir, { recursive: true })
      const generated = randomBytes(KEY_BYTES)
      writeFileSync(keyPath, generated.toString('base64'), { mode: 0o600 })
      this.key = generated
    }

    if (this.key.length !== KEY_BYTES) {
      throw new Error('本地密钥文件损坏，请备份后删除 data/.secret-key 重新生成')
    }
  }

  encrypt(plain: string): string {
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', this.key, iv)
    const encrypted = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
    const tag = cipher.getAuthTag()
    return [
      PREFIX,
      iv.toString('base64'),
      tag.toString('base64'),
      encrypted.toString('base64')
    ].join(':')
  }

  decrypt(payload: string): string {
    const parts = payload.split(':')
    if (parts.length !== 4 || parts[0] !== PREFIX) {
      throw new Error('密文格式不支持')
    }
    const iv = Buffer.from(parts[1] ?? '', 'base64')
    const tag = Buffer.from(parts[2] ?? '', 'base64')
    const data = Buffer.from(parts[3] ?? '', 'base64')

    const decipher = createDecipheriv('aes-256-gcm', this.key, iv)
    decipher.setAuthTag(tag)
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8')
  }
}

export function maskSecret(secret: string): string {
  if (secret.length <= 8) return '****'
  return `${secret.slice(0, 3)}****${secret.slice(-4)}`
}
