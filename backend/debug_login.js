const http = require('http');

const body = JSON.stringify({ email: 'test@example.com', role: 'student' });
const req = http.request({
    hostname: 'localhost',
    port: 3000, // Direct to backend
    path: '/api/auth/dev-login',
    method: 'POST',
    headers: {
        'Content-Type': 'application/json',
        'Content-Length': body.length
    }
}, (res) => {
    let data = '';
    res.on('data', c => data += c);
    res.on('end', () => {
        console.log('Status:', res.statusCode);
        console.log('Body:', data);
    });
});
req.on('error', console.error);
req.write(body);
req.end();
