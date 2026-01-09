# Milestone 7: Manual Demo Checklist

## Goal
Verify End-to-End Secure Exam Mode flow on Windows with Safe Exam Browser.

## Setup
1. Ensure Stack is running: `docker compose -f docker-compose.prod.yml up -d`
2. Ensure Safe Exam Browser (3.x) is installed on Windows.

## Steps
1. **Open Standard Browser** (Chrome/Edge):
   - Navigate to: [https://localhost/exam](https://localhost/exam)
   - [ ] Verify you see the **red "Safe Exam Browser Required" screen**.
   - [ ] Verify there is a "Download .SEB Config" button.

2. **Download & Launch**:
   - Click "Download .SEB Config".
   - Double-click `lms_exam.seb`.
   - [ ] Verify SEB launches **without asking for a password**.
   - [ ] Verify SEB loads the LMS Exam Login page.
   - [ ] Accept self-signed cert warnings if prompted (SEB allows configuring this, but our config relies on user/system trust).

3. **Login in SEB**:
   - [ ] Verify you see a grey **"Dev Login (Demo)"** button.
   - Click it.
   - [ ] Verify page reloads and shows **"Secure Exam Mode Active"** (Green).
   - [ ] Check Candidate Email is `student@example.com`.

4. **Exit**:
   - [ ] Click the Quit/Power button in SEB utility bar (bottom right usually) to exit.

## Troubleshooting
- **Password Prompt?** Previous config format issue. Re-download new config (Plain XML).
- **White Screen?** Check `https://localhost` connectivity. SEB requires network.
