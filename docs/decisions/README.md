# Decisions

One ADR per decision. A decision that changes a rule in [rules.md](../rules.md) edits that file in the same PR.

1. [PostgreSQL owns delivery state; BullMQ only moves IDs](0001-postgres-owns-state.md)
2. [At-least-once delivery with a stable webhook-id](0002-at-least-once-delivery.md)
3. [Guarded claim with a time-boxed lease](0003-claim-and-lease.md)
4. [Retry and backoff policy](0004-retry-policy.md)
5. [Layered SSRF defence](0005-ssrf-defence.md)
6. [Standard Webhooks signing; AES-256-GCM for stored secrets](0006-signing-and-secrets.md)
7. [Ingress dedupe and the ingest key as a capability URL](0007-ingress-dedupe-and-capability-url.md)
8. [Sweeper relies on the claim, not on row locks](0008-sweeper-without-skip-locked.md)
9. [Transactional outbox (Phase 6)](0009-outbox.md)
10. [Drizzle, generated migrations, text+CHECK](0010-schema-and-migrations.md)
11. [DDD-lite and where the layers stop](0011-ddd-lite.md)
12. [attempt_limit and the replay budget](0012-attempt-limit-and-replay.md)
13. [Test strategy: real database, fakes only for ports](0013-test-strategy.md)
14. [Free single-VM hosting with compose](0014-free-single-vm-hosting.md)
15. [Dashboard login with GitHub and session cookies](0015-dashboard-login-with-github-and-session-cookies.md)
