import type { SearchProvider } from './types.js'

/**
 * 链路终点：不发起任何请求，代表「当前环境无法自动检索」。
 * 调用方据此把检索域标记为 skipped，并在待核实线索里给人工检索链接。
 */
export const manualLinksProvider: SearchProvider = {
  id: 'manual-links',
  requiresKey: false,
  isAvailable: () => true,
  async search() {
    return []
  }
}