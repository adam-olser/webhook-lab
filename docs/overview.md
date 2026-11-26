# Webhook Lab — overview in Mermaid

Render with GitHub, VS Code (Markdown Preview Mermaid Support), or mermaid.live. Diagrams: 1 system, 2 layers, 3 contexts, 4 delivery states, 5 ingest, 6 delivery and sweeper, 7 data model, 8 local and CI/CD, 9 roadmap.

## 1. System (containers and data flow)

```mermaid
flowchart LR
  sender["External sender"]
  dest["Destination URL"]
  user["User in browser"]

  subgraph app["Webhook Lab"]
    web["apps/web<br/>React dashboard"]
    api["apps/api<br/>Fastify"]
    worker["apps/worker<br/>BullMQ consumer,<br/>sweeper, dispatcher,<br/>SSRF-safe sender"]
    pg[("PostgreSQL 18<br/>source of truth")]
    redis[("Redis + BullMQ<br/>IDs and timing only")]
  end

  sender -->|"POST /api/v1/ingest/{ingestKey}"| api
  user --> web
  web -->|"REST + API key"| api
  api -->|"one tx: event, deliveries, outbox"| pg
  api -.->|"enqueue after commit"| redis
  redis -->|"job: deliveryId"| worker
  worker -->|"claim lease, record attempt, status"| pg
  worker -->|"sweeper re-queues due or expired"| redis
  worker -->|"signed HTTPS, no redirects"| dest
  api -->|"/metrics, /health"| ops["Prometheus / probes"]
  worker -->|"/metrics on own port"| ops
```

## 2. Layers and dependency rules

```mermaid
flowchart TB
  subgraph apps["apps (composition roots, no business rules)"]
    api["api"]
    worker["worker"]
    web["web"]
  end
  db["packages/db<br/>drizzle schema, migrations,<br/>repo implementations, raw SQL"]
  subgraph core["packages/core"]
    app["app<br/>use cases and ports"]
    domain["domain<br/>pure rules and state machine"]
    shared["shared<br/>ids, config, crypto, signing, ip-policy"]
  end

  api --> app
  worker --> app
  api --> db
  worker --> db
  db -->|"implements ports"| app
  app --> domain
  app --> shared
  domain --> shared
  web -. "HTTP only" .-> api

  rules["Forbidden: core importing db, fastify, bullmq, undici, drizzle-orm.<br/>Domain using Date, Math.random, process.env, I/O.<br/>api importing worker or the reverse.<br/>Outbound HTTP outside apps/worker/src/http."]
  style rules fill:#fff0f0,stroke:#c33,color:#600
```

## 3. Bounded contexts

```mermaid
flowchart LR
  subgraph core_d["Core domain"]
    delivery["Delivery<br/>deliveries, attempts, lease,<br/>retry policy, replay, sweeper"]
  end
  subgraph supporting["Supporting"]
    ingestion["Ingestion<br/>sources, events,<br/>signature check, dedupe"]
    routing["Routing<br/>endpoints, subscriptions,<br/>URL and IP policy, secrets"]
  end
  identity["Identity (generic)<br/>users, api_keys"]
  inspection["Inspection (read side)<br/>list, filter, stats SQL"]

  ingestion -->|"matching subscriptions?"| routing
  ingestion -->|"scheduleDeliveries(tx)"| delivery
  routing -->|"cancelPendingForEndpoint(tx)"| delivery
  delivery -->|"read endpoint, secrets, is_active"| routing
  delivery -->|"EndpointGone: deactivate"| routing
  inspection -.->|"read only"| delivery
  inspection -.->|"read only"| ingestion
  inspection -.->|"read only"| routing
  identity -.->|"API-key auth for management routes"| routing
  identity -.-> ingestion
```

## 4. Delivery state machine

```mermaid
stateDiagram-v2
  [*] --> pending: ingest creates delivery
  pending --> processing: claim, due and attempts below limit
  processing --> processing: claim after lease expired
  pending --> failed: limit reached at claim
  processing --> failed: limit reached at claim
  processing --> succeeded: 2xx
  processing --> pending: retryable and attempts left
  processing --> failed: permanent, blocked, or exhausted
  processing --> failed: 410 Gone, endpoint deactivated
  pending --> cancelled: endpoint archived or disabled
  processing --> cancelled: endpoint inactive after claim
  succeeded --> pending: replay, new attempt_limit
  failed --> pending: replay, new attempt_limit
  cancelled --> pending: replay, new attempt_limit
```

Replay of a `pending` or `processing` delivery is rejected with 409.

## 5. Ingest sequence

```mermaid
sequenceDiagram
  autonumber
  participant S as Sender
  participant A as API
  participant D as PostgreSQL
  participant Q as Redis/BullMQ

  S->>A: POST /ingest/{ingestKey} (raw bytes)
  A->>A: size, content type, signature over raw bytes
  A->>D: BEGIN
  A->>D: INSERT event ON CONFLICT DO NOTHING RETURNING id
  alt no row returned (duplicate)
    A->>D: SELECT existing event id
    A->>D: ROLLBACK or COMMIT (nothing new)
    A-->>S: 200 duplicate with original eventId
  else new event
    A->>D: match subscriptions, INSERT deliveries (pending, now)
    Note over A,D: Phase 6 also inserts outbox rows here
    A->>D: COMMIT
    A-)Q: enqueue each deliveryId (after commit)
    Note over A,Q: enqueue failure is logged, response still 202, sweeper recovers
    A-->>S: 202 eventId
  end
```

## 6. Delivery and sweeper sequence

