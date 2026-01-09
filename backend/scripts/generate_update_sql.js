const bcrypt = require('bcryptjs');
const hash = bcrypt.hashSync('password123', 10);
console.log(`UPDATE users SET password_hash = '${hash}' WHERE email = 'proctor_stu@test.com';`);
