const db = require('../db');

const DEFAULT_FROM = 'LMS <noreply@bardaka.site>';
const MAX_BATCH_SIZE = 50;
const DEFAULT_EVENT_TYPE = 'UNKNOWN';

let client = null;
let clientReady = false;
let warnedMissingKey = false;

let pendingSends = 0;
let dryRunCount = 0;
let sentCount = 0;
let skippedCount = 0;

const parseBool = (value, fallback = false) => {
    if (value === undefined || value === null || value === '') return fallback;
    return ['true', '1', 'yes', 'y', 'on'].includes(String(value).toLowerCase());
};

const normalizeMeta = (meta) => {
    if (!meta || typeof meta !== 'object') return { eventType: DEFAULT_EVENT_TYPE };
    return {
        eventType: meta.eventType || DEFAULT_EVENT_TYPE,
        userId: meta.userId || null,
        relatedEntityType: meta.relatedEntityType || null,
        relatedEntityId: meta.relatedEntityId || null
    };
};

const getConfig = () => {
    const enabled = parseBool(process.env.EMAIL_ENABLED, false);
    const apiKey = process.env.RESEND_API_KEY;
    const from = process.env.EMAIL_FROM || DEFAULT_FROM;
    return { enabled, apiKey, from };
};

const getClient = (config) => {
    if (clientReady) return client;
    clientReady = true;
    // eslint-disable-next-line global-require
    const { Resend } = require('resend');
    client = new Resend(config.apiKey);
    return client;
};

const logDryRun = (to, subject) => {
    dryRunCount += 1;
    console.log('[EMAIL DRY RUN]', { to, subject });
};

const warnMissingKey = () => {
    if (warnedMissingKey) return;
    warnedMissingKey = true;
    console.warn('[EmailService] RESEND_API_KEY missing. Skipping email sends.');
};

const sanitizeError = (err) => {
    if (!err) return null;
    const raw = typeof err === 'string' ? err : (err.message || String(err));
    return raw.replace(/\s+/g, ' ').trim().slice(0, 500);
};

const insertEmailLog = async ({
    eventType,
    toEmail,
    userId,
    relatedEntityType,
    relatedEntityId,
    status,
    providerMessageId,
    errorMessage
}) => {
    try {
        await db.query(
            `INSERT INTO email_logs
             (event_type, to_email, user_id, related_entity_type, related_entity_id, status, provider_message_id, error_message)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
            [
                eventType,
                toEmail,
                userId,
                relatedEntityType,
                relatedEntityId,
                status,
                providerMessageId || null,
                errorMessage || null
            ]
        );
        return { ok: true };
    } catch (err) {
        if (err.code === '23505') {
            return { ok: false, deduped: true };
        }
        console.error('[EmailService] Log insert error:', err.message);
        return { ok: false, error: err };
    }
};

const sendEmail = async (to, subject, html, text) => {
    let meta = null;
    if (to && typeof to === 'object') {
        const payload = to;
        to = payload.to;
        subject = payload.subject;
        html = payload.html;
        text = payload.text;
        meta = payload.meta;
    }
    const config = getConfig();
    const metaInfo = normalizeMeta(meta);

    if (!config.enabled) {
        logDryRun(to, subject);
        await insertEmailLog({
            ...metaInfo,
            toEmail: to,
            status: 'DRY_RUN'
        });
        return { ok: false, dryRun: true };
    }

    if (!config.apiKey) {
        skippedCount += 1;
        warnMissingKey();
        await insertEmailLog({
            ...metaInfo,
            toEmail: to,
            status: 'FAILED',
            errorMessage: 'RESEND_API_KEY missing'
        });
        return { ok: false, skipped: true };
    }

    const resend = getClient(config);
    pendingSends += 1;
    try {
        const result = await resend.emails.send({
            from: config.from,
            to,
            subject,
            html,
            text
        });
        await insertEmailLog({
            ...metaInfo,
            toEmail: to,
            status: 'SENT',
            providerMessageId: result && result.id ? result.id : null
        });
        sentCount += 1;
        return { ok: true };
    } catch (err) {
        console.error('[EmailService] Send error:', err.message);
        await insertEmailLog({
            ...metaInfo,
            toEmail: to,
            status: 'FAILED',
            errorMessage: sanitizeError(err)
        });
        return { ok: false, error: err };
    } finally {
        pendingSends -= 1;
    }
};

const chunkMessages = (messages) => {
    const chunks = [];
    for (let i = 0; i < messages.length; i += MAX_BATCH_SIZE) {
        chunks.push(messages.slice(i, i + MAX_BATCH_SIZE));
    }
    return chunks;
};

const sendBatch = async (messages) => {
    if (!messages || messages.length === 0) {
        return { ok: true, sent: 0 };
    }

    const config = getConfig();

    if (!config.enabled) {
        for (const message of messages) {
            logDryRun(message.to, message.subject);
            const metaInfo = normalizeMeta(message.meta);
            await insertEmailLog({
                ...metaInfo,
                toEmail: message.to,
                status: 'DRY_RUN'
            });
        }
        return { ok: false, dryRun: true, count: messages.length };
    }

    if (!config.apiKey) {
        skippedCount += messages.length;
        warnMissingKey();
        for (const message of messages) {
            const metaInfo = normalizeMeta(message.meta);
            await insertEmailLog({
                ...metaInfo,
                toEmail: message.to,
                status: 'FAILED',
                errorMessage: 'RESEND_API_KEY missing'
            });
        }
        return { ok: false, skipped: true, count: messages.length };
    }

    const resend = getClient(config);
    const chunks = chunkMessages(messages);
    let sent = 0;

    for (const chunk of chunks) {
        if (resend.batch && typeof resend.batch.send === 'function') {
            pendingSends += chunk.length;
            try {
                await resend.batch.send(chunk.map((message) => ({
                    from: config.from,
                    to: message.to,
                    subject: message.subject,
                    html: message.html,
                    text: message.text
                })));
                for (const message of chunk) {
                    const metaInfo = normalizeMeta(message.meta);
                    await insertEmailLog({
                        ...metaInfo,
                        toEmail: message.to,
                        status: 'SENT'
                    });
                }
                sent += chunk.length;
                sentCount += chunk.length;
            } catch (err) {
                console.error('[EmailService] Batch send error:', err.message);
                for (const message of chunk) {
                    const metaInfo = normalizeMeta(message.meta);
                    await insertEmailLog({
                        ...metaInfo,
                        toEmail: message.to,
                        status: 'FAILED',
                        errorMessage: sanitizeError(err)
                    });
                }
            } finally {
                pendingSends -= chunk.length;
            }
        } else {
            for (const message of chunk) {
                const result = await sendEmail({
                    to: message.to,
                    subject: message.subject,
                    html: message.html,
                    text: message.text,
                    meta: message.meta
                });
                if (result && result.ok) {
                    sent += 1;
                }
            }
        }
    }

    return { ok: true, sent };
};

const waitForIdle = async (timeoutMs = 5000) => {
    const start = Date.now();
    while (pendingSends > 0) {
        if (Date.now() - start > timeoutMs) break;
        await new Promise((resolve) => setTimeout(resolve, 50));
    }
};

const getStats = () => ({
    pendingSends,
    dryRunCount,
    sentCount,
    skippedCount
});

module.exports = {
    sendEmail,
    sendBatch,
    waitForIdle,
    getStats
};
