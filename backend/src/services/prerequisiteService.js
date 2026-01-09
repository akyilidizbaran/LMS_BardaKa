/**
 * Prerequisite Service
 * Handles prerequisite checking and management for courses and exams
 */

const db = require('../db');

/**
 * Get all prerequisites for a target (course or exam)
 * @param {string} targetType - 'course' or 'exam'
 * @param {string} targetId - UUID of the target
 * @returns {Promise<Array>} List of prerequisites with titles
 */
const getPrerequisites = async (targetType, targetId) => {
    // First get basic prerequisite data
    const result = await db.query(
        `SELECT * FROM prerequisites 
         WHERE target_type = $1 AND target_id = $2
         ORDER BY created_at`,
        [targetType, targetId]
    );

    // Then fetch titles for each prerequisite
    const prerequisites = [];
    for (const p of result.rows) {
        let title = null;
        try {
            if (p.prereq_type === 'course') {
                const r = await db.query('SELECT title FROM courses WHERE id = $1', [p.prereq_id]);
                title = r.rows[0]?.title;
            } else if (p.prereq_type === 'exam') {
                const r = await db.query('SELECT title FROM exams WHERE id = $1', [p.prereq_id]);
                title = r.rows[0]?.title;
            } else if (p.prereq_type === 'material') {
                const r = await db.query('SELECT title FROM materials WHERE id = $1', [p.prereq_id]);
                title = r.rows[0]?.title;
            }
        } catch (e) {
            console.error('Error fetching prereq title:', e.message);
        }
        prerequisites.push({ ...p, prereq_title: title });
    }

    return prerequisites;
};

/**
 * Check if a user has completed a specific prerequisite
 * @param {string} userId - User ID
 * @param {string} prereqType - 'course', 'exam', or 'material'
 * @param {string} prereqId - UUID of the prerequisite
 * @returns {Promise<boolean>} True if completed
 */
const isPrerequisiteCompleted = async (userId, prereqType, prereqId) => {
    let query, result;

    switch (prereqType) {
        case 'course':
            // Check course_completions table
            result = await db.query(
                `SELECT 1 FROM course_completions 
                 WHERE user_id = $1 AND course_id = $2`,
                [userId, prereqId]
            );
            return result.rows.length > 0;

        case 'exam':
            // Check if exam was submitted (completed)
            result = await db.query(
                `SELECT 1 FROM exam_attempts 
                 WHERE student_id = $1 AND exam_id = $2 AND status = 'submitted'`,
                [userId, prereqId]
            );
            return result.rows.length > 0;

        case 'material':
            // Check if material progress >= 100% or completed_at is set
            result = await db.query(
                `SELECT 1 FROM material_progress 
                 WHERE user_id = $1 AND material_id = $2 
                 AND (progress_pct >= 100 OR completed_at IS NOT NULL)`,
                [userId, prereqId]
            );
            return result.rows.length > 0;

        default:
            return false;
    }
};

/**
 * Check all prerequisites for a target and return status
 * @param {string} userId - User ID
 * @param {string} targetType - 'course' or 'exam'
 * @param {string} targetId - UUID of the target
 * @returns {Promise<{allowed: boolean, missing: Array, completed: Array}>}
 */
const checkPrerequisites = async (userId, targetType, targetId) => {
    const prerequisites = await getPrerequisites(targetType, targetId);

    // No prerequisites = allowed
    if (prerequisites.length === 0) {
        return { allowed: true, missing: [], completed: [] };
    }

    const missing = [];
    const completed = [];

    for (const prereq of prerequisites) {
        const isCompleted = await isPrerequisiteCompleted(userId, prereq.prereq_type, prereq.prereq_id);

        const prereqInfo = {
            id: prereq.id,
            type: prereq.prereq_type,
            prereqId: prereq.prereq_id,
            title: prereq.prereq_title
        };

        if (isCompleted) {
            completed.push(prereqInfo);
        } else {
            missing.push(prereqInfo);
        }
    }

    return {
        allowed: missing.length === 0,
        missing,
        completed
    };
};

