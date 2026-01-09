/**
 * xAPI (Experience API / Tin Can) Routes
 * Learning Record Store (LRS) implementation
 * Tracks learning activities across multiple platforms
 */
const express = require('express');
const router = express.Router();
const db = require('../db');
const { requireAuth, requireRole } = require('../middleware/auth');
const { logAuditEvent } = require('../services/auditLogService');
const { v4: uuidv4 } = require('uuid');

// xAPI version
const XAPI_VERSION = '1.0.3';

// ==================== STATEMENTS API ====================

/**
 * POST /api/xapi/statements - Store statement(s)
 */
router.post('/statements', requireAuth, async (req, res) => {
    try {
        const statements = Array.isArray(req.body) ? req.body : [req.body];
        const storedIds = [];

        for (const stmt of statements) {
            if (!stmt.actor || !stmt.verb || !stmt.object) {
                continue; // Skip invalid statements
            }

            const statementId = stmt.id || uuidv4();
            const timestamp = stmt.timestamp ? new Date(stmt.timestamp) : new Date();

            // Normalize actor (add account info if missing)
            const actor = normalizeActor(stmt.actor, req.user);

            await db.query(
                `INSERT INTO xapi_statements 
                 (id, statement_id, actor, verb, object, result, context, timestamp, authority)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
                 ON CONFLICT (statement_id) DO NOTHING`,
                [
                    uuidv4(),
                    statementId,
                    JSON.stringify(actor),
                    JSON.stringify(stmt.verb),
                    JSON.stringify(stmt.object),
                    stmt.result ? JSON.stringify(stmt.result) : null,
                    stmt.context ? JSON.stringify(stmt.context) : null,
                    timestamp,
                    JSON.stringify({ objectType: 'Agent', account: { name: req.user.id } })
                ]
            );

            storedIds.push(statementId);
        }

        console.log(`[xAPI] Stored ${storedIds.length} statements`);

        res.set('X-Experience-API-Version', XAPI_VERSION);
        res.status(200).json(storedIds);

    } catch (err) {
        console.error('[xAPI Store Error]', err);
        res.status(500).json({ error: 'Sunucu hatası' });
    }
});

/**
 * GET /api/xapi/statements - Query statements
 */
router.get('/statements', requireAuth, async (req, res) => {
    const {
        statementId,
        agent,
        verb,
        activity,
        since,
        until,
        limit = 100,
        ascending = false
    } = req.query;

    try {
        let query = `SELECT * FROM xapi_statements WHERE 1=1`;
        const params = [];
        let paramIndex = 1;

        if (statementId) {
            query += ` AND statement_id = $${paramIndex++}`;
            params.push(statementId);
        }

        if (agent) {
            const agentObj = typeof agent === 'string' ? JSON.parse(agent) : agent;
            if (agentObj.mbox) {
                query += ` AND actor->>'mbox' = $${paramIndex++}`;
                params.push(agentObj.mbox);
            } else if (agentObj.account?.name) {
                query += ` AND actor->'account'->>'name' = $${paramIndex++}`;
                params.push(agentObj.account.name);
            }
        }

        if (verb) {
            query += ` AND verb->>'id' = $${paramIndex++}`;
            params.push(verb);
        }

        if (activity) {
            query += ` AND object->>'id' = $${paramIndex++}`;
            params.push(activity);
        }

        if (since) {
            query += ` AND timestamp > $${paramIndex++}`;
            params.push(new Date(since));
        }

        if (until) {
            query += ` AND timestamp <= $${paramIndex++}`;
            params.push(new Date(until));
        }

        query += ` ORDER BY timestamp ${ascending === 'true' ? 'ASC' : 'DESC'}`;
        query += ` LIMIT $${paramIndex++}`;
        params.push(Math.min(parseInt(limit), 500));

        const result = await db.query(query, params);

        const statements = result.rows.map(row => ({
            id: row.statement_id,
            actor: row.actor,
            verb: row.verb,
            object: row.object,
            result: row.result,
            context: row.context,
            timestamp: row.timestamp,
            stored: row.stored,
            authority: row.authority
        }));

        res.set('X-Experience-API-Version', XAPI_VERSION);
        res.json({
            statements,
            more: '' // Pagination URL (empty if no more)
        });

    } catch (err) {
        console.error('[xAPI Query Error]', err);
        res.status(500).json({ error: 'Sunucu hatası' });
    }
});

/**
 * PUT /api/xapi/statements - Store single statement with ID
 */
