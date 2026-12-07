import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { GoodNewsClient } from './client.js'
import { registerGoodNewsPrompts } from './prompts.js'
import { registerGoodNewsTools } from './tools.js'

/** 创建并装配完整的 GoodNews MCP Server（Tools + Method Prompts）。 */
export function createGoodNewsMcpServer(client: GoodNewsClient): McpServer {
  const server = new McpServer({
    name: 'goodnews',
    version: '0.1.0'
  })

  registerGoodNewsTools(server, client)
  registerGoodNewsPrompts(server)

  return server
}
