# syntax=docker/dockerfile:1
# Orchesh app image: one Node server (apps/web/server.ts via tsx, A-42) serving HTTP + WebSocket on PORT.
# Built by the CDK DockerImageAsset in infra/ (linux/amd64). Not built or run during the autonomous build.

FROM node:22.22.1-slim AS base
ENV COREPACK_HOME=/opt/corepack \
    COREPACK_ENABLE_DOWNLOAD_PROMPT=0 \
    NEXT_TELEMETRY_DISABLED=1
# pnpm version = root package.json "packageManager"; prepared at build time so the container never downloads it.
RUN corepack enable && corepack prepare pnpm@10.34.5 --activate && chmod -R a+rX /opt/corepack
WORKDIR /app

FROM base AS build
COPY . .
# Only the web app, its workspace packages and the root (tsx for `pnpm db:migrate`); infra, extension and
# simulator dependencies stay out of the image.
RUN pnpm install --frozen-lockfile --filter "@orchesh/web..." --filter orchesh
RUN pnpm --filter @orchesh/web build

FROM base AS runtime
ENV NODE_ENV=production \
    PORT=3000 \
    NODE_EXTRA_CA_CERTS=/etc/ssl/rds-ca.pem
# RDS CA bundle for ap-south-1: DB URLs use sslmode=verify-full (infra/src/stack.ts).
ADD --chmod=644 https://truststore.pki.rds.amazonaws.com/ap-south-1/ap-south-1-bundle.pem /etc/ssl/rds-ca.pem
# Workspace packages export TypeScript source and tsx runs server.ts, so the source tree ships with the
# build output. prompts/ is read at runtime by packages/ai-proxy (found by walking up from apps/web).
COPY --from=build --chown=node:node /app /app
# packages/db `migrate` runs `tsx --env-file=../../.env`; an empty file keeps Node from exiting.
# Real values come from the ECS task env and secrets.
RUN touch /app/.env && chown node:node /app/.env
USER node
EXPOSE 3000
CMD ["pnpm", "--filter", "@orchesh/web", "start"]
