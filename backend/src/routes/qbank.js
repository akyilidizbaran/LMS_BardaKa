/**
 * qbank.js - Question Bank API Routes
 * 
 * Endpoints for managing categories, tags, and questions in the question bank.
 * All endpoints require authentication and admin/instructor role.
 */
const express = require('express');
const router = express.Router();
const { z } = require('zod');
const { v4: uuidv4 } = require('uuid');
const db = require('../db');
const { requireAuth, requireRole } = require('../middleware/auth');

// Apply auth middleware to all routes
router.use(requireAuth);
router.use(requireRole(['admin', 'instructor']));

// ------------------------------------------------------------------
// VALIDATION SCHEMAS
// ------------------------------------------------------------------

const categorySchema = z.object({
    name: z.string().min(1).max(255)
});

const tagSchema = z.object({
    name: z.string().min(1).max(100)
});

// Flexible choice schema - MCQ uses key/text, ORDERING uses id/text, MATCHING uses left/right
const choiceSchema = z.object({
    key: z.string().optional(),
    id: z.string().optional(),
    text: z.string().optional(),
    left: z.string().optional(),
    right: z.string().optional()
}).passthrough();

const QUESTION_TYPES = [
    'mcq', 'mcq_single', 'mcq_multi',
    'true_false',
    'matching',
    'ordering',
    'fill_blanks',
    'short_answer',
    'long_answer', 'text', // 'text' alias for backward compat
    'file_upload',
    'calculation',
    'hotspot',
    'code'
];

const questionCreateSchema = z.object({
    prompt: z.string().min(1),
    type: z.enum(QUESTION_TYPES).default('mcq'),
    choices: z.array(choiceSchema).optional(),
    correctKey: z.any().optional(), // Can be string, array, object depending on type.
    config: z.record(z.any()).optional(), // JSONB config
    explanation: z.preprocess(val => val === '' ? null : val, z.string().optional().nullable()),
    rubric: z.preprocess(val => val === '' ? null : val, z.string().optional().nullable()),
    difficulty: z.preprocess(val => val === '' ? null : val, z.enum(['easy', 'medium', 'hard']).optional().nullable()),
    categoryId: z.preprocess(val => val === '' ? null : val, z.string().uuid().optional().nullable()),
    tagIds: z.array(z.string().uuid()).optional()
});
// .refine() logic is complex for 12 types, trusting frontend/config mostly, or minimal checks.
// For now, lenient validation to allow rapid prototyping of new types.

const questionUpdateSchema = z.object({
    prompt: z.string().min(1).optional(),
    type: z.enum(QUESTION_TYPES).optional(),
    choices: z.array(choiceSchema).optional(),
    correctKey: z.any().optional(),
    config: z.record(z.any()).optional(),
    explanation: z.preprocess(val => val === '' ? null : val, z.string().optional().nullable()),
    rubric: z.preprocess(val => val === '' ? null : val, z.string().optional().nullable()),
    difficulty: z.preprocess(val => val === '' ? null : val, z.enum(['easy', 'medium', 'hard']).optional().nullable()),
    categoryId: z.preprocess(val => val === '' ? null : val, z.string().uuid().optional().nullable()),
    tagIds: z.array(z.string().uuid()).optional()
});

// ------------------------------------------------------------------
// CATEGORY ENDPOINTS
// ------------------------------------------------------------------