router.put('/statements', requireAuth, async (req, res) => {
    const statementId = req.query.statementId;

    if (!statementId) {
        return res.status(400).json({ error: 'statementId query parameter gerekli' });
    }

    req.body.id = statementId;

    // Reuse POST logic
    try {
        const stmt = req.body;

        if (!stmt.actor || !stmt.verb || !stmt.object) {
            return res.status(400).json({ error: 'actor, verb ve object gerekli' });
        }

        const actor = normalizeActor(stmt.actor, req.user);
        const timestamp = stmt.timestamp ? new Date(stmt.timestamp) : new Date();

        await db.query(
            `INSERT INTO xapi_statements 
             (id, statement_id, actor, verb, object, result, context, timestamp, authority)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
             ON CONFLICT (statement_id) DO NOTHING`,
            [
                uuidv4(),
                statementId,
                JSON.stringify(actor),
                JSON.stringify(stmt.verb),
                JSON.stringify(stmt.object),
                stmt.result ? JSON.stringify(stmt.result) : null,
                stmt.context ? JSON.stringify(stmt.context) : null,
                timestamp,
                JSON.stringify({ objectType: 'Agent', account: { name: req.user.id } })
            ]
        );

        res.set('X-Experience-API-Version', XAPI_VERSION);
        res.status(204).send();

    } catch (err) {
        console.error('[xAPI PUT Error]', err);
        res.status(500).json({ error: 'Sunucu hatası' });
    }
});

// ==================== ACTIVITIES API ====================

/**
 * GET /api/xapi/activities/state - Get activity state
 */
router.get('/activities/state', requireAuth, async (req, res) => {
    const { activityId, agent, stateId } = req.query;

    if (!activityId || !agent) {
        return res.status(400).json({ error: 'activityId ve agent gerekli' });
    }

    try {
        const agentObj = typeof agent === 'string' ? JSON.parse(agent) : agent;
        const agentId = agentObj.account?.name || agentObj.mbox || req.user.id;

        if (stateId) {
            // Get specific state
            const result = await db.query(
                `SELECT state_data FROM xapi_activity_states 
                 WHERE activity_id = $1 AND agent_id = $2 AND state_id = $3`,
                [activityId, agentId, stateId]
            );

            if (result.rows.length === 0) {
                return res.status(404).json({ error: 'State bulunamadı' });
            }

            res.json(result.rows[0].state_data);
        } else {
            // List all state IDs
            const result = await db.query(
                `SELECT state_id FROM xapi_activity_states 
                 WHERE activity_id = $1 AND agent_id = $2`,
                [activityId, agentId]
            );

            res.json(result.rows.map(r => r.state_id));
        }
    } catch (err) {
        console.error('[xAPI State Get Error]', err);
        res.status(500).json({ error: 'Sunucu hatası' });
    }
});

/**
 * PUT /api/xapi/activities/state - Set activity state
 */
router.put('/activities/state', requireAuth, async (req, res) => {
    const { activityId, agent, stateId } = req.query;

    if (!activityId || !agent || !stateId) {
        return res.status(400).json({ error: 'activityId, agent ve stateId gerekli' });
    }

    try {
        const agentObj = typeof agent === 'string' ? JSON.parse(agent) : agent;
        const agentId = agentObj.account?.name || agentObj.mbox || req.user.id;

        await db.query(
            `INSERT INTO xapi_activity_states (activity_id, agent_id, state_id, state_data, updated_at)
             VALUES ($1, $2, $3, $4, NOW())
             ON CONFLICT (activity_id, agent_id, state_id) 
             DO UPDATE SET state_data = $4, updated_at = NOW()`,
            [activityId, agentId, stateId, JSON.stringify(req.body)]
        );

        res.status(204).send();
    } catch (err) {
        console.error('[xAPI State Put Error]', err);
        res.status(500).json({ error: 'Sunucu hatası' });
    }
});

/**
 * DELETE /api/xapi/activities/state - Delete activity state
 */
router.delete('/activities/state', requireAuth, async (req, res) => {
    const { activityId, agent, stateId } = req.query;

    if (!activityId || !agent) {
        return res.status(400).json({ error: 'activityId ve agent gerekli' });
    }

    try {
        const agentObj = typeof agent === 'string' ? JSON.parse(agent) : agent;
        const agentId = agentObj.account?.name || agentObj.mbox || req.user.id;

        if (stateId) {
            await db.query(
                'DELETE FROM xapi_activity_states WHERE activity_id = $1 AND agent_id = $2 AND state_id = $3',
                [activityId, agentId, stateId]
            );
        } else {
            await db.query(
                'DELETE FROM xapi_activity_states WHERE activity_id = $1 AND agent_id = $2',
                [activityId, agentId]
            );
        }

        res.status(204).send();
    } catch (err) {
        console.error('[xAPI State Delete Error]', err);
        res.status(500).json({ error: 'Sunucu hatası' });
    }
});

