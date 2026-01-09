# How to Configure SEB for Option B (Static File)

## Overview
This implementation serves a **static binary configuration file** (`lms_exam.seb`) from the backend to users. This file must be generated using the Safe Exam Browser Configuration Tool to ensure it works correctly with the SEB client.

## File Location
The server expects the file to satisfy one of the following paths (in Docker/Local):
- **Source**: `backend/assets/seb/lms_exam.seb` (Place your real config here).
- **Runtime**: `/app/assets/seb/lms_exam.seb` (Inside Docker container).

## How to Generate the File (Windows)
1. **Install SEB**: Download and install Safe Exam Browser and the SEB Configuration Tool.
2. **Open Config Tool**: Launch `SEBConfigTool.exe`.
3. **General Settings**:
   - **Start URL**: `http://localhost/exam` (Use HTTP for local demo to avoid self-signed cert errors).
   - If deploying to prod, use `https://your-domain.com/exam`.
4. **Network / Filtering**:
   - Ensure `localhost` is allowed.
   - If using Google Login, allow `accounts.google.com`, `gstatic.com`, etc.
5. **Security**:
   - **Allow Self-Signed Certificates**: Enable this if using HTTPS locally (though we enabled HTTP support to simplify this).
   - Set Kiosk Mode as desired (Disable "Create new desktop" for easier debugging if needed).
6. **Save**:
   - File > Save As.
   - Save as `lms_exam.seb`.
   - **Important**: Use "Use SEB settings file for starting an exam" (Unencrypted is fine for demo).
7. **Deploy**:
   - Copy the generated `lms_exam.seb` to `C:\final\backend\assets\seb\lms_exam.seb`.
   - **Important**: File size must be > 200 bytes (Backend validation).
   - Rebuild/Restart the backend (`docker compose up -d --build`).

## Verification
- Download the config from `http://localhost/api/exam/config`.
- Open it. SEB should launch and take you directly to the exam page.
- Login using "Dev Login" (if enabled) or Google.