// GET /api/qbank/categories
router.get('/categories', async (req, res) => {
    try {
        const result = await db.query(
            'SELECT * FROM question_bank_categories ORDER BY name'
        );
        res.json(result.rows);
    } catch (err) {
        console.error('Get categories error:', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

// POST /api/qbank/categories
router.post('/categories', async (req, res) => {
    try {
        const { name } = categorySchema.parse(req.body);
        const id = uuidv4();

        const result = await db.query(
            `INSERT INTO question_bank_categories (id, name, created_by) 
             VALUES ($1, $2, $3) RETURNING *`,
            [id, name, req.user.id]
        );
        res.status(201).json(result.rows[0]);
    } catch (err) {
        if (err.code === '23505') { // unique violation
            return res.status(400).json({ error: 'Category name already exists' });
        }
        if (err instanceof z.ZodError) {
            return res.status(400).json({ error: err.errors[0].message });
        }
        console.error('Create category error:', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

// PATCH /api/qbank/categories/:id
router.patch('/categories/:id', async (req, res) => {
    try {
        const { id } = req.params;
        const { name } = categorySchema.parse(req.body);

        const result = await db.query(
            'UPDATE question_bank_categories SET name = $1 WHERE id = $2 RETURNING *',
            [name, id]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'Category not found' });
        }
        res.json(result.rows[0]);
    } catch (err) {
        if (err.code === '23505') {
            return res.status(400).json({ error: 'Category name already exists' });
        }
        if (err instanceof z.ZodError) {
            return res.status(400).json({ error: err.errors[0].message });
        }
        console.error('Update category error:', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

// DELETE /api/qbank/categories/:id
router.delete('/categories/:id', async (req, res) => {
    try {
        const { id } = req.params;
        const result = await db.query(
            'DELETE FROM question_bank_categories WHERE id = $1 RETURNING id',
            [id]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'Category not found' });
        }
        res.json({ deleted: true, id });
    } catch (err) {
        console.error('Delete category error:', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

// ------------------------------------------------------------------
// TAG ENDPOINTS
// ------------------------------------------------------------------

// GET /api/qbank/tags
router.get('/tags', async (req, res) => {
    try {
        const result = await db.query(
            'SELECT * FROM question_bank_tags ORDER BY name'
        );
        res.json(result.rows);
    } catch (err) {
        console.error('Get tags error:', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

// POST /api/qbank/tags
router.post('/tags', async (req, res) => {
    try {
        const { name } = tagSchema.parse(req.body);
        const id = uuidv4();

        const result = await db.query(
            'INSERT INTO question_bank_tags (id, name) VALUES ($1, $2) RETURNING *',
            [id, name]
        );
        res.status(201).json(result.rows[0]);
    } catch (err) {
        if (err.code === '23505') {
            return res.status(400).json({ error: 'Tag name already exists' });
        }
        if (err instanceof z.ZodError) {
            return res.status(400).json({ error: err.errors[0].message });
        }
        console.error('Create tag error:', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

// DELETE /api/qbank/tags/:id
router.delete('/tags/:id', async (req, res) => {
    try {
        const { id } = req.params;
        const result = await db.query(
            'DELETE FROM question_bank_tags WHERE id = $1 RETURNING id',
            [id]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'Tag not found' });
        }
        res.json({ deleted: true, id });
    } catch (err) {
        console.error('Delete tag error:', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

// ------------------------------------------------------------------
// QUESTION ENDPOINTS
// ------------------------------------------------------------------

// GET /api/qbank/questions
// Query params: categoryId, tagId, type, q (search), page, limit
router.get('/questions', async (req, res) => {
    try {
        const { categoryId, tagId, type, q, page = 1, limit = 20 } = req.query;
        const offset = (parseInt(page) - 1) * parseInt(limit);
        const params = [];
        let paramIdx = 1;

        let whereClause = 'WHERE 1=1';

        if (categoryId) {
            whereClause += ` AND q.category_id = $${paramIdx++}`;
            params.push(categoryId);
        }
        if (type) {
            whereClause += ` AND q.type = $${paramIdx++}`;
            params.push(type);
        }
        if (q) {
            whereClause += ` AND q.prompt ILIKE $${paramIdx++}`;
            params.push(`%${q}%`);
        }

        let joinClause = '';
        if (tagId) {
            joinClause = `INNER JOIN question_bank_question_tags qt ON q.id = qt.question_id`;
            whereClause += ` AND qt.tag_id = $${paramIdx++}`;
            params.push(tagId);
        }

        // Get total count
        const countQuery = `
            SELECT COUNT(DISTINCT q.id) as total 
            FROM question_bank_questions q ${joinClause} ${whereClause}
        `;
        const countRes = await db.query(countQuery, params);
        const total = parseInt(countRes.rows[0].total);

        // Get paginated questions
        params.push(parseInt(limit));
        params.push(offset);

        const dataQuery = `
            SELECT DISTINCT q.*, c.name as category_name
            FROM question_bank_questions q
            LEFT JOIN question_bank_categories c ON q.category_id = c.id
            ${joinClause}
            ${whereClause}
            ORDER BY q.created_at DESC
            LIMIT $${paramIdx++} OFFSET $${paramIdx++}
        `;

        const result = await db.query(dataQuery, params);

        // Fetch tags for each question
        const questions = result.rows;
        for (const q of questions) {
            const tagsRes = await db.query(
                `SELECT t.id, t.name FROM question_bank_tags t
                 INNER JOIN question_bank_question_tags qt ON t.id = qt.tag_id
                 WHERE qt.question_id = $1`,
                [q.id]
            );
            q.tags = tagsRes.rows;
        }

        res.json({
            questions,
            pagination: {
                page: parseInt(page),
                limit: parseInt(limit),
                total,
                totalPages: Math.ceil(total / parseInt(limit))
            }
        });
    } catch (err) {
        console.error('Get questions error:', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

// POST /api/qbank/questions
router.post('/questions', async (req, res) => {
    console.log('=== POST /api/qbank/questions HIT ===');
    console.log('Request body:', JSON.stringify(req.body, null, 2));
    try {
        const data = questionCreateSchema.parse(req.body);
        const id = uuidv4();

        const choicesJson = data.choices ? JSON.stringify(data.choices) : null;
        // CorrectKey validation: if object/array, stringify, else use as is (if string) or wrap
        const answerJson = data.correctKey ? JSON.stringify({ correctKey: data.correctKey }) : null;
        const configJson = data.config ? JSON.stringify(data.config) : '{}';

        const result = await db.query(
            `INSERT INTO question_bank_questions 
             (id, category_id, type, prompt, choices_json, answer_json, config, explanation, rubric, difficulty, created_by)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING *`,
            [id, data.categoryId || null, data.type, data.prompt, choicesJson, answerJson, configJson,
                data.explanation || null, data.rubric || null, data.difficulty || null, req.user.id]
        );

        const question = result.rows[0];

        // Insert tags
        if (data.tagIds && data.tagIds.length > 0) {
            for (const tagId of data.tagIds) {
                await db.query(
                    'INSERT INTO question_bank_question_tags (question_id, tag_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
                    [id, tagId]
                );
            }
        }

        // Fetch tags for response
        const tagsRes = await db.query(
            `SELECT t.id, t.name FROM question_bank_tags t
             INNER JOIN question_bank_question_tags qt ON t.id = qt.tag_id
             WHERE qt.question_id = $1`,
            [id]
        );
        question.tags = tagsRes.rows;

        res.status(201).json(question);
    } catch (err) {
        console.error('=== CREATE QUESTION ERROR ===');
        console.error('Error name:', err.name);
        console.error('Error message:', err.message);
        console.error('Has issues?:', !!err.issues);
        console.error('Is ZodError?:', err instanceof z.ZodError);
        console.error('Full error:', JSON.stringify(err, Object.getOwnPropertyNames(err), 2));

        // Multiple ways to detect Zod error
        if (err instanceof z.ZodError || err.name === 'ZodError' || err.issues) {
            return res.status(400).json({
                error: err.issues?.[0]?.message || err.message || 'Validation Error',
                details: err.issues || err.errors,
                zodError: true
            });
        }
        console.error('Non-Zod error:', err);
        res.status(500).json({ error: 'Server Error', msg: err.message, stack: err.stack?.substring(0, 500) });
    }
});

// GET /api/qbank/questions/:id
router.get('/questions/:id', async (req, res) => {
    try {
        const { id } = req.params;

        const result = await db.query(
            `SELECT q.*, c.name as category_name
             FROM question_bank_questions q
             LEFT JOIN question_bank_categories c ON q.category_id = c.id
             WHERE q.id = $1`,
            [id]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'Question not found' });
        }

        const question = result.rows[0];

        // Fetch tags
        const tagsRes = await db.query(
            `SELECT t.id, t.name FROM question_bank_tags t
             INNER JOIN question_bank_question_tags qt ON t.id = qt.tag_id
             WHERE qt.question_id = $1`,
            [id]
        );
        question.tags = tagsRes.rows;

        res.json(question);
    } catch (err) {
        console.error('Get question error:', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

// PATCH /api/qbank/questions/:id
router.patch('/questions/:id', async (req, res) => {
    try {
        const { id } = req.params;
        const data = questionUpdateSchema.parse(req.body);

        // Build update query dynamically
        const updates = [];
        const params = [];
        let paramIdx = 1;

        if (data.prompt !== undefined) {
            updates.push(`prompt = $${paramIdx++}`);
            params.push(data.prompt);
        }
        if (data.type !== undefined) {
            updates.push(`type = $${paramIdx++}`);
            params.push(data.type);
        }
        if (data.choices !== undefined) {
            updates.push(`choices_json = $${paramIdx++}`);
            params.push(JSON.stringify(data.choices));
        }
        if (data.correctKey !== undefined) {
            updates.push(`answer_json = $${paramIdx++}`);
            params.push(JSON.stringify({ correctKey: data.correctKey }));
        }
        if (data.config !== undefined) {
            updates.push(`config = $${paramIdx++}`);
            params.push(JSON.stringify(data.config));
        }
        if (data.explanation !== undefined) {
            updates.push(`explanation = $${paramIdx++}`);
            params.push(data.explanation);
        }
        if (data.difficulty !== undefined) {
            updates.push(`difficulty = $${paramIdx++}`);
            params.push(data.difficulty);
        }
        if (data.rubric !== undefined) {
            updates.push(`rubric = $${paramIdx++}`);
            params.push(data.rubric);
        }
        if (data.categoryId !== undefined) {
            updates.push(`category_id = $${paramIdx++}`);
            params.push(data.categoryId);
        }

        updates.push(`updated_at = NOW()`);
        params.push(id);

        const result = await db.query(
            `UPDATE question_bank_questions SET ${updates.join(', ')} WHERE id = $${paramIdx} RETURNING *`,
            params
        );

        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'Question not found' });
        }

        // Update tags if provided
        if (data.tagIds !== undefined) {
            // Remove existing tags
            await db.query('DELETE FROM question_bank_question_tags WHERE question_id = $1', [id]);
            // Add new tags
            for (const tagId of data.tagIds) {
                await db.query(
                    'INSERT INTO question_bank_question_tags (question_id, tag_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
                    [id, tagId]
                );
            }
        }

        const question = result.rows[0];

        // Fetch tags
        const tagsRes = await db.query(
            `SELECT t.id, t.name FROM question_bank_tags t
             INNER JOIN question_bank_question_tags qt ON t.id = qt.tag_id
             WHERE qt.question_id = $1`,
            [id]
        );
        question.tags = tagsRes.rows;

        res.json(question);
    } catch (err) {
        if (err instanceof z.ZodError) {
            return res.status(400).json({ error: err.errors[0].message });
        }
        console.error('Update question error:', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

// DELETE /api/qbank/questions/:id
router.delete('/questions/:id', async (req, res) => {
    try {
        const { id } = req.params;
        const result = await db.query(
            'DELETE FROM question_bank_questions WHERE id = $1 RETURNING id',
            [id]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'Question not found' });
        }
        res.json({ deleted: true, id });
    } catch (err) {
        console.error('Delete question error:', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

module.exports = router;