```mermaid
sequenceDiagram
  autonumber
  participant Q as Redis/BullMQ
  participant W as Worker
  participant D as PostgreSQL
  participant R as Receiver

  Q->>W: job deliveryId
  W->>D: guarded UPDATE claim RETURNING attempt_count
  alt no row (not due, held, or over limit)
    W-->>Q: finish, nothing to do
  else claimed
    W->>D: load event and endpoint
    alt endpoint inactive
      W->>D: mark cancelled
    else active
      W->>W: sign with webhook-id, new timestamp
      W->>R: HTTPS POST (SSRF check, 15 s timeout, no redirects)
      R-->>W: response or network error
      W->>W: classify to Outcome
      W->>D: tx: INSERT attempt, guarded UPDATE delivery (attempt_count must match)
      opt delivery is pending again
        W-)Q: delayed job (outbox in Phase 6)
      end
    end
  end

  loop every 30 s
    W->>D: due or expired deliveries
    W-)Q: enqueue with unique job IDs
  end
```

## 7. Data model

```mermaid
erDiagram
  users ||--o{ api_keys : owns
  users ||--o{ sources : owns
  users ||--o{ endpoints : owns
  sources ||--o{ subscriptions : has
  endpoints ||--o{ subscriptions : receives
  sources ||--o{ events : receives
  events ||--o{ deliveries : fans_out
  endpoints ||--o{ deliveries : targets
  deliveries ||--o{ delivery_attempts : records

  sources {
    uuid id PK
    text ingest_key UK
    text verify_secret_encrypted
    text previous_verify_secret_encrypted
    timestamptz archived_at
  }
  endpoints {
    uuid id PK
    text target_url
    text signing_secret_encrypted
    text previous_signing_secret_encrypted
    boolean is_active
    text disabled_reason
    timestamptz archived_at
  }
  subscriptions {
    uuid source_id PK
    uuid endpoint_id PK
    text event_type_filter
  }
  events {
    uuid id PK
    uuid source_id FK
    text external_event_id
    text event_type
    bytea raw_body
    jsonb payload
    jsonb headers
    text request_id
    timestamptz received_at
  }
  deliveries {
    uuid id PK
    uuid event_id FK
    uuid endpoint_id FK
    text status
    int attempt_count
    int attempt_limit
    text pending_trigger
    timestamptz next_attempt_at
    timestamptz locked_until
    text last_error
  }
  delivery_attempts {
    uuid id PK
    uuid delivery_id FK
    int attempt_number
    text trigger
    int response_status
    text error_category
    int duration_ms
  }
  outbox_messages {
    uuid id PK
    text message_type
    jsonb payload
    timestamptz published_at
  }
```

Constraints worth remembering: `UNIQUE (event_id, endpoint_id)`, `UNIQUE (delivery_id, attempt_number)`, partial `UNIQUE (source_id, external_event_id) WHERE external_event_id IS NOT NULL`, `CHECK` on status and on `processing` implies `locked_until`, `pending` implies `next_attempt_at`. `outbox_messages` refers to deliveries by ID in its payload, with no FK.

## 8. Local gates and CI/CD

```mermaid
flowchart LR
  subgraph local["Local (lefthook)"]
    pc["pre-commit<br/>eslint --fix, prettier,<br/>gitleaks"] --> cm["commit-msg<br/>commitlint"] --> pp["pre-push<br/>pnpm check"]
  end
  pp --> pr["Pull request<br/>title is conventional"]

  subgraph ci["CI, parallel, all required"]
    static["static<br/>tsc -b, eslint, prettier, commitlint"]
    arch["architecture<br/>dependency-cruiser"]
    unit["unit<br/>vitest, typecheck tests,<br/>domain coverage floor"]
    idb["integration-db<br/>Testcontainers"]
    iw["integration-worker<br/>Postgres, Redis, receiver"]
    apit["api<br/>inject tests,<br/>OpenAPI snapshot"]
    mig["migrations<br/>from empty, no drift,<br/>upgrade from main"]
    sec["security<br/>audit, gitleaks, CodeQL,<br/>dependency-review"]
    img["images<br/>build, Trivy,<br/>prod-config refusal"]
    e2e["e2e<br/>compose stack"]
  end
  pr --> static & arch & unit & idb & iw & apit & mig & sec & img
  img --> e2e
  static & arch & unit & idb & iw & apit & mig & sec & e2e --> gate{"All green?"}
  gate -->|yes| merge["Squash merge to main"]
  gate -->|no| fix["Fix on branch"]

  merge --> push["Build and push images<br/>tag = git SHA"]
  push --> migrate["Run migrations<br/>one-off job"]
  migrate --> dw["Deploy worker"] --> da["Deploy api"] --> dweb["Deploy web"]
  dweb --> smoke{"Smoke test:<br/>signed event delivered?"}
  smoke -->|yes| done["Release done"]
  smoke -->|no| rollback["Redeploy previous SHA<br/>(forward-only migrations)"]
```

## 9. Roadmap

```mermaid
flowchart LR
  A["A. ADRs and glossary"] --> B["B. Phase 0<br/>foundation, CI green,<br/>architecture rules"]
  B --> C["C. Walking skeleton<br/>ingest to delivery,<br/>one e2e test green"]
  C --> P1["Phase 1<br/>schema and constraints"]
  P1 --> P2["Phase 2<br/>management API"]
  P2 --> P3["Phase 3<br/>ingress hardening"]
  P3 --> P4["Phase 4<br/>worker, signing,<br/>SSRF agent, leases"]
  P4 --> P5["Phase 5<br/>retries, sweeper,<br/>replay, concurrency"]
  P5 --> P6["Phase 6<br/>outbox"]
  P6 --> P7["Phase 7<br/>query performance,<br/>retention"]
  P7 --> P8["Phase 8<br/>dashboard"]
  P8 --> P9["Phase 9<br/>metrics, deploy,<br/>docs, demo"]
```
