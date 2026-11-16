import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { ApiError } from '@goodnews/contracts'

const ALLOWED_HOSTNAMES = new Set(['127.0.0.1', 'localhost', '::1'])
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])

function normalizeHostname(raw: string): string {
  return raw.toLowerCase().replace(/^\[|\]$/g, '')
}

function parseHost(hostHeader: string): string | null {
  try {
    const url = new URL(`http://${hostHeader}`)
    return normalizeHostname(url.hostname)
  } catch {
    return null
  }
}

function isAllowedOrigin(origin: string): boolean {
  try {
    const url = new URL(origin)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return false
    return ALLOWED_HOSTNAMES.has(normalizeHostname(url.hostname))
  } catch {
    return false
  }
}

function reject(request: FastifyRequest, reply: FastifyReply, message: string) {
  const body: ApiError = {
    code: 'FORBIDDEN',
    message,
    retryable: false,
    suggestion: '仅允许通过本机地址访问；跨站写请求已被拒绝',
    requestId: request.id
  }
  return reply.code(403).send(body)
}

export function registerSecurity(app: FastifyInstance): void {
  app.addHook('onRequest', async (request, reply) => {
    const host = request.headers.host
    const hostname = host ? parseHost(host) : null
    if (!hostname || !ALLOWED_HOSTNAMES.has(hostname)) {
      return reject(request, reply, 'Host 不被允许')
    }

    if (SAFE_METHODS.has(request.method)) return

    const origin = request.headers.origin
    if (!origin || origin === 'null' || !isAllowedOrigin(origin)) {
      return reject(request, reply, 'Origin 缺失或不被允许')
    }

    const site = request.headers['sec-fetch-site']
    if (site && site !== 'same-origin' && site !== 'none') {
      return reject(request, reply, '跨站请求被拒绝')
    }
  })
}
