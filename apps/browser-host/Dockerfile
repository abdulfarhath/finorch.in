# syntax=docker/dockerfile:1
# D-srv: the FINORCH browser host (Chrome + the extension worker driven over CDP). Build from the repo root:
#   docker build -f apps/browser-host/Dockerfile --build-arg APP_URL=https://app.example.in -t finorch-browser-host .
# APP_URL is baked into the extension bundle (the engine the host pairs with), like apps/extension/build.mjs does.
# Not built or run by the autonomous build.

FROM node:22.22.1-slim AS base
ENV COREPACK_HOME=/opt/corepack COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable && corepack prepare pnpm@10.34.5 --activate && chmod -R a+rX /opt/corepack
WORKDIR /app

FROM base AS build
ARG APP_URL
COPY . .
RUN test -n "$APP_URL" || (echo "build arg APP_URL is required" && false)
RUN pnpm install --frozen-lockfile --filter "@orchesh/browser-host..." --filter "@orchesh/extension..." --filter orchesh
RUN APP_URL="$APP_URL" ORCHESH_EXT_SITE_ACCESS=all EXT_OUT_DIR=/app/ext-dist node apps/extension/build.mjs

FROM base AS runtime
# Processes. The container starts as root and `main.ts` does, in this order: read the secret file (root-only, BROWSER_HOST_SECRET_FILE),
# bind :4300, start the egress proxy, fork the small ROOT LAUNCHER (src/launcher.ts), then drop to HOST_UID (the image's `node` user, 1000).
# From then on the host holds no capability and no root; the launcher is the only root process. It starts each user's Chrome as that
# user's OWN uid, taken from CHROME_UID_BASE..+CHROME_UID_COUNT (20000..29999, no passwd entry needed), in a profile dir of 700 owned by that
# uid. So one compromised Chrome cannot read another user's profile, cookies or DevToolsActivePort, nor the host's secret, memory or files.
# The app code is owned by root and read-only to the host: a bug in the host cannot rewrite what the launcher runs.
# No CHROME_NO_SANDBOX: Chrome's own sandbox is ON. It needs user namespaces: docker-compose.yml keeps Docker's default
# seccomp profile and adds cap_add SYS_ADMIN (which lets that profile allow namespaces); ECS Fargate cannot, and sets CHROME_NO_SANDBOX=1 on purpose.
# HOST_BIND defaults to loopback: a deployment that must listen on the network (compose publishes 127.0.0.1 only, ECS has
# a security group) sets HOST_BIND=0.0.0.0 itself.
ENV NODE_ENV=production CHROME_BIN=/usr/bin/chromium PROFILE_ROOT=/data/profiles EXT_DIST=/app/ext-dist \
    HOST_BIND=127.0.0.1 HOST_PORT=4300 HOST_UID=1000 HOST_GID=1000 CHROME_UID_BASE=20000 CHROME_UID_COUNT=10000 BROWSER_HOST_SECRET_FILE=/run/secrets/browser_host_secret
# Chromium and the fonts a portal needs. No GUI, no X server: headless=new.
RUN apt-get update && apt-get install -y --no-install-recommends chromium fonts-liberation fonts-noto-core ca-certificates \
    && rm -rf /var/lib/apt/lists/*
COPY --from=build /app /app
RUN mkdir -p /data/profiles /run/secrets && chmod 711 /data/profiles && chmod 700 /run/secrets
# (The secret file must be mode 0400/0600; the host refuses a looser one. It is read as root, before the drop; afterwards the host uid cannot read it.)
WORKDIR /app/apps/browser-host
EXPOSE 4300
# 4300 is the control + viewer-relay port, reachable only from the app (shared secret, private network).
# Chrome's own DevTools port is random and bound to 127.0.0.1 inside the container: it is never published.
CMD ["pnpm", "exec", "tsx", "src/main.ts"]
