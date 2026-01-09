# Production Deployment Guide (LMS)

## Prerequisites
- Docker & Docker Compose (v2+)
- Domain name mapped to server IP (optional, default `localhost`)
- Ports 80, 443, 3000, 4000, 9000, 9001 available (though we proxy via 80/443).

## Setup
1.  **Environment Variables**:
    -   Copy template: `cp .env.example .env`
    -   Edit `.env`: set `DOMAIN_NAME` (e.g. `lms.example.com` or `localhost`).
    -   **Important**: Credentials for MinIO and App defaults are loaded from `secrets/` directory. Ensure `secrets/minio.env`, `secrets/app.env`, etc., exist and have strong values for production.

2.  **Secrets Directory**:
    -   `secrets/minio.env`: `MINIO_ROOT_PASSWORD`
    -   `secrets/app.env`: `JWT_ACCESS_SECRET`
    -   `secrets/oauth.env`: OAuth Client IDs (Google/MS).

## Running the Stack
```bash
# Start in background
docker compose -f docker-compose.prod.yml up -d --build

# View Logs
docker compose -f docker-compose.prod.yml logs -f
```

## Architecture
-   **Caddy**: Reverse Proxy (Ports 80/443). Handles SSL.
    -   `/` -> Frontend
    -   `/api/*` -> Backend
-   **MinIO Public Endpoint**: `s3.localhost` (or `s3.example.com`)
    -   Mapped to MinIO:9000 via Caddy.
    -   Used for Presigned Upload/Download URLs by the browser.

## MinIO Public Endpoint Setup
For local production testing (`localhost`), the backend is configured to use `http://s3.localhost`.
**Important**: Ensure `s3.localhost` resolves to `127.0.0.1` on your host machine.
1.  Try `ping s3.localhost`.
2.  If it fails, add entry to `/etc/hosts` (Linux/Mac) or `C:\Windows\System32\drivers\etc\hosts` (Windows):
    ```text
    127.0.0.1 s3.localhost
    ```

## Verification
Run the verification script to check health of all services:
```bash
bash scripts/verify_prod.sh
```

## Backups
### Postgres
Backup to `backups/pg_<timestamp>.sql`:
```bash
bash scripts/backup_postgres.sh
```
Restore from file:
```bash
bash scripts/restore_postgres.sh backups/pg_2025...sql
```

### MinIO
Backup bucket to `backups/minio_mirror`:
```bash
bash scripts/backup_minio.sh
```

## Troubleshooting
-   **Cookie Issues**: If login fails, ensure you are accessing via the proxy (`http://localhost` or `https://domain`), NOT direct ports (`:4000`). The cookie is `SameSite=Lax`.
