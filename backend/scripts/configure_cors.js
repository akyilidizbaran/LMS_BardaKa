// Force internal endpoint to localhost if running on host manual script
process.env.MINIO_ENDPOINT = 'http://localhost:9000';
require('dotenv').config({ path: '../secrets/minio.env' });
const { ensureBucketCors } = require('../src/integrations/minio');

(async () => {
    console.log('Configuring MinIO CORS...');
    await ensureBucketCors();
    console.log('Done.');
})();
