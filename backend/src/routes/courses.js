const express = require('express');
const router = express.Router();
const { requireAuth, requireRole } = require('../middleware/auth');
const db = require('../db');
const { pool } = db;
const { v4: uuidv4 } = require('uuid');
const { validate, Schemas } = require('../middleware/validation');

// 1. Create Course (Admin Only)
router.post('/', requireAuth, requireRole(['admin']), validate(Schemas.createCourse), async (req, res) => {
    try {
        const { code, title } = req.body;
        if (!code || !title) return res.status(400).json({ error: 'Code and Title required' });

        const normalizedCode = code.trim().toUpperCase();

        // Check duplicate
        const exists = await pool.query('SELECT id FROM courses WHERE code = $1', [normalizedCode]);
        if (exists.rows.length > 0) return res.status(409).json({ error: 'Course code already exists' });

        const result = await pool.query(
            'INSERT INTO courses (code, title, created_by) VALUES ($1, $2, $3) RETURNING *',
            [normalizedCode, title.trim(), req.user.id]
        );
        res.status(201).json(result.rows[0]);
    } catch (err) {
        console.error('Create course error:', err);
        // Handle specific DB errors
        if (err.code === '23505') { // Unique violation
            return res.status(409).json({ error: 'Course code already exists' });
        }
        if (err.code === '23503') { // Foreign key violation (created_by)
            return res.status(401).json({ error: 'Invalid user session. Please re-login.' });
        }
        res.status(500).json({ error: 'Server Error' });
    }
});

// 2. List Courses (Admin: All, Others: Enrolled)
router.get('/', requireAuth, async (req, res) => {
    try {
        if (req.user.role === 'admin') {
            const result = await pool.query('SELECT * FROM courses ORDER BY created_at DESC');
            return res.json(result.rows);
        } else {
            const result = await pool.query(
                `SELECT c.*, e.role_in_course 
                 FROM courses c 
                 JOIN enrollments e ON c.id = e.course_id 
                 WHERE e.user_id = $1
                 ORDER BY c.created_at DESC`,
                [req.user.id]
            );
            return res.json(result.rows);
        }
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Server Error' });
    }
});

// 3. Enroll User (Admin or Instructor of the Course)
router.post('/:courseId/enroll', requireAuth, validate(Schemas.enroll), async (req, res) => {
    try {
        const { courseId } = req.params;
        const { email, roleInCourse: rawRole } = req.body;

        if (!email) return res.status(400).json({ error: 'Email required' });

        // Normalize
        const emailLower = email.trim().toLowerCase();
        const roleInCourse = (rawRole || 'student').toLowerCase();

        if (!['student', 'instructor'].includes(roleInCourse)) {
            return res.status(400).json({ error: 'Invalid role. Use student or instructor.' });
        }

        // --- RBAC CHECK ---
        let canEnroll = false;
        if (req.user.role === 'admin') {
            canEnroll = true; // Admin can do anything
        } else {
            // Check if user is instructor in THIS course
            const en = await pool.query(
                'SELECT role_in_course FROM enrollments WHERE user_id = $1 AND course_id = $2',
                [req.user.id, courseId]
            );
            if (en.rows.length > 0 && en.rows[0].role_in_course === 'instructor') {
                // Instructor can ONLY enroll STUDENTS
                if (roleInCourse === 'student') {
                    canEnroll = true;
                } else {
                    return res.status(403).json({ error: 'Instructors can only enroll students' });
                }
            }
        }

        if (!canEnroll) return res.status(403).json({ error: 'Forbidden' });

        // --- USER CHECK / CREATE ---
        let userId;
        const userRes = await pool.query('SELECT id FROM users WHERE lower(email) = $1', [emailLower]);

        if (userRes.rows.length > 0) {
            userId = userRes.rows[0].id;
        } else {
            // Create Placeholder User
            // Schema has `provider` (NOT NULL) and `provider_sub` (NOT NULL) and `email` (UNIQUE).
            // We use 'invite' as provider to indicate this is a placeholder.
            // provider_sub is a random UUID.
            const newId = uuidv4();
            const name = emailLower.split('@')[0];
            const provider = 'invite';
            const providerSub = uuidv4();

            // Try Insert
            try {
                // Assuming role defaults to 'student' in DB or we provide it.
                // Migration says: role TEXT NOT NULL DEFAULT 'student'.
                // We provide it explicitly to be safe.
                const newUser = await pool.query(
                    `INSERT INTO users (id, email, name, role, provider, provider_sub) 
                     VALUES ($1, $2, $3, 'student', $4, $5) RETURNING id`,
                    [newId, emailLower, name, provider, providerSub]
                );
                userId = newUser.rows[0].id;
            } catch (uErr) {
                // May fail if parallel insert
                if (uErr.code === '23505') { // unique_violation
                    const retry = await pool.query('SELECT id FROM users WHERE email = $1', [emailLower]);
                    userId = retry.rows[0].id;
                } else {
                    throw uErr; // Valid error
                }
            }
        }

        // --- UPSERT ENROLLMENT ---
        const query = `
            INSERT INTO enrollments (user_id, course_id, role_in_course)
            VALUES ($1, $2, $3)
            ON CONFLICT (user_id, course_id) 
            DO UPDATE SET role_in_course = EXCLUDED.role_in_course
            RETURNING *;
        `;
        const result = await pool.query(query, [userId, courseId, roleInCourse]);

        // Return extra info for frontend convenience
        res.json({
            ok: true,
            enrolled: {
                userId,
                email: emailLower,
                role_in_course: result.rows[0].role_in_course
            }
        });

    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Server Error', details: err.message });
    }
});

