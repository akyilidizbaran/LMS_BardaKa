/**
 * QTI 2.1 (Question & Test Interoperability) Routes
 * Enables import/export of questions in standard QTI XML format
 * Compatible with Moodle, Canvas, Blackboard, etc.
 */
const express = require('express');
const router = express.Router();
const db = require('../db');
const { requireAuth, requireRole } = require('../middleware/auth');
const { logAuditEvent } = require('../services/auditLogService');
const { v4: uuidv4 } = require('uuid');
const multer = require('multer');
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });

// QTI XML Namespace
const QTI_NS = 'http://www.imsglobal.org/xsd/imsqti_v2p1';

/**
 * Convert internal question type to QTI interaction type
 */
const questionTypeToQTI = {
    mcq: 'choiceInteraction',
    multiple_select: 'choiceInteraction',
    true_false: 'choiceInteraction',
    short_answer: 'textEntryInteraction',
    long_answer: 'extendedTextInteraction',
    fill_blanks: 'inlineChoiceInteraction',
    matching: 'matchInteraction',
    ordering: 'orderInteraction',
    hotspot: 'hotspotInteraction',
    file_upload: 'uploadInteraction',
    calculation: 'textEntryInteraction',
    code: 'extendedTextInteraction'
};

/**
 * Convert QTI interaction type to internal question type
 */
const qtiToQuestionType = {
    choiceInteraction: 'mcq',
    textEntryInteraction: 'short_answer',
    extendedTextInteraction: 'long_answer',
    inlineChoiceInteraction: 'fill_blanks',
    matchInteraction: 'matching',
    orderInteraction: 'ordering',
    hotspotInteraction: 'hotspot',
    uploadInteraction: 'file_upload'
};

/**
 * Generate QTI 2.1 XML for a single question
 */
function generateQuestionQTI(question) {
    const qtiType = questionTypeToQTI[question.type] || 'choiceInteraction';
    const identifier = `Q_${question.id.replace(/-/g, '_')}`;

    let responseDeclaration = '';
    let itemBody = '';
    let responseProcessing = '';

    // Map existing JSON fields to unified format
    const options = question.choices_json || [];
    const answer = question.answer_json || {};

    // Build based on question type
    switch (question.type) {
        case 'mcq':
        case 'true_false':
            const correctKey = answer.correctKey || 'a';
            const correctIndex = options.findIndex(o => o.key === correctKey);

            responseDeclaration = `
    <responseDeclaration identifier="RESPONSE" cardinality="single" baseType="identifier">
        <correctResponse>
            <value>choice_${correctIndex >= 0 ? correctIndex : 0}</value>
        </correctResponse>
    </responseDeclaration>`;

            itemBody = `
    <itemBody>
        <p>${escapeXml(question.prompt)}</p>
        <choiceInteraction responseIdentifier="RESPONSE" shuffle="false" maxChoices="1">
            ${options.map((opt, idx) =>
                `<simpleChoice identifier="choice_${idx}">${escapeXml(opt.text)}</simpleChoice>`
            ).join('\n            ')}
        </choiceInteraction>
    </itemBody>`;
            break;

        case 'multiple_select':
            // Logic for multiple select if we support it
            break;

        case 'short_answer':
            // Logic for short answer
            break;

        default:
            // Generic fallback
            responseDeclaration = `
    <responseDeclaration identifier="RESPONSE" cardinality="single" baseType="string"/>`;
            itemBody = `
    <itemBody>
        <p>${escapeXml(question.prompt)}</p>
        <extendedTextInteraction responseIdentifier="RESPONSE"/>
    </itemBody>`;
    }

    // Response processing (simple template)
    responseProcessing = `
    <responseProcessing template="http://www.imsglobal.org/question/qti_v2p1/rptemplates/match_correct"/>`;

    return `<?xml version="1.0" encoding="UTF-8"?>
<assessmentItem xmlns="${QTI_NS}"
    xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
    xsi:schemaLocation="${QTI_NS} http://www.imsglobal.org/xsd/qti/qtiv2p1/imsqti_v2p1.xsd"
    identifier="${identifier}"
    title="${escapeXml(question.prompt.substring(0, 100))}"
    adaptive="false"
    timeDependent="false">
    ${responseDeclaration}
    ${itemBody}
    ${responseProcessing}
</assessmentItem>`;
}

/**
 * Generate QTI 2.1 manifest for a package
 */
