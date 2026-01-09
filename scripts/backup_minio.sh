#!/bin/bash
mkdir -p backups/minio_mirror
echo "Backing up MinIO Bucket to backups/minio_mirror..."

# Use the createbuckets container's mc to mirror
docker compose -f docker-compose.prod.yml run --entrypoint \
 "sh -c 'mc alias set myminio http://minio:9000 \${MINIO_ROOT_USER} \${MINIO_ROOT_PASSWORD}; mc mirror --overwrite myminio/lms-files /backup'" \
 -v $(pwd)/backups/minio_mirror:/backup \
 createbuckets

echo "Backup complete."
