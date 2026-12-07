# Phase 99 - Prompt 记录

- 时间：2026-12-06 11:42
- 用户原始需求：
  > ok 修复4个代码级问题 并且优化提示词显示 在mcp传过来的数据那边 要写好对呀的信息的时间 总之agent输出出来的新闻要有时间
- 拆解目标：
  1. 打通 `x_blogger_posts.quoted_text` 与 `global_hot_items(platform='x')` 联合检索。
  2. 收紧本地 X 检索核心实体硬锚点，消除泛词噪声与过度放宽时间窗。
  3. 排查修复 `X 网页补搜失败：fetch failed` 与 `goodnews_x_refresh` 返回 `totalItems: 0`。
  4. 为 `global_hot_items` 增加时间衰减，防止数月前旧帖长期霸榜。
  5. MCP 输出数据统一补充可读发布时间（`publishedTime` + `age` + `fetchedAt`/`serverTime`），并同步更新 MCP Prompts、双宿主 Skill 与插件规则，强制要求 Agent 输出每条新闻/推文必须带发布时间。