function generateManifest(questions, title = 'Question Bank Export') {
    const resources = questions.map((q, i) => {
        const identifier = `Q_${q.id.replace(/-/g, '_')}`;
        return `
        <resource identifier="${identifier}" type="imsqti_item_xmlv2p1" href="${identifier}.xml">
            <file href="${identifier}.xml"/>
        </resource>`;
    }).join('');

    return `<?xml version="1.0" encoding="UTF-8"?>
<manifest xmlns="http://www.imsglobal.org/xsd/imscp_v1p1"
    xmlns:imsmd="http://www.imsglobal.org/xsd/imsmd_v1p2"
    xmlns:imsqti="http://www.imsglobal.org/xsd/imsqti_v2p1"
    identifier="MANIFEST_${Date.now()}">
    <metadata>
        <schema>QTIv2.1 Package</schema>
        <schemaversion>1.0.0</schemaversion>
        <imsmd:lom>
            <imsmd:general>
                <imsmd:title>
                    <imsmd:langstring xml:lang="en">${escapeXml(title)}</imsmd:langstring>
                </imsmd:title>
            </imsmd:general>
        </imsmd:lom>
    </metadata>
    <organizations/>
    <resources>${resources}
    </resources>
</manifest>`;
}

/**
 * Parse QTI XML and extract question data
 */
function parseQTIItem(xmlContent) {
    const question = {
        id: uuidv4(),
        prompt: '',
        type: 'mcq',
        choices_json: [],
        answer_json: {},
        difficulty: 'medium'
    };

    // Extract title/prompt
    const titleMatch = xmlContent.match(/title="([^"]+)"/);
    // Extract question text from itemBody
    const itemBodyMatch = xmlContent.match(/<itemBody[^>]*>([\s\S]*?)<\/itemBody>/i);
    if (itemBodyMatch) {
        const pMatch = itemBodyMatch[1].match(/<p[^>]*>([\s\S]*?)<\/p>/i);
        if (pMatch) {
            question.prompt = unescapeXml(pMatch[1].replace(/<[^>]+>/g, '').trim());
        } else {
            question.prompt = titleMatch ? unescapeXml(titleMatch[1]) : 'Imported Question';
        }
    }

    // Determine question type and extract options
    if (xmlContent.includes('choiceInteraction')) {
        question.type = 'mcq';

        // Extract options
        const choiceRegex = /<simpleChoice[^>]*identifier="([^"]+)"[^>]*>([\s\S]*?)<\/simpleChoice>/gi;
        let match;
        const options = [];
        let index = 0;

        while ((match = choiceRegex.exec(xmlContent)) !== null) {
            const charCode = 97 + index; // a, b, c...
            const key = String.fromCharCode(charCode);

            options.push({
                key: key,
                originalId: match[1],
                text: unescapeXml(match[2].replace(/<[^>]+>/g, '').trim())
            });
            index++;
        }

        question.choices_json = options.map(o => ({ key: o.key, text: o.text }));

        // Mark correct answers
        const correctMatch = xmlContent.match(/<correctResponse>([\s\S]*?)<\/correctResponse>/i);
        if (correctMatch) {
            const valueRegex = /<value>([^<]+)<\/value>/gi;
            // Simple logic: verify first correct value
            const valMatch = valueRegex.exec(correctMatch[1]);
            if (valMatch) {
                const correctOpt = options.find(o => o.originalId === valMatch[1]);
                if (correctOpt) {
                    question.answer_json = { correctKey: correctOpt.key };
                }
            }
        }

        // Default if not found
        if (!question.answer_json.correctKey && options.length > 0) {
            question.answer_json = { correctKey: 'a' };
        }

    } else {
        // Fallback for other types
        question.type = 'short_answer';
        question.choices_json = [];
        question.answer_json = {};
    }

    return question;
}

/**
 * Helper: Escape XML special characters
 */
function escapeXml(str) {
    if (!str) return '';
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&apos;');
}

/**
 * Helper: Unescape XML special characters
 */
function unescapeXml(str) {
    if (!str) return '';
    return String(str)
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'");
}

// ==================== ROUTES ====================

/**
 * GET /api/qti/export/:questionId - Export single question as QTI
 */
router.get('/export/:questionId', requireAuth, requireRole(['admin', 'instructor']), async (req, res) => {
    try {
        const result = await db.query(
            'SELECT * FROM question_bank_questions WHERE id = $1',
            [req.params.questionId]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'Soru bulunamadı' });
        }

        const question = result.rows[0];
        const qtiXml = generateQuestionQTI(question);

        res.set('Content-Type', 'application/xml');
        res.set('Content-Disposition', `attachment; filename="question_${question.id}.xml"`);
        res.send(qtiXml);

    } catch (err) {
        console.error('[QTI Export Error]', err);
        res.status(500).json({ error: 'Sunucu hatası' });
    }
});

/**
 * GET /api/qti/export/bank/:bankId - Export entire question category (Bank) as QTI ZIP
 */
