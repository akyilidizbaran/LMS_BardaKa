#!/bin/bash
if [ -z "$1" ]; then
    echo "Usage: ./restore_postgres.sh <backup_file.sql>"
    exit 1
fi

FILE=$1
echo "WARNING: This will overwrite the 'lms' database. Continue? (y/n)"
read confirm
if [ "$confirm" != "y" ]; then
    exit 0
fi

echo "Restoring from $FILE..."
cat $FILE | docker compose -f docker-compose.prod.yml exec -T postgres psql -U lms lms

echo "Restore operation complete."
