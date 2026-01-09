# LMS Demo Walkthrough (5 Minutes)

Bu belge, LMS'in tam özellik setini adım adım göstermektedir.

## Ön Gereksinimler
- Docker Desktop çalışıyor
- `docker-compose -f docker-compose.prod.yml up -d` ile sistem başlatılmış
- Tarayıcı: http://localhost

---

## 1. Admin: Sistem Kurulumu (1 dk)

### 1.1 Admin Login
1. http://localhost/admin adresine git
2. Dev login ile admin@example.com olarak giriş yap

### 1.2 Kurs Oluştur
1. Courses → Create New
2. Code: `DEMO101`, Title: `Demo Course`
3. Save

### 1.3 Kullanıcı Ekle
1. Users → Create (instructor@test.com, role: instructor)
2. Users → Create (student@test.com, role: student)

### 1.4 Kayıt (Enrollment)
1. Courses → DEMO101 → Enroll
2. instructor@test.com → Instructor
3. student@test.com → Student

---

## 2. Instructor: Question Bank & Exam (1.5 dk)

### 2.1 Question Bank
1. http://localhost/qbank
2. Select Course: DEMO101
3. + Category → "Matematik"
4. + Question → MCQ:
   - Prompt: "2+2=?"
   - Choices: A=3, B=4
   - Correct: B

### 2.2 Exam Oluştur
1. http://localhost/instructor
2. Select Course: DEMO101
3. + Create Exam → "Midterm"
4. ☑ SEB Required (opsiyonel)
5. ☑ Proctoring Required (opsiyonel)
6. Edit → Add from QBank → "2+2=?" ekle
7. Publish

---

## 3. Student: Sınav Deneyimi (1 dk)

### 3.1 Login & Exam
1. Dev login: student@test.com
2. http://localhost
3. DEMO101 → Exams → Midterm → Start

### 3.2 Proctoring (SEB ile)
- Otomatik heartbeat gönderilir
- Pencere focus/blur takibi
- Snapshot butonu (opsiyonel)

### 3.3 Submit
1. Doğru cevabı seç
2. Submit → Sonuç görüntülenir
3. Gradebook otomatik güncellenir

---

## 4. Instructor: Sonuçlar & Proctoring (1 dk)

### 4.1 Exam Results
1. http://localhost/instructor/results
2. Course: DEMO101, Exam: Midterm
3. Student tablosu → "View Details"
4. Per-question cevapları gör

### 4.2 Proctoring Review
1. Proctoring butonu → Session viewer
2. Events timeline: heartbeats, focus, snapshots
3. Flag suspicious activity

### 4.3 Reports
1. http://localhost/instructor/reports
2. Grade Summary: per-student averages
3. Item Analysis: correct rate per question

---

## 5. Assignment Flow (0.5 dk)

### 5.1 Instructor: Assignment Oluştur
1. http://localhost/instructor/assignments
2. (Backend'de assignment create ile)

### 5.2 Student: Submit
1. Assignment sayfası → Upload file
2. Presigned URL ile MinIO'ya yükle
3. Submit

### 5.3 Instructor: Grade
1. Submissions listesi
2. Download → Review
3. Grade: 85/100 → Save
4. Gradebook güncellenir

---

## Teknoloji Stack Özeti

| Katman | Teknoloji |
|--------|-----------|
| Frontend | Next.js 14 (App Router) |
| Backend | Express.js |
| Database | PostgreSQL |
| Storage | MinIO (S3 compatible) |
| Auth | OAuth2 (Google/Microsoft) + JWT |
| Proxy | Caddy |

---

## Verify Scripts

```bash
cd c:\final
node scripts/verify_qbank.js
node scripts/verify_exams.js
node scripts/verify_seb_required.js
node scripts/verify_proctoring.js
node scripts/verify_reports.js
node scripts/verify_assignment_submission.js
```