router.get('/export/bank/:bankId', requireAuth, requireRole(['admin', 'instructor']), async (req, res) => {
    try {
        const bankId = req.params.bankId;

        const result = await db.query(
            'SELECT * FROM question_bank_questions WHERE category_id = $1 ORDER BY created_at',
            [bankId]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'Kategori boş veya bulunamadı' });
        }

        // Get category info
        const bankResult = await db.query('SELECT name FROM question_bank_categories WHERE id = $1', [bankId]);
        const bankName = bankResult.rows[0]?.name || 'Question Bank';

        // Generate ZIP with QTI files
        const archiver = require('archiver');
        const archive = archiver('zip', { zlib: { level: 9 } });

        res.set('Content-Type', 'application/zip');
        res.set('Content-Disposition', `attachment; filename="${bankName.replace(/[^a-zA-Z0-9]/g, '_')}_qti.zip"`);

        archive.pipe(res);

        // Add manifest
        archive.append(generateManifest(result.rows, bankName), { name: 'imsmanifest.xml' });

        // Add each question
        for (const question of result.rows) {
            const identifier = `Q_${question.id.replace(/-/g, '_')}`;
            archive.append(generateQuestionQTI(question), { name: `${identifier}.xml` });
        }

        await archive.finalize();

        await logAuditEvent({
            actionType: 'QTI_EXPORT',
            entityType: 'QUESTION_BANK',
            entityId: bankId,
            req,
            meta: { questionCount: result.rows.length }
        });

    } catch (err) {
        console.error('[QTI Bank Export Error]', err);
        res.status(500).json({ error: 'Sunucu hatası' });
    }
});

/**
 * POST /api/qti/import/:bankId - Import QTI XML/ZIP to question category (Bank)
 */
router.post('/import/:bankId', requireAuth, requireRole(['admin', 'instructor']), upload.single('file'), async (req, res) => {
    if (!req.file) {
        return res.status(400).json({ error: 'Dosya gerekli' });
    }

    try {
        const bankId = req.params.bankId;

        // Verify category exists
        const bankResult = await db.query('SELECT id FROM question_bank_categories WHERE id = $1', [bankId]);
        if (bankResult.rows.length === 0) {
            return res.status(404).json({ error: 'Kategori bulunamadı' });
        }

        let questions = [];
        const fileName = req.file.originalname.toLowerCase();

        if (fileName.endsWith('.zip')) {
            // Handle ZIP file
            const AdmZip = require('adm-zip');
            const zip = new AdmZip(req.file.buffer);
            const entries = zip.getEntries();

            for (const entry of entries) {
                if (entry.entryName.endsWith('.xml') && !entry.entryName.includes('manifest')) {
                    const xmlContent = entry.getData().toString('utf8');
                    try {
                        const question = parseQTIItem(xmlContent);
                        if (question.prompt) {
                            questions.push(question);
                        }
                    } catch (e) {
                        console.warn('Failed to parse QTI item:', entry.entryName, e.message);
                    }
                }
            }
        } else if (fileName.endsWith('.xml')) {
            // Handle single XML file
            const xmlContent = req.file.buffer.toString('utf8');
            const question = parseQTIItem(xmlContent);
            if (question.prompt) {
                questions.push(question);
            }
        } else {
            return res.status(400).json({ error: 'Desteklenen format: .xml veya .zip' });
        }

        if (questions.length === 0) {
            return res.status(400).json({ error: 'Geçerli soru bulunamadı' });
        }

        // Insert questions into database
        let imported = 0;
        for (const q of questions) {
            await db.query(
                `INSERT INTO question_bank_questions (id, category_id, type, prompt, choices_json, answer_json, difficulty, created_by, created_at)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW())`,
                [q.id, bankId, q.type, q.prompt, JSON.stringify(q.choices_json), JSON.stringify(q.answer_json), q.difficulty, req.user.id]
            );
            imported++;
        }

        await logAuditEvent({
            actionType: 'QTI_IMPORT',
            entityType: 'QUESTION_BANK',
            entityId: bankId,
            req,
            meta: { importedCount: imported, fileName: req.file.originalname }
        });

        console.log(`[QTI Import] ${imported} questions imported to category ${bankId}`);

        res.json({
            ok: true,
            message: `${imported} soru başarıyla içe aktarıldı`,
            imported
        });

    } catch (err) {
        console.error('[QTI Import Error]', err);
        res.status(500).json({ error: 'Sunucu hatası: ' + err.message });
    }
});

/**
 * GET /api/qti/supported-types - List supported question types
 */
router.get('/supported-types', (req, res) => {
    res.json({
        export: Object.keys(questionTypeToQTI),
        import: Object.keys(qtiToQuestionType),
        qtiVersion: '2.1'
    });
});

module.exports = router;
