# LMS Setup & Test Guide

## Quick Start

### 1. Start Docker Services
```bash
cd c:\final
docker-compose -f docker-compose.prod.yml up -d
```

### 2. Verify Services
```bash
docker-compose -f docker-compose.prod.yml ps
```

All services should be "Up" and healthy:
- postgres (5432)
- minio (9000)
- backend (3000)
- frontend (3001)
- caddy (80)

### 3. Access Points
- **Frontend**: http://localhost
- **Admin Panel**: http://localhost/admin
- **Backend Health**: http://localhost/api/health
- **MinIO Console**: http://localhost:9001

---

## Database Migrations

Migrations are in `infra/core/migrations/` and are applied automatically on startup.

To manually apply:
```bash
# Connect to postgres container
docker exec -it final-postgres-1 psql -U lms -d lms

# Or run migration file
type infra\core\migrations\019_create_proctoring.sql | docker exec -i final-postgres-1 psql -U lms -d lms
```

---

## Running Verification Scripts

All scripts are in `scripts/` directory and use the API via localhost.

### Prerequisites
```bash
cd c:\final
npm install  # Installs axios, tough-cookie, etc.
```

### Run All Tests
```bash
# Core Features
node scripts/verify_qbank.js
node scripts/verify_grades.js
node scripts/verify_admin_panel.js
node scripts/verify_exams.js
node scripts/verify_exam_taking.js

# Assignment & Submission
node scripts/verify_assignment_submission.js

# SEB & Proctoring
node scripts/verify_seb_required.js
node scripts/verify_proctoring.js

# Results & Reports
node scripts/verify_exam_results.js
node scripts/verify_reports.js
```

### Expected Output
Each script should end with:
```
=== ALL TESTS PASSED ===
```

### Debugging Failures
- Check backend logs: `docker logs final-backend-1 --tail 100`
- Check postgres: `docker exec -it final-postgres-1 psql -U lms -d lms`
- Ensure services are healthy: `docker-compose -f docker-compose.prod.yml ps`

---

## Environment Variables

Key variables in `secrets/*.env`:

| Variable | Description |
|----------|-------------|
| DATABASE_URL | PostgreSQL connection |
| JWT_ACCESS_SECRET | JWT signing secret |
| MINIO_INTERNAL_ENDPOINT | MinIO internal URL |
| MINIO_BUCKET | Default bucket name |
| GOOGLE_CLIENT_ID | OAuth2 Google |
| MICROSOFT_CLIENT_ID | OAuth2 Microsoft |

---

## Rebuilding Services

```bash
# Rebuild and restart backend
docker-compose -f docker-compose.prod.yml build backend
docker-compose -f docker-compose.prod.yml up -d backend

# Rebuild and restart frontend
docker-compose -f docker-compose.prod.yml build frontend
docker-compose -f docker-compose.prod.yml up -d frontend

# Full rebuild
docker-compose -f docker-compose.prod.yml build
docker-compose -f docker-compose.prod.yml up -d
```

---

## Troubleshooting

### Port Conflicts
```bash
netstat -an | findstr :80
netstat -an | findstr :5432
```

### Database Reset
```bash
docker-compose -f docker-compose.prod.yml down -v
docker-compose -f docker-compose.prod.yml up -d

# IMPORTANT: Re-apply migrations after volume reset!
powershell -Command "Get-ChildItem -Path infra\core\migrations\*.sql | Sort-Object Name | Get-Content | docker exec -i final-postgres-1 psql -U lms -d lms"
```

### Clear Docker Cache
```bash
docker system prune -a
docker-compose -f docker-compose.prod.yml build --no-cache
```