// 4. List Enrollments (Admin or Instructor of that Course)
router.get('/:courseId/enrollments', requireAuth, async (req, res) => {
    try {
        const { courseId } = req.params;

        // Authorization Check
        if (req.user.role !== 'admin') {
            const enrollCheck = await pool.query(
                'SELECT role_in_course FROM enrollments WHERE user_id = $1 AND course_id = $2',
                [req.user.id, courseId]
            );
            if (enrollCheck.rows.length === 0 || enrollCheck.rows[0].role_in_course !== 'instructor') {
                return res.status(403).json({ error: 'Forbidden' });
            }
        }

        const result = await pool.query(
            `SELECT u.email, u.name, e.role_in_course 
             FROM enrollments e 
             JOIN users u ON e.user_id = u.id 
             WHERE e.course_id = $1`,
            [courseId]
        );
        res.json(result.rows);
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Server Error' });
    }
});

// 5. List Sessions (Admin or Enrolled)
router.get('/:courseId/sessions', requireAuth, async (req, res) => {
    try {
        const { courseId } = req.params;

        // Authorization Check
        if (req.user.role !== 'admin') {
            const enrollCheck = await pool.query(
                'SELECT 1 FROM enrollments WHERE user_id = $1 AND course_id = $2',
                [req.user.id, courseId]
            );
            if (enrollCheck.rows.length === 0) return res.status(403).json({ error: 'Not Enrolled' });
        }

        const result = await pool.query(
            'SELECT * FROM live_sessions WHERE course_uuid = $1 ORDER BY created_at DESC',
            [courseId]
        );
        res.json(result.rows);


    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Server Error' });
    }
});

