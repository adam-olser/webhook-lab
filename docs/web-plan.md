# Web plan: real URLs, a better showcase, onboarding and docs

Status: in progress. Updated as each PR lands (the table in section 8).

## 1. Decisions

| Question | Decision | Why |
|---|---|---|
| Route shape | Flat nouns, like Sentry: `/events`, `/deliveries`, `/sources`, `/endpoints`, `/settings/access`. No `/app` prefix. | The host is the product; sections are workflows. `/api`, `/docs` and `/hooks` do not collide. |
| Showcase | Read-only. | A public write path (a "try it" button) is more attack surface than a showcase needs. |
| Docs | Markdown in the repo, built to static HTML at build time with `marked`. | No runtime JS, CSP-safe, crawlable, $0, no bundle weight. One small dependency, justified here. |
| Router | Own, about 100 lines, no dependency. | Seven routes do not need a library. The pure parse and build are property-tested. |

## 2. Addresses

| Address | Page |
|---|---|
| `/` | Public showcase, for everyone. Signed in or not, there is a Dashboard or Sign in button. |
| `/events`, `/events/:id` | Events explorer; an event opens beside it. |
| `/deliveries` (later `/deliveries/:id`) | Deliveries. |
| `/sources`, `/endpoints` | Configuration used often, so top level (Sentry's Projects). |
| `/settings/access` (`/settings` is the same page) | Sign-in sessions and API keys. |
| `/docs/...` | Static docs pages, served as files. |
| `/api/...`, `/hooks/...`, `/assets/...` | Not the app. |

Signed out at any dashboard address: the sign-in screen at that address, the page after signing in.
Old `#/admin` goes to `/events`, `#/showcase` to `/`.

**Server rule.** A GET or HEAD that no file answers gets the app when the path is not under `/api`, `/hooks`, `/assets` or
`/docs`, its last segment has no file extension, and the client does not refuse HTML. Everything else stays a JSON 404.
Unknown dashboard addresses therefore show the app's own Page not found (status 200, the usual single-page-app trade).

## 3. State in the address

Filters and the time range are the address, so a view can be shared and survives a refresh.

| Parameter | Meaning | Pages |
|---|---|---|
| `period` | `1h`, `6h`, `24h`, `7d`. Default `24h`, left out of the address. | Events (Deliveries in R3) |
| `start`, `end` | An exact range, UTC ISO. Replaces `period`. Set by Zoom in. | Events (Deliveries in R3) |
| `type` | Repeated. | Events |
| `source` | Repeated, a source id. | Events |
| `result` | Repeated, one of the event results. | Events |
| `status` | One delivery status. | Deliveries |
| `login` | Sign-in outcome, read once and removed. | any |

Rules: every value is parsed with Zod and a bad one is dropped, never an error page; a default is never written; changing
a filter replaces the history entry for the same page (no back-button trail of every tick), changing page adds one;
`period`, `start` and `end` carry over when you move between Events and Deliveries (once Deliveries takes a range, R3); the picked range on the chart
(the brush) stays out of the address, it is a transient selection.

## 4. Showcase

Read-only, in this order: say the demo receiver fails some deliveries on purpose; the explorer's histogram in place of
the old chart; links to the code, the docs and the architecture decisions; a "run it yourself" section; a social
preview image. No new public write path.

## 5. Onboarding

- **Visitor:** the showcase and the docs.
- **Signed in:** replace the static first-steps card with a checklist computed from real data (source, endpoint, first
  event, first successful delivery); a **Send test event** button on a source that uses the normal ingest path and shows
  the delivery arrive; copy-paste snippets with the real ingest URL, including a signed example. All behind login.
- **Self-hoster:** a README quickstart and docs on creating a user.

## 6. Docs

Pages: Getting started, Concepts (source, endpoint, subscription, event, delivery, attempt, results), Sending events,
Receiving and verifying deliveries (Node, Python), Retries and replays, Self-hosting, API reference generated from the
OpenAPI document. Source in `apps/web/docs/*.md`, built to `dist/docs/<page>.html` with the app's CSS and a sidebar.

## 7. Test matrix

| Area | Tests |
|---|---|
| Router | pure parse and build, round trip (property), unknown and malformed paths, legacy hashes |
| Navigation | `Link` keeps modified clicks, `navigate`, back button, replace |
| Server | fallback for dashboard paths, not for `/api`, `/hooks`, `/docs`, files or non-HTML clients, GET only |
| URL state | parse and write every parameter, drop bad values, defaults omitted, carry-over between pages, replace versus push |
| Pages | deep link opens the page, event path opens the sheet, signed-out keeps the address |
| Smoke | post-deploy fetch of a deep link |

## 8. Sequence

| PR | What | Status |
|---|---|---|
| F1 | Router, flat addresses, server fallback, redirects, smoke check (#42) | in review |
| R2 | State in the address: period, range, filters, event path, delivery status (#44, stacked on #42) | in review |
| R3 | Deliveries takes a time range (API and page), so the period carries between Events and Deliveries | planned |
| S1 | Showcase: say why attempts fail (repo is private, so no source link) | in review |
| D1 | Docs build and the first pages | in review |
| O1 | Checklist, Send test event, snippets | planned |
| D2 | API reference page | planned |

## 9. Not doing

A public "try it" endpoint; full-text payload search; saved views; an organisation subdomain (one user per deployment).
