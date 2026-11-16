# Phase 6 真实样本（统一验收用例）

时间：2026-11-16
说明：以下链接由用户提供，作为三平台采集的统一验收用例。小红书 `xsec_token` 已脱敏。

| # | 平台 | 链接 | 预期 | 实测结果 |
|---|------|------|------|----------|
| 1 | Bilibili | `https://www.bilibili.com/video/BV1oWss6FEkC/` | 详情 + 一级评论 + 楼中楼 | **200**；标题「老黄裤腰带一松，蒸发四千亿！断尾求生为何变成了连根拔起？【乌鸦校尉】」；作者「乌鸦校尉CaptainWuya」；10 条评论；无 warning |
| 2 | 抖音 | `https://www.douyin.com/jingxuan?modal_id=7706972902813420838` | 一级评论可用；详情需 websign → AUTH_REQUIRED | **200**；10 条一级评论；warning `douyin_detail_unavailable`；标题为占位「抖音视频 7706972902813420838」 |
| 3 | 小红书 | `https://www.xiaohongshu.com/explore/6a244673000000002003acdc?xsec_token=ABV4****` | 纯 Cookie 无签名 → CAPABILITY_UNAVAILABLE | **409**；`code=CAPABILITY_UNAVAILABLE`；未产生假数据 |

## 实测命令

```bash
POST /api/v1/comments/fetch
{ "url": "<上表链接>", "maxComments": 10, "includeReplies": <bilibili 为 true，其余 false> }
```

## 修复记录

1. **小红书被误判为 B 站（已修）**
   - 现象：小红书链接返回 422 `EMPTY_RESULT: Bilibili 接口错误：请求错误`。
   - 原因：`xsec_token` 值以 `ABV4...` 开头，命中 B 站 `BV[0-9A-Za-z]{10}` 正则。
   - 修复：`parseBilibiliUrl` 先校验域名 `bilibili.com`，再匹配 `/video/BV...`；新增回归测试。
2. **抖音精选页链接（已修）**
   - `https://www.douyin.com/jingxuan?modal_id=<id>` 不含 `/video/`，原解析返回 null。
   - 修复：补充 `modal_id` 查询参数解析；新增测试。

## 结论

- Bilibili：完整可用（详情、一级评论、楼中楼、三格式导出）。
- 抖音：一级评论可用；详情按设计返回 `AUTH_REQUIRED`（缺 secsdk localStorage）。
- 小红书：按设计返回 `CAPABILITY_UNAVAILABLE`（需页面签名），登录态仍可保存。
## 补充实测（同一批样本）

- **Bilibili 三格式导出**：md 1399 B / xlsx 8933 B / txt 1350 B，均 `completed` 且可下载。
- **抖音分页任务**：job `4a0e81b3`，progress 44 → 100，total 100，cursor 100，status `completed`。
- **Agent 多步（B 站样本）**：`collect_comments → evaluate_content → export_report`，
  blocks 为 `comment_table / evaluation_card / export_card`，最终状态 `completed`。
- **取消回归修复**：SSE 路由曾监听 `request.raw` 的 `close`，请求体读完即触发，
  导致正常运行被标记 `cancelled`；已改为监听 `reply.raw` 的 `close` 并检查
  `writableEnded`，正常结束不取消、客户端提前断开才取消。