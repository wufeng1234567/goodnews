# 验证记录（2026-11-19，phase-54）

## 1. 排查证据（真实查询结果）

```
FILES
{"name":"image.png","kind":"image","source":"upload","description":"用户单独上传的图片：image.png","created_at":"2026-11-19T03:23:44.702Z"}
{"name":"image.png","kind":"image","source":"upload","description":"用户单独上传的图片：image.png","created_at":"2026-11-19T03:13:22.986Z"}

MESSAGES
{"role":"user","content":"\n\n[本条消息附带的文件]\n1. image.png：/api/v1/uploads/5bb73eb2-...\n\n（当前模型无法读取图片内容，请不要描述画面；如需分析请让用户补充文字或原始链接。）"}
```

结论：上传时未执行 OCR；用户消息是 phase-52 的旧文案，前端仍是旧 bundle。

服务启动时间：

```
GET /api/v1/health -> {"status":"ok","uptimeSec":101}
```

用户上传时间 `03:23:44` 早于服务启动时间 `03:25:30`。

## 2. 对已上传图片直接识别

```
$ pnpm exec tsx tmp-ocr.mts
data-dev/uploads/5bb73eb2-....png chars= 213 ms= 1115
data-dev/uploads/beb16894-....png chars= 213 ms= 1030
```

## 3. 补识别接口

```
$ curl -X POST http://127.0.0.1:3100/api/v1/uploads/5bb73eb2-.../ocr \
       -H "content-type: application/json" -H "origin: http://localhost:5173" -d "{}"
{"id":"5bb73eb2-...","ocrText":"观点 8 条．来源 8 条\n· 百度百科介绍 \" 蓝 \" 字的读音、字形与本义。\n..."}
```

回写数据库后：

```
{"name":"image.png","description":"图片文字：观点 8 条．来源 8 条\n· 百度百科介绍 \" 蓝 \" 字的读音、字形与本义。...","created_at":"2026-11-19T03:23:44.702Z"}
```

## 4. 类型检查

```
$ pnpm typecheck
packages/contracts typecheck: Done
apps/web typecheck: Done
apps/server typecheck: Done
```

## 5. 单元测试

```
$ pnpm exec vitest run
Test Files  30 passed (30)
     Tests  209 passed (209)
```

新增：

```
✓ uploads > returns empty ocr text when ocr is disabled
✓ uploads > rejects malformed ids on the ocr route
```

## 6. Lint

```
$ pnpm lint
✖ 2 problems (0 errors, 2 warnings)
```

两条为改动前已存在的 warning。

## 7. 构建

```
$ pnpm build
apps/web build: ✓ built in 2.40s
apps/web build: Done
```