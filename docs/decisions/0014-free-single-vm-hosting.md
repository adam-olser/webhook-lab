# 14. Free single-VM hosting with compose

Status: accepted

## Context

This is a showcase project that cannot earn money, so hosting must cost $0. The app needs an always-on worker (retry timers, outbox dispatcher, sweeper), PostgreSQL 18 (`uuidv7()`), and a real Redis for BullMQ.

## Decision

Run the whole stack with docker compose on one Oracle Cloud Always Free ARM VM, behind Caddy for automatic HTTPS. CI builds arm64 images, pushes them to GHCR, and deploys over SSH; a smoke test gates the deploy and a failed start rolls back. Postgres is backed up nightly, encrypted with a public key, to a different provider.

Rejected at $0:

- **Render free**: services sleep after 15 minutes and the free Postgres and Redis expire, which breaks a worker and durable state.
- **Neon + Upstash + a free compute host**: pay-per-command Redis does not suit BullMQ's polling, and Postgres on scale-to-zero adds cold starts to ingest. More moving parts for the same free ceiling.
- **Fly.io, Railway, Hetzner**: not free.

## Consequences

- Everything runs in the same images and compose shape CI already tests, with one operational surface to learn.
- Oracle can change or reclaim the free tier (it halved the ARM allowance in 2026), so the data must be recoverable elsewhere: hence the encrypted off-provider backup and a tested restore. Losing `ENCRYPTION_KEY` makes stored signing secrets unreadable, so it is backed up separately.
- An idle instance can be reclaimed, so a low-priority keepalive keeps CPU above Oracle's idle threshold. It is a workaround, not a guarantee.
- The api is only reachable through Caddy, which is what makes `TRUST_PROXY` safe (a client cannot choose its rate-limit bucket).
- Migrations are forward-only, so rollback relies on expand/contract schemas.
