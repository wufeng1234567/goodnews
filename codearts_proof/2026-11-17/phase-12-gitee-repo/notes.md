# Phase 12 过程记录

时间：2026-11-17

## 关键命令（Token 使用环境变量，不落盘）

```bash
# 1. 校验账号
curl -s "https://gitee.com/api/v5/user?access_token=$GITEE_TOKEN"

# 2. 创建私有仓库
curl -s -X POST "https://gitee.com/api/v5/user/repos" \
  --data-urlencode "access_token=$GITEE_TOKEN" \
  --data-urlencode "name=goodnews_ts" \
  --data-urlencode "private=true" \
  --data-urlencode "auto_init=false" \
  --data-urlencode "description=goodnews 信息可信度诊断系统"

# 3. 配置无凭据 remote
git remote add origin https://gitee.com/wufeng1234567/goodnews_ts.git

# 4. 单次带 Token 推送 main
git push "https://wufeng1234567:${GITEE_TOKEN}@gitee.com/wufeng1234567/goodnews_ts.git" main:main
```

## 说明

- `.git/config` 中的 `origin` 为无 Token 地址。
- 未创建 `develop`、`feature` 等分支，只保留 `main`。
- 推送完成后再次用 `git ls-remote` 校验提交一致性。