# VAYNORA — Redis Integration & Multi-Worker Setup

## 1. Local Development (Windows / Memurai or Redis)
This environment already runs **Memurai** (Redis-compatible server) as an automatic Windows service on `127.0.0.1:6379`.

Check status in PowerShell:
```powershell
Get-Service *memurai*
```

Configure `backend/.env`:
```env
REDIS_URL=redis://127.0.0.1:6379/0
REDIS_CONNECT_TIMEOUT=2.0
REDIS_SOCKET_TIMEOUT=2.0
REDIS_KEY_PREFIX=vaynora
```

Verify live health:
```powershell
Invoke-RestMethod http://127.0.0.1:5000/api/health/redis
```

## 2. Production Managed Redis (Upstash / Heroku Redis / Redis Cloud)
- Use TLS URL scheme: `rediss://:<PASSWORD>@<HOST>:<PORT>/0`.
- Store `REDIS_URL` strictly in platform secret environment variables. Never commit credentials.
- Use a Socket.IO-compatible production worker setup (e.g., Gunicorn with `eventlet`/`gevent` or ASGI worker) — do **not** run Flask's development server for production multi-worker traffic.
- PostgreSQL remains the **single source of truth** for persistent messages, conversations, receipts, tasks, and workspaces. Redis holds only ephemeral pub/sub queues, presence SIDs, typing state, and sliding-window rate limits.

## 3. Degradation Behavior
- If `REDIS_URL` is unset: `/api/health/redis` returns `200` with `status: "disabled"`, `cross_worker_sync: false` (single-worker in-memory fallback).
- If `REDIS_URL` is set but unreachable: `/api/health/redis` returns `503` with `status: "degraded"`, `cross_worker_sync: false`, and logs mask all credentials.
