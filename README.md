# LMS Demo - Secure Exam Browser (SEB) + MCQ + Proctoring-lite

A complete Learning Management System demo featuring:
- **Secure Exam Mode** using Safe Exam Browser (SEB)
- **MCQ Exam Flow** with timed sessions
- **Proctoring-lite** webcam snapshot capture

## Quick Start

```powershell
cd C:\final
.\scripts\demo.ps1
```

This single command will:
1. Build and start all Docker services
2. Run verification tests
3. Apply database migrations
4. Seed demo exam content
5. Print demo steps

## Desktop App (Electron)

Prerequisites:
- Node.js LTS 18+ (or 20+)
- Git
- Windows only if native modules fail: Visual Studio Build Tools (C++), Python 3.x

Dev (opens the existing Next dev server in Electron):
```powershell
npm run desktop:dev
```

Build/package (bundles the Next standalone build into Electron):
```powershell
npm run desktop:build
```

Environment overrides:
- LMS_DESKTOP_URL (dev URL, default http://localhost:4000)
- ELECTRON_API_BASE_URL (backend base, baked into build, default http://localhost:3000)

Smoke checklist:
- Login works
- Instructor pages load
- Exam take/submit works
- File upload/download works
- External links open in browser

## Demo Flow

1. **Open Browser**: Navigate to `http://localhost/exam`
2. **Download Config**: Click "Download .SEB Config" to get the SEB configuration file
3. **Launch SEB**: Open the downloaded `.seb` file to launch Safe Exam Browser
4. **Login**: Use "Dev Login" for testing, or Google OAuth
5. **Take Exam**: Answer MCQ questions within the time limit
6. **Submit**: Click "Finish & Submit" to complete
7. **View Results**: See your score immediately

### Proctoring (Optional)
Inside SEB during an active exam, click "Enable Proctoring" to start webcam snapshots.
These are captured every 10 seconds and uploaded to MinIO storage.

## Architecture

```
┌─────────────────────────────────────────────────────────────┐
│                         Caddy (80/443)                      │
│  ┌──────────────────┐  ┌──────────────────────────────────┐ │
│  │ /api/*           │  │ /*                               │ │
│  │ → Backend:3000   │  │ → Frontend:4000                  │ │
│  └──────────────────┘  └──────────────────────────────────┘ │
└─────────────────────────────────────────────────────────────┘
         │                         │
         ▼                         ▼
┌─────────────────┐      ┌─────────────────┐
│  Backend (Node) │      │  Frontend (Next)│
│  - Auth         │      │  - /exam page   │
│  - Exam APIs    │      │  - Proctoring   │
│  - Proctoring   │      │                 │
└────────┬────────┘      └─────────────────┘
         │
    ┌────┴────┐
    ▼         ▼
┌────────┐ ┌────────┐
│Postgres│ │ MinIO  │
│ (DB)   │ │(Files) │
└────────┘ └────────┘
```

## Troubleshooting

### PowerShell `curl` returns wrong output
Use `curl.exe` instead of `curl` (which is an alias for Invoke-WebRequest):
```powershell
curl.exe -I http://localhost/exam
```

### "Wrong Origin: localhost:4000" error
The backend was redirecting to port 4000. Check:
- `secrets/oauth.env` should have `FRONTEND_BASE_URL=http://localhost` (no :4000)
- `backend/src/routes/auth.js` fallback should be `http://localhost`

### SEB shows address bar / can't navigate
This is expected behavior in SEB development mode. The `.seb` config file sets:
- Start URL: `http://localhost/exam`
- Browser UI restrictions

### 500 error on exam start
Check Postgres logs:
```powershell
docker logs final-postgres-1 --tail 50
```
Common cause: FK constraint on `exam_sessions.user_id`. Fixed by migration 011.

### Reset Database
```powershell
docker compose -f docker-compose.prod.yml down -v
docker compose -f docker-compose.prod.yml up -d --build
cd scripts
node apply_migration_010.js
node apply_migration_011.js
node seed_exam.js
```

## API Endpoints

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/exam/config` | Download SEB config file |
| GET | `/api/exam/active` | Check active exam (requires SEB + Auth) |
| POST | `/api/exam/start` | Start exam session |
| GET | `/api/exam/session` | Get current session + questions |
| POST | `/api/exam/answer` | Save answer |
| POST | `/api/exam/submit` | Submit exam |
| POST | `/api/proctoring/snapshot` | Upload webcam snapshot |
| GET/POST | `/api/qbank/categories` | List/create question categories |
| GET/POST | `/api/qbank/tags` | List/create question tags |
| GET/POST | `/api/qbank/questions` | List/create questions (filter: categoryId, tagId, q, page) |
| GET/PATCH/DELETE | `/api/qbank/questions/:id` | Get/update/delete single question |

## Proctoring-lite

### How it works:
1. User enables proctoring toggle during active exam
2. Browser requests camera permission
3. Every 10 seconds, a JPEG snapshot is captured
4. Snapshot is base64-encoded and sent to `/api/proctoring/snapshot`
5. Backend validates session, uploads to MinIO, records in `proctoring_uploads` table

### Storage Path:
```
lms-files/proctoring/{sessionId}/webcam_{timestamp}.jpg
```

### Rate Limiting:
- Server rejects uploads within 5 seconds of last upload per session
- Max image size: 1MB

## Environment Variables

Key variables in `secrets/oauth.env`:
```
FRONTEND_BASE_URL=http://localhost
BACKEND_BASE_URL=http://localhost:3000
GOOGLE_CLIENT_ID=...
GOOGLE_CLIENT_SECRET=...
```

MinIO credentials in `secrets/minio.env`:
```
MINIO_ROOT_USER=minioadmin
MINIO_ROOT_PASSWORD=minio_strong_password_123
```

## MinIO Console (Debug/Demo)

> **Note:** Ports are exposed for debugging. Remove in production.

| Service | URL | Purpose |
|---------|-----|---------|
| Console | http://localhost:19001 | Web UI to browse buckets |
| API | http://localhost:19000 | S3-compatible API |

**Login Credentials:** See `secrets/minio.env` (MINIO_ROOT_USER / MINIO_ROOT_PASSWORD)

### Viewing Proctoring Snapshots

1. Open http://localhost:19001
2. Login with credentials from `secrets/minio.env`
3. Navigate to: **Object Browser** → **lms-files** → **proctoring** → **`<sessionId>`**
4. Click any `webcam_*.jpg` to preview

### Verify MinIO UI

```powershell
.\scripts\verify_minio_ui.ps1
```

## Scripts

| Script | Purpose |
|--------|---------|
| `scripts/demo.ps1` | One-command demo setup |
| `scripts/verify_m6_smoke.js` | Basic health checks |
| `scripts/verify_m7_seb.js` | SEB-specific verification |
| `scripts/verify_exam_flow.js` | End-to-end exam flow |
| `scripts/verify_proctoring_flow.js` | Proctoring upload verification |
| `scripts/verify_qbank.js` | Question Bank API verification |
| `scripts/apply_migration_*.js` | Database migrations |
| `scripts/seed_exam.js` | Seed demo exam content |

### Reset dev/test user passwords
Set the confirmation flag and run the helper (PowerShell syntax shown):
```powershell
cd backend
$env:CONFIRM_RESET_DEV_PASSWORDS="true"
$env:DEV_DEFAULT_PASSWORD="123456789"
node scripts/reset_dev_user_passwords.js
```
After applying, verify with:
```bash
curl -X POST http://localhost:3000/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"student_1@example.com","password":"123456789"}'
```

## Database Inspection (Postgres)

> **Note:** The database uses user `lms`, NOT `postgres`.

```powershell
# List database roles
docker exec -it final-postgres-1 psql -U lms -d lms -c "\du"

# List databases
docker exec -it final-postgres-1 psql -U lms -d lms -c "\l"

# Show tables
docker exec -it final-postgres-1 psql -U lms -d lms -c "\dt"

# View exam sessions
docker exec -it final-postgres-1 psql -U lms -d lms -c "SELECT id, status, user_id, score_total FROM exam_sessions ORDER BY started_at DESC LIMIT 5;"

# View proctoring uploads
docker exec -it final-postgres-1 psql -U lms -d lms -c "SELECT id, session_id, object_key, size, created_at FROM proctoring_uploads ORDER BY created_at DESC LIMIT 10;"
```

## MinIO Inspection

Proctoring uploads are stored in bucket `lms-files` under prefix `proctoring/<sessionId>/`.

```powershell
# List all proctoring folders
docker exec -it final-minio-1 sh -lc "mc ls myminio/lms-files/proctoring/"

# Find all webcam snapshots
docker exec -it final-minio-1 sh -lc "mc find myminio/lms-files/proctoring --name '*.jpg'"

# Check a specific object
docker exec -it final-minio-1 sh -lc "mc stat myminio/lms-files/proctoring/<sessionId>/webcam_<timestamp>.jpg"
```

### Exposing MinIO Console (Optional Debug)

To access MinIO web console, expose port 9001 in `docker-compose.prod.yml`:

```yaml
minio:
  ports:
    - "9001:9001"  # Console
    - "9000:9000"  # API (optional)
```

Then access `http://localhost:9001` with credentials from `secrets/minio.env`.

## Mobile App (Expo/React Native)

Located in `lms-mobile/`. Implements student-facing features with offline support and enhanced security.

### Features
- **M1 (Exam Engine)**: 
  - Full exam flow (Start, Resume, Autosave, Submit)
  - SEB Check Bypass (using `X-LMS-Mobile` header)
  - Proctoring Gate (ID Photo Capture)
- **M2 (Content)**:
  - Course Materials (PDF, Links) with Progress Tracking
  - Personal Notes per material
  - **Offline Cache**: Downloads PDFs for offline viewing (Metadata cached in AsyncStorage)
- **M3 (Hardening)**:
  - **Biometrics**: FaceID/Fingerprint unlock on app launch
  - **Push Notifications**: Exam reminders and announcements (Expo Push)
  - **i18n**: Multi-language support (TR, EN, DE)
  - **Accessibility**: Enhanced for screen readers

### Setup & Run
```powershell
cd lms-mobile
npm install
npx expo start
```
- Use Expo Go or Development Build.
- Ensure `EXPO_PUBLIC_API_BASE_URL` in `.env` points to your backend (e.g., `http://192.168.1.x:3000/api` for physical device).

### Mobile Verification Scripts
| Script | Purpose |
|--------|---------|
| `backend/scripts/verify_mobile_m1_exam_flow.js` | M1: Exam flow & Proctoring gate |
| `backend/scripts/verify_m2_materials.js` | M2: Materials, Progress, Notes |
| `backend/scripts/verify_m3_features.js` | M3: Push Registration, DB Integrity |

