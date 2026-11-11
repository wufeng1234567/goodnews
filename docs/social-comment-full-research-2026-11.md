# Bilibili / 抖音 / 小红书：单条内容完整评论采集调研与实验报告

> 调研与实测时间：2026-11-11（Asia/Shanghai）
> 样本：
> - Bilibili：`BV1MN4y177PB`（aid `898762590`，平台 `stat.reply=68,898`）
> - 抖音：`7690992782325240232`（平台声明评论总量约 `247,856`）
> - 小红书：2026-10-23 公开文章中的 5 条 `xhslink.cn` 分享短链，以及香港渔护署官方账号主页；因本地小红书登录态已失效，XHS 只完成了“签名层/游客层”部分实测
>
> 环境：Windows；后端 Python 3.11.6（`D:\goodnews\backend\.venv`）；Node v22.20.0；httpx；Playwright 仅用于读取登录 Cookie/生成测试夹具，未作为任何正式采集方案。本轮没有启动或重启前端 Vite，也没有新开重复的前后端终端；实验脚本全部在 `D:\goodnews\.research`。
>
> 落地状态（2026-11-11）：B1/B2 已实现于 [bilibili.py](<../backend/app/platforms/bilibili.py>)；D1/D2 已实现于 [douyin.py](<../backend/app/platforms/douyin.py>)（一级/楼中楼优先匿名占位签名，失败自动切本地 bdms `a_bogus`；详情使用本地 Node secsdk，楼中楼使用登录 sessionid）；XHS X1 尚未接入默认链路，现有 [xiaohongshu.py](<../backend/app/platforms/xiaohongshu.py>) 仍为登录态浏览器 XHR。

## 0. 结论摘要

1. **Bilibili 当前最完整的路线不是 WBI，而是未签名的 `/x/v2/reply/main` 时间序（`mode=2`）cursor 分页 + `/x/v2/reply/reply` 楼中楼分页。** 实测把 `BV1MN4y177PB` 的主评论跑到 `is_end=true`：2,544 页、50,839 条唯一主评论、0 重复、498.4 秒；平台 `all_count=68,898`（含楼中楼），差值约 18,059 条楼中楼。WBI 路线能通，但 `reply/wbi/main` 的 `mode=3` 热门序只返回约 2,970 条主评论，**不是全量**。
2. **抖音当前存在一个比“本地生成 a_bogus”更简单的入口：`comment/list` 只要求 URL 里存在 `a_bogus` 参数（值甚至可以是空串或 `1`），并要求一个有效的 `ttwid` Cookie；不需要登录、不需要浏览器、不需要真实签名。** 实测新注册匿名 `ttwid` 后，`count=50, cursor` 翻到 10,000，拿到 9,648 条唯一一级评论，70.8 秒（约 8,175 条/分钟）；`comment/list/reply` 则额外要求有效 `sessionid`（登录 Cookie）。这推翻了“非真实浏览器一定静默空体”的旧判断，但属于平台当前宽松点，随时可能收紧。
3. **小红书的签名层不是唯一门槛，登录态和 `xsec_token` 绑定才是。** `xhshow` 0.2.0 能通过公开 `homefeed/category` 的签名校验，但评论接口仍返回 406；`Spider_XHS` 的完整 `b1 + MNS + X-S-Common` 纯算签名能把评论接口的响应从 406 降到业务码 300031（“当前笔记暂时无法浏览”），说明签名层已通过，但本轮没有有效的小红书登录态/笔记 token，无法完成“拿到评论数据”的端到端实测。`x-rap-param` 在 2026-09 的 RAP 白名单里**不包含** `comment/page` 和 `comment/sub/page`，所以“缺 x-rap-param 导致评论 406”这个假设不成立。
4. **工程结论**：B 站优先投资未签名 `/reply/main` 时间序；抖音优先投资“匿名 ttwid + `a_bogus` 占位”的纯 HTTP 路线，登录账号只用于楼中楼；小红书优先投资带真实登录 Cookie 的 `Spider_XHS` 纯算路线，否则直接采购商业接口。浏览器自动化只能作为速度基准，不能进入正式方案。

---

## 1. 对比表

> 说明：`实测可行性` 中 A=实测可完成目标、B=实测可用但受风控/登录限制、C=部分实测或理论可行未完成端到端、D=判死。`完整度上限` 是本轮样本上的实测值或明确的理论边界，不是平台承诺。

