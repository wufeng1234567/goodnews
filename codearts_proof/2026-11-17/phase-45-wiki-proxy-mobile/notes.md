# 实现记录（2026-11-17，phase-45）

## 一、改动清单

| 文件 | 改动 |
|---|---|
| `services/wiki/service.ts` | 新增代理检测与 `wikiFetch`；百度改抓移动版；标题去拼音；引用编号清洗 |
| `tests/wiki.test.ts` | 新增移动版解析、引用数字清洗两条用例 |

## 二、代理方案

```ts
function resolveProxyUrl(): string | null {
  // 1. HTTPS_PROXY / HTTP_PROXY
  // 2. Windows 注册表 Internet Settings（ProxyEnable=1 才生效）
}

function wikiFetch(url, init) {
  const dispatcher = proxyAgent()
  return fetch(url, { ...init, ...(dispatcher ? { dispatcher } : {}) })
}
```

- `ProxyAgent` 懒加载并缓存，避免每个请求都新建连接池；
- 只在 `wiki` 服务内生效，不影响国内检索链路；
- 关闭 VPN 后注册表 `ProxyEnable` 变 0，自动回退直连。

## 三、百度移动版结构

移动版是 Next.js 渲染，类名带哈希：

| 内容 | 选择器 |
|---|---|
| 标题 | `[class*="lemmaTitle"]` |
| 摘要 | `[class*="summary"]`（第一个） |
| 简介 | `[class*="lemmaDesc"]` |

用 `[class*="summary"]` 而不是固定类名，避免哈希变化导致解析失效。

## 四、为什么不用 Playwright

- 用户明确要求；
- 移动版页面是 SSR，HTML 里已有完整摘要，纯 HTTP 就能拿到；
- Playwright 要维护浏览器进程与 profile，对「查一个词条」这种轻量场景太重。

## 五、坑

1. **Node 不读系统代理**：这是维基一直 timeout 的真正原因，不是维基封了；
2. **百度桌面版 403 是风控**：换 UA、加 Referer 都无效，但移动版域名直接 200；
3. **移动版类名带哈希**：必须用 `[class*=]` 模糊匹配；
4. **标题带拼音**：`咖啡[kā fēi]` 需要在展示前去掉方括号内容；
5. **摘要带引用编号**：`。55全球` 这类需要清洗，否则读起来像乱码。

## 六、已知限制

- 代理检测依赖 Windows 注册表，macOS/Linux 只认环境变量；
- 代理端口变更后需要重启进程（`proxyAgent` 有缓存）；
- 维基在无代理环境仍会 timeout，会如实标注，不伪装成功。