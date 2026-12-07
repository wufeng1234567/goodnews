import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { GoodNewsHttpClient } from './client.js'
import { createGoodNewsMcpServer } from './server.js'

async function main() {
  const client = new GoodNewsHttpClient()
  const server = createGoodNewsMcpServer(client)
  const transport = new StdioServerTransport()

  const shutdown = async () => {
    try {
      await server.close()
    } catch {
      // ignore close errors
    }
    process.exit(0)
  }

  process.on('SIGINT', () => void shutdown())
  process.on('SIGTERM', () => void shutdown())

  await server.connect(transport)
  console.error('[goodnews-mcp] Stdio MCP server listening')
}

main().catch((err) => {
  console.error('[goodnews-mcp] Fatal error:', err)
  process.exit(1)
})