// ==================== REPORTING ====================

/**
 * GET /api/xapi/report/user/:userId - Get user learning report
 */
router.get('/report/user/:userId', requireAuth, requireRole(['admin', 'instructor']), async (req, res) => {
    try {
        const result = await db.query(
            `SELECT 
                verb->>'id' as verb_id,
                COUNT(*) as count,
                MIN(timestamp) as first_activity,
                MAX(timestamp) as last_activity
             FROM xapi_statements 
             WHERE actor->'account'->>'name' = $1
             GROUP BY verb->>'id'
             ORDER BY count DESC`,
            [req.params.userId]
        );

        const activities = await db.query(
            `SELECT DISTINCT object->>'id' as activity_id, object->>'definition' as definition
             FROM xapi_statements 
             WHERE actor->'account'->>'name' = $1
             LIMIT 50`,
            [req.params.userId]
        );

        res.json({
            userId: req.params.userId,
            verbSummary: result.rows,
            recentActivities: activities.rows
        });
    } catch (err) {
        console.error('[xAPI Report Error]', err);
        res.status(500).json({ error: 'Sunucu hatası' });
    }
});

/**
 * GET /api/xapi/report/activity/:activityId - Get activity report
 */
router.get('/report/activity/:activityId', requireAuth, requireRole(['admin', 'instructor']), async (req, res) => {
    try {
        const activityId = decodeURIComponent(req.params.activityId);

        const result = await db.query(
            `SELECT 
                verb->>'id' as verb_id,
                COUNT(DISTINCT actor->'account'->>'name') as unique_users,
                COUNT(*) as total_statements
             FROM xapi_statements 
             WHERE object->>'id' = $1
             GROUP BY verb->>'id'`,
            [activityId]
        );

        const completions = await db.query(
            `SELECT 
                result->>'success' as success,
                result->>'score' as score,
                actor->'account'->>'name' as user_id,
                timestamp
             FROM xapi_statements 
             WHERE object->>'id' = $1 
               AND verb->>'id' IN ('http://adlnet.gov/expapi/verbs/completed', 'http://adlnet.gov/expapi/verbs/passed')
             ORDER BY timestamp DESC
             LIMIT 100`,
            [activityId]
        );

        res.json({
            activityId,
            verbSummary: result.rows,
            completions: completions.rows
        });
    } catch (err) {
        console.error('[xAPI Activity Report Error]', err);
        res.status(500).json({ error: 'Sunucu hatası' });
    }
});

// ==================== ABOUT ====================

/**
 * GET /api/xapi/about - LRS information
 */
router.get('/about', (req, res) => {
    res.set('X-Experience-API-Version', XAPI_VERSION);
    res.json({
        version: [XAPI_VERSION, '1.0.2', '1.0.1', '1.0.0'],
        extensions: {}
    });
});

// ==================== HELPERS ====================

/**
 * Normalize actor object
 */
function normalizeActor(actor, user) {
    if (!actor.account && !actor.mbox && !actor.openid && !actor.mbox_sha1sum) {
        // Add default account from authenticated user
        return {
            objectType: 'Agent',
            name: user.name || user.email,
            account: {
                homePage: process.env.FRONTEND_BASE_URL || 'http://localhost:4000',
                name: user.id
            }
        };
    }
    return actor;
}

// Common verbs for convenience
router.get('/verbs', (req, res) => {
    res.json({
        verbs: {
            'experienced': 'http://adlnet.gov/expapi/verbs/experienced',
            'attended': 'http://adlnet.gov/expapi/verbs/attended',
            'attempted': 'http://adlnet.gov/expapi/verbs/attempted',
            'completed': 'http://adlnet.gov/expapi/verbs/completed',
            'passed': 'http://adlnet.gov/expapi/verbs/passed',
            'failed': 'http://adlnet.gov/expapi/verbs/failed',
            'answered': 'http://adlnet.gov/expapi/verbs/answered',
            'interacted': 'http://adlnet.gov/expapi/verbs/interacted',
            'launched': 'http://adlnet.gov/expapi/verbs/launched',
            'progressed': 'http://adlnet.gov/expapi/verbs/progressed',
            'scored': 'http://adlnet.gov/expapi/verbs/scored',
            'commented': 'http://adlnet.gov/expapi/verbs/commented',
            'watched': 'https://w3id.org/xapi/video/verbs/watched',
            'played': 'https://w3id.org/xapi/video/verbs/played',
            'paused': 'https://w3id.org/xapi/video/verbs/paused'
        }
    });
});

module.exports = router;
