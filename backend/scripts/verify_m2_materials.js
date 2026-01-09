/**
 * verify_m2_materials.js
 * M2 Verification: Materials, progress, notes endpoints
 */

const http = require('http');

const BASE_URL = process.env.TEST_BASE_URL || 'http://localhost:3000';
const STUDENT_EMAIL = process.env.TEST_STUDENT_EMAIL || 'student@example.com';
const STUDENT_PASSWORD = process.env.TEST_STUDENT_PASSWORD || '123456789';

function request(method, path, body = null, token = null) {
    return new Promise((resolve, reject) => {
        const url = new URL(path, BASE_URL);
        const options = {
            method,
            hostname: url.hostname,
            port: url.port || 80,
            path: url.pathname + url.search,
            headers: {
                'Content-Type': 'application/json',
                'X-LMS-Mobile': '1',
                ...(token ? { Authorization: `Bearer ${token}` } : {})
            }
        };

        const req = http.request(options, (res) => {
            let data = '';
            res.on('data', chunk => data += chunk);
            res.on('end', () => {
                try {
                    resolve({ status: res.statusCode, data: JSON.parse(data) });
                } catch {
                    resolve({ status: res.statusCode, data });
                }
            });
        });

        req.on('error', reject);
        if (body) req.write(JSON.stringify(body));
        req.end();
    });
}

async function main() {
    console.log('=== M2 Materials Verification ===\n');
    let passed = 0, failed = 0;

    const log = (step, success, detail = '') => {
        const icon = success ? '✓' : '✗';
        console.log(`${icon} ${step}${detail ? ': ' + detail : ''}`);
        success ? passed++ : failed++;
    };

    try {
        // 1. Login
        console.log('1. Login...');
        const loginRes = await request('POST', '/api/auth/login', { email: STUDENT_EMAIL, password: STUDENT_PASSWORD });
        if (loginRes.status !== 200 || !loginRes.data?.token) {
            log('Login', false, `Status=${loginRes.status}`);
            throw new Error('Login failed');
        }
        const token = loginRes.data.token;
        log('Login', true);

        // 2. Get courses
        console.log('\n2. Get courses...');
        const coursesRes = await request('GET', '/api/courses', null, token);
        if (coursesRes.status !== 200 || !coursesRes.data?.length) {
            log('Get courses', false);
            throw new Error('No courses');
        }
        const courses = coursesRes.data;
        log('Get courses', true, `count=${courses.length}`);

        // 3. Find course with materials
        console.log('\n3. Searching for course with materials...');
        let courseId = null;
        let materials = [];

        for (const course of courses) {
            const matRes = await request('GET', `/api/materials/with-progress?courseId=${course.id}`, null, token);
            if (matRes.status === 200 && matRes.data.length > 0) {
                courseId = course.id;
                materials = matRes.data;
                console.log(`  Found materials in: ${course.title} (${materials.length} items)`);
                break;
            }
        }

        if (!courseId) {
            log('Find materials', false, 'No materials found in any enrolled course');
            throw new Error('No materials to test');
        }
        log('Materials found', true, `courseId=${courseId}`);

        if (materials.length > 0) {
            const materialId = materials[0].id;

            // 4. GET /materials/:id
            console.log('\n4. GET /materials/:id...');
            const singleRes = await request('GET', `/api/materials/${materialId}`, null, token);
            log('Single material', singleRes.status === 200, `title=${singleRes.data?.title}`);

            // 5. PATCH /materials/:id/progress
            console.log('\n5. PATCH /materials/:id/progress...');
            const progRes = await request('PATCH', `/api/materials/${materialId}/progress`, {
                progressPct: 50,
                lastPosition: { type: 'pdf', page: 3 }
            }, token);
            log('Update progress', progRes.status === 200, `pct=${progRes.data?.progressPct}`);

            // 6. POST /materials/:id/notes
            console.log('\n6. POST /materials/:id/notes...');
            const noteRes = await request('POST', `/api/materials/${materialId}/notes`, {
                content: 'Test note from verification script',
                pageRef: { type: 'pdf', page: 3 }
            }, token);
            log('Create note', noteRes.status === 201, `id=${noteRes.data?.id}`);

            if (noteRes.data?.id) {
                // 7. GET /materials/:id/notes
                console.log('\n7. GET /materials/:id/notes...');
                const notesRes = await request('GET', `/api/materials/${materialId}/notes`, null, token);
                log('List notes', notesRes.status === 200, `count=${notesRes.data?.length}`);

                // 8. DELETE /materials/:id/notes/:noteId
                console.log('\n8. DELETE note...');
                const delRes = await request('DELETE', `/api/materials/${materialId}/notes/${noteRes.data.id}`, null, token);
                log('Delete note', delRes.status === 200);
            }
        } else {
            console.log('No materials to test - skipping material-specific tests');
        }

    } catch (err) {
        console.error('\nFatal error:', err.message);
        failed++;
    }

    console.log('\n=== RESULT ===');
    console.log(`Passed: ${passed}, Failed: ${failed}`);
    process.exit(failed > 0 ? 1 : 0);
}

main();
