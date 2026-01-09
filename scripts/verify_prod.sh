#!/bin/bash
echo "--- LMS Production Verification ---"

# 1. Check Caddy -> Frontend
echo -n "Frontend (via Caddy): "
if curl -s -f -o /dev/null http://localhost; then
    echo "PASS"
else
    echo "FAIL (Check Caddy/Frontend)"
fi

# 2. Check Caddy -> Backend Health
echo -n "Backend Health (via Caddy): "
STATUS=$(curl -s -o /dev/null -w "%{http_code}" http://localhost/api/health)
if [ "$STATUS" == "200" ]; then
    echo "PASS"
else
    echo "FAIL (Status: $STATUS)"
fi

# 3. Check Auth (Expect 401 Guest)
echo -n "Auth Check: "
AUTH_STATUS=$(curl -s -o /dev/null -w "%{http_code}" http://localhost/api/auth/me)
if [ "$AUTH_STATUS" == "401" ]; then
    echo "PASS (Correctly returns 401)"
else
    echo "FAIL (Expected 401, got $AUTH_STATUS)"
fi

# 4. Database Check
echo -n "Postgres Connection: "
if docker compose -f docker-compose.prod.yml exec postgres pg_isready -U lms -d lms > /dev/null; then
    echo "PASS"
else
    echo "FAIL"
fi

# 5. MinIO Check
echo -n "MinIO Bucket Check: "
# Using the createsbuckets container (which has mc configured) to list buckets
if docker compose -f docker-compose.prod.yml run --entrypoint "mc ls myminio/lms-files" createbuckets > /dev/null 2>&1; then
    echo "PASS"
else
    echo "FAIL (Bucket not found or MinIO unreachable)"
fi

echo "--- Verification Complete ---"
