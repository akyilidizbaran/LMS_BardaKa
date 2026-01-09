# M5 Pre-check: Auth & Proxy Analysis

**Status:** ANALYSIS COMPLETE
**Date:** 2025-12-28

## 1. Auth Summary
-   **Method:** OAuth 2.0 ONLY (Google & Microsoft).
-   **Library:** `openid-client` with `passport` logic manually implemented (not using `passport` middleware directly, but `Issuer` strategies).
-   **Dev Backdoor:** `POST /api/auth/dev-login` exists for testing (creates ephemeral tokens/users).

### Routes Map
| Route | Method | Purpose | Auth Required? |
| :--- | :--- | :--- | :--- |
| `/api/auth/google/start` | GET | Initiates Google OAuth flow | No |
| `/api/auth/google/callback` | GET | Handles OAuth code, upserts user, sets cookie | No |
| `/api/auth/microsoft/start` | GET | Initiates MS OAuth flow | No |
| `/api/auth/microsoft/callback` | GET | Handles MS OAuth code | No |
| `/api/auth/me` | GET | Returns current user (validates cookie) | Yes (Cookie) |
| `/api/auth/logout` | POST | Clears auth cookie | No |
| `/api/auth/dev-login` | POST | **Dev Only**: Simulates login, returns token | No |

### Cookie Details (`access_token`)
| Property | Current Value | M5 Target Value (Prod) |
| :--- | :--- | :--- |
| **HttpOnly** | `true` | `true` |
| **Secure** | `false` | `true` (if HTTPS) |
| **SameSite** | `'lax'` | `'lax'` (Single Origin) |
| **Path** | `/` | `/` |
| **MaxAge** | 60 mins | 60 mins |

**Note:** `auth.js` explicitly sets `secure: false` in `COOKIE_OPTS` on line 19. This MUST be changed to conditional `process.env.NODE_ENV === 'production'`.

### User Provisioning
-   **Logic:** "Select-Merge-Insert".
    -   If email exists: Update provider/name (Link Account).
    -   If email new: Insert new user.
-   **Invites:** Placeholders are created with `provider='invite'`. Auth flow successfully links these.

## 2. Proxy & CORS Analysis
-   **Proxy:** Caddy handles port 80/443 -> Backend 3000.
-   **Origin:** Browser sees `http(s)://localhost` or `DOMAIN_NAME`.
-   **Trust Proxy:** **MISSING** in `server.js`.
    -   *Risk:* Express thinks traffic is HTTP. `req.secure` will be false. Secure cookies won't be sent if forced.
-   **CORS:** Configured for `FRONTEND_BASE_URL`. Steps to verify: ensure Caddy passes Host header correctly (default behavior usually).

## 3. Verification Strategy (M5)
### A. Script-based (`verify_proxy_auth.js`)
We cannot automate Google OAuth (Captcha/MFA).
**Strategy:** Use `dev-login` endpoint!
1.  Target Caddy: `http://localhost/api/auth/dev-login`.
2.  Send POST.
3.  Inspect `set-cookie` header in response:
    -   Verify `Secure` flag is present (if we enable it).
    -   Verify `SameSite=Lax`.
4.  Hit `/api/auth/me` with the cookie to verify persistence.

### B. Manual Verification
1.  Open Browser -> `http://localhost`.
2.  Login via Google.
3.  Refresh page (Cookie should stick).
4.  Check DevTools -> Application -> Cookies: Ensure `Secure` is checked (if using HTTPS Caddy) or at least `HttpOnly` is present.

## 4. Risks & Recommendations
-   **Risk:** Enabling `secure: true` for cookies while running Caddy on HTTP (localhost without certs) will BREAK login (Browser won't send cookie).
    -   *Mitigation:* Only set `secure: true` if `NODE_ENV=production` AND we are sure we are using HTTPS.
    -   *Decision:* For `localhost` Caddy (HTTP), keep `secure: false`. For `prod` (HTTPS), `secure: true`. use `NODE_ENV`.
-   **Action:** Add `app.set('trust proxy', 1)` to `server.js` to ensure rate limits work correctly with Caddy.
