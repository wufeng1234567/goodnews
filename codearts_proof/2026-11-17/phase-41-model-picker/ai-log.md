# AI 交互摘要（2026-11-17，phase-41）

## 现状

- 模型配置是单套：`settings.model_config` 或 `.env` 默认值；
- 前端输入框 `ChatComposer` 只接收一个 `model` 字符串，纯文本展示；
- 没有切换接口，用户只能去设置页改。

本地参考目录 `D:\goodnews\OpenStudy` 实际不存在，无法读源码，因此按截图样式实现：小字、无边框、hover 浅底、向上弹出菜单。

## 实现

### 后端：模型档案

`ModelConfigService` 新增：

- 固定档案 `local` / `deepseek`：
  - local：`http://127.0.0.1:3425/v1` + `workbuddy/deepseek-v4.1-flash`，key 用占位 `local`
  - deepseek：`https://api.deepseek.com` + `deepseek-flash`，key 取 `.env` 的默认 key
- `settings.model_profile_active` 记录当前档案
- `resolve()` / `getPublic()` 优先按档案返回配置
- `update()`（设置页手动保存）清除档案，回到自定义配置
- `getProfiles()` / `activateProfile(id)`

### 路由

- `GET /api/v1/models/profiles` → `{ active, profiles }`
- `PUT /api/v1/models/profile` body `{ id }` → 激活

### 前端

- `ChatComposer` 左下角改为下拉：触发按钮显示档案 label + `▾`，点击向上弹出两项，每项显示 label 与模型名；不可用项置灰
- 聊天页启动时加载 profiles，选择时调用切换接口并同步模型名

## 验证

- 新增 5 条测试：档案列表、切到本地、切到官方、手动保存回退、未知档案报错。
- 全量 25 文件 / 174 用例通过，typecheck / lint / build 全绿。