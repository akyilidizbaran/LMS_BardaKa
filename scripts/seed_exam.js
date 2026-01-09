const { Pool } = require('pg');
const { v4: uuidv4 } = require('uuid');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../.env') });

const connectionString = process.env.DATABASE_URL || 'postgres://lms:postgres@localhost:5433/lms';
const pool = new Pool({ connectionString });

const questions = [
    {
        prompt: "What follows the 'Secure Exam Mode' logic in our app?",
        choices: [
            { key: "a", text: "Middleware, then Auth" },
            { key: "b", text: "Auth, then Middleware" },
            { key: "c", text: "Only Auth" },
            { key: "d", text: "Magic" }
        ],
        correct: "a"
    },
    {
        prompt: "Which docker container handles the reverse proxy?",
        choices: [
            { key: "a", text: "nginx" },
            { key: "b", text: "caddy" },
            { key: "c", text: "apache" },
            { key: "d", text: "traefik" }
        ],
        correct: "b"
    },
    {
        prompt: "What is the capital of France?",
        choices: [
            { key: "a", text: "Berlin" },
            { key: "b", text: "Madrid" },
            { key: "c", text: "Paris" },
            { key: "d", text: "Rome" }
        ],
        correct: "c"
    },
    {
        prompt: "Which status code means 'Forbidden'?",
        choices: [
            { key: "a", text: "200" },
            { key: "b", text: "401" },
            { key: "c", text: "403" },
            { key: "d", text: "404" }
        ],
        correct: "c"
    },
    {
        prompt: "Which tech stack is used for the Frontend?",
        choices: [
            { key: "a", text: "Vue" },
            { key: "b", text: "Next.js" },
            { key: "c", text: "Angular" },
            { key: "d", text: "Svelte" }
        ],
        correct: "b"
    }
];

(async () => {
    try {
        console.log('Seeding Exam...');

        // 1. Create Exam
        const examId = uuidv4();
        // Cleanup: Delete sessions first (they reference exams via FK), then exam.
        // This handles re-seeding without FK violations.
        const existingExam = await pool.query("SELECT id FROM exams WHERE title = 'General Knowledge Demo'");
        if (existingExam.rows.length > 0) {
            const oldId = existingExam.rows[0].id;
            await pool.query("DELETE FROM exam_sessions WHERE exam_id = $1", [oldId]);
            await pool.query("DELETE FROM exams WHERE id = $1", [oldId]);
            console.log(`Cleaned up old exam ${oldId}`);
        }

        await pool.query(
            `INSERT INTO exams (id, title, description, duration_seconds) 
             VALUES ($1, $2, $3, $4)`,
            [examId, 'General Knowledge Demo', 'A comprehensive test of your knowledge about this project and general facts.', 1800] // 30 mins
        );

        // 2. Add Questions
        let order = 0;
        for (const q of questions) {
            order++;
            const qId = uuidv4();
            await pool.query(
                `INSERT INTO questions (id, exam_id, prompt, choices_json, correct_choice_key, points, order_index)
                 VALUES ($1, $2, $3, $4, $5, $6, $7)`,
                [qId, examId, q.prompt, JSON.stringify(q.choices), q.correct, 1, order]
            );
        }

        console.log(`Exam Seeded. ID: ${examId}`);
        process.exit(0);

    } catch (e) {
        console.error('Seeding failed:', e);
        process.exit(1);
    }
})();
