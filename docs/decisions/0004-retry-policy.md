# 4. Retry and backoff policy

Status: accepted

## Context

v2 used a 1 s base: the window was about 2 minutes and the 1 h cap was never reached.

## Decision

`RETRY_BASE_MS=30000`, doubling, cap 1 h, jitter 0.8–1.0, 8 attempts (about 64 minutes). Retry 408, 429, 5xx and DNS/connect/TLS/timeout; 410 deactivates the endpoint; other 4xx and SSRF blocks are permanent; 3xx is never followed and is retryable. `Retry-After` is honoured and clamped to `RETRY_AFTER_MAX_MS`.

## Consequences

Per-endpoint retry settings are out of scope. The policy is a pure value object with property tests.
