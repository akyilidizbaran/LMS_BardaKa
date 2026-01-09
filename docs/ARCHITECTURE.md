# LMS Architecture

## High-Level Overview

```
                    ┌─────────────┐
                    │   Browser   │
                    └──────┬──────┘
                           │
                    ┌──────▼──────┐
                    │    Caddy    │  :80 (reverse proxy)
                    └──────┬──────┘
              ┌────────────┼────────────┐
              │            │            │
       ┌──────▼──────┐     │     ┌──────▼──────┐
       │  Frontend   │     │     │   Backend   │
       │  (Next.js)  │     │     │  (Express)  │
       │    :3001    │     │     │    :3000    │
       └─────────────┘     │     └──────┬──────┘
                           │            │
              ┌────────────┼────────────┼───────────┐
              │            │            │           │
       ┌──────▼──────┐  ┌──▼────┐  ┌────▼────┐  ┌───▼────┐
       │  PostgreSQL │  │ MinIO │  │ Google  │  │ MS 365 │
       │    :5432    │  │ :9000 │  │ OAuth2  │  │ OAuth2 │
       └─────────────┘  └───────┘  └─────────┘  └────────┘
```

---

## Module Structure

### Frontend (`frontend/`)
```
src/
├── app/                    # Next.js App Router pages
│   ├── admin/              # Admin panel
│   ├── instructor/         # Instructor dashboard
│   │   ├── assignments/    # Assignment submissions
│   │   ├── exams/          # Exam management
│   │   ├── results/        # Exam results viewer
│   │   └── reports/        # Analytics (TODO)
│   ├── qbank/              # Question bank
│   └── dashboard/          # Student dashboard
├── lib/
│   └── api.js              # Fetch wrapper with credentials
└── components/             # Reusable UI components
```

### Backend (`backend/src/`)
```
routes/
├── auth.js                 # OAuth2 + Dev login
├── courses.js              # Course CRUD + Enrollment
├── exams.js                # Exam management + Taking
├── assignments.js          # Assignments + Submissions
├── qbank.js                # Question Bank
├── grades.js               # Gradebook
├── proctoring.js           # Proctoring sessions/events
├── reports.js              # Analytics endpoints
├── users.js                # User management
└── materials.js            # Course materials

middleware/
├── auth.js                 # JWT verification + RBAC
├── validation.js           # Zod schema validation
├── errorHandler.js         # Centralized error handling
└── logger.js               # Pino structured logging

integrations/
├── minio.js                # S3-compatible storage
├── mattermost.js           # Notifications (optional)
└── oauth/                  # OAuth2 providers
```

### Database (`infra/core/migrations/`)
```
001_create_users.sql
002_create_courses.sql
003_create_enrollments.sql
...
015_create_exams.sql
016_create_exam_attempts.sql
017_create_exam_attempt_answers.sql
018_add_seb_required_to_exams.sql
019_create_proctoring.sql
020_add_proctoring_required_to_exams.sql
```

---

## Key Data Flows

### 1. Exam Taking
```
Student → POST /exams/:id/start → exam_attempts (in_progress)
       → GET /exams/:id/take → questions + attempt data
       → POST /exams/:id/submit → calculate score → upsert grades
```

### 2. Assignment Submission
```
Student → POST /assignments/:id/submissions/presign → MinIO URL
       → PUT (direct to MinIO) → upload file
       → POST /assignments/:id/submissions/confirm → submissions table
Instructor → POST /submissions/:id/grade → upsert grades
```

### 3. Proctoring
```
Student → POST /proctoring/exams/:id/start → proctoring_sessions
       → POST /proctoring/:sessionId/heartbeat → proctoring_events
       → POST /proctoring/:sessionId/snapshot/presign → MinIO URL
       → POST /proctoring/:sessionId/snapshot/commit → proctoring_events
Instructor → GET /proctoring/exams/:id/sessions → list
           → GET /proctoring/sessions/:sessionId/events → timeline
```

---

## Authentication Flow

```
Browser → /api/auth/google/start → Google OAuth
       ← Redirect with code
       → /api/auth/google/callback → Verify + Create/Find user
       ← Set JWT cookie (HttpOnly, Secure)
       → Subsequent requests include cookie
       → requireAuth middleware verifies JWT
```

---

## RBAC (Role-Based Access Control)

| Role | Capabilities |
|------|-------------|
| admin | All operations, all courses |
| instructor | Own courses: exams, assignments, grades, proctoring |
| student | Enrolled courses: take exams, submit assignments, view grades |

Implemented via `requireAuth`, `requireRole`, and per-route checks.
