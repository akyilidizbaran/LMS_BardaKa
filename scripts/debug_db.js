const { Pool } = require('pg');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../.env') });

const connectionString = process.env.DATABASE_URL || 'postgres://lms:postgres@localhost:5433/lms';
const pool = new Pool({ connectionString });

(async () => {
    try {
        const typeRes = await pool.query("SELECT data_type FROM information_schema.columns WHERE table_name = 'users' AND column_name = 'id'");
        console.log('User ID Type:', typeRes.rows[0]?.data_type);

        const pkRes = await pool.query("SELECT constraint_name FROM information_schema.table_constraints WHERE table_name = 'users' AND constraint_type = 'PRIMARY KEY'");
        console.log('User PK:', pkRes.rows[0]?.constraint_name);

        process.exit(0);
    } catch (e) {
        console.error(e);
        process.exit(1);
    }
})();
