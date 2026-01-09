#!/usr/bin/env node
/**
 * Verify Module Reordering Feature
 * Tests the drag-and-drop reordering functionality for course modules
 */

const API_BASE = process.env.API_BASE_URL || 'http://localhost:3000';

async function main() {
    const fetch = (await import('node-fetch')).default;

    console.log('='.repeat(60));
    console.log('MODULE REORDERING VERIFICATION');
    console.log('='.repeat(60));

    let token, courseId;
    const moduleIds = [];

    // 1. Login as instructor
    console.log('\n1. Logging in as instructor...');
    const loginRes = await fetch(`${API_BASE}/api/auth/dev-login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'instructor@module-test.com', role: 'instructor' })
    });

    if (!loginRes.ok) {
        console.error('Login failed:', await loginRes.text());
        process.exit(1);
    }

    const loginData = await loginRes.json();
    token = loginData.token;
    console.log('   ✓ Login successful');

    // 2. Get or create a course
    console.log('\n2. Setting up test course...');
    const coursesRes = await fetch(`${API_BASE}/api/courses`, {
        headers: { 'Authorization': `Bearer ${token}` }
    });
    const courses = await coursesRes.json();

    if (courses.length > 0) {
        courseId = courses[0].id;
        console.log(`   Using existing course: ${courses[0].title}`);
    } else {
        // Create a test course
        const createRes = await fetch(`${API_BASE}/api/courses`, {
            method: 'POST',
            headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ code: 'MOD-TEST-' + Date.now(), title: 'Module Test Course' })
        });
        if (createRes.ok) {
            const newCourse = await createRes.json();
            courseId = newCourse.id;
            console.log(`   ✓ Created new course: ${newCourse.title}`);
        } else {
            console.error('Failed to create course');
            process.exit(1);
        }
    }

    // 3. Create 3 test modules
    console.log('\n3. Creating test modules...');
    for (let i = 1; i <= 3; i++) {
        const moduleRes = await fetch(`${API_BASE}/api/courses/${courseId}/modules`, {
            method: 'POST',
            headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ title: `Module ${i} - ${Date.now()}` })
        });

        if (moduleRes.ok) {
            const { module } = await moduleRes.json();
            moduleIds.push(module.id);
            console.log(`   ✓ Created: ${module.title} (position: ${module.position})`);
        } else {
            console.log(`   ⚠ Module ${i} creation failed:`, await moduleRes.text());
        }
    }

    if (moduleIds.length < 3) {
        console.log('\n   Getting existing modules...');
        const existingRes = await fetch(`${API_BASE}/api/courses/${courseId}/modules`, {
            headers: { 'Authorization': `Bearer ${token}` }
        });
        const { modules } = await existingRes.json();
        modules.filter(m => m.id).forEach(m => {
            if (!moduleIds.includes(m.id)) moduleIds.push(m.id);
        });
        console.log(`   Found ${moduleIds.length} modules total`);
    }

    // 4. Get current order
    console.log('\n4. Current module order:');
    const beforeRes = await fetch(`${API_BASE}/api/courses/${courseId}/modules`, {
        headers: { 'Authorization': `Bearer ${token}` }
    });
    const { modules: beforeModules } = await beforeRes.json();
    beforeModules.filter(m => m.id).forEach((m, i) => {
        console.log(`   ${i + 1}. ${m.title} (id: ${m.id.slice(0, 8)}...)`);
    });

    // 5. Reorder - reverse the order
    console.log('\n5. Reordering modules (reversing order)...');
    const reversedIds = [...moduleIds].reverse();

    const reorderRes = await fetch(`${API_BASE}/api/courses/${courseId}/modules/reorder`, {
        method: 'PUT',
        headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderedModuleIds: reversedIds })
    });

    if (reorderRes.ok) {
        console.log('   ✓ Reorder successful');
    } else {
        console.log('   ✗ Reorder failed:', await reorderRes.text());
        process.exit(1);
    }

    // 6. Verify new order
    console.log('\n6. Verifying new order:');
    const afterRes = await fetch(`${API_BASE}/api/courses/${courseId}/modules`, {
        headers: { 'Authorization': `Bearer ${token}` }
    });
    const { modules: afterModules } = await afterRes.json();

    const afterIds = afterModules.filter(m => m.id).map(m => m.id);
    afterModules.filter(m => m.id).forEach((m, i) => {
        console.log(`   ${i + 1}. ${m.title} (id: ${m.id.slice(0, 8)}...)`);
    });

    // 7. Assert order matches
    console.log('\n7. Asserting order matches...');
    let orderMatches = true;
    for (let i = 0; i < reversedIds.length; i++) {
        if (afterIds[i] !== reversedIds[i]) {
            console.log(`   ✗ Position ${i}: expected ${reversedIds[i].slice(0, 8)}, got ${afterIds[i]?.slice(0, 8)}`);
            orderMatches = false;
        }
    }

    if (orderMatches) {
        console.log('   ✓ Order verified correctly!');
    }

    // Summary
    console.log('\n' + '='.repeat(60));
    console.log(orderMatches ? '✅ MODULE REORDERING VERIFICATION PASSED' : '❌ VERIFICATION FAILED');
    console.log('='.repeat(60));

    process.exit(orderMatches ? 0 : 1);
}

main().catch(err => {
    console.error('Verification error:', err);
    process.exit(1);
});
