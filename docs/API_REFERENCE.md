# LMS API Reference

Base URL: `http://localhost/api`

All authenticated endpoints require JWT cookie (set via OAuth or dev-login).

---

## Authentication

### OAuth2 Login
- `GET /auth/google/start?returnTo=/path` → Redirect to Google
- `GET /auth/google/callback` → Handle callback, set cookie
- `GET /auth/microsoft/start?returnTo=/path` → Redirect to Microsoft
- `GET /auth/microsoft/callback` → Handle callback

### Dev Login (Development Only)
- `POST /auth/dev-login` → `{ email, role? }` → Creates user + sets cookie

### Logout
- `POST /auth/logout` → Clears cookie

### Session Check
- `GET /me` → Current user info

---

## Courses

| Method | Endpoint | Role | Description |
|--------|----------|------|-------------|
| GET | `/courses` | Auth | List courses (admin: all, others: enrolled) |
| POST | `/courses` | Admin | Create course `{ code, title }` |
| GET | `/courses/:id` | Auth | Get course details |
| DELETE | `/courses/:id` | Admin | Delete course (cascades) |
| POST | `/courses/:id/enroll` | Admin/Instructor | Enroll user `{ email, roleInCourse }` |

---

## Question Bank

| Method | Endpoint | Role | Description |
|--------|----------|------|-------------|
| GET | `/qbank/categories` | Auth | List categories `?courseId=` |
| POST | `/qbank/categories` | Instructor | Create category |
| GET | `/qbank/questions` | Auth | List questions `?categoryId=` |
| POST | `/qbank/questions` | Instructor | Create question |
| DELETE | `/qbank/questions/:id` | Instructor | Delete question |

---

## Exams

| Method | Endpoint | Role | Description |
|--------|----------|------|-------------|
| GET | `/exams` | Auth | List exams `?courseId=` |
| POST | `/exams` | Instructor | Create exam `{ courseId, title, sebRequired?, proctoringRequired? }` |
| GET | `/exams/:id` | Auth | Get exam details |
| PATCH | `/exams/:id` | Instructor | Update exam |
| DELETE | `/exams/:id` | Instructor | Delete exam |
| GET | `/exams/:id/questions` | Instructor | List linked questions |
| POST | `/exams/:id/questions` | Instructor | Add question `{ qbankQuestionId, points }` |
| DELETE | `/exams/:id/questions/:qid` | Instructor | Remove question |

### Exam Taking (Student)
| Method | Endpoint | Role | Description |
|--------|----------|------|-------------|
| POST | `/exams/:id/start` | Student | Start attempt → returns attemptId |
| GET | `/exams/:id/take` | Student | Get questions (SEB enforced) |
| POST | `/exams/:id/submit` | Student | Submit answers → returns score |
| GET | `/exams/:id/result` | Student | Get attempt result |

### Exam Results (Instructor)
| Method | Endpoint | Role | Description |
|--------|----------|------|-------------|
| GET | `/exams/:id/attempts` | Instructor | List all attempts |
| GET | `/exams/:id/attempts/:attemptId` | Instructor | Get attempt detail + answers |

---

## Assignments

| Method | Endpoint | Role | Description |
|--------|----------|------|-------------|
| GET | `/assignments/course/:code` | Auth | List assignments for course |
| POST | `/assignments` | Instructor | Create assignment |
| GET | `/assignments/:id/submissions` | Instructor | List submissions |
| GET | `/assignments/:id/submissions/me` | Student | Get own submission |
| POST | `/assignments/:id/submissions/presign` | Student | Get MinIO upload URL |
| POST | `/assignments/:id/submissions/confirm` | Student | Confirm upload |
| POST | `/assignments/submissions/:id/grade` | Instructor | Grade `{ grade, maxScore, feedback }` |
| GET | `/assignments/submissions/:id/download-url` | Auth | Get download URL |

---

## Grades

| Method | Endpoint | Role | Description |
|--------|----------|------|-------------|
| GET | `/grades` | Auth | Get grades `?courseId=` |

---

## Proctoring

### Student Endpoints
| Method | Endpoint | Role | Description |
|--------|----------|------|-------------|
| POST | `/proctoring/exams/:examId/start` | Student | Start proctoring session |
| POST | `/proctoring/:sessionId/heartbeat` | Student | Send heartbeat |
| POST | `/proctoring/:sessionId/focus` | Student | Send focus event `{ state }` |
| POST | `/proctoring/:sessionId/snapshot/presign` | Student | Get snapshot upload URL |
| POST | `/proctoring/:sessionId/snapshot/commit` | Student | Commit snapshot `{ objectKey }` |
| POST | `/proctoring/:sessionId/close` | Student/Staff | Close session |

### Staff Endpoints
| Method | Endpoint | Role | Description |
|--------|----------|------|-------------|
| GET | `/proctoring/exams/:examId/sessions` | Instructor | List proctoring sessions |
| GET | `/proctoring/sessions/:sessionId/events` | Instructor | Get session events |
| POST | `/proctoring/sessions/:sessionId/flag` | Instructor | Add manual flag |

---

## Reports

| Method | Endpoint | Role | Description |
|--------|----------|------|-------------|
| GET | `/reports/course/:courseId/grade-summary` | Instructor | Grade distributions |
| GET | `/reports/exam/:examId/item-analysis` | Instructor | Per-question statistics |

---

## Users (Admin)

| Method | Endpoint | Role | Description |
|--------|----------|------|-------------|
| GET | `/users` | Admin | List all users |
| DELETE | `/users/:id` | Admin | Delete user |

---

## Error Response Format

```json
{
  "error": "Error message",
  "code": "ERROR_CODE",
  "requestId": "uuid"
}
```

Common HTTP Status Codes:
- 200: Success
- 201: Created
- 400: Bad Request (validation)
- 401: Unauthorized (no/invalid token)
- 403: Forbidden (RBAC)
- 404: Not Found
- 500: Server Error
