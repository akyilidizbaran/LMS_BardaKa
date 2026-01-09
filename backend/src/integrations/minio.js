const { S3Client, GetObjectCommand, PutObjectCommand } = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');

// Config from minio.env
const MINIO_ENDPOINT = process.env.MINIO_ENDPOINT || 'http://minio:9000'; // Internal (Docker network)
const MINIO_PUBLIC_ENDPOINT = process.env.MINIO_PUBLIC_ENDPOINT || 'http://localhost:9000'; // External (Browser)
const MINIO_REGION = process.env.MINIO_REGION || 'us-east-1';
const MINIO_ACCESS_KEY = process.env.MINIO_ROOT_USER;
const MINIO_SECRET_KEY = process.env.MINIO_ROOT_PASSWORD;
const MINIO_BUCKET = process.env.MINIO_DEFAULT_BUCKETS || 'lms-files';


// Internal Client (for backend operations)
const s3Client = new S3Client({
    region: MINIO_REGION,
    endpoint: MINIO_ENDPOINT,
    credentials: { accessKeyId: MINIO_ACCESS_KEY, secretAccessKey: MINIO_SECRET_KEY },
    forcePathStyle: true
});

// Public Client (for signing URLs for browser)
const s3PublicClient = new S3Client({
    region: MINIO_REGION,
    endpoint: MINIO_PUBLIC_ENDPOINT,
    credentials: { accessKeyId: MINIO_ACCESS_KEY, secretAccessKey: MINIO_SECRET_KEY },
    forcePathStyle: true
});

const getPresignedUploadUrl = async (objectKey, contentType, expiresIn = 3600) => {
    const command = new PutObjectCommand({
        Bucket: MINIO_BUCKET,
        Key: objectKey,
        ContentType: contentType
    });
    return await getSignedUrl(s3PublicClient, command, { expiresIn }); // Sign with PUBLIC endpoint
};

const getPresignedDownloadUrl = async (objectKey, expiresIn = 3600) => {
    const command = new GetObjectCommand({
        Bucket: MINIO_BUCKET,
        Key: objectKey
    });
    return await getSignedUrl(s3PublicClient, command, { expiresIn }); // Sign with PUBLIC endpoint
};

const ensureBucketCors = async () => {
    try {
        const corsParams = {
            Bucket: MINIO_BUCKET,
            CORSConfiguration: {
                CORSRules: [
                    {
                        AllowedHeaders: ["*"],
                        AllowedMethods: ["GET", "PUT", "HEAD", "POST"],
                        AllowedOrigins: ["*"], // For dev; ideally specific frontend origin
                        ExposeHeaders: ["ETag"]
                    }
                ]
            }
        };
        const { PutBucketCorsCommand } = require('@aws-sdk/client-s3');
        await s3Client.send(new PutBucketCorsCommand(corsParams));
        console.log(`CORS configured for bucket: ${MINIO_BUCKET}`);
    } catch (err) {
        console.error('Failed to set CORS:', err.message);
    }
};

module.exports = {
    s3Client,
    getPresignedUploadUrl,
    getPresignedDownloadUrl,
    ensureBucketCors,
    bucketName: MINIO_BUCKET
};
