#!/usr/bin/env node
/**
 * Verify Copy Course Feature
 * Tests the POST /api/courses/:courseId/copy endpoint
 */

const API_BASE = process.env.API_BASE_URL || 'http://localhost:3000';

async function main() {
    const fetch = (await import('node-fetch')).default;

    console.log('='.repeat(50));
    console.log('COPY COURSE VERIFICATION');
    console.log('='.repeat(50));

    // 1. Login as admin
    console.log('\n1. Logging in as admin...');
    const loginRes = await fetch(`${API_BASE}/api/auth/dev-login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'admin@copy-test.com', role: 'admin' })
    });

    if (!loginRes.ok) {
        console.error('Login failed:', await loginRes.text());
        process.exit(1);
    }

    const loginData = await loginRes.json();
    const token = loginData.token;
    console.log('   ✓ Login successful');

    // 2. Get courses
    console.log('\n2. Getting courses...');
    const coursesRes = await fetch(`${API_BASE}/api/courses`, {
        headers: { 'Authorization': `Bearer ${token}` }
    });

    const courses = await coursesRes.json();
    console.log(`   Found ${courses.length} courses`);

    if (courses.length === 0) {
        // Create a test course first
        console.log('   Creating test course...');
        const createRes = await fetch(`${API_BASE}/api/courses`, {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${token}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({ code: 'COPY-TEST-' + Date.now(), title: 'Test Course for Copy' })
        });

        if (!createRes.ok) {
            console.error('Failed to create test course:', await createRes.text());
            process.exit(1);
        }

        const newCourse = await createRes.json();
        courses.push(newCourse);
        console.log(`   ✓ Created: ${newCourse.title}`);
    }

    const sourceCourse = courses[0];
    console.log(`   Source course: ${sourceCourse.title} (${sourceCourse.id})`);

    // 3. Copy the course
    console.log('\n3. Copying course...');
    const copyRes = await fetch(`${API_BASE}/api/courses/${sourceCourse.id}/copy`, {
        method: 'POST',
        headers: {
            'Authorization': `Bearer ${token}`,
            'Content-Type': 'application/json'
        },
        body: JSON.stringify({ title: 'Copied Course - ' + new Date().toISOString() })
    });

    if (!copyRes.ok) {
        console.error('Copy failed:', copyRes.status, await copyRes.text());
        process.exit(1);
    }

    const copyResult = await copyRes.json();
    console.log('   ✓ Copy successful!');
    console.log(`   New Course ID: ${copyResult.courseId}`);
    console.log(`   New Title: ${copyResult.title}`);
    console.log(`   New Code: ${copyResult.code}`);
    console.log(`   Stats: Materials=${copyResult.stats.materialsCopied}, Exams=${copyResult.stats.examsCopied}, Questions=${copyResult.stats.questionsCopied}`);

    // 4. Verify new course exists
    console.log('\n4. Verifying new course...');
    const verifyRes = await fetch(`${API_BASE}/api/courses`, {
        headers: { 'Authorization': `Bearer ${token}` }
    });

    const allCourses = await verifyRes.json();
    const copied = allCourses.find(c => c.id === copyResult.courseId);

    if (copied) {
        console.log('   ✓ New course found in course list');
        console.log(`   Title: ${copied.title}`);
    } else {
        console.error('   ✗ New course NOT found!');
        process.exit(1);
    }

    console.log('\n' + '='.repeat(50));
    console.log('✅ COPY COURSE VERIFICATION PASSED');
    console.log('='.repeat(50));
}

main().catch(err => {
    console.error('Test error:', err);
    process.exit(1);
});