// 5b. Create Session (Admin or Instructor of Course)
router.post('/:courseId/sessions', requireAuth, async (req, res) => {
    try {
        const { courseId } = req.params;
        const { title } = req.body;

        if (!title) {
            return res.status(400).json({ error: 'Title required' });
        }

        // Authorization Check - must be admin or instructor of the course
        if (req.user.role !== 'admin') {
            const enrollCheck = await pool.query(
                "SELECT 1 FROM enrollments WHERE user_id = $1 AND course_id = $2 AND role_in_course = 'instructor'",
                [req.user.id, courseId]
            );
            if (enrollCheck.rows.length === 0) {
                return res.status(403).json({ error: 'Forbidden: Must be course instructor' });
            }
        }

        // Generate unique room name
        const roomName = `lms-${courseId.substring(0, 8)}-${Date.now()}`;
        const jitsiBaseUrl = process.env.JITSI_BASE_URL || 'https://meet.jit.si';
        const joinUrl = `${jitsiBaseUrl}/${roomName}`;

        // Insert session
        const sessionId = uuidv4();
        const result = await pool.query(
            `INSERT INTO live_sessions (id, course_id, course_uuid, title, room_name, join_url, created_at)
             VALUES ($1, $2, $3, $4, $5, $6, NOW())
             RETURNING *`,
            [sessionId, courseId, courseId, title.trim(), roomName, joinUrl]
        );

        console.log(`[Sessions] Created live session: ${title} for course ${courseId}`);
        res.status(201).json(result.rows[0]);

    } catch (err) {
        console.error('Create Session Error:', err);
        res.status(500).json({ error: 'Server Error', details: err.message });
    }
});

// 6. Update Course (Admin Only)
router.patch('/:courseId', requireAuth, requireRole(['admin']), async (req, res) => {
    try {
        const { courseId } = req.params;
        const { title, code } = req.body;

        const updates = [];
        const params = [];
        let idx = 1;

        if (title) {
            updates.push(`title = $${idx++}`);
            params.push(title.trim());
        }
        if (code) {
            updates.push(`code = $${idx++}`);
            params.push(code.trim().toUpperCase());
        }

        if (updates.length === 0) {
            return res.status(400).json({ error: 'No fields to update' });
        }

        params.push(courseId);
        const result = await pool.query(
            `UPDATE courses SET ${updates.join(', ')} WHERE id = $${idx} RETURNING *`,
            params
        );

        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'Course not found' });
        }

        res.json(result.rows[0]);
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Server Error' });
    }
});

// 7. Delete Course (Admin Only)
router.delete('/:courseId', requireAuth, requireRole(['admin']), async (req, res) => {
    try {
        const { courseId } = req.params;

        const enrollmentResult = await pool.query(
            'DELETE FROM enrollments WHERE course_id = $1',
            [courseId]
        );

        const result = await pool.query(
            'DELETE FROM courses WHERE id = $1 RETURNING id, title',
            [courseId]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'Course not found' });
        }

        res.json({ deleted: true, ...result.rows[0] });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Server Error' });
    }
});

// 8. Remove Enrollment (Admin or Instructor of Course)
router.delete('/:courseId/enrollments/:userId', requireAuth, async (req, res) => {
    try {
        const { courseId, userId } = req.params;

        // Authorization Check
        if (req.user.role !== 'admin') {
            const enrollCheck = await pool.query(
                'SELECT role_in_course FROM enrollments WHERE user_id = $1 AND course_id = $2',
                [req.user.id, courseId]
            );
            if (enrollCheck.rows.length === 0 || enrollCheck.rows[0].role_in_course !== 'instructor') {
                return res.status(403).json({ error: 'Forbidden' });
            }
        }

        const result = await pool.query(
            'DELETE FROM enrollments WHERE user_id = $1 AND course_id = $2 RETURNING user_id, course_id',
            [userId, courseId]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'Enrollment not found' });
        }

        res.json({ deleted: true, ...result.rows[0] });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Server Error' });
    }
});

