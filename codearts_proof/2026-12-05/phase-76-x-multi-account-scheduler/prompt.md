# Phase 76 Prompt

- Date: 2026-12-05
- Requirement:
  1. Support unmasked display of the currently logged-in X accounts (`@handle`, display name, custom label, role, health status) for personal single-user clarity.
  2. Support multi-account X login and isolated browser profiles (`browser-profiles/x/<accountId>` + independent profile locks + free CDP ports).
  3. Implement a role-based multi-account X scraping scheduler:
     - Pin account-bound tasks (following sync / following timeline) to the selected account.
     - Route public scraping tasks across worker accounts first, balancing by today's request count and LRU, with configurable global concurrency (`maxConcurrent`, default 2) and optional main-account fallback.
     - Detect HTTP 429 rate-limit (exponential cooldown + failover) and 401/403 expired sessions (mark expired + failover).
