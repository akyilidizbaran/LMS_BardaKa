const fs = require('fs');
const path = require('path');
const jwt = require('jsonwebtoken');
const http = require('http');

// Load Secret
const envPath = path.join(__dirname, '../secrets/app.env');
const envContent = fs.readFileSync(envPath, 'utf8');
const secretMatch = envContent.match(/JWT_ACCESS_SECRET=(.+)/);
if (!secretMatch) {
    console.error('Could not find JWT_ACCESS_SECRET');
    process.exit(1);
}
const secret = secretMatch[1].trim();

// Create Token (Admin)
const token = jwt.sign({
    id: '00000000-0000-0000-0000-000000000000',
    role: 'admin',
    email: 'admin@test.com'
}, secret, { expiresIn: '1h' });

// Make Request
const options = {
    hostname: 'localhost',
    port: 3000,
    path: '/api/materials/course/CC512',
    method: 'GET',
    headers: {
        'Cookie': `access_token=${token}`,
        'Content-Type': 'application/json'
    }
};

const req = http.request(options, (res) => {
    console.log(`STATUS: ${res.statusCode}`);
    res.setEncoding('utf8');
    res.on('data', (chunk) => {
        console.log(`BODY: ${chunk}`);
    });
});

req.on('error', (e) => {
    console.error(`problem with request: ${e.message}`);
});

req.end();