// 9. Copy Course (Instructor or Admin)
// POST /api/courses/:courseId/copy
// Duplicates a course with all materials and exams
router.post('/:courseId/copy', requireAuth, async (req, res) => {
    const client = await pool.connect();

    try {
        const { courseId } = req.params;
        const { title: customTitle } = req.body;

        // Start transaction
        await client.query('BEGIN');

        // 1. Fetch source course
        const courseRes = await client.query(
            'SELECT * FROM courses WHERE id = $1',
            [courseId]
        );

        if (courseRes.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(404).json({ error: 'Course not found' });
        }

        const sourceCourse = courseRes.rows[0];

        // 2. Authorization: Admin can copy any, Instructor must be enrolled as instructor
        let canCopy = false;
        if (req.user.role === 'admin') {
            canCopy = true;
        } else if (req.user.role === 'instructor') {
            const enrollCheck = await client.query(
                'SELECT role_in_course FROM enrollments WHERE user_id = $1 AND course_id = $2',
                [req.user.id, courseId]
            );
            if (enrollCheck.rows.length > 0 && enrollCheck.rows[0].role_in_course === 'instructor') {
                canCopy = true;
            }
        }

        if (!canCopy) {
            await client.query('ROLLBACK');
            return res.status(403).json({ error: 'Forbidden: You must be an instructor of this course' });
        }

        // 3. Generate new course code
        const timestamp = Date.now().toString(36).toUpperCase();
        const newCode = `${sourceCourse.code}-COPY-${timestamp}`;
        const newTitle = customTitle || `Kopya - ${sourceCourse.title}`;

        // 4. Insert new course (without cloned_from_course_id for backwards compatibility)
        const newCourseRes = await client.query(
            `INSERT INTO courses (code, title, created_by)
             VALUES ($1, $2, $3)
             RETURNING *`,
            [newCode, newTitle, req.user.id]
        );

        const newCourse = newCourseRes.rows[0];
        const newCourseId = newCourse.id;

        // 5. Enroll the user as instructor in the new course
        await client.query(
            `INSERT INTO enrollments (user_id, course_id, role_in_course)
             VALUES ($1, $2, 'instructor')`,
            [req.user.id, newCourseId]
        );

        // 6. Copy materials
        let materialsCopied = 0;
        const materialsRes = await client.query(
            'SELECT * FROM materials WHERE course_id = $1',
            [courseId]
        );

        for (const mat of materialsRes.rows) {
            await client.query(
                `INSERT INTO materials (course_id, title, kind, url, file_key, created_by)
                 VALUES ($1, $2, $3, $4, $5, $6)`,
                [newCourseId, mat.title, mat.kind, mat.url, mat.file_key, req.user.id]
            );
            materialsCopied++;
        }

        // 7. Copy exams (as draft)
        let examsCopied = 0;
        let questionsCopied = 0;

        const examsRes = await client.query(
            'SELECT * FROM exams WHERE course_id = $1',
            [courseId]
        );

        for (const exam of examsRes.rows) {
            // Insert exam as draft
            const newExamRes = await client.query(
                `INSERT INTO exams (course_id, title, description, time_limit_minutes, status, created_by)
                 VALUES ($1, $2, $3, $4, 'draft', $5)
                 RETURNING id`,
                [newCourseId, exam.title, exam.description, exam.time_limit_minutes, req.user.id]
            );

            const newExamId = newExamRes.rows[0].id;
            examsCopied++;

            // Copy exam_questions (pivot table)
            const questionsRes = await client.query(
                'SELECT * FROM exam_questions WHERE exam_id = $1',
                [exam.id]
            );

            for (const eq of questionsRes.rows) {
                await client.query(
                    `INSERT INTO exam_questions (exam_id, qbank_question_id, points, position)
                     VALUES ($1, $2, $3, $4)`,
                    [newExamId, eq.qbank_question_id, eq.points, eq.position]
                );
                questionsCopied++;
            }
        }

        // 8. Commit transaction
        await client.query('COMMIT');

        console.log(`[CopyCourse] Course ${courseId} copied to ${newCourseId}. Materials: ${materialsCopied}, Exams: ${examsCopied}, Questions: ${questionsCopied}`);

        res.status(201).json({
            ok: true,
            courseId: newCourseId,
            code: newCode,
            title: newTitle,
            clonedFromCourseId: courseId,
            stats: {
                materialsCopied,
                examsCopied,
                questionsCopied
            }
        });

    } catch (err) {
        await client.query('ROLLBACK');
        console.error('Copy course error:', err);

        // Handle unique constraint violation for course code
        if (err.code === '23505') {
            return res.status(409).json({ error: 'Course code conflict. Please try again.' });
        }

        res.status(500).json({ error: 'Server Error', details: err.message });
    } finally {
        client.release();
    }
});

module.exports = router;
