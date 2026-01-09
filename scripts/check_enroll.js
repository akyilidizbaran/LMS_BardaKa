const axios = require('axios');
const { CookieJar } = require('tough-cookie');
const { wrapper } = require('axios-cookiejar-support');

const BASE_URL = 'http://localhost/api';

// Admin Client
const client = wrapper(axios.create({ jar: new CookieJar(), withCredentials: true, baseURL: BASE_URL }));

async function run() {
    try {
        console.log('Login Admin...');
        await client.post('/auth/dev-login', { email: 'admin@example.com', role: 'admin' });

        console.log('Listing Courses...');
        const courses = await client.get('/courses');
        // Find latest exam course
        const examCourse = courses.data.find(c => c.code.startsWith('EXAM-'));
        if (!examCourse) {
            console.log('No EXAM course found.');
            return;
        }
        console.log(`Found Course: ${examCourse.code} (${examCourse.id})`);

        console.log('Listing Enrollments...');
        const enrolls = await client.get(`/courses/${examCourse.id}/enrollments`);
        console.log(JSON.stringify(enrolls.data, null, 2));

    } catch (err) {
        console.error('Error:', err.message);
        if (err.response) console.error(err.response.data);
    }
}

run();