| 方案编号 | 平台 | 数据来源（API / 本地JS执行 / 纯算 / 其他） | 签名处理方式 | 是否需要浏览器进程 | 主评论翻页机制 | 楼中楼展开机制 | 实测可行性 | 完整度上限 | 维护成本 | 风控/封号风险 | 吞吐速度量级 |
|---|---|---|---|---|---|---|---|---|---|---|---|
| B1 | Bilibili | API（纯 HTTP） | 无签名；`/x/v2/reply/main` 匿名可通 | 否 | cursor：`pagination_str={"offset": next_offset}`；`cursor.is_end` 终止 | `/x/v2/reply/reply?root=...&pn=...&ps=20`；`page.count` 终止 | **A（主评论实测全量）** | 主评论 50,839 条（`is_end=true`）；单 root 641/641；`all_count=68,898` 含楼中楼 | 低 | 中：连续 2,544 页后触发 `-412` | 约 6,000 条/分钟单会话；生产建议 2–4 QPS |
| B2 | Bilibili | API + 本地 WBI 纯算 | `w_rid=md5(sorted_query+mixin_key)`、`wts`；mixin_key 来自 `nav.wbi_img` | 否 | 同 B1，但走 `/x/v2/reply/wbi/main` | 同 B1 | **B（签名实测可通；WBI 全量未跑）** | `/reply/main` 热门序 2,970 条；WBI 前 30 页 570 条全部落在该热门集合内，推断同约 3,000 条；`mode=2` 理论同 B1 | 中 | 中：mixin key 轮换/`-403` | 约 6,000 条/分钟 |
| B3 | Bilibili | API（旧版 `/x/v2/reply`） | 无签名 | 否 | `pn/ps`，`ps` 最大 20 | `/x/v2/reply/reply` | **B（可通但封顶）** | `pn≈251`（offset≈5,000）后 `-400 max offset exceeded`，约 5,020 条 | 低 | 中 | 约 3,000 条/分钟 |
| B4 | Bilibili | 浏览器 XHR（基准） | 页面自身完成 | 是 | 滚动/点击触发 | 点击展开 | 基准可用 | 取决于页面实际加载 | 高 | 中 | 约数百条/分钟 |
| B5 | Bilibili | 第三方/商业 API | 供应商 | 否 | 供应商 | 供应商 | 未测试（理论） | 供应商承诺 | 低 | 低（合规采购） | 供应商决定 |
| D1 | 抖音 | API（纯 HTTP） | **当前只校验 `a_bogus` 参数存在，不校验值**；有效 `ttwid` 必需 | 否 | `cursor + count=50`；`has_more/cursor` | `/aweme/v1/web/comment/list/reply/`，需 `sessionid`，`cursor+count=50` | **A（主评论实测 10,000；楼中楼 3,137/3,241）** | 一级评论至少 10,000；平台声明 247,856；楼中楼 3,137/3,241（差值为删除/过滤） | 低 | 高：利用宽松点，可能随时收紧/封 IP | 约 8,000 条/分钟单会话 |
| D2 | 抖音 | API + 本地 JS 执行（Node bdms） | 本地 `bdms` JSVMP 生成有效 `a_bogus`；0.14–0.18 秒/次 | 否 | 同 D1 | 同 D1 | **B（实测有效；签名非瓶颈）** | 同 D1 | 中高：需跟踪 bdms/webmssdk 版本 | 中 | 约 8,000 条/分钟（签名不是瓶颈） |
| D3 | 抖音 | 浏览器 XHR（基准） | 页面 SDK 生成 | 是 | 页面滚动 | 点击“展开更多” | 基准可用 | 实测 `max=100` 约 108 条/23 秒 | 高 | 中 | 约 300–500 条/分钟 |
| D4 | 抖音 | 旧 `iesdouyin` API | 无 | 否 | 忽略 cursor | 无 | **D（判死）** | 固定约 11 条 | 低 | 低 | 不适用 |
| D5 | 抖音 | 官方开放平台 API | OAuth/企业 Token | 否 | 官方 cursor | 官方字段 | 未测试（需资质） | 以授权范围为准 | 中 | 低 | 官方配额 |
| D6 | 抖音 | 第三方数据 API | 供应商 | 否 | 供应商 | 供应商 | 未测试（理论） | 供应商承诺 | 低 | 低（采购） | 供应商决定 |
| X1 | 小红书 | API + 本地 JS 执行（Spider_XHS vendored；Node 子进程） | `x-s`/`x-t`/`x-s-common`/`x-rap-param` + `b1`/MNS/DSL/`profileData` | 否 | `cursor` + `has_more`；`comment/page` | `comment/sub/page`，`cursor` + `sub_comment_has_more` | **C（签名层通过，数据层被登录/token 挡住）** | 有有效登录 Cookie + 有效 `xsec_token` 时理论全量；本轮未完成 | 高：XHS 版本更新频繁 | 高：登录态/风控/封号 | 理论约 600–2,000 条/分钟（未验证） |
| X2 | 小红书 | 纯算（Python `xhshow`） | `x-s`/`x-s-common`/`x-rap-param`；不含完整 b1/MNS 会话 | 否 | 同 X1 | 同 X1 | **D（评论接口 406）** | 0（当前评论接口不可用） | 中 | 高 | 0 |
| X3 | 小红书 | 浏览器 XHR（基准） | 页面 `_webmsxyw` | 是 | 页面滚动 | 点击展开 | 基准可用（需真实登录+headful） | 首屏约 10 条，`has_more=true`；游标重放 406/461 | 高 | 高 | 约 100–300 条/分钟 |
| X4 | 小红书 | 第三方/商业 API | 供应商 | 否 | 供应商 | 供应商 | 未测试（理论） | 供应商承诺 | 低 | 低（采购） | 供应商决定 |
| X5 | 小红书 | 旧版/移动端旁路 | 无/未知 | 否 | 无 | 无 | **D（实测 404/500/406）** | 0 | 低 | 高 | 0 |

---

## 2. Bilibili

### 2.1 平台现状与样本

- 样本视频：`BV1MN4y177PB`，`aid=898762590`，平台 `stat.reply=68,898`。
- 账号：本地 `bilibili.json` 为登录态（`SESSDATA` / `bili_jct` / `DedeUserID` 均存在，`nav` 返回 `isLogin=true`）。
- 关键发现：`api.bilibili.com/x/v2/reply/main` **匿名、无 w_rid 也能返回第一页**；`/x/v2/reply/wbi/main` 匿名返回 `-403 访问权限不足`，说明 WBI 只保护带 `/wbi/` 的路径，不是评论的唯一入口。

### 2.2 B1：未签名 `/x/v2/reply/main` 时间序 + `/x/v2/reply/reply`

**技术原理**

`/x/v2/reply/main` 是 B 站评论区的 cursor 接口，返回 `data.replies`（主评论）和 `data.cursor.pagination_reply.next_offset`。`mode=2` 为时间序，`mode=3` 为热门序。请求：

```text
GET https://api.bilibili.com/x/v2/reply/main
  ?oid={aid}&type=1&mode=2
  &pagination_str={"offset":""}          # 后续页填上一页 next_offset
  &plat=1
```

**前置条件**

- 只需要普通 `User-Agent` / `Referer`；第一页无需 Cookie。
- 要跑完数万条必须登录 Cookie：匿名连续翻到约 152 页、2,964 条时返回 `-412 request was banned`；登录态可以跑到 `is_end=true`。
- `aid` 必须是数字，不是 BV 号。

**翻页机制**

- 第一页 `pagination_str={"offset":""}`。
- 后续页 `pagination_str={"offset":"<上一页 cursor.pagination_reply.next_offset>"}`。
- 终止条件：`cursor.is_end=true` 或 `next_offset` 为空。
- 实测：2,544 页、50,839 条唯一主评论、0 重复、498.4 秒、无错误；`cursor.is_end=true`。
- 页面大小约 20 条/页（个别页 13–19 条，属于平台排序/过滤后的自然波动）。

**楼中楼展开机制**

- 对每个主评论的 `rpid_str` 调：
```text
GET https://api.bilibili.com/x/v2/reply/reply
  ?type=1&oid={aid}&root={rpid_str}&pn={page}&ps=20&sort=2
```
- `data.page.count` 是该 root 的回复总数；`data.replies` 每页最多 20 条。
- `ps` 传 30/50/100 时服务端仍只返回 20 条（静默截断），所以固定 `ps=20`。
- 实测 root `284578205200`：`rcount=641`，33 页，641 条唯一回复，0 重复，6.06 秒。
- 全量主评论 50,839 条；`all_count=68,898` 是总评论数（含楼中楼），所以该样本楼中楼约 18,059 条。

