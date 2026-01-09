# Milestone 7: Secure Exam Mode (SEB)

## Overview
Implemented a secure exam mode that restricts access to the exam interface (`/exam`) to users using the **Safe Exam Browser (SEB)**. 

## Key Features

### 1. Backend Enforcement
- **Middleware**: `requireSEB` enforces `User-Agent` checks. 
  - Standard Browsers -> 403 Forbidden (SEB Required).
- **Routes (`routes/exam.js`)**:
  - `GET /api/exam/config`: Serves a static binary `.seb` configuration file.
  - `GET /api/exam/session`: Protected by `requireSEB` *then* `requireAuth`.
    - Returns 401 if SEB is present but user is not logged in.
    - Returns 200 with exam session data if all checks pass.

### 2. Frontend UX
- **Page**: `/exam`
- **States**:
  - `SEB Required` (403): Shows download link for `.seb` config.
  - `Authentication Required` (401): Shows Google Login or Dev Login (if configured).
  - `Active`: Shows the exam interface.

### 3. Option B: Static Config
- Instead of generating dynamic XML, the system now serves a **static binary file** (`infra/seb/lms_exam.seb`).
- This file is intended to be generated using the official **SEB Configuration Tool**.
- **Mount**: The file is mounted from the host (`infra/seb/lms_exam.seb`) into the backend container via Docker Compose.

## Verification
- **Script**: `scripts/verify_m7_seb.js`
- **Steps**:
  1. Verify Standard UA gets 403.
  2. Verify SEB UA (Unauthenticated) gets 401.
  3. Perform Dev Login (get cookies).
  4. Verify SEB UA + Cookie gets 200 (Session Active).
  5. Verify Config Download returns binary `application/octet-stream`.

## How to Demo (Windows)
1. **Start System**: `docker compose -f docker-compose.prod.yml up -d`
2. **Open Browser**: Go to `https://localhost/exam`.
3. **Download**: Click "Download .SEB Config".
4. **Launch**: Open the downloaded `.seb` file (Requires Safe Exam Browser installed).
5. **Login**: 
   - If the config includes the correct Start URL (`https://localhost/exam`), SEB will launch to the login page.
   - Click "Dev Login (Student)" (if enabled) or Google Login.
6. **Success**: You should see "Secure Exam Mode Active".
