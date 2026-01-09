/**
 * verify_qbank.js
 * E2E smoke test for Question Bank API
 * 
 * Usage: node scripts/verify_qbank.js
 * Expects: Backend running at http://localhost (via Caddy) or http://localhost:3000
 */
const https = require('https');
const http = require('http');

const BASE_URL = process.env.BASE_URL || 'http://localhost';

// Helper for HTTP requests
const request = (method, endpoint, body = null, headers = {}) => {
    return new Promise((resolve, reject) => {
        const url = `${BASE_URL}${endpoint}`;
        const urlObj = new URL(url);
        const opts = {
            hostname: urlObj.hostname,
            port: urlObj.port || (urlObj.protocol === 'https:' ? 443 : 80),
            path: urlObj.pathname + urlObj.search,
            method,
            headers: { 'Content-Type': 'application/json', ...headers },
            rejectUnauthorized: false
        };

        const client = url.startsWith('https') ? https : http;
        const req = client.request(opts, (res) => {
            const chunks = [];
            res.on('data', c => chunks.push(c));
            res.on('end', () => {
                const str = Buffer.concat(chunks).toString();
                let json = null;
                try { json = JSON.parse(str); } catch (e) { }
                resolve({
                    statusCode: res.statusCode,
                    headers: res.headers,
                    body: json || str
                });
            });
        });

        req.on('error', reject);
        if (body) req.write(JSON.stringify(body));
        req.end();
    });
};

// Test data cleanup tracking
let createdCategoryId = null;
let createdTagId = null;
let createdQuestionId = null;

