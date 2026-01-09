# Proctoring v2 (MVP)

Proctoring v2 adds ID verification and video chunk recording for exam attempts.
It is opt-in per exam via `proctoring_required`.

## Data model

`exam_attempts.proctoring` (JSONB):

```json
{
  "idPhotoKey": "proctoring/<attemptId>/id_photo/<uuid>.jpg",
  "idPhotoUploadedAt": "2026-01-03T12:00:00.000Z",
  "idPhotoStatus": "RECEIVED",
  "videoStatus": "RECORDING",
  "videoParts": [
    {
      "key": "proctoring/<attemptId>/video_chunks/<ts>_<part>.webm",
      "startedAt": "2026-01-03T12:00:00.000Z",
      "endedAt": "2026-01-03T12:00:05.000Z",
      "sizeBytes": 123456,
      "mimeType": "video/webm",
      "partIndex": 0
    }
  ],
  "events": [
    { "type": "FOCUS_LOST", "at": "2026-01-03T12:00:01.000Z", "meta": {} }
  ],
  "summary": {
    "focusLossCount": 1,
    "visibilityHiddenCount": 0,
    "fullscreenExitCount": 0,
    "copyAttemptCount": 0,
    "pasteAttemptCount": 0
  }
}
```

## API endpoints

- `POST /api/exams/attempts/:attemptId/proctoring/id-photo/presign`
  - Body: `{ fileName, mimeType, sizeBytes }`
  - Returns: `{ uploadUrl, key }`

- `POST /api/exams/attempts/:attemptId/proctoring/video/presign`
  - Body: `{ mimeType, sizeBytes, partIndex, startedAt, endedAt }`
  - Returns: `{ uploadUrl, key }`

- `POST /api/exams/attempts/:attemptId/proctoring/event`
  - Body: `{ type, at, meta }`
  - Types: `FOCUS_LOST`, `VISIBILITY_HIDDEN`, `FULLSCREEN_EXIT`, `COPY_ATTEMPT`, `PASTE_ATTEMPT`

- `GET /api/exams/attempts/:attemptId/proctoring/report`
  - Instructor/Admin only
  - Returns proctoring metadata + presigned download URLs

## Flow (student)

1. Start exam to create an attempt.
2. If `proctoring_required`, you can upload an ID photo (recommended). The exam does not block if missing.
3. MediaRecorder starts on exam entry (if supported); chunks upload to MinIO.
4. Focus/visibility/fullscreen/copy/paste events are logged.
5. On submit, video status is marked `STOPPED`.

## SEB notes

- When using Safe Exam Browser, download a fresh `.seb` config after enabling
  proctoring so camera capture is allowed in the SEB settings.

## Privacy / security notes

- Only file keys + minimal metadata are stored.
- File content stays in MinIO; access is via presigned URLs.
- Report endpoint is restricted to instructors/admins.

## Verification

Run the script (backend must be running):

```
node scripts/verify_proctoring_v2.js --api-base http://localhost:3000/api
```