**实测判断**

- **A（实测全量）**：主评论可以到 `is_end`；单 root 楼中楼可以到 `page.count`。
- 这是当前 B 站最完整、最简单的路线，**不需要 WBI**。

**已知失败模式**

- 高频连续请求后 `-412 request was banned`；实测跑完 2,544 页后，后续请求立即被 ban。需要限速、冷却、IP/账号轮换。
- `-403`：Cookie 失效或请求被识别为异常；`-400 max offset exceeded`：旧版 `/x/v2/reply` 的 offset 上限。
- 评论区关闭/视频被删：`code 12002/12009` 或空 `replies`。
- 平台删除/审核/折叠的评论不会出现在接口里，任何方案都无法拿回。

**维护成本 / 风险 / 吞吐**

- 维护成本：低。接口无签名、字段稳定；只需监控 `-412/-403` 和 `is_end`。
- 合规/封号风险：中。属于公开 Web API，但高频/大规模仍违反平台条款和频率限制；登录 Cookie 可能被风控。
- 吞吐：单会话实测 50,839 条/498 秒 = 约 102 条/秒（约 6,120 条/分钟）；生产建议 2–4 QPS，约 2,400–4,800 条/分钟。

### 2.3 B2：WBI `/x/v2/reply/wbi/main` + `/x/v2/reply/reply`

**技术原理**

WBI 是 B 站的 Web 请求签名：从 `https://api.bilibili.com/x/web-interface/nav` 的 `data.wbi_img.img_url/sub_url` 取 `img_key/sub_key`，用固定的 64 位置换表生成 `mixin_key`（取前 32 位），对排序后的 query 做 MD5：

```text
mixin_key = ''.join((img_key + sub_key)[i] for i in MIXIN_KEY_ENC_TAB)[:32]
query = urlencode(sorted(params))        # 过滤 !'()* 字符
w_rid = md5(query + mixin_key).hexdigest()
wts = 当前时间戳（本实验发现服务端不校验新鲜度）
```

**前置条件**

- 需要 `w_rid`、`wts`；`/wbi/main` 匿名不带签名返回 `-403 访问权限不足`。
- 登录 Cookie 不是 WBI 算法本身的要求，但深翻页需要登录态。

**翻页 / 楼中楼**

- 与 B1 相同的 `pagination_str` cursor；楼中楼同样走 `/x/v2/reply/reply`。
- 实测 WBI 签名可通，`nav` 两次取 key 一致；错误 mixin 返回 `-403`。
- **`/reply/main` 的热门序（`mode=3`）在 151 页后 `is_end=true`，只有 2,970 条主评论**；WBI 前 30 页的 570 条全部包含在这个热门集合里，说明 WBI 热门序是同一数据集；WBI 热门全量本轮未单独跑完，按同数据集推断约 3,000 条，不能当作全量。WBI `mode=2` 理论上同 B1，但本轮未跑完整（B1 已足够证明）。
- `wts` 偏移 ±7 天、±1 年、乃至 `now+9999999999` 都返回 `code=0`，说明当前服务端**不校验 wts 新鲜度**；真正会失效的是 `mixin_key` 轮换（常见为按日更新，本轮未跨日实测）。

**实测判断**

- **B（实测可通，但热门序不全）**。
- 不作为首选：比 B1 多一层签名和 key 轮换维护；评论数据同源；热门序（同数据集）约 3,000 条，不能做全量。

**已知失败模式**

- `-403 访问权限不足`：mixin_key 过期、w_rid 错误、wts 缺失。
- 服务端 key 轮换：需要重新请求 `nav`；旧 `w_rid` 全部失效。
- 深翻页同样触发 `-412`；建议与 B1 相同的限速。

**维护成本 / 风险 / 吞吐**

- 维护成本：中（key 缓存、轮换、签名校验）。
- 风险：中；吞吐同 B1，约 6,000 条/分钟。

### 2.4 B3：旧版 `/x/v2/reply` 层级分页

- 原理：`GET /x/v2/reply?type=1&oid={aid}&pn={page}&ps=20&sort=0`；`data.page` 提供页码/页大小/计数（本样本 `count=68,898`，与 `stat.reply` 同量级）。
- 实测：`pn=100/200/250/251` 可返回数据；`pn=260`（offset=5,180）返回 `-400 max offset exceeded`；上限约 `offset≈5,000`（约 5,020 条主评论）。
- 结论：**B（可通但封顶）**，不能作为全量路线；只适合小视频或预览。
- `ps>20` 返回 `-400`；固定 20。

### 2.5 B4/B5：浏览器 XHR 与第三方 API

- B4 浏览器 XHR/Playwright：能拿到页面实际加载的评论，但速度受滚动/渲染限制；本项目的旧基线约 108 条/23 秒（抖音）与 B 站类似量级。按硬约束只作为速度对照，不进入推荐结论。
- B5 第三方/商业 API：未测试；如果要求 SLA/绝对全量，可评估官方合作或合规数据供应商。

### 2.6 Bilibili 硬天花板

- **不是签名不可复现**：WBI 已本地纯算通过。
- **不是接口不返回**：`/reply/main` `mode=2` 实测到 `is_end`，50,839 条主评论；`all_count=68,898` 含楼中楼，单 root 641 条可完整分页。
- **真正的天花板**：
  1. 平台删除/审核/折叠的评论不返回；
  2. `-412` 频率封禁：连续 2,544 页后触发；
  3. 未登录只能看少量主评论（旧 `/x/v2/reply` 匿名仅 3 条；`/reply/main` 匿名约 3,000 条后 ban）；
  4. 热门排序只给约 3,000 条，必须用时间序 cursor 才能全量。
- 因此 B 站“绝对全量”的上限是**平台侧删除/审核 + 账号/IP 频率限制**，不是签名。

---

## 3. 抖音

### 3.1 平台现状与样本

- 样本视频：`7690992782325240232`；页面/接口声明评论总量约 `247,856`（会随新评论小幅变化）。
- 登录态：本地 `douyin.json` 有有效 `sessionid`、`ttwid`、`UIFID`、`s_v_web_id` 等 Cookie。
- 关键发现：`comment/list` 不需要登录；新注册一个匿名 `ttwid` 就能取一级评论。`comment/list/reply` 需要有效 `sessionid`（登录账号）。

### 3.2 D1：匿名 `ttwid` + `a_bogus` 占位（当前最优）

