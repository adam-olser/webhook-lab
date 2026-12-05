# One recipe for both services:
#   docker build --build-arg APP=api    -t webhook-lab-api .
#   docker build --build-arg APP=worker --build-arg ENTRY=worker -t webhook-lab-worker .
ARG APP=api

# Dashboard build. Only the api image carries it: web-worker is an empty stage.
FROM node:24-slim AS web-api
RUN corepack enable
WORKDIR /app
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json tsconfig.base.json ./
COPY packages ./packages
COPY apps/web ./apps/web
# The API reference page is made from the API's own OpenAPI document.
COPY apps/api/openapi.json ./apps/api/openapi.json
RUN pnpm install --frozen-lockfile --filter "@webhook-lab/web..." && pnpm --filter @webhook-lab/web build
FROM node:24-slim AS web-worker
RUN mkdir -p /app/apps/web/dist
FROM web-${APP} AS webdist

FROM node:24-slim
ARG APP
ARG ENTRY=server
ENV NODE_ENV=production ENTRY=${ENTRY}
# Pick up Debian security fixes released after the base image was built.
RUN apt-get update && apt-get upgrade -y --no-install-recommends && rm -rf /var/lib/apt/lists/*
RUN corepack enable
WORKDIR /app
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY packages ./packages
COPY apps ./apps
RUN pnpm install --frozen-lockfile --prod --filter "@webhook-lab/${APP}..."
# The package managers are build tools: drop them (and their CVEs) from the runtime image.
RUN rm -rf /root/.cache/node/corepack /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx
COPY --from=webdist /app/apps/web/dist /app/apps/web/dist
ENV WEB_DIST_DIR=/app/apps/web/dist
USER node
WORKDIR /app/apps/${APP}
# exec form of a shell line so tsx is PID 1 and receives SIGTERM directly
CMD exec ./node_modules/.bin/tsx "src/${ENTRY}.ts"
