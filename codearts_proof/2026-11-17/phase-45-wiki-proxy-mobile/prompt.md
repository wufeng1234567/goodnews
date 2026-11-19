# 需求记录（2026-11-17，phase-45）

## 用户需求

> 我开 vpn 了 你继续测试一下 那几个百科工具能不能用 要实现爬取百科 不使用 playwright

## 背景

上一轮实测：维基百科 timeout、百度百科 HTTP 403，只能走 `site:baike.baidu.com` 搜索降级。

本轮在用户开启 VPN 后重新实测，并明确要求**纯 HTTP，不使用 Playwright**。