# AI 交互摘要（2026-11-17，phase-45）

## 实测发现

1. **Node 不走系统代理**：VPN 已开，但 `en.wikipedia.org` 与 `google.com` 在 Node 里仍是 `fetch failed`。
2. 查注册表确认系统代理为 `127.0.0.1:7897`（`ProxyEnable=1`）。
3. 用 undici `ProxyAgent('http://127.0.0.1:7897')` 访问维基，中英文 API 都返回 200。
4. 百度百科：
   - `baike.baidu.com/item/咖啡` → 403
   - `baike.baidu.com/search/word` → 403
   - **`wapbaike.baidu.com/item/咖啡` → 200，369KB**

## 实现

### 1. 代理自动检测

- 优先读 `HTTPS_PROXY` / `HTTP_PROXY` 环境变量；
- Windows 下回退读注册表 `Internet Settings`，确认 `ProxyEnable=1` 后取 `ProxyServer`；
- 懒加载并缓存 `ProxyAgent`，所有百科请求走统一 `wikiFetch()`；
- 没有代理时直连，不报错。

### 2. 百度改抓移动版

- URL 从 `baike.baidu.com` 改为 `wapbaike.baidu.com`；
- 解析 CSS Modules 类名：`[class*="lemmaTitle"]`、`[class*="summary"]`、`[class*="lemmaDesc"]`；
- 兼容旧桌面结构（`.lemma-summary`）；
- 移动版不可用时仍回退搜索摘要。

### 3. 清洗增强

- 标题去掉拼音：`咖啡[kā fēi]` → `咖啡`；
- 去掉百度引用编号：`饮品。55全球` → `饮品。全球`，规则只在标点后、汉字前删 1–3 位数字。

## 真实结果（VPN 开启）

```
[咖啡]
wikipedia: ok  title=咖啡  summary=咖啡（英語：coffee）是…
baidu:     ok  title=咖啡  summary=咖啡（Coffee）是以咖啡属植物成熟种子…

[人工智能]
wikipedia: ok  title=人工智能  summary=人工智能（英語：artificial intelligence…）
baidu:     ok  title=人工智能  summary=人工智能（Artificial Intelligence，缩写AI）是研究、开发…
```

## 验证

- `tests/wiki.test.ts` 11 条全过（新增移动版解析、引用数字清洗）；
- 全量 25 文件 / 176 用例通过，typecheck / lint / build 全绿。