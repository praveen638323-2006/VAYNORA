# VAYNORA – TLS & Transport Security Guide (Milestone M6)

**Scope:** HTTPS/WSS transport enforcement, reverse-proxy trust boundaries, CORS/Origin validation, secure HTTP headers & cookies, and PostgreSQL TLS with certificate verification.  
**Note:** Deployment remains out of scope for the current local development phase; these settings govern production startup guarantees while preserving `http://127.0.0.1:5000` and `http://localhost:5173` local workflows.

---

## 1. Environment Separation (Localhost Dev vs. Production)

| Control | Local Development (`FLASK_ENV=development`) | Production (`FLASK_ENV=production`) |
| --- | --- | --- |
| HTTP -> HTTPS | Allowed over HTTP on `127.0.0.1` / `localhost` | Enforced (`ENFORCE_HTTPS=true`): `308` redirect on `GET`/`HEAD`, `403` JSON error on unsafe API methods |
| Socket.IO Transport | `ws://` / HTTP polling allowed on localhost | Enforced (`ENFORCE_WSS=true`, `SOCKET_REQUIRE_ORIGIN=true`): plain HTTP/WS rejected; `Origin` must match `CORS_ORIGINS` |
| HSTS Header | Not emitted on plaintext HTTP | `Strict-Transport-Security: max-age=31536000; includeSubDomains` emitted on HTTPS responses |
| Cookies (`SESSION_COOKIE_*`, `JWT_COOKIE_*`) | `HttpOnly=True`, `SameSite=Lax`, `Secure=False` | `HttpOnly=True`, `SameSite=Lax`, `Secure=True` (enforced by startup validator) |
| Trusted Reverse Proxy (`TRUST_PROXY_HOPS`) | `0` (forwarded headers ignored) | Explicit hop count (e.g. `1`) wrapped via bounded `ProxyFix` |
| CORS / Socket Origins | `http://localhost:5173,http://127.0.0.1:5173` | Must be explicit `https://` origins; wildcard `*` and `http://` fail startup |
| PostgreSQL Connection | Localhost TCP (`ssl` optional) | Must use `sslmode=verify-full` (recommended) or `verify-ca`; `disable`/`allow`/`prefer`/`require` or missing `sslmode` fail startup |
| Frontend Transport (`frontend/src/utils/transport.js`) | Defaults to `http://127.0.0.1:5000/api` | Rejects external `http://` and `ws://`; defaults same-origin `https://` / `wss://` when served over HTTPS |

---

## 2. Reverse-Proxy & Header Security

Implemented in `backend/services/transport_security.py` and wired in `backend/app.py`:

- **Bounded `ProxyFix`:** `ProxyFix(app.wsgi_app, x_for=hops, x_proto=hops, x_host=hops, x_port=hops, x_prefix=0)` is attached **only** when `TRUST_PROXY_HOPS > 0`. When `TRUST_PROXY_HOPS=0`, untrusted `X-Forwarded-Proto` headers are ignored.
- **Security Headers Emitted:**
  - `X-Content-Type-Options: nosniff`
  - `X-Frame-Options: DENY`
  - `Referrer-Policy: strict-origin-when-cross-origin`
  - `X-Permitted-Cross-Domain-Policies: none`
  - `Permissions-Policy: camera=(), microphone=(), geolocation=()`
  - `Cross-Origin-Opener-Policy: same-origin`
  - `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`
  - `Strict-Transport-Security: max-age=31536000; includeSubDomains` (production HTTPS responses only)

---

## 3. PostgreSQL TLS & Certificate Verification

- **Strict Production Requirement:** `Config.validate_production` -> `validate_production_transport` -> `resolve_database_tls_settings` fails startup if:
  - `DATABASE_URL` is non-PostgreSQL in production.
  - `sslmode` is missing or set to `disable`, `allow`, `prefer`, or unverified `require`.
  - URL `sslmode` conflicts with `DB_SSL_MODE`.
  - Any configured `DB_SSL_ROOT_CERT`, `DB_SSL_CERT`, or `DB_SSL_KEY` file path does not exist.
- **Never Disable Certificate Verification:** `sslmode=verify-full` enforces full CA chain validation **and** hostname matching against SANs/CN. Keep `sslmode=verify-full` and supply the provider/CA root certificate bundle via `DB_SSL_ROOT_CERT` (or `sslrootcert=system` where supported by the OS trust store).

---

## 4. Production TLS Certificate Setup, Renewal & Expiration Monitoring

### 4.1 Certificate Provisioning (Standard Production Patterns)
- **Managed Edge / Platform TLS (Cloudflare Pages + Render):** Platform-managed TLS terminates public HTTPS/WSS (`TLS 1.2+` / `1.3`) at the edge with automated ACME issuance and renewal; keep `Full (Strict)` SSL mode enabled on CDN edges so origin-to-edge connections verify a valid origin certificate (`15-year` Cloudflare Origin CA or Let's Encrypt cert).
- **Self-Managed Reverse Proxy (Nginx / Caddy):**
  - **Nginx + Certbot (ACME):** Issue certificates using `certbot --nginx -d app.example.com -d api.example.com` and enable HTTP -> HTTPS `308`/`301` redirects + WebSocket `Upgrade` / `Connection` header forwarding + `X-Forwarded-Proto https`.
  - Private keys (`.key` / `privkey.pem`) must be readable only by root/service owner (`chmod 600`), stored outside application repositories, and never checked into Git or exposed in logs.

### 4.2 Automated Renewal
- **Certbot / `systemd` Timer:** Enable `certbot.timer` (runs twice daily within 30 days of expiry) with a `--deploy-hook "systemctl reload nginx"` so new leaf/intermediate chains take effect with zero dropped configuration.
- **PostgreSQL Server & CA Certificates:** Track database CA root rotation windows published by your managed PostgreSQL provider; stage both old and new root CAs in the combined `DB_SSL_ROOT_CERT` PEM bundle before the cutover date, verify connections with `sslmode=verify-full`, then retire the old root cert after cutover.

### 4.3 Expiration Monitoring & Alerting
Run scheduled external and local certificate checks (at least daily) with two alert thresholds:
- **Warning:** `< 30 days` remaining until `notAfter` (verify ACME auto-renewal logs or staged DB root CA rotation).
- **Critical:** `< 14 days` remaining until `notAfter` (immediate operator intervention).

Verification commands for operators (non-destructive, read-only):
```bash
# Check live HTTPS endpoint certificate chain & expiry threshold (30 days = 2592000s)
echo | openssl s_client -servername api.example.com -connect api.example.com:443 2>/dev/null \
  | openssl x509 -noout -dates -checkend 2592000

# Verify configured PostgreSQL CA certificate expiry
openssl x509 -in /etc/ssl/certs/vaynora-db-ca.pem -noout -subject -dates -checkend 2592000
```
