require('dotenv').config();
const { Pool } = require('pg');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
});

if (process.env.DATABASE_URL) {
  console.log('DB Configured with URL:', process.env.DATABASE_URL.replace(/:[^:@]+@/, ':***@'));
} else {
  console.error('DB URL MISSING!');
}

pool.on('error', (err, client) => {
  console.error('Unexpected error on idle client', err);
  process.exit(-1);
});

module.exports = {
  query: (text, params) => pool.query(text, params),
  pool,
};
