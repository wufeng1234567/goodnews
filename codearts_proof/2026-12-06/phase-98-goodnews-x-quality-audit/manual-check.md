# Phase 98 - 实测命令与输出摘要

1. **4 组 X 通道实测**：
   - `Grok for Builders Ultra 免费 申请 攻略`（`b736190e-1557-445a-b30b-17ab45949265`）：召回 7 条（精准 1 / 噪声 6），warning `X 网页补搜失败：fetch failed`。
   - `GPT Pro100 2折 优惠 OpenAI`（`0ee8675a-5418-4ac4-982d-bf51734e14fe`）：召回 3 条（精准 1 / 噪声 2），warning `X 网页补搜失败：fetch failed`。
   - `Antigravity 403 扫码 验证 解决`（`7b5f1704-35f7-40f0-ae83-90b314ba5d1b`）：召回 0 条，warning `X 网页补搜失败：fetch failed`。
   - `OpenAI Anthropic cryptography RSA 声明`（`377839e0-59a4-4315-8b0e-e483d3a844ba`）：召回 3 条（精准 3 / 噪声 0，但漏掉 `global_hot_items` 内已存的相关 X 热帖），warning `X 网页补搜失败：fetch failed`。
2. **X 深读抽检**：
   - `goodnews_read_x_tweet(2129038115826536920)`：成功拉取 GPT Pro100 2 折推文（675 赞 / 125 回复）及评论区「实测是真的」验证反馈。
   - `goodnews_read_x_tweet(2129265016436334731)`：成功拉取 OpenAI 密码学联合声明（10,966 赞 / 989 回复）及千赞社区评论。
3. **热榜与博主结构核查**：
   - `goodnews_hot_feeds(scope="global", limit=15)`：返回 15 条，含 9 条高赞 X 推文，但第 7 条为 `2026-09-09` 旧推文仍评 76 分。
   - `GET /api/v1/x/bloggers`：16 人中 14 人 `ok`、2 人 `empty`（`@deepseek_ai`、`@karpathy`），`AI 羊毛` 仅 1 人。
4. **自迭代反馈落库**：已调用 `goodnews_log_feedback` 落库。

5. **X 库精确时间分布实查（截至 2026-12-06 11:41 北京时间）**：
   - `x_blogger_posts`（共 245 条，范围 `2026-11-08 01:07` ~ `2026-12-06 10:15`）：24h 内 31 条、1~3d 83 条、3~7d 54 条、7~30d 77 条、超 30d 0 条。
   - `global_hot_items (platform='x', kept)`（共 86 条，最后抓取 `2026-12-05 18:37`）：24h 内 23 条、1~3d 59 条、3~7d 2 条、7~30d 1 条、超 30d 1 条（最旧 `2026-09-09`）。
