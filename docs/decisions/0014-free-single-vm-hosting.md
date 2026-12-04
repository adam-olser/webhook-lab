# 14. Free single-VM hosting with compose (Google Cloud e2-micro or Oracle)

Status: accepted

## Context

This is a showcase project that cannot earn money, so hosting must cost $0. The app needs an always-on worker (retry timers, outbox dispatcher, sweeper), PostgreSQL 18 (`uuidv7()`), and a real Redis for BullMQ.

## Decision

Run the whole stack with docker compose on one free VM, behind Caddy for automatic HTTPS: a Google Cloud e2-micro (x86, 1 GB, with swap and a low-memory profile) or an Oracle Cloud Always Free ARM VM (2 OCPU, 12 GB). The first was chosen in practice because the Oracle sign-up rejected every card; the compose file is the same and the memory profile is just environment variables. CI builds images for the chosen architecture (`DEPLOY_PLATFORMS`), pushes them to GHCR, and deploys over SSH; a smoke test gates the deploy and a failed start rolls back. Postgres is backed up nightly, encrypted with a public key, to a different provider.

Rejected at $0:

- **Render free**: services sleep after 15 minutes and the free Postgres and Redis expire, which breaks a worker and durable state.
- **Neon + Upstash + a free compute host**: pay-per-command Redis does not suit BullMQ's polling, and Postgres on scale-to-zero adds cold starts to ingest. More moving parts for the same free ceiling.
- **Fly.io, Railway, Hetzner**: not free.
- **AWS**: new accounts get $200 of credits that expire after 6 months; the always-free list has no VM or Postgres.
- **Serverless on GCP or AWS** (Cloud Run, Lambda with a NoSQL store): would replace the claim-and-lease model on Postgres (ADR 1), which is a rewrite, not hosting.
- **A tunnel to a home machine**: only up while that machine is.

## Consequences

- Everything runs in the same images and compose shape CI already tests, with one operational surface to learn.
- Oracle can change or reclaim the free tier (it halved the ARM allowance in 2026), so the data must be recoverable elsewhere: hence the encrypted off-provider backup and a tested restore. Losing `ENCRYPTION_KEY` makes stored signing secrets unreadable, so it is backed up separately.
- On Oracle an idle instance can be reclaimed, so a low-priority keepalive keeps CPU above its idle threshold (a workaround, not a guarantee). On Google Cloud the risks are billing outside the free limits and 1 GB of RAM instead.
- Google's ephemeral external IP changes when the VM is stopped, so a DuckDNS updater runs from the VM.
- The api is only reachable through Caddy, which is what makes `TRUST_PROXY` safe (a client cannot choose its rate-limit bucket).
- Migrations are forward-only, so rollback relies on expand/contract schemas.
