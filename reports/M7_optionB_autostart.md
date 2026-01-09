# Milestone 7: Secure Exam Mode (Option B: Auto-Start)

## Overview
Enhanced SEB integration to allow "One-Click Start". Instead of landing on a login page inside SEB, the `.seb` config file now contains a pre-signed "Start URL" that automatically authenticates the user and redirects them to the exam interface.

## Architecture

### 1. Backend Endpoints (`routes/exam.js`)
- **`GET /api/exam/config`**:
  - Generates a dynamic `.seb` file (Plain XML).
  - **Start URL**: Points to `/api/exam/start` with a cryptographic signature.
  - Params: `examId`, `ts` (timestamp), `sig` (HMAC-SHA256).

- **`GET /api/exam/start`**:
  - **Protection**: `requireSEB` check (User-Agent).
  - **Validation**: Verifies `sig` against `EXAM_LAUNCH_SECRET` and checks that `ts` is within 5 minutes.
  - **Action**: Authenticates user (Demo: `student@example.com`), sets `access_token` cookie, and redirects (302) to `/exam` frontend route.

### 2. Signing Scheme
- Secret: `EXAM_LAUNCH_SECRET` (default: `dev-secret-unsafe`)
- Data: `${examId}.${ts}`
- Algorithm: HMAC-SHA256
- Expiry: 5 minutes

## Manual Verification
1. Open `https://localhost/exam`.
2. Download `.seb` config.
3. Open config. SEB launches.
4. Verify you containously land on the "Exam Active" page without manual login inside SEB.

## Security
- **Time-bound**: Links expire in 5 minutes.
- **Signed**: Cannot forge Start URLs without secret.
- **SEB Gated**: Start endpoint requires SEB User-Agent, preventing standard browsers from accidentally starting sessions.
