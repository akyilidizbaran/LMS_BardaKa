# Milestone 6: Database Audit Report

## 1. Schema Overview
The database consists of the following core tables:
- `users`: Identity and Auth (Refs: None)
- `courses`: Core entity (Refs: users.id)
- `enrollments`: Many-to-Many mapping Users<->Courses (Refs: users.id, courses.id)
- `materials`: Course content (Refs: courses.id, users.id)
- `assignments`: Course tasks (Refs: courses.id, users.id)
- `submissions`: Student work (Refs: assignments.id, users.id)
- `live_sessions`: Jitsi rooms (Refs: courses.id)

## 2. Integrity Checks (Foreign Keys & Constraints)
| Table | Constraint | Status |
| :--- | :--- | :--- |
| `users` | `email` UNIQUE | ✅ Present |
| `users` | `provider`, `provider_sub` UNIQUE | ✅ Present |
| `courses` | `code` UNIQUE | ✅ Present |
| `enrollments` | `UNIQUE(user_id, course_id)` | ✅ Present |
| `enrollments` | `role_in_course` CHECK | ✅ Present |
| `submissions` | `UNIQUE(assignment_id, student_user_id)` | ✅ Present |
| All FKs | `ON DELETE CASCADE` where appropriate | ✅ Present (Course deletion cleans up materials/assignments) |

## 3. Index Analysis
| Query Pattern | Index Status | Recommendation |
| :--- | :--- | :--- |
| Login by Email | `users(email)` (Unique) | ✅ covered |
| List My Courses | `enrollments(user_id)` | ✅ covered by Composite Unique (user_id, course_id) |
| List Course Roster | `enrollments(course_id)` | ⚠️ **MISSING** (Scans composite index) |
| List Assignments | `assignments(course_id)` | ✅ Present |
| List Submissions | `submissions(assignment_id)` | ✅ Present |

## 4. Recommendations
1.  **Add Index**: `CREATE INDEX idx_enrollments_course_id ON enrollments(course_id);` to optimize instructor roster views.
2.  **Verify**: Ensure `live_sessions` has course_id index (assuming yes, but will verify/add).
