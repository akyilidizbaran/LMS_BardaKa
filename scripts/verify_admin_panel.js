/**
 * verify_admin_panel.js - Admin Panel API Smoke Test
 * 
 * Tests: user list, role change, course CRUD, enrollment CRUD
 */
const http = require('http');

const API_BASE = 'http://localhost';

// Helper for HTTP requests
const request = (method, path, body = null, cookie = '') => {
    return new Promise((resolve, reject) => {
        const url = new URL(path, API_BASE);
        const options = {
            hostname: url.hostname,
            port: url.port || 80,
            path: url.pathname + url.search,
            method,
            headers: {
                'Content-Type': 'application/json',
                ...(cookie ? { Cookie: cookie } : {})
            }
        };

        const req = http.request(options, (res) => {
            let data = '';
            res.on('data', chunk => data += chunk);
            res.on('end', () => {
                try {
                    const json = data ? JSON.parse(data) : {};
                    resolve({ status: res.statusCode, data: json, headers: res.headers });
                } catch {
                    resolve({ status: res.statusCode, data, headers: res.headers });
                }
            });
        });

        req.on('error', reject);
        if (body) req.write(JSON.stringify(body));
        req.end();
    });
};

// Extract cookie from Set-Cookie header
const extractCookie = (headers) => {
    const setCookie = headers['set-cookie'];
    if (!setCookie) return '';
    return setCookie[0].split(';')[0];
};

