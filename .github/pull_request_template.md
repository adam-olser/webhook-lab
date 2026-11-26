## What and why

<!-- The PR title becomes the squash commit: `type(scope): subject`, scope from docs/rules.md §2.1. -->

## Definition of done

- [ ] Test list written first; every in-scope test is green (no `.only`, `.skip` or `it.todo`)
- [ ] `pnpm check` and the PR pipeline are green
- [ ] Migrations reviewed as SQL; expand/contract respected; never `drizzle-kit push`
- [ ] OpenAPI snapshot updated if routes changed; errors use the shared error shape
- [ ] No secret, ingest key or full payload in logs
- [ ] New index justified by a constraint or an `EXPLAIN (ANALYZE, BUFFERS)` plan
- [ ] New dependency justified in one line below
- [ ] Short note in `docs/learning-log.md`; ADR added if a decision changed
