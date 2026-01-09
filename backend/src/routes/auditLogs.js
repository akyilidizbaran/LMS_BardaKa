/**
 * Audit Logs API Routes
 * Admin-only endpoint to read audit logs
 */

const express = require('express');
const router = express.Router();
const db = require('../db');
const { requireAuth, requireAdmin } = require('../middleware/auth');

/**
 * GET /api/audit-logs
 * Query params:
 *   - from: ISO date string (start date)
 *   - to: ISO date string (end date)
 *   - actorUserId: filter by actor
 *   - action: filter by action_type
 *   - entityType: filter by entity_type
 *   - limit: max results (default 50, max 500)
 *   - offset: pagination offset
 */
router.get('/', requireAuth, requireAdmin, async (req, res) => {
    try {
        const {
            from,
            to,
            actorUserId,
            action,
            entityType,
            limit = 50,
            offset = 0
        } = req.query;

        const conditions = [];
        const params = [];
        let paramIndex = 1;

        if (from) {
            conditions.push(`created_at >= $${paramIndex++}`);
            params.push(new Date(from));
        }

        if (to) {
            conditions.push(`created_at <= $${paramIndex++}`);
            params.push(new Date(to));
        }

        if (actorUserId) {
            conditions.push(`actor_user_id = $${paramIndex++}`);
            params.push(actorUserId);
        }

        if (action) {
            conditions.push(`action_type = $${paramIndex++}`);
            params.push(action);
        }

        if (entityType) {
            conditions.push(`entity_type = $${paramIndex++}`);
            params.push(entityType);
        }

        const whereClause = conditions.length > 0
            ? `WHERE ${conditions.join(' AND ')}`
            : '';

        const limitVal = Math.min(parseInt(limit) || 50, 500);
        const offsetVal = parseInt(offset) || 0;

        // Get total count
        const countQuery = `SELECT COUNT(*) FROM audit_logs ${whereClause}`;
        const countResult = await db.query(countQuery, params);
        const total = parseInt(countResult.rows[0].count);

        // Get logs
        const query = `
            SELECT 
                al.id,
                al.created_at,
                al.actor_user_id,
                al.actor_role,
                al.action_type,
                al.entity_type,
                al.entity_id,
                al.ip,
                al.user_agent,
                al.meta,
                u.email as actor_email,
                u.name as actor_name
            FROM audit_logs al
            LEFT JOIN users u ON al.actor_user_id = u.id
            ${whereClause}
            ORDER BY al.created_at DESC
            LIMIT $${paramIndex++} OFFSET $${paramIndex++}
        `;

        params.push(limitVal, offsetVal);
        const result = await db.query(query, params);

        res.json({
            logs: result.rows,
            pagination: {
                total,
                limit: limitVal,
                offset: offsetVal,
                hasMore: offsetVal + result.rows.length < total
            }
        });

    } catch (err) {
        console.error('Audit logs fetch error:', err.message);
        res.status(500).json({ error: 'Server Error' });
    }
});

/**
 * GET /api/audit-logs/actions
 * Returns list of distinct action types for filtering
 */
router.get('/actions', requireAuth, requireAdmin, async (req, res) => {
    try {
        const result = await db.query(
            `SELECT DISTINCT action_type FROM audit_logs ORDER BY action_type`
        );
        res.json({ actions: result.rows.map(r => r.action_type) });
    } catch (err) {
        console.error('Audit actions fetch error:', err.message);
        res.status(500).json({ error: 'Server Error' });
    }
});

/**
 * GET /api/audit-logs/stats
 * Returns summary statistics
 */
router.get('/stats', requireAuth, requireAdmin, async (req, res) => {
    try {
        const stats = await db.query(`
            SELECT 
                COUNT(*) as total_logs,
                COUNT(DISTINCT actor_user_id) as unique_actors,
                COUNT(DISTINCT action_type) as action_types,
                MIN(created_at) as earliest_log,
                MAX(created_at) as latest_log
            FROM audit_logs
        `);

        const byAction = await db.query(`
            SELECT action_type, COUNT(*) as count
            FROM audit_logs
            GROUP BY action_type
            ORDER BY count DESC
            LIMIT 10
        `);

        res.json({
            summary: stats.rows[0],
            topActions: byAction.rows
        });
    } catch (err) {
        console.error('Audit stats fetch error:', err.message);
        res.status(500).json({ error: 'Server Error' });
    }
});

module.exports = router;