**技术原理**

抖音 Web 评论接口：

```text
GET https://www.douyin.com/aweme/v1/web/comment/list/
  ?aweme_id={id}&cursor={cursor}&count=50&item_type=0
  &device_platform=webapp&aid=6383&channel=channel_pc_web
  &pc_client_type=1&version_code=190500&version_name=19.5.0
  &cookie_enabled=true&browser_name=Chrome&browser_version=120.0.0.0
  &platform=PC&...&a_bogus={任意非空}
Cookie: ttwid={有效匿名 ttwid}
```

**关键实测**

- 不带 Cookie、或 `ttwid` 伪造/为空：HTTP 200，**响应体长度 0**（静默空体）。
- 带一个真实 `ttwid`（浏览器或 `ttwid/union/register` 新注册）：正常返回 `status_code=0`、`comments`、`cursor`、`has_more`、`total`。
- **`a_bogus` 只需要“参数存在”**：`a_bogus=""`、`a_bogus=1`、`a_bogus=AAAA...` 都能返回数据；完全不传 `a_bogus` 才返回空体。
- `msToken`、`UIFID` 不是必需；`sessionid` 也不是一级评论必需。
- 匿名 `ttwid` 注册接口（无需登录）：
```text
POST https://www.douyin.com/ttwid/union/register/
Content-Type: application/json
{"region":"cn","aid":6383,"needFid":false,"service":"www.douyin.com","union":true}
→ Set-Cookie: ttwid=1%7C...（127 字符）
```
- 实测新建 `ttwid` 后，一级评论接口立即返回 20 条、`total=247,859`。

**翻页机制**

- `cursor=0` 开始；`count=50`（**服务端最大有效 50**）。
- 下一页 `cursor` 用响应里的 `cursor`；`has_more=1` 继续。
- 实测：200 页 × 50 = cursor 10,000，9,648 条唯一一级评论，117 条重复，70.8 秒（约 8,175 条/分钟），没有 900 条硬上限。
- 社区 `MediaCrawler` issue #945 声称“抖音一级评论最多 900 条”；本轮用上述纯 HTTP 方法跑到 cursor=10,000，**该说法不成立/至少不适用于本方法**。

**楼中楼机制**

```text
GET https://www.douyin.com/aweme/v1/web/comment/list/reply/
  ?item_id={aweme_id}&comment_id={root_cid}&cursor={cursor}&count=50&item_type=0
  &a_bogus=1&...
Cookie: sessionid={有效登录 sessionid}
```

- `comment/list/reply` 与一级评论不同：**必须有有效 `sessionid`**；只带 `ttwid` 返回空体。
- `count=50` 有效；`total` 为该 root 的回复总数；`has_more` 终止。
- 实测 root `7692231113872540475`：`total=3,241`，66 页，3,137 条唯一回复，114 条重复，25.92 秒（约 7,270 条/分钟），`has_more=0`。差值 104 条来自删除/过滤/折叠。

**`count` 的坑**

- `count=5/20/50` 分别返回 5/20/50 条，cursor 正常 +5/+20/+50。
- `count=100` 服务端仍只返回 50 条，但 cursor 跳到 +100：**会静默跳过 50 条**。实测 `cursor=100,count=50` 的首条 cid 与 `cursor=100,count=100` 的首条 cid 不同，后者 next cursor=200。生产必须固定 `count=50`。

**实测判断**

- **A（主评论实测 10,000；楼中楼 3,137/3,241）**。
- 这是当前抖音最便宜、最快的路线：无浏览器、无有效签名、无登录（一级评论）。
- 但它是**平台当前宽松点**，不是稳定契约；需要每日健康检查和签名 fallback。

**已知失败模式**

- 响应体长度 0（HTTP 200）：`ttwid` 失效/被风控，或 `a_bogus` 参数缺失；先刷新 `ttwid`，再补 `a_bogus` 键。
- `status_code != 0` / `comments=[]`：Cookie/频率/风控；降速或换 IP。
- `cursor` 不前进、`has_more=0` 提前出现：平台排序变化/风控；记录最后 cursor，稍后重试。
- 重复评论：同一 `cid` 可能跨页重复（本实验约 1.2%），必须按 `cid` 去重。

**维护成本 / 风险 / 吞吐**

- 维护成本：低（一级评论）/中（楼中楼账号池）。
- 风险：高。利用“a_bogus 不校验值”的宽松点，随时可能被平台修复；大规模请求可能封 IP/账号。
- 吞吐：单会话约 8,175 条/分钟；24.7 万条理论约 30 分钟（未跑满）。

### 3.3 D2：本地 Node bdms 生成有效 `a_bogus`（fallback）

**技术原理**

