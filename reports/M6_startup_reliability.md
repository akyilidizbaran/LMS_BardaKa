# Benchmark: Startup Reliability

## Problem
Transient `502 Bad Gateway` errors were observed during verification checks immediately after `docker compose up`. This occurred because Caddy started accepting requests before the backend container was fully listening on port 3000, or whilst the IP was fluctuating during restart.

## Solution

### 1. Caddy Hardening
Added automatic retries to the reverse proxy configuration.
```caddy
reverse_proxy backend:3000 {
    lb_try_duration 10s
    lb_try_interval 250ms
}
```
This ensures Caddy holds the connection and retries internally for up to 10 seconds if the backend connection is refused, masking startup flakiness from the client.

### 2. Client-Side Polling
Updated verification scripts (`verify_proxy_auth.js` and `verify_m6_smoke.js`) to include a `waitFor(url)` helper.
- **Behavior**: Polls `/api/health` every 500ms.
- **Timeout**: 30 seconds.
- **Success**: Proceeds only after receiving a 200 OK.

## Result
Verification scripts are now startup-safe and race-condition free.
