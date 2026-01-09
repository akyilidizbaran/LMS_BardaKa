/**
 * users.js - User Management API Routes
 * 
 * Admin-only endpoints for managing users.
 */
const express = require('express');
const router = express.Router();
const db = require('../db');
const { requireAuth, requireRole } = require('../middleware/auth');

// Apply auth to all routes - admin only
router.use(requireAuth);
router.use(requireRole(['admin']));

/**
 * GET /api/users
 * List all users (admin only)
 */
router.get('/', async (req, res) => {
    try {
        const result = await db.query(
            `SELECT id, email, name, role, provider, created_at
             FROM users ORDER BY created_at DESC`
        );
        res.json(result.rows);
    } catch (err) {
        console.error('List users error:', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

/**
 * GET /api/users/:id
 * Get a single user
 */
router.get('/:id', async (req, res) => {
    try {
        const { id } = req.params;
        const result = await db.query(
            `SELECT id, email, name, role, provider, created_at
             FROM users WHERE id = $1`,
            [id]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'User not found' });
        }

        res.json(result.rows[0]);
    } catch (err) {
        console.error('Get user error:', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

/**
 * PATCH /api/users/:id/role
 * Update user role (admin only)
 */
router.patch('/:id/role', async (req, res) => {
    try {
        const { id } = req.params;
        const { role } = req.body;

        if (!role || !['student', 'instructor', 'admin'].includes(role)) {
            return res.status(400).json({ error: 'Invalid role. Must be student, instructor, or admin' });
        }

        // Prevent admin from demoting themselves
        if (id === req.user.id && role !== 'admin') {
            return res.status(400).json({ error: 'Cannot demote yourself' });
        }

        const result = await db.query(
            `UPDATE users SET role = $1 WHERE id = $2 RETURNING id, email, name, role`,
            [role, id]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'User not found' });
        }

        res.json(result.rows[0]);
    } catch (err) {
        console.error('Update user role error:', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

/**
 * DELETE /api/users/:id
 * Delete a user (admin only)
 */
router.delete('/:id', async (req, res) => {
    try {
        const { id } = req.params;

        // Prevent admin from deleting themselves
        if (id === req.user.id) {
            return res.status(400).json({ error: 'Cannot delete yourself' });
        }

        const result = await db.query(
            'DELETE FROM users WHERE id = $1 RETURNING id',
            [id]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'User not found' });
        }

        res.json({ deleted: true, id });
    } catch (err) {
        console.error('Delete user error:', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

module.exports = router;
