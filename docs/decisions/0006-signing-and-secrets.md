# 6. Standard Webhooks signing; AES-256-GCM for stored secrets

Status: accepted

## Context

HMAC needs the original secret, so secrets cannot be hashed.

## Decision

Outbound and inbound signatures follow Standard Webhooks (`whsec_` secrets, 5 minute tolerance, several signatures accepted for rotation). Secrets are stored as `v1:<iv>:<tag>:<ciphertext>` (AES-256-GCM, `ENCRYPTION_KEY`). API keys are keyed hashes (HMAC-SHA256) looked up by prefix and compared with `timingSafeEqual`. Rotation keeps a `previous_*_secret_encrypted` with an expiry.

## Consequences

The `Secret` type redacts itself in `toString`/`toJSON`. Secrets are returned once, at creation.
