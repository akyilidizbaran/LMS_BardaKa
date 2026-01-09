/**
 * autoGrader.js
 * Utility to calculate scores for various question types.
 */

const normalizeText = (text) => {
    if (typeof text !== 'string') return '';
    return text.trim().toLowerCase().replace(/\s+/g, ' ');
};

const calculateScore = (question, userAnswerJson) => {
    // Basic validations
    if (!question || !userAnswerJson) return { isCorrect: false, score: 0 };

    // Default max points to 1 if not specified inside question metadata (usually stored in exam_questions points)
    // NOTE: This function returns a Ratio (0.0 to 1.0) or exact boolean.
    // The CALLER applies this ratio to the question's 'points' value.

    const type = question.type;
    const answerData = question.answer_json || {};
    const config = question.config || {};

    // User answer might be just a value or an object. Standardize key retrieval.
    // DTO expects { answer: ... } or just the value. 
    // Exams.js passes 'selected_key' or 'answer_text' usually.
    // We expect userAnswerJson to be the raw data from the 'answers' payload.

    let val = userAnswerJson;

    // 1. MCQ Single
    if (type === 'mcq' || type === 'mcq_single') {
        const correctKey = answerData.correctKey;
        if (val === correctKey) return { isCorrect: true, score: 1 };
        return { isCorrect: false, score: 0 };
    }

    // 2. MCQ Multi
    if (type === 'mcq_multi') {
        let correctKeys = answerData.correctKeys || answerData.correctKey || []; // Array of strings
        if (typeof correctKeys === 'string') correctKeys = [correctKeys];
        if (!Array.isArray(correctKeys)) correctKeys = [];
        // val should be array of strings
        if (!Array.isArray(val)) return { isCorrect: false, score: 0 };

        // Strategy: All-or-Nothing or Partition Check?
        // Default to simple Exact Match Set for MVP unless config says partial.
        const userSet = new Set(val);
        const correctSet = new Set(correctKeys);

        if (userSet.size !== correctSet.size) return { isCorrect: false, score: 0 };
        for (let k of userSet) {
            if (!correctSet.has(k)) return { isCorrect: false, score: 0 };
        }
        return { isCorrect: true, score: 1 };
    }

    // 3. True/False
    if (type === 'true_false') {
        const correctKey = answerData.correctKey; // "true" or "false" string usually
        if (String(val) === String(correctKey)) return { isCorrect: true, score: 1 };
        return { isCorrect: false, score: 0 };
    }

    // 4. Fill in Blanks
    if (type === 'fill_blanks') {
        const blanks = answerData.blanks || (answerData.correctKey && answerData.correctKey.blanks) || [];

        let correctCount = 0;
        let totalBlanks = blanks.length;
        if (totalBlanks === 0) return { isCorrect: false, score: 0 };

        for (const blank of blanks) {
            const idx = blank.index;
            const accept = (blank.acceptable || []).map(normalizeText);
            const userVal = normalizeText(val[idx] || val[String(idx)]);

            if (accept.includes(userVal)) {
                correctCount++;
            }
        }
        const ratio = correctCount / totalBlanks;
        return { isCorrect: ratio === 1, score: ratio };
    }

    // 5. Short Answer
    if (type === 'short_answer') {
        const accepted = answerData.accepted || (answerData.correctKey && answerData.correctKey.accepted) || [];
        // Support simple "correctKey" string storage too if legacy
        if (typeof answerData.correctKey === 'string') accepted.push(answerData.correctKey);

        const userText = String(val);

        const isExact = accepted.some(a => {
            if (config.caseSensitive) return a === userText;
            return normalizeText(a) === normalizeText(userText);
        });

        if (isExact) return { isCorrect: true, score: 1 };
        return { isCorrect: false, score: 0 };
    }

    // 6. Matching
    if (type === 'matching') {
        const pairs = answerData.pairs || (answerData.correctKey && answerData.correctKey.pairs) || [];
        let correctPairs = 0;

        pairs.forEach(p => {
            if (val[p.left] === p.right) correctPairs++;
        });

        if (pairs.length === 0) return { isCorrect: false, score: 0 };
        const ratio = correctPairs / pairs.length;
        return { isCorrect: ratio === 1, score: ratio };
    }

    // 7. Ordering
    if (type === 'ordering') {
        const correctOrder = answerData.order || (answerData.correctKey && answerData.correctKey.order) || [];
        if (!Array.isArray(val) || val.length !== correctOrder.length) return { isCorrect: false, score: 0 };

        // Exact sequence strict check
        for (let i = 0; i < correctOrder.length; i++) {
            if (val[i] !== correctOrder[i]) return { isCorrect: false, score: 0 };
        }
        return { isCorrect: true, score: 1 };
    }

    // 8. Calculation
    if (type === 'calculation') {
        const value = answerData.value !== undefined ? answerData.value : (answerData.correctKey && answerData.correctKey.value);
        // Fallback if stored as string in correctKey
        const target = parseFloat(value !== undefined ? value : answerData.correctKey);

        const userNum = parseFloat(val);
        if (isNaN(target) || isNaN(userNum)) return { isCorrect: false, score: 0 };

        const tol = parseFloat(config.tolerance || 0);
        if (Math.abs(userNum - target) <= tol) return { isCorrect: true, score: 1 };

        return { isCorrect: false, score: 0 };
    }

    // 9. Hotspot
    if (type === 'hotspot') {
        const area = answerData.area || (answerData.correctKey && answerData.correctKey.area);
        const pt = val;

        // Simple Rect check
        if (area && area.type === 'rect' && pt && typeof pt.x === 'number' && typeof pt.y === 'number') {
            if (pt.x >= area.x && pt.x <= area.x + area.w &&
                pt.y >= area.y && pt.y <= area.y + area.h) {
                return { isCorrect: true, score: 1 };
            }
        }
        return { isCorrect: false, score: 0 };
    }

    // Manual Types
    if (['long_answer', 'text', 'file_upload', 'code'].includes(type)) {
        return { isCorrect: false, score: 0, pending: true };
    }

    // Fallback
    return { isCorrect: false, score: 0 };
};

module.exports = { calculateScore };