(async () => {
    try {
        console.log('=== Question Bank API Smoke Test ===\n');

        // 1. Dev Login as admin
        console.log('1. Logging in as admin...');
        const loginRes = await request('POST', '/api/auth/dev-login', {
            email: 'admin@lms.test',
            role: 'admin'
        });
        if (loginRes.statusCode !== 200) {
            throw new Error(`Login failed: ${loginRes.statusCode} - ${JSON.stringify(loginRes.body)}`);
        }
        const cookie = loginRes.headers['set-cookie'].map(c => c.split(';')[0]).join('; ');
        const authHeaders = { 'Cookie': cookie };
        console.log('   ✓ Logged in successfully\n');

        // 2. Create Category
        console.log('2. Creating category...');
        const catRes = await request('POST', '/api/qbank/categories', { name: 'Test Category' }, authHeaders);
        if (catRes.statusCode !== 201) {
            throw new Error(`Create category failed: ${catRes.statusCode} - ${JSON.stringify(catRes.body)}`);
        }
        createdCategoryId = catRes.body.id;
        console.log(`   ✓ Created category: ${catRes.body.name} (${createdCategoryId})\n`);

        // 3. List Categories
        console.log('3. Listing categories...');
        const listCatRes = await request('GET', '/api/qbank/categories', null, authHeaders);
        if (listCatRes.statusCode !== 200) {
            throw new Error(`List categories failed: ${listCatRes.statusCode}`);
        }
        const foundCat = listCatRes.body.find(c => c.id === createdCategoryId);
        if (!foundCat) throw new Error('Created category not found in list');
        console.log(`   ✓ Found ${listCatRes.body.length} categories\n`);

        // 4. Create Tag
        console.log('4. Creating tag...');
        const tagRes = await request('POST', '/api/qbank/tags', { name: 'Test Tag' }, authHeaders);
        if (tagRes.statusCode !== 201) {
            throw new Error(`Create tag failed: ${tagRes.statusCode} - ${JSON.stringify(tagRes.body)}`);
        }
        createdTagId = tagRes.body.id;
        console.log(`   ✓ Created tag: ${tagRes.body.name} (${createdTagId})\n`);

        // 5. List Tags
        console.log('5. Listing tags...');
        const listTagRes = await request('GET', '/api/qbank/tags', null, authHeaders);
        if (listTagRes.statusCode !== 200) {
            throw new Error(`List tags failed: ${listTagRes.statusCode}`);
        }
        console.log(`   ✓ Found ${listTagRes.body.length} tags\n`);

        // 6. Create MCQ Question
        console.log('6. Creating MCQ question...');
        const questionData = {
            prompt: 'What is 2 + 2?',
            type: 'mcq',
            choices: [
                { key: 'a', text: '3' },
                { key: 'b', text: '4' },
                { key: 'c', text: '5' }
            ],
            correctKey: 'b',
            categoryId: createdCategoryId,
            tagIds: [createdTagId],
            difficulty: 'easy',
            explanation: 'Basic arithmetic'
        };
        const qRes = await request('POST', '/api/qbank/questions', questionData, authHeaders);
        if (qRes.statusCode !== 201) {
            throw new Error(`Create question failed: ${qRes.statusCode} - ${JSON.stringify(qRes.body)}`);
        }
        createdQuestionId = qRes.body.id;
        console.log(`   ✓ Created question: "${qRes.body.prompt}" (${createdQuestionId})\n`);

        // 7. List Questions (filtered by category)
        console.log('7. Listing questions (filter by category)...');
        const listQRes = await request('GET', `/api/qbank/questions?categoryId=${createdCategoryId}`, null, authHeaders);
        if (listQRes.statusCode !== 200) {
            throw new Error(`List questions failed: ${listQRes.statusCode}`);
        }
        if (listQRes.body.questions.length === 0) {
            throw new Error('No questions found with category filter');
        }
        console.log(`   ✓ Found ${listQRes.body.questions.length} question(s) in category\n`);

        // 8. Get Single Question
        console.log('8. Getting single question...');
        const getQRes = await request('GET', `/api/qbank/questions/${createdQuestionId}`, null, authHeaders);
        if (getQRes.statusCode !== 200) {
            throw new Error(`Get question failed: ${getQRes.statusCode}`);
        }
        if (getQRes.body.tags.length === 0) {
            throw new Error('Question tags not loaded');
        }
        console.log(`   ✓ Retrieved question with ${getQRes.body.tags.length} tag(s)\n`);

        // 9. Update Question
        console.log('9. Updating question...');
        const updateRes = await request('PATCH', `/api/qbank/questions/${createdQuestionId}`, {
            prompt: 'What is 2 + 2? (Updated)',
            difficulty: 'medium'
        }, authHeaders);
        if (updateRes.statusCode !== 200) {
            throw new Error(`Update question failed: ${updateRes.statusCode}`);
        }
        if (!updateRes.body.prompt.includes('Updated')) {
            throw new Error('Question update not reflected');
        }
        console.log(`   ✓ Updated question prompt\n`);

        // 10. Delete Question
        console.log('10. Deleting question...');
        const delQRes = await request('DELETE', `/api/qbank/questions/${createdQuestionId}`, null, authHeaders);
        if (delQRes.statusCode !== 200) {
            throw new Error(`Delete question failed: ${delQRes.statusCode}`);
        }
        createdQuestionId = null; // Mark as deleted
        console.log('   ✓ Question deleted\n');

        // 11. Delete Tag
        console.log('11. Deleting tag...');
        const delTagRes = await request('DELETE', `/api/qbank/tags/${createdTagId}`, null, authHeaders);
        if (delTagRes.statusCode !== 200) {
            throw new Error(`Delete tag failed: ${delTagRes.statusCode}`);
        }
        createdTagId = null;
        console.log('   ✓ Tag deleted\n');

        // 12. Delete Category
        console.log('12. Deleting category...');
        const delCatRes = await request('DELETE', `/api/qbank/categories/${createdCategoryId}`, null, authHeaders);
        if (delCatRes.statusCode !== 200) {
            throw new Error(`Delete category failed: ${delCatRes.statusCode}`);
        }
        createdCategoryId = null;
        console.log('   ✓ Category deleted\n');

        // 13. Verify RBAC (attempt without auth)
        console.log('13. Verifying RBAC (no auth -> 401)...');
        const unAuthRes = await request('GET', '/api/qbank/categories');
        if (unAuthRes.statusCode !== 401) {
            throw new Error(`Expected 401, got ${unAuthRes.statusCode}`);
        }
        console.log('   ✓ Unauthenticated request blocked\n');

        console.log('=== ALL TESTS PASSED ===');
        process.exit(0);

    } catch (err) {
        console.error('\n❌ FAIL:', err.message);

        // Cleanup on failure
        console.log('\nCleaning up...');
        try {
            const loginRes = await request('POST', '/api/auth/dev-login', { email: 'admin@lms.test', role: 'admin' });
            if (loginRes.statusCode === 200) {
                const cookie = loginRes.headers['set-cookie'].map(c => c.split(';')[0]).join('; ');
                const authHeaders = { 'Cookie': cookie };
                if (createdQuestionId) await request('DELETE', `/api/qbank/questions/${createdQuestionId}`, null, authHeaders);
                if (createdTagId) await request('DELETE', `/api/qbank/tags/${createdTagId}`, null, authHeaders);
                if (createdCategoryId) await request('DELETE', `/api/qbank/categories/${createdCategoryId}`, null, authHeaders);
            }
        } catch (cleanupErr) {
            console.error('Cleanup failed:', cleanupErr.message);
        }

        process.exit(1);
    }
})();