/**
 * Add a prerequisite
 * @param {Object} params - { targetType, targetId, prereqType, prereqId, createdBy }
 * @returns {Promise<Object>} Created prerequisite
 */
const addPrerequisite = async ({ targetType, targetId, prereqType, prereqId, createdBy }) => {
    // Validate: cannot set itself as prerequisite
    if (targetType === prereqType && targetId === prereqId) {
        throw new Error('Cannot set an entity as its own prerequisite');
    }

    // Check for circular dependency (basic check)
    const circularCheck = await checkCircularDependency(prereqType, prereqId, targetType, targetId);
    if (circularCheck.hasCircular) {
        throw new Error(`Circular dependency detected: ${circularCheck.path.join(' → ')}`);
    }

    const result = await db.query(
        `INSERT INTO prerequisites (target_type, target_id, prereq_type, prereq_id, created_by)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING *`,
        [targetType, targetId, prereqType, prereqId, createdBy]
    );

    return result.rows[0];
};

/**
 * Remove a prerequisite
 * @param {string} id - Prerequisite ID
 * @returns {Promise<boolean>} True if deleted
 */
const removePrerequisite = async (id) => {
    const result = await db.query(
        'DELETE FROM prerequisites WHERE id = $1 RETURNING id',
        [id]
    );
    return result.rows.length > 0;
};

/**
 * Check for circular dependencies using DFS
 * @param {string} startType - Type of starting node
 * @param {string} startId - ID of starting node
 * @param {string} endType - Type of end node (we're trying to add prereq to this)
 * @param {string} endId - ID of end node
 * @param {number} maxDepth - Maximum depth to check
 * @returns {Promise<{hasCircular: boolean, path: Array}>}
 */
const checkCircularDependency = async (startType, startId, endType, endId, maxDepth = 5) => {
    const visited = new Set();
    const path = [];

    const dfs = async (type, id, depth) => {
        if (depth > maxDepth) return false;

        const key = `${type}:${id}`;
        if (visited.has(key)) return false;

        // Found the end node - circular!
        if (type === endType && id === endId) {
            return true;
        }

        visited.add(key);
        path.push(key);

        // Get prerequisites of this node
        const prereqs = await getPrerequisites(type, id);

        for (const prereq of prereqs) {
            if (await dfs(prereq.prereq_type, prereq.prereq_id, depth + 1)) {
                return true;
            }
        }

        path.pop();
        return false;
    };

    const hasCircular = await dfs(startType, startId, 0);
    return { hasCircular, path };
};

/**
 * Get prerequisite by ID
 */
const getPrerequisiteById = async (id) => {
    const result = await db.query(
        'SELECT * FROM prerequisites WHERE id = $1',
        [id]
    );
    return result.rows[0] || null;
};

/**
 * Mark a course as completed for a user
 */
const markCourseCompleted = async (userId, courseId, completedBy = null, notes = null) => {
    const result = await db.query(
        `INSERT INTO course_completions (user_id, course_id, completed_by, notes)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (user_id, course_id) DO UPDATE SET
            completed_at = NOW(),
            completed_by = EXCLUDED.completed_by,
            notes = EXCLUDED.notes
         RETURNING *`,
        [userId, courseId, completedBy, notes]
    );
    return result.rows[0];
};

/**
 * Check if user has completed a course
 */
const isCourseCompleted = async (userId, courseId) => {
    const result = await db.query(
        'SELECT 1 FROM course_completions WHERE user_id = $1 AND course_id = $2',
        [userId, courseId]
    );
    return result.rows.length > 0;
};

module.exports = {
    getPrerequisites,
    checkPrerequisites,
    addPrerequisite,
    removePrerequisite,
    getPrerequisiteById,
    isPrerequisiteCompleted,
    checkCircularDependency,
    markCourseCompleted,
    isCourseCompleted
};
