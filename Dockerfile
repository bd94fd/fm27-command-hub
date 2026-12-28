# syntax=docker/dockerfile:1
# Production Multi-Stage Dockerfile for FM27 Command Hub
# Uses Debian slim (glibc) for full Vite 8 / Rolldown, esbuild server bundling, and native Python 3.14 fmsave 0.26.0 decoding
FROM ghcr.io/astral-sh/uv:0.14.0 AS uv-bin

# Stage 0: Minimal dependency manifest (strips scripts/metadata/version so non-dependency package.json edits keep npm ci cached)
FROM node:26-slim AS manifest
WORKDIR /manifest
COPY package.json ./
RUN node -e "const fs = require('node:fs'); const p = JSON.parse(fs.readFileSync('package.json', 'utf8')); fs.writeFileSync('package.min.json', JSON.stringify({ name: p.name, version: '0.0.0', private: true, type: 'module', dependencies: p.dependencies, devDependencies: p.devDependencies, engines: p.engines, overrides: p.overrides }, null, 2) + '\n');"

# Stage 1: Production Dependencies (Cached on lockfile + dependency manifest changes only)
FROM node:26-slim AS prod-deps
WORKDIR /app

COPY package-lock.json ./
COPY --from=manifest /manifest/package.min.json ./package.json
RUN --mount=type=cache,target=/root/.npm npm ci --omit=dev --ignore-scripts

# Stage 2: Managed Python 3.14 + fmsave 0.26.0 Runtime (shared by builder compaction and runtime decoding)
FROM node:26-slim AS python-runtime
# uv installs managed Pythons under /root by default, which the non-root `node`
# runtime user cannot traverse. Keep the interpreter in a world-readable path.
ENV UV_PYTHON_INSTALL_DIR=/opt/uv-python
RUN --mount=from=uv-bin,source=/uv,target=/usr/local/bin/uv \
    --mount=type=cache,target=/root/.cache/uv \
    mkdir -p /opt/uv-python && \
    uv venv /opt/fmsave-venv --python 3.14 && \
    uv pip install --python /opt/fmsave-venv/bin/python fmsave==0.26.0 && \
    chmod -R a+rX /opt/uv-python /opt/fmsave-venv

# Stage 3: Build Frontend & Server Bundles
FROM node:26-slim AS builder
WORKDIR /app

COPY package-lock.json ./
COPY --from=manifest /manifest/package.min.json ./package.json
RUN --mount=type=cache,target=/root/.npm npm ci --ignore-scripts

COPY --from=python-runtime /opt/uv-python /opt/uv-python
COPY --from=python-runtime /opt/fmsave-venv /opt/fmsave-venv
ENV PATH="/opt/fmsave-venv/bin:${PATH}"

COPY . .
ARG VITE_POSTHOG_KEY
ARG VITE_POSTHOG_HOST
ARG VITE_SENTRY_DSN
ARG VITE_SENTRY_RELEASE
ARG VITE_APP_VERSION
ARG RENDER_GIT_COMMIT
RUN npm run build && npm run build:server && if [ -n "${VITE_SENTRY_DSN:-}" ]; then npx --no-install @sentry/cli sourcemaps inject dist/assets; fi && find dist -type f -name '*.map' -delete

# Stage 4: Slim Runtime Image (Non-Root + Python 3.14 fmsave 0.26.0)
FROM node:26-slim AS runtime
WORKDIR /app

COPY --from=python-runtime /opt/uv-python /opt/uv-python
COPY --from=python-runtime /opt/fmsave-venv /opt/fmsave-venv

COPY --from=prod-deps --chown=node:node /app/package.json ./package.json
COPY --from=prod-deps --chown=node:node /app/node_modules ./node_modules
COPY --from=builder --chown=node:node /app/dist ./dist
COPY --from=builder --chown=node:node /app/public/*.py ./public/
COPY --from=builder --chown=node:node /app/dist-server/server.mjs ./dist-server/server.mjs

ENV NODE_ENV=production
ENV PORT=8080
ENV FMSAVE_PYTHON=/opt/fmsave-venv/bin/python3

USER node
EXPOSE 8080
CMD ["node", "dist-server/server.mjs"]