- 当前 `a_bogus` 由 `bdms_1.0.1.19_fix.js` 的 JSVMP 生成；2026-08 的公开分析给出：796 个 VM 程序、SM3（盐 `dhzx`）+ 字节置换 + 自定义 base64、180 字符、非确定性（随机熵+时间）。参考：[douyin-abogus-analysis](https://github.com/hanzheng1954/douyin-abogus-analysis)。
- 本实验使用 `mafqla/douyin-api` 的 Node `bdms` 补环境签名器（`lib/runtime/sign_cli.js`），0.14–0.18 秒/次，本实验版本产出 192 字符 `a_bogus`（公开分析报告记录 180 字符，说明 bdms 版本/输出长度会变化，生产必须按长度和指纹监控）；在 `comment/list` 与 `comment/list/reply` 上均能返回正常数据。
- `x-secsdk-web-signature` 只对 feed/favorite 等接口需要；`comment/list` 与 `comment/list/reply` 不在该仓库的 `WEBSIGN_URIS` 列表中，本实验也未使用。

**前置条件**

- Node 16+（本实验 v22.20.0）；`bdms.js` / `webmssdk` 版本与当前页面一致；UA 与签名器环境一致；最好使用真实 `ttwid` 和登录 Cookie。
- 该方案不使用浏览器进程，属于“本地 JS 执行”，符合你的硬约束。

**实测判断**

- **B（实测有效；签名不是瓶颈）**。
- 如果 D1 的“a_bogus 占位”被平台收紧，D2 是首选 fallback；但它需要持续跟踪 bdms 版本，维护成本中高。

**已知失败模式**

- `a_bogus` 为空/长度变化/签名器报错：版本不匹配；重新抓取 `bdms.js`/`webmssdk`。
- 服务端返回空体或 403 `Blocked by ArgusSecurityPlugin`：环境校验未过（Node 全局 `navigator`/`crypto` 属性是 getter-only，必须用 `Object.defineProperty` 覆盖）；或缺少 `ttwid`/`msToken`/`webid`。
- 纯 Python 查表法（`time_mapping_sample.json` 只有 100 个 2024-01 时间点）只能覆盖历史时间，不能用于当前时间；看到 `abogus_pure.py` 的“查表”实现应直接判为不可生产。

### 3.4 D3/D4/D5/D6：浏览器、旧接口、官方、第三方

- D3 浏览器 XHR/滚动：页面真实请求 `cursor=0,count=5`，旧基线 `max=100` 约 108 条/23 秒；只适合作为速度/资源对照。硬约束下不进入推荐。
- D4 `iesdouyin.com/web/api/v2/comment/list/`：实测约 11 条，忽略 cursor/count；判死。
- D5 抖音开放平台“评论列表”：需要开放平台 App/Token、企业资质和权限；当前项目无凭证，**理论方案，未验证**。适合需要 SLA 的生产采购。
- D6 第三方数据 API：未测试；按量付费，适合不想维护签名/账号的团队。

### 3.5 抖音硬天花板

- **一级评论**：平台声明 247,856；本实验 cursor 10,000 仍无终止，未发现 900 条上限；但“能否在单账号/单 IP 下拿到全部 24.7 万”未完成长跑验证。理论可行，未全量实测。
- **楼中楼**：需要有效登录 `sessionid`；没有登录只能拿一级评论。`comment/list/reply` 对 3,241 条 root 实测 3,137 条唯一回复，`has_more=0`。
- **真正的天花板**：
  1. 平台当前对 `a_bogus` 值不校验，但这是可被随时修复的宽松点；
  2. 楼中楼必须登录账号，账号池/封号是长期成本；
  3. 平台删除/过滤/折叠的回复不返回；
  4. `count=100` 的 cursor 跳跃坑会造成静默缺口，必须固定 50 并按 `cid` 去重。
- 因此抖音“绝对全量”的上限是**账号/频率风控 + 平台删除 + 宽松点是否持续**，不是 `a_bogus` 不可复现。

---

## 4. 小红书

### 4.1 平台现状与样本

- 本地 `xiaohongshu.json` 有 `a1/webId/web_session` 等 Cookie，但打开 `https://www.xiaohongshu.com/explore` 会跳登录页，`web_session` 实际已失效；这决定了本轮无法完成评论数据层实测。
- 使用 2026-10-23 公开文章里的 5 条 `xhslink.cn/o/...` 短链，解析出 note id + `xsec_token`；以及香港渔护署官方账号主页（`user/profile/66f23b3f000000001d03339c`），用于验证“游客会话 + 笔记列表”链路。
- 关键事实：`xsec_token` 是笔记级分享参数；不带 token 的 `/explore/<id>`、`/discovery/item/<id>` 会落到 404/sec 页面；token 错一位也不行。参考：[小红书 xsec_token 实测](https://juejin.cn/post/7702787890817302569)。

### 4.2 X1：Spider_XHS 本地 JS 执行 + 真实登录 Cookie（首选纯协议路线）

**技术原理**

`Spider_XHS`（2026-09-07 更新）把 PC 端签名参数全部本地计算：
- `a1/webId/b1`：设备/浏览器指纹；
- `X-s/X-t/X-s-common`：请求签名；
- `x-rap-param`：RAP 风控信封（homefeed/search/feed/user_posted/comment post 等白名单接口）；
- `MNS0101/0201/0301`：按接口/会话阶段的 MNS 环境；
- `profileData`、`search_id`、`request_id`、`xy-direction` 等。

其 `XHS_Apis` 评论方法：
```python
# 一级评论
get_note_out_comment(note_id, cursor, xsec_token)
# 楼中楼
get_note_inner_comment(comment, cursor, xsec_token)
```
对应接口：
```text
GET /api/sns/web/v2/comment/page
  ?note_id=...&cursor=...&top_comment_id=&image_formats=jpg,webp,avif&xsec_token=...
GET /api/sns/web/v2/comment/sub/page
  ?note_id=...&root_comment_id=...&num=10&cursor=...&image_formats=...&xsec_token=...
```

**前置条件**

- 完整有效的登录 Cookie（至少 `a1` + `web_session`；实际还需要 `webId`、`websectiga`、`sec_poison_id` 等）。
- 笔记的 `xsec_token` 必须来自 App/网页“分享 → 复制链接”，不能用裸 note id 拼接。
- 建议住宅 IP；数据中心 IP 容易触发 406/461。

**实测判断（本轮）**

- `XHSPcAuth.from_cookie` 能生成 `b1`，`XHS_Apis.get_note_out_comment` 对 5 条公开分享笔记均返回 `code=300031`（“当前笔记暂时无法浏览”），**不是 406**。这说明签名/风控头已通过，业务层因笔记/token/登录态不可见而拒绝。
- `XHSLoginApi.generate_init_cookies()` 能纯 HTTP 创建游客会话（`web_session` 38 字符），`get_user_note_info` 对官方账号返回 2 条笔记；但笔记详情/评论仍 300031，说明游客会话不足以看评论。
- **结论：C（签名层通过，数据层被登录/token 挡住）**；需要在有效登录账号下复跑才能确认全量。

**翻页 / 楼中楼**

- 一级：`cursor` 初始空串，响应 `data.cursor` 和 `data.has_more`；循环到 `has_more=false`。
- 楼中楼：父评论带 `sub_comment_has_more` / `sub_comment_cursor`；`comment/sub/page` 的 `data.comments` 继续翻，`has_more` 终止。
- 页面大小约 10 条；`num` 参数可用于子评论。

**已知失败模式**

- 406 `code=-1`：签名/风控不通过；换完整 signer（Spider_XHS）而不是只换 x-s。
- 461 / `300031`：笔记不可见/token 过期/绑定不符；重新从 App 复制分享链接。
- `-104`：账号无权限/未登录；重新登录。
- `platform_access_blocked`：安全页/验证码；暂停账号，换 IP，稍后重试。

**维护成本 / 风险 / 吞吐**

- 维护成本：高。XHS 的 JS 版本、`b1`/MNS/`X-S-Common`/`x-rap-param` 都要跟着更新；`websectiga` 还是“服务端下发程序 + 本地 JS 执行”，不是纯静态算法。
- 风险：高。账号封禁/验证码/登录态失效；大规模抓取容易触发 `platform_access_blocked`。
- 吞吐：理论约 600–2,000 条/分钟（10 条/页，1–3 请求/秒），**未完成实测**。

### 4.3 X2：xhshow 纯 Python（当前不够）

- `xhshow` 0.2.0（2026-06-11）提供 `x-s` / `x-s-common` / `x-rap-param`，纯 Python，安装简单；README 示例只需 `a1/web_session/webId`。
- 本轮实测：
  - `/api/sns/web/v1/homefeed/category` 签名后 HTTP 200、`code=0`，说明 `x-s` 基本算法可用；
  - `/api/sns/web/v2/comment/page` 无论 `x_rap=False/True`、无论用旧 Cookie 还是新建游客会话，均 HTTP 406 `code=-1`；
  - 与 `Spider_XHS` 的 300031 对比，说明 `xhshow` 缺少当前评论接口需要的完整会话/指纹上下文（b1/MNS/DSL 等），**不能单独作为评论采集方案**。
- 结论：**D（评论接口 406）**；可作为 x-s 生成器参考，不作为生产签名层。

### 4.4 X3：浏览器 XHR + 真实登录（基准）

- 历史项目实测：headful Edge + 真实登录 `storage_state`，首屏 `/api/sns/web/v2/comment/page` 返回 `code=0`、10 条、`has_more=true`；headless 会进安全页。
- 直接重放原请求：200；改 `cursor` 后 406；用页面 `window._webmsxyw` 重签新 cursor：461。说明平台还校验浏览器上下文/风控，不只是 x-s。
- 只能作为“真实用户可见范围”的基准；几万条量级速度不可接受，硬约束下不进入推荐。

### 4.5 X4/X5：第三方 API 与旧接口旁路

- X4 第三方/商业 API：未测试；如果要求稳定 SLA，优先采购。参考 [Apify RedNote Comments Scraper](https://apify.com/memo23/rednote-comments-scraper)。
- X5 旧版/移动端旁路：本轮实测 `/api/sns/web/v1/comment/page`→404、`/api/sns/v2/comment/page`→404/500、`/api/sns/web/v2/comment/sub/page`→406；没有发现不依赖 `x-s` 的公开旁路。

### 4.6 小红书硬天花板

- **不是 `x-s` 不可纯算**：`xhshow` 已能让公开 category 接口 200；`Spider_XHS` 已能让评论接口从 406 变 300031。
- **真正的天花板**：
  1. 必须有有效登录账号（`web_session`）；纯协议只能做游客会话，游客看不了笔记评论；
  2. `xsec_token` 是笔记级、可过期/绑定来源的分享参数；没有有效 token 直接 404/300031；
  3. `platform_access_blocked`/406/461 由账号、IP、频率、浏览器上下文共同决定；
  4. 平台是否对登录用户返回“全部评论”没有公开契约，本轮无法确认。
- 因此小红书“绝对全量”的上限是**登录账号 + token 有效性 + 风控策略**，不是单纯签名算法。

---

## 5. 补充路线（提示词未列出、但本轮发现更优/更关键）

### 5.1 Bilibili：未签名 `/x/v2/reply/main` 时间序（比 WBI 更简单）

- 这是本轮最大的路线修正：`/x/v2/reply/wbi/main` 需要 WBI，但 `/x/v2/reply/main` 不需要；且 `mode=2` 时间序能到 `is_end`，`mode=3` 热门序只有约 3,000 条。
- 建议把它作为 B 站主路线，WBI 只作为 `/wbi/main` 被启用时的 fallback；不要再用旧版 `/x/v2/reply` 跑全量（约 5,000 offset 封顶）。

### 5.2 抖音：匿名 `ttwid` + `a_bogus` 占位（比本地签名更简单）

- `ttwid/union/register` 可无登录生成 127 字符匿名 `ttwid`；一级评论只需这个 Cookie + `a_bogus` 参数存在。
- 这使抖音一级评论的吞吐从“浏览器滚动 ~100 条/23 秒”提升到“纯 HTTP ~8,000 条/分钟”，是数量级的差异。
- 风险：这是平台当前宽松点，不是稳定 API 契约；必须保留 D2 本地 bdms 签名 fallback。

### 5.3 小红书：`x-rap-param` 不是评论接口的必填项

- `Spider_XHS` 的 RAP 白名单只包含 `homefeed`、`search/notes`、`user_posted`、`feed`、`comment/post`；**不包含 `comment/page` / `comment/sub/page`**。
- 所以“纯算库因缺 `x-rap-param` 返回 406”这个假设不成立；评论 406 更可能是 x-s 会话/指纹不完整或登录态问题。实测 `xhshow` 即使 `x_rap=True` 仍 406，`Spider_XHS` 不带 x-rap 也能到 300031，进一步支持这一点。

### 5.4 小红书：`login/activate` 游客会话可纯 HTTP 创建，但不够

- `XHSLoginApi.generate_init_cookies()` 通过 `/api/sns/web/v1/login/activate` 获得游客 `web_session`，并能调用 `user_posted` 列出官方账号的 2 条笔记；但笔记详情/评论仍 300031，说明游客会话不能替代真实登录。
- 可作为“无账号预热/风控探测”的辅助，不要当作完整采集方案。

---

## 6. 推荐结论（按平台）

### 6.1 Bilibili：首选 B1，备选 B2，放弃 B3/B4

**首选：B1 = `/x/v2/reply/main?mode=2` + `/x/v2/reply/reply`**

理由：
- 实测主评论 50,839 条、`is_end=true`、0 重复、498 秒；单 root 641/641 楼中楼；
- 不需要 WBI、不需要浏览器、字段稳定；
- 比 WBI 少一层 key 轮换维护；比旧 `/x/v2/reply` 多一个数量级的覆盖（5,020 vs 50,839）。

**备选：B2 = WBI `/x/v2/reply/wbi/main?mode=2` + `/reply/reply`**
- 仅在 `/reply/main` 被平台关闭或返回异常时启用；WBI 热门序与 `/reply/main` 热门序同数据集（约 3,000 条，WBI 全量未单独跑完），不要用它做全量。

**不作为首选：**
- B3 旧 `/x/v2/reply`：约 5,000 offset 封顶；
- B4 浏览器：速度/资源不可接受；
- B5 商业 API：除非需要 SLA。

**B 站硬天花板**：平台删除/审核 + `-412` 频率封禁；不是签名。

### 6.2 抖音：首选 D1，备选 D2，放弃 D3/D4

**首选：D1 = 匿名 `ttwid` + `a_bogus` 占位 + `comment/list`；楼中楼用 `sessionid` + `comment/list/reply`**

理由：
- 一级评论无需登录、无需浏览器、无需真实签名；实测 10,000 cursor、9,648 唯一、8,175 条/分钟；
- 楼中楼 3,241 条实测 3,137 条唯一、`has_more=0`；
- 成本最低、吞吐最高；`count=50` 固定，按 `cid` 去重。

**备选：D2 = 本地 Node bdms 生成有效 `a_bogus`**
- 如果 D1 的“占位”被平台修复，立即切换；0.14–0.18 秒/签，吞吐仍可接受。
- 不建议使用“纯 Python 查表法”（只覆盖 2024-01 的 100 个时间点），那是伪纯算。

**不作为首选：**
- D3 浏览器滚动：只做速度基准；
- D4 旧 `iesdouyin`：约 11 条；
- D5 官方 API：仅在有企业资质/SLA 需求时评估。

**抖音硬天花板**：账号/频率风控 + 平台删除 + 宽松点是否持续；不是 `a_bogus` 不可复现。

### 6.3 小红书：首选 X1，生产兜底 X4，放弃 X2/X3/X5

**首选：X1 = Spider_XHS 本地 JS 执行 + 真实登录 Cookie + 有效 `xsec_token`**
- 本轮已验证签名层可用（300031 而非 406），但数据层未完成；
- 需要账号运营（扫码/短信登录）、住宅 IP、低 QPS、token 刷新；
- 可作为“自建最高完整度”的路线，但必须接受高维护/高封号风险。

**生产兜底：X4 = 第三方/商业 API**
- 如果目标是稳定拿到数万条、且不想维护登录账号/签名，直接采购；这是唯一可能承诺 SLA 的路线。

**不作为首选：**
- X2 `xhshow` 单独使用：评论接口 406；
- X3 浏览器：只做基准；
- X5 旧/移动旁路：404/500/406，没有可用入口。

**小红书硬天花板**：登录账号 + `xsec_token` 绑定 + 风控；不是 `x-s` 不可纯算。

---

## 7. 工程化长期运行建议（吞吐优先、数万条量级）

### 7.1 三平台优先级

| 平台 | 优先投资 | 放弃/只做兜底 | 单会话吞吐 | 数万条预计 |
|---|---|---|---|---|
| Bilibili | B1 `/reply/main?mode=2` + `/reply/reply`，按 root checkpoint | 旧 `/x/v2/reply`、热门 `mode=3`、浏览器 | 约 6,000 条/分钟（生产 2–4 QPS） | 5 万主评论约 10–20 分钟；楼中楼另计 |
| 抖音 | D1 匿名 `ttwid` + `a_bogus` 占位；楼中楼账号池 | 浏览器滚动、旧 iesdouyin、纯查表签名 | 约 8,000 条/分钟 | 24.7 万约 30–40 分钟（若持续可用） |
| 小红书 | X1 完整登录 + Spider_XHS；否则 X4 商业 API | `xhshow` 单独、浏览器、旧旁路 | 理论 600–2,000 条/分钟（未验证） | 不建议自建承诺；优先采购 |

### 7.2 任务/存储设计

- 每页落 `cursor` + `page_no` + `fetched_count` + `has_more` + `next_offset` + 原始响应 hash；按 `platform + content_id + comment_id` 唯一约束去重。
- B 站按 root 维度做楼中楼子任务：主评论先落库，再对 `rcount>0` 的 root 排队；单 root 失败只重试该 root，不重跑全量。
- 抖音按 `cursor` 50 步长做 checkpoint；`count` 固定 50，禁止 100；重复 `cid` 直接忽略。
- XHS 按 `note_id + xsec_token` 版本化；token 失效时暂停任务，要求重新分享，不要把空结果当成功。

### 7.3 终端/服务约束落地

- 前端 Vue/Vite：修改后只依赖 HMR，**不要重启 `npm run dev`，不要新开重复前端终端**。
- 后端 FastAPI：如需启动/重载，使用 `uvicorn app.main:app --reload --port 8010` 或 `watchfiles`，不要手动 kill/restart；本轮未启动/重启任何前端或后端服务，现有 8010/5173 可直接复用。
- 采集器建议作为独立 worker/CLI（本报告实验脚本在 `.research`），不与 FastAPI 请求生命周期耦合；长任务落库 + 断点续采。

---

## 8. 失败检测与恢复矩阵（本地签名方案重点）

| 平台/方案 | 失败表现 | 检测信号 | 恢复动作 |
|---|---|---|---|
| Bilibili B1 | `code=-412`，`message=request was banned` | HTTP 200 但 code=-412；连续请求后突然全部失败 | 降速到 2 QPS 以下、冷却 10–30 分钟、换 IP/账号；记录最后 cursor |
| Bilibili B1/B3 | `code=-400`，`message=max offset exceeded` | 旧 `/x/v2/reply` 且 pn>251；改用 B1 cursor | 切 B1 `mode=2`，不要重试旧 pn |
| Bilibili B2 | `code=-403`，`message=访问权限不足` | w_rid/mixin_key 错误；key 轮换 | 重新 `nav` 取 img/sub key，重建 mixin；校验 `wts` 仅作参数不依赖新鲜度 |
| Bilibili B1 | `is_end=true` 但数量远小于 `all_count` | 热门 `mode=3` 约 2,970 条；换 `mode=2` | 判断排序模式；不要用热门序做全量 |
| 抖音 D1 | HTTP 200、响应体长度 0 | `content-length=0`/`text==''` | 刷新 `ttwid`；检查 `a_bogus` 键是否存在；换 IP |
| 抖音 D1 | `status_code=0` 但 `comments=[]` | JSON 解析成功但无评论 | 降速/换 `ttwid`/检查 `sessionid`（楼中楼） |
| 抖音 D1 | `count=100` 时缺 50 条 | 对比 `cursor=100,count=50` 与 `count=100` 首条 cid | 固定 `count=50`；已发生的缺口用 `count=50` 重跑该 cursor 段 |
| 抖音 D2 | `a_bogus` 为空/长度异常/签名器报错 | Node stderr、长度变化、与浏览器样本比对 | 重抓 `bdms.js`/`webmssdk`；检查 Node `navigator`/`crypto` 覆盖；降级到 D1 或浏览器样本 |
| 抖音 D1/D2 | 重复评论 | 同 `cid` 跨页出现（约 1.2%） | 按 `cid` 去重；不要用 `len(comments)` 当唯一数 |
| 小红书 X1 | HTTP 406 `code=-1` | 响应 27 字节 `{"code":-1,"success":false}` | 换完整 signer（Spider_XHS）；检查 b1/MNS/DSL/版本；降速/换 IP |
| 小红书 X1 | HTTP 461 / `code=300031` | “当前笔记暂时无法浏览” | 重新从 App 复制分享链接，刷新 `xsec_token`；确认登录态 |
| 小红书 X1 | `code=-104` | “当前登录账号没有权限访问” | 重新登录；检查 `web_session` |
| 小红书 X1 | `platform_access_blocked` | 安全页/验证码 | 暂停账号、换住宅 IP、稍后重试；不要连续撞 |
| XHS X2 | 406 | `xhshow` 评论接口 | 不要单独使用；换 X1 |

**签名版本指纹建议**

- Bilibili：记录 `nav.wbi_img.img_url/sub_url` 的 hash + `mixin_key`；每天/每次启动比对，`-403` 自动刷新。
- 抖音：记录 `bdms.js`/`webmssdk` 的 sha256、`a_bogus` 长度/前缀、Node signer 版本；与浏览器固定样本做逐字符对比（同输入、固定时间戳）；长度/前缀变化立即告警。
- 小红书：记录 `x-s` 前缀 `XYS_`、`x-s-common` 长度、`Spider_XHS`/`xhshow` 版本、页面 `webBuild`；每次 406 先比对签名版本，不要盲目重试。

---

## 9. 复现实验与证据文件

本轮实验脚本均在 `D:\goodnews\.research`，未修改 `backend`/`frontend` 运行代码：

| 文件 | 用途 |
|---|---|
| [probe_bilibili_wbi.py](<../.research/probe_bilibili_wbi.py>) | WBI key/mixin 生成、`wbi/main` 与 `reply/main` 对比、单 root 楼中楼 |
| [probe_bilibili_main_deep.py](<../.research/probe_bilibili_main_deep.py>) | `/reply/main` 多模式深翻、WBI 时间戳偏差、匿名/登录对照 |
| [probe_bilibili_full_time.py](<../.research/probe_bilibili_full_time.py>) | 全量 `mode=2` 主评论抓取（50,839 条） |
| [probe_douyin_http.py](<../.research/probe_douyin_http.py>) | 抖音 bdms 签名 + `comment/list` 基础请求 |
| [probe_douyin_deep.py](<../.research/probe_douyin_deep.py>) | 匿名 `ttwid`、10,000 cursor 深翻、count 测试 |
| [probe_douyin_reply_full.py](<../.research/probe_douyin_reply_full.py>) | 3,241 条楼中楼全量 |
| [probe_xhs_xhshow.py](<../.research/probe_xhs_xhshow.py>) | xhshow 签名与评论 406 复现 |
| [probe_xhs_live.py](<../.research/probe_xhs_live.py>) | 公开分享 token 评论接口测试 |
| [probe_xhs_spider.py](<../.research/probe_xhs_spider.py>) | Spider_XHS 签名，300031 复现 |
| [probe_xhs_visitor.py](<../.research/probe_xhs_visitor.py>) | XHS `login/activate` 游客会话 + 评论测试 |
| `bili_main_time_full.json` | 50,839 个 B 站主评论 ID 原始列表 |

**关键实验结果汇总**

- B 站：`mode=2` 全量 2,544 页、50,839 条、0 重复、498.4 秒、`is_end=true`；`mode=3` 热门 151 页、2,970 条、`is_end=true`；旧 `/x/v2/reply` `pn=251` 可、`pn=260` `-400 max offset exceeded`；单 root 641 条/33 页/6.06 秒；匿名 hot 152 页后 `-412`。
- 抖音：一级评论 200 页×50=10,000 cursor、9,648 条唯一、117 重复、70.8 秒（8,175 条/分钟）；楼中楼 66 页、3,137/3,241 条、25.92 秒；`count=100` 跳 50；新 `ttwid` 可匿名。
- XHS：`xhshow` category 200、评论 406；`Spider_XHS` 评论 300031；游客 `login/activate` 成功但笔记/评论 300031；`x-rap-param` 不在评论读取白名单。

---

## 10. 参考资料

- [bilibili-API-collect 评论区文档（已归档仓库，仅作字段参考）](https://github.com/socialsisteryi/bilibili-api-collect/blob/e99f64c9b5c2bbd156e95ca254620378a22697f7/docs/comment/list.md)
- [B 站 API 逆向实战：从页面源码到评论分页（2026-05）](https://echoziness.github.io/posts/bilibili-api-reverse-engineering/)
- [douyin-abogus-analysis：2026-08 版 a_bogus JSVMP 逆向](https://github.com/hanzheng1954/douyin-abogus-analysis)
- [mafqla/douyin-api：bdms 补环境与 secsdk 结论](https://github.com/mafqla/douyin-api/blob/main/docs/sign_reverse_findings.md)
- [idinging/douyin-abogus（注意：README 实际是付费 API，不是开源纯算）](https://github.com/idinging/douyin-abogus)
- [MediaCrawler（浏览器自动化基线）](https://github.com/NanmiCoder/MediaCrawler)
- [MediaCrawler issue #945（“900 条上限”社区说法，本轮未复现）](https://github.com/NanmiCoder/MediaCrawler/issues/945)
- [Spider_XHS（纯算签名 + 评论 API）](https://github.com/cv-cat/Spider_XHS)
- [xhshow 0.2.0（PyPI，x-s/x-s-common/x-rap-param）](https://pypi.org/project/xhshow/0.2.0/)
- [小红书 xsec_token 实测（2026-11）](https://juejin.cn/post/7702787890817302569)
- [LinkDigest 小红书笔记提取（公开分享页/热评与 UA 说明）](https://linkdigest.dev/zh/xiaohongshu-biji-tiqu)
- [Apify RedNote Comments Scraper（第三方商业 API 示例）](https://apify.com/memo23/rednote-comments-scraper)

---

## 11. 合规声明

本报告只用于技术研究与方案评估。上述接口、签名和 Cookie 方案均可能违反平台用户协议/robots 规则；大规模采集还可能涉及个人信息保护、数据安全和不正当竞争风险。生产使用前应做法律评估，优先使用官方开放平台或合规数据供应商；不建议绕过验证码、伪造账号或对抗平台风控。评论数据应最小化字段、限定期限、提供删除/停止机制。

