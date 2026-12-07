# Phase 77 Prompt

- Date: 2026-12-05
- Requirement:
  1. Add an independent "关注博主" (Tracked Bloggers / Following Feed) tab in Collect view.
  2. Support tracking specific X bloggers (pre-seeding `@zhuxufng154415` BanXian, supporting URL/@handle batch paste, grouping, pinning, enable/disable, and one-click `+ 追踪` from Keyword Search & Global Hot X cards).
  3. Support syncing the logged-in X user's following list (`x.com/following`) for selective import, and directly fetching the selected account's "我的关注流" (`HomeLatestTimeline`).
  4. Optimize extraction for tracked bloggers via batched `from:` SearchTimeline queries with automatic multi-account rotation + `UserTweets` profile fallback, no hot-list like threshold, tweet type parsing (`original`/`quote`/`retweet`/`reply`), Flash AI digest summary with grounded blogger citations, and right-click digest history context menu.
