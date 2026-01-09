# Milestone 6: Authentication & Role Audit

## 1. Middleware Strategy
- Global `requireAuth` used on all `/api/*` protected routes.
- `requireRole(['admin'])` used for specific admin-only routes.
- **Manual RBAC**: Most resource-specific logic (e.g., "Instructor of this course") is implemented inside route handlers.

## 2. Route Security Review
| Route Group | Handler | Security Check | Status |
| :--- | :--- | :--- | :--- |
| `Courses` | `create` | `requireRole(['admin'])` | ✅ Secure |
| `Courses` | `enroll` | Admin OR Instructor-of-Course | ✅ Secure |
| `Assignments`| `create` | Admin OR Instructor-of-Course | ✅ Secure |
| `Materials` | `create` | Admin OR Instructor-of-Course | ✅ Secure |
| `Submissions`| `create` | Enrolled Check (Student) | ✅ Secure |
| `Submissions`| `grade` | Instructor Check | ✅ Secure |

## 3. User Guard
- **Dev Login**: Protected by `NODE_ENV` and `DEV_LOGIN_ENABLED` checks. Safe for production.
- **SQL Injection**: All queries use parameterized inputs (`$1`, `$2`). Safe.

## 4. Conclusion
Security posture is adequate for current requirements. No Critical Vulnerabilities found.
