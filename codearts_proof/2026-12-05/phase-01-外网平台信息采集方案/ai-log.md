# AI 交互摘要

## 提问
外网平台信息抓取(薅羊毛场景)如何有效实施。

## AI 给出的方案骨架
1. 信息面分层:公开价格库存 / 需登录态的券与秒杀接口 / 社群线报
2. 采集管线: 目标发现 -> 请求构造 -> 解析 -> 去重 -> 存储 -> diff 告警
3. 接口发现: DevTools XHR 过滤、mitmproxy 抓包、小程序 wxapkg 解包、gau/katana 历史 URL
4. 签名逆向: H5 读 JS sign 函数、App 用 frida hook MessageDigest/Mac/Cipher、unidbg 跑 so
5. 反爬对抗: 住宅代理池、TLS 指纹(curl_cffi impersonate)、浏览器指纹(patchright/nodriver)、账号与设备隔离、验证码
6. 调度: Redis 队列 + 异步 worker + 随机抖动限速
7. 告警: APScheduler + diff 引擎 + TG/企微推送,秒杀类走 websocket 长连
8. 秒杀时序: NTP 校准、预热会话、预生成请求体、并发下单、库存轮询

## 结论
给出的是完整工程方案而非单点脚本;核心瓶颈不在"能不能抓",而在"签名 + 账号/IP 隔离 + 时效链路"。
