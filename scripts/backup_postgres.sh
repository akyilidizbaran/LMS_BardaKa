#!/bin/bash
mkdir -p backups
TIMESTAMP=$(date +%Y%m%d_%H%M%S)
FILE="backups/pg_lms_$TIMESTAMP.sql"

echo "Backing up Postgres to $FILE..."
docker compose -f docker-compose.prod.yml exec -T postgres pg_dump -U lms lms > $FILE

if [ $? -eq 0 ]; then
    echo "Backup successful: $FILE"
else
    echo "Backup failed!"
    rm $FILE
fi
