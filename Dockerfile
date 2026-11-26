# One recipe for both services:
#   docker build --build-arg APP=api    -t webhook-lab-api .
#   docker build --build-arg APP=worker --build-arg ENTRY=worker -t webhook-lab-worker .
FROM node:24-slim
ARG APP
ARG ENTRY=server
ENV NODE_ENV=production ENTRY=${ENTRY}
RUN corepack enable
WORKDIR /app
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY packages ./packages
COPY apps ./apps
RUN pnpm install --frozen-lockfile --filter "@webhook-lab/${APP}..."
USER node
WORKDIR /app/apps/${APP}
# exec form of a shell line so tsx is PID 1 and receives SIGTERM directly
CMD exec ./node_modules/.bin/tsx "src/${ENTRY}.ts"
