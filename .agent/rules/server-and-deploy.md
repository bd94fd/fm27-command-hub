---
trigger: glob
globs: "server.ts, server/**, Dockerfile, render.yaml, vite.config.ts, package.json, .github/**"
---

# Server, Gemini AI & Deploy Guardrails

- **Express 5:** Use named splats `/{*splat}` and `/api/{*splat}` (never `*`/`/api/*`). Register JSON 404 for `/api/{*splat}` before SPA fallback; return JSON for `413`/`400` errors.
- **Security & Runtime:** Keep `trust proxy`, Helmet, gzip, rate limiting + optional `HUB_ACCESS_TOKEN`, 2-stage `Dockerfile` (`/opt/fmsave-venv` `fmsave==0.18.5`), `render.yaml` (`PORT=8080`, `/api/health`), and PWA `NetworkFirst` worker/mapper/patcher caching.
- **Gemini AI (`server/config.ts`, `server/geminiService.ts`):** Defaults `gemini-3.5-flash-lite` (Fast/Fallback) and `gemini-3.6-flash` (Deep); filter retired `1.*`/`2.0`/`2.5` only (never block `3.6`/`3.8`); keep `45s`/`60s` timeouts, `18,000`-char live context budget, 503/429 retry + Fast failover, `response.text` getter, strict `GEMINI_API_KEY`, and strict `user`/`model` alternation on `/tactical-chat`.
- **CI/Deploy/TS:** `ci.yml` runs Python, lint, format, `test:coverage:quiet`, build, `budget:check`, `verify:precache`; Vercel handles previews/prod; keep `"strict": true` with `dist`/`.agent` excluded.
