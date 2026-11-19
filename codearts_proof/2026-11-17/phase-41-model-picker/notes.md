# 实现记录（2026-11-17，phase-41）

## 一、改动清单

| 文件 | 改动 |
|---|---|
| `services/model-config/service.ts` | 新增 `ModelProfileId` / `ModelProfile`、两个档案常量、`getProfiles` / `activateProfile` / `profileConfig`；`resolve` 与 `getPublic` 按档案返回；`update` 清除档案 |
| `api/routes/models.ts` | 新增 `GET /models/profiles`、`PUT /models/profile` |
| `apps/web/src/api/resources.ts` | 新增 `ModelProfile` 类型与两个请求函数 |
| `apps/web/src/views/chat/components/ChatComposer.vue` | 模型名改为下拉框，新增菜单与样式 |
| `apps/web/src/views/chat/index.vue` | 加载档案、选择后切换并同步模型名 |
| `tests/model-profiles.test.ts` | 5 条用例 |

## 二、档案与配置

| 档案 | Base URL | 模型 | Key |
|---|---|---|---|
| local | http://127.0.0.1:3425/v1 | workbuddy/deepseek-v4.1-flash | 占位 `local` |
| deepseek | https://api.deepseek.com | deepseek-flash | `.env` 的 OPENAI_API_KEY |

`deepseek.available` 取决于 `.env` 是否配置 key；没有 key 时下拉项置灰，不会让用户选了才发现失败。

## 三、为什么用全局切换而不是请求级

- 产品是单用户本地部署，切换意图就是「接下来都用这个模型」；
- 请求级需要在 agent/diagnosis 每条链路透传 profile，改动面大且容易漏；
- 全局切换复用现有 `settings` 表，零迁移。

如果以后要多用户并发，再改成请求级。

## 四、为什么设置页保存要清除档案

设置页写的是自定义配置（`model_config`）。如果不清除 `model_profile_active`，用户改了设置却仍走档案配置，会出现「保存了不生效」的困惑。`update()` 里删除档案键，回到自定义。

## 五、坑

1. **本地模型需要 key**：`LlmClient` 在没有 key 时直接抛「模型未配置」，所以 local 档案必须带一个占位 key，不能留空。
2. **`getPublic` 与 `resolve` 必须同时改**：只改 `resolve` 会导致设置页显示的还是旧模型，用户会以为没切换。
3. **外部格式化进程反复 touch 文件**：`ChatComposer.vue` 编辑前必须先完整 read。
4. **OpenStudy 参考目录不存在**：memory 里记录的路径已失效，改为按截图实现，样式令牌仍用项目现有的 `--os-*`。

## 六、已知限制

- local 档案的 Base URL 与模型名是硬编码，换网关需要改代码；后续可做成环境变量。
- 档案只影响 LLM 调用，不影响采集/检索链路。
- 切换不中断正在进行的回答，下一轮生效。