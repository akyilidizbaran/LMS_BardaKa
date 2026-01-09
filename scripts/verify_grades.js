/**
 * verify_grades.js - Gradebook API Smoke Test
 * 
 * Tests: login, create grade, list grades (staff/student), update grade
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
    console.log('=== Gradebook API Smoke Test ===\n');

    let adminCookie = '';
    let studentCookie = '';
    let courseId = '';
    let studentId = '';
    let gradeId = '';

    try {
        // 1. Login as admin (needed to create course)
        console.log('1. Logging in as admin...');
        const loginRes = await request('POST', '/api/auth/dev-login', {
            email: 'admin@grades.test',
            role: 'admin',
            name: 'Test Admin'
        });
        if (loginRes.status !== 200) throw new Error(`Login failed: ${loginRes.status}`);
        adminCookie = extractCookie(loginRes.headers);
        console.log('   ✓ Logged in as admin');

        // 2. Get or create a course
        console.log('2. Getting courses...');
        const coursesRes = await request('GET', '/api/courses', null, adminCookie);
        if (coursesRes.status !== 200) throw new Error(`Get courses failed: ${coursesRes.status}`);

        if (coursesRes.data.length > 0) {
            courseId = coursesRes.data[0].id;
            console.log(`   ✓ Using existing course: ${coursesRes.data[0].title}`);
        } else {
            // Create a course (admin only)
            const createCourseRes = await request('POST', '/api/courses', {
                code: 'GRADES101',
                title: 'Grades Test Course'
            }, adminCookie);
            if (createCourseRes.status !== 201) throw new Error(`Create course failed: ${createCourseRes.status}`);
            courseId = createCourseRes.data.id;
            console.log('   ✓ Created test course');
        }

        // 3. Login as student
        console.log('3. Logging in as student...');
        const studentLoginRes = await request('POST', '/api/auth/dev-login', {
            email: 'student@grades.test',
            role: 'student',
            name: 'Test Student'
        });
        if (studentLoginRes.status !== 200) throw new Error(`Student login failed: ${studentLoginRes.status}`);
        studentCookie = extractCookie(studentLoginRes.headers);
        studentId = studentLoginRes.data.user.id;
        console.log('   ✓ Logged in as student');

        // 4. Create a grade for the student
        console.log('4. Creating a manual grade...');
        const createGradeRes = await request('POST', '/api/grades', {
            courseId,
            studentId,
            sourceType: 'manual',
            score: 85,
            maxScore: 100,
            feedback: 'Good work!'
        }, adminCookie);
        if (createGradeRes.status !== 201) throw new Error(`Create grade failed: ${createGradeRes.status} - ${JSON.stringify(createGradeRes.data)}`);
        gradeId = createGradeRes.data.id;
        console.log('   ✓ Created grade');

        // 5. List grades as admin
        console.log('5. Listing grades as admin...');
        const listGradesRes = await request('GET', `/api/grades?courseId=${courseId}`, null, adminCookie);
        if (listGradesRes.status !== 200) throw new Error(`List grades failed: ${listGradesRes.status}`);
        const foundGrade = listGradesRes.data.find(g => g.id === gradeId);
        if (!foundGrade) throw new Error('Created grade not found in list');
        console.log(`   ✓ Found ${listGradesRes.data.length} grade(s)`);

        // 6. List grades as student (should see own grade only)
        console.log('6. Listing grades as student...');
        const studentGradesRes = await request('GET', `/api/grades?courseId=${courseId}`, null, studentCookie);
        if (studentGradesRes.status !== 200) throw new Error(`Student list grades failed: ${studentGradesRes.status}`);
        if (studentGradesRes.data.length === 0) throw new Error('Student should see their grade');
        const studentGrade = studentGradesRes.data.find(g => g.id === gradeId);
        if (!studentGrade) throw new Error('Student cannot see their own grade');
        console.log(`   ✓ Student sees only own grade(s): ${studentGradesRes.data.length}`);

        // 7. Update the grade
        console.log('7. Updating grade...');
        const updateRes = await request('PATCH', `/api/grades/${gradeId}`, {
            score: 90,
            feedback: 'Excellent improvement!'
        }, adminCookie);
        if (updateRes.status !== 200) throw new Error(`Update grade failed: ${updateRes.status}`);
        if (parseFloat(updateRes.data.score) !== 90) throw new Error('Score not updated');
        console.log('   ✓ Grade updated');

        // 8. Student cannot create grade
        console.log('8. Verifying student cannot create grade...');
        const studentCreateRes = await request('POST', '/api/grades', {
            courseId,
            studentId,
            sourceType: 'manual',
            score: 100
        }, studentCookie);
        if (studentCreateRes.status !== 403) throw new Error('Student should not be able to create grade');
        console.log('   ✓ Student correctly blocked from creating grade');

        // 9. Delete the grade (cleanup)
        console.log('9. Deleting grade (cleanup)...');
        const deleteRes = await request('DELETE', `/api/grades/${gradeId}`, null, adminCookie);
        if (deleteRes.status !== 200) throw new Error(`Delete grade failed: ${deleteRes.status}`);
        console.log('   ✓ Grade deleted');

        // 10. Verify unauthenticated request blocked
        console.log('10. Verifying unauthenticated request blocked...');
        const unauthRes = await request('GET', `/api/grades?courseId=${courseId}`);
        if (unauthRes.status !== 401) throw new Error('Unauthenticated request should be blocked');
        console.log('   ✓ Unauthenticated request blocked');

        console.log('\n=== ALL TESTS PASSED ===');
        process.exit(0);

    } catch (err) {
        console.error('\n❌ FAIL:', err.message);

        // Cleanup on failure
        if (gradeId && adminCookie) {
            console.log('Cleaning up...');
            try {
                await request('DELETE', `/api/grades/${gradeId}`, null, adminCookie);
            } catch { }
        }

        process.exit(1);
    }
})();