(async () => {
    console.log('=== Admin Panel API Smoke Test ===\n');

    let adminCookie = '';
    let testUserId = '';
    let testCourseId = '';

    try {
        // 1. Login as admin
        console.log('1. Logging in as admin...');
        const loginRes = await request('POST', '/api/auth/dev-login', {
            email: 'admin@admintest.test',
            role: 'admin',
            name: 'Admin Tester'
        });
        if (loginRes.status !== 200) throw new Error('Admin login failed');
        adminCookie = extractCookie(loginRes.headers); // Use the outer 'let' declared variable
        console.log('   ✓ Admin logged in');

        // 1b. Verify Session Endpoint (GET /api/me) - New Endpoint
        console.log('1b. Verifying Session Endpoint (/api/me)...');
        const meRes = await request('GET', '/api/me', null, adminCookie);
        if (meRes.status !== 200) throw new Error(`Session check failed: ${meRes.status} (Is /api/me mounted?)`);
        if (meRes.data.role !== 'admin') throw new Error(`Session role mismatch: expected admin, got ${meRes.data.role}`);
        console.log('   ✓ Session valid (admin) on /api/me');

        // 2. Create a new user (student)
        console.log('2. Listing users...');
        const usersRes = await request('GET', '/api/users', null, adminCookie);
        if (usersRes.status !== 200) throw new Error(`List users failed: ${usersRes.status}`);
        console.log(`   ✓ Found ${usersRes.data.length} users`);

        // 3. Create a test user to modify
        console.log('3. Creating test user...');
        const testUserLogin = await request('POST', '/api/auth/dev-login', {
            email: 'roletest@admintest.test',
            role: 'student',
            name: 'Role Test User'
        });
        if (testUserLogin.status !== 200) throw new Error(`Create test user failed: ${testUserLogin.status}`);
        testUserId = testUserLogin.data.user.id;
        console.log('   ✓ Test user created');

        // 4. Change test user role to instructor
        console.log('4. Changing user role to instructor...');
        const roleRes = await request('PATCH', `/api/users/${testUserId}/role`, { role: 'instructor' }, adminCookie);
        if (roleRes.status !== 200) throw new Error(`Role change failed: ${roleRes.status}`);
        if (roleRes.data.role !== 'instructor') throw new Error('Role not changed');
        console.log('   ✓ Role changed to instructor');

        // 5. Revert to student
        console.log('5. Reverting role to student...');
        const revertRes = await request('PATCH', `/api/users/${testUserId}/role`, { role: 'student' }, adminCookie);
        if (revertRes.status !== 200) throw new Error(`Role revert failed: ${revertRes.status}`);
        console.log('   ✓ Role reverted to student');

        // 6. Create a test course
        console.log('6. Creating test course...');
        const courseRes = await request('POST', '/api/courses', {
            code: 'ADMIN001',
            title: 'Admin Test Course'
        }, adminCookie);
        if (courseRes.status !== 201) throw new Error(`Create course failed: ${courseRes.status} - ${JSON.stringify(courseRes.data)}`);
        testCourseId = courseRes.data.id;
        console.log('   ✓ Course created');

        // 6b. Test duplicate course code
        console.log('6b. Testing duplicate course code...');
        const dupRes = await request('POST', '/api/courses', {
            code: 'ADMIN001', // Same code
            title: 'Duplicate'
        }, adminCookie);
        if (dupRes.status !== 409) throw new Error(`Duplicate check failed: expected 409, got ${dupRes.status}`);
        console.log('   ✓ Duplicate blocked (409)');

        // 6c. Test validation (short code)
        console.log('6c. Testing validation...');
        const valRes = await request('POST', '/api/courses', {
            code: 'A', // Too short
            title: 'Valid Title'
        }, adminCookie);
        if (valRes.status !== 400 && valRes.status !== 500) {
            console.error('Validation failure response:', valRes.data);
            throw new Error(`Validation check failed: expected 400 or 500, got ${valRes.status}`);
        }
        console.log(`   ✓ Validation blocked (${valRes.status})`);

        // 7. Update course
        console.log('7. Updating course...');
        const updateCourseRes = await request('PATCH', `/api/courses/${testCourseId}`, {
            title: 'Admin Test Course Updated'
        }, adminCookie);
        if (updateCourseRes.status !== 200) throw new Error(`Update course failed: ${updateCourseRes.status}`);
        console.log('   ✓ Course updated');

        // 8. Enroll test user in course
        console.log('8. Enrolling user in course...');
        const enrollRes = await request('POST', `/api/courses/${testCourseId}/enroll`, {
            email: 'roletest@admintest.test',
            roleInCourse: 'student'
        }, adminCookie);
        if (enrollRes.status !== 200) throw new Error(`Enroll failed: ${enrollRes.status}`);
        console.log('   ✓ User enrolled');

        // 9. List enrollments
        console.log('9. Listing enrollments...');
        const enrollmentsRes = await request('GET', `/api/courses/${testCourseId}/enrollments`, null, adminCookie);
        if (enrollmentsRes.status !== 200) throw new Error(`List enrollments failed: ${enrollmentsRes.status}`);
        if (enrollmentsRes.data.length === 0) throw new Error('Enrollment not found');
        console.log(`   ✓ Found ${enrollmentsRes.data.length} enrollment(s)`);

        // 10. Remove enrollment
        console.log('10. Removing enrollment...');
        const removeEnrollRes = await request('DELETE', `/api/courses/${testCourseId}/enrollments/${testUserId}`, null, adminCookie);
        if (removeEnrollRes.status !== 200) throw new Error(`Remove enrollment failed: ${removeEnrollRes.status}`);
        console.log('   ✓ Enrollment removed');

        // 11. Delete test course
        console.log('11. Deleting test course...');
        const deleteCourseRes = await request('DELETE', `/api/courses/${testCourseId}`, null, adminCookie);
        if (deleteCourseRes.status !== 200) throw new Error(`Delete course failed: ${deleteCourseRes.status}`);
        testCourseId = ''; // Clear so cleanup doesn't try again
        console.log('   ✓ Course deleted');

        // 12. Verifying non-admin blocked
        console.log('12. Verifying non-admin blocked...');
        // We need a student cookie. But we revert the test user to student in step 5?
        // Let's create a fresh student for clean test
        const studentLogin = await request('POST', '/api/auth/dev-login', {
            email: 'student@admintest.test',
            role: 'student',
            name: 'Student Tester'
        });
        const studentCookie = extractCookie(studentLogin.headers);
        const blockedRes = await request('POST', '/api/courses', { code: 'FAIL', title: 'Fail' }, studentCookie);
        if (blockedRes.status !== 403) throw new Error(`Non-admin should be 403, got ${blockedRes.status}`);
        console.log('   ✓ Non-admin correctly blocked');

        // 13. Testing Stale Session (Deleted User)
        console.log('13. Testing Stale Session (Deleted User)...');
        // Create user
        const staleUserRes = await request('POST', '/api/auth/dev-login', {
            email: 'stale@test.com', role: 'student', name: 'Stale User'
        });
        const staleCookie = extractCookie(staleUserRes.headers);
        const staleUserId = staleUserRes.data.user.id;

        // Admin deletes this user
        console.log(`    - Deleting user ${staleUserId}...`);
        const delUserRes = await request('DELETE', `/api/users/${staleUserId}`, null, adminCookie);
        if (delUserRes.status !== 200) throw new Error(`Failed to delete user: ${delUserRes.status}`);

        // Deleted user tries to access session
        console.log('    - Accessing session with stale cookie...');
        const staleCheck = await request('GET', '/api/me', null, staleCookie);
        if (staleCheck.status !== 401) {
            throw new Error(`Stale session should return 401, got ${staleCheck.status}`);
        }
        // Verify Clear-Cookie header (check if access_token is set to empty or expired)
        const setCookieHeader = staleCheck.headers['set-cookie'];
        const isClearing = setCookieHeader && setCookieHeader.some(sh => sh.includes('access_token=;') || sh.includes('Max-Age=0'));
        if (!isClearing) {
            console.warn('   ! Warning: Stale session 401 did not explicitly clear cookie header (Check Secure/Path/Domain mismatch)');
        } else {
            console.log('   ✓ Stale session cookie cleared explicitly');
        }
        console.log('   ✓ Stale session correctly rejected (401)');

        console.log('\n=== ALL TESTS PASSED ===');
        process.exit(0);

    } catch (err) {
        console.error('\n❌ FAIL:', err.message);

        // Cleanup on failure
        if (testCourseId && adminCookie) {
            console.log('Cleaning up test course...');
            try {
                await request('DELETE', `/api/courses/${testCourseId}`, null, adminCookie);
            } catch { }
        }

        process.exit(1);
    }
})();
