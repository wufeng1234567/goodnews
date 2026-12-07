# 过程笔记

## 未改动仓库代码
本轮为方案咨询,不涉及 goodnews_ts 工程代码变更。

## 技术要点归档
- TLS/JA3 指纹是当前最容易被拦的一层,curl_cffi 的 impersonate 参数可覆盖大部分电商站点
- Android 7+ 抓包需处理 user CA 不信任问题: 改 network_security_config 或 frida 挂载
- 小程序包在 PC 微信缓存目录, kg 级 wxapkg 可用 wxappUnpacker 还原
- 签名函数定位优先搜 sign / _sign / signature / nonce / ts 组合, 再看 hmac/md5
- 多账号必须做设备指纹隔离(独立 storage_state、UA、时区、字体), 否则同 IP 同类行为会被聚类
