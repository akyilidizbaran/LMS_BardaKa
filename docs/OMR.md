# OMR (Optical Mark Recognition) Module

## Overview
The OMR module processes scanned bubble sheets (answer sheets) and extracts marked answers. It supports:
- **Web uploads** (PDF or image)
- **Mobile uploads** (camera photos)

## Quick Start

### 1. Run Migrations
```bash
psql $DATABASE_URL -f infra/core/migrations/031_create_omr_templates.sql
psql $DATABASE_URL -f infra/core/migrations/032_create_omr_jobs.sql
```

### 2. Install Python Dependencies
```bash
pip install -r backend/omr/requirements.txt
```

### 3. Verify Setup
```bash
cd backend
node scripts/verify_omr_m1.js
```

---

## API Endpoints

All endpoints require JWT authentication (`Authorization: Bearer <token>`).

| Method | Endpoint | Description |
|--------|----------|-------------|
| POST | `/api/omr/upload/presign` | Get presigned upload URL |
| POST | `/api/omr/jobs` | Create processing job |
| POST | `/api/omr/jobs/:id/process` | Re-trigger processing |
| GET | `/api/omr/jobs/:id` | Get job status/results |
| POST | `/api/omr/jobs/:id/confirm` | Confirm/edit answers |
| GET | `/api/omr/jobs/:id/export` | Export as JSON |
| GET | `/api/omr/templates` | List templates |
| GET | `/api/omr/status` | Check worker status |

### Example Flow

```javascript
// 1. Get presigned URL
POST /api/omr/upload/presign
{ "filename": "sheet.png", "mime": "image/png", "source": "web", "inputType": "image" }
// Returns: { uploadUrl, objectKey, jobId }

// 2. Upload file to uploadUrl (PUT)

// 3. Create job
POST /api/omr/jobs
{ "objectKey": "omr/uploads/.../input.png", "inputType": "image" }
// Returns: { jobId, status: "uploaded" }

// 4. Poll status
GET /api/omr/jobs/:jobId
// Eventually: { status: "ready", resultJson: {...}, previewUrl: "..." }

// 5. Confirm answers
POST /api/omr/jobs/:jobId/confirm
{ "confirmed": { "answers": [...] } }

// 6. Export
GET /api/omr/jobs/:jobId/export
```

---

## Templates

Templates define the bubble sheet layout. The default template (`default_v1`) supports standard 50-question A-E sheets.

### Template Config
```json
{
  "page": { "width": 2480, "height": 3508, "dpi": 300 },
  "markers": { "type": "corner_squares", "minArea": 3000 },
  "questions": { "count": 50, "choices": ["A", "B", "C", "D", "E"] },
  "grid": { "topLeft": [200, 400], "bubbleRadius": 15, "xStep": 60, "yStep": 40 },
  "thresholds": { "fillRatio": 0.35, "confidenceMin": 0.6 }
}
```

### Adding Custom Templates
```sql
INSERT INTO omr_templates (key, name, config) VALUES (
  'custom_v1', 'My Custom Template', '{"questions":{"count":30}}'::jsonb
);
```

---

## Result Format

```json
{
  "templateKey": "default_v1",
  "answers": [
    { "q": 1, "choice": "B", "confidence": 0.87, "flags": [] },
    { "q": 2, "choice": null, "confidence": 0, "flags": ["BLANK"] }
  ],
  "warnings": ["Q2: No mark detected"],
  "summary": { "total": 50, "answered": 48, "blank": 1, "multiMarked": 1 },
  "meta": { "processingMs": 1234, "opencv": true }
}
```

### Flags
- `BLANK` - No bubble marked
- `MULTI_MARK` - Multiple bubbles marked
- `LOW_CONFIDENCE` - Detection below threshold

---

## Troubleshooting

### Python worker not available
```
pip install opencv-python numpy PyMuPDF
```

### Low detection accuracy
- **Lighting**: Ensure even lighting, no shadows
- **Blur**: Keep camera steady, use flash if needed
- **Contrast**: Use dark pencil/pen marks
- **Alignment**: Keep sheet straight in frame

### PDF not processing
```
pip install PyMuPDF
```

---

## Template ROI Tuning (v5)

The OMR worker uses template-based ROI (Region of Interest) configuration to avoid detecting question numbers as bubbles.

### Template Config Structure
```json
{
  "page": { "w": 1700, "h": 2200 },
  "answer_blocks": [
    { "name": "col1", "qStart": 1, "qEnd": 52, "roi": [x, y, w, h] },
    { "name": "col2", "qStart": 53, "qEnd": 104, "roi": [x, y, w, h] },
    { "name": "col3", "qStart": 105, "qEnd": 156, "roi": [x, y, w, h] }
  ],
  "choices": ["A", "B", "C", "D", "E"],
  "bubble": { "minW": 18, "maxW": 40, "minH": 18, "maxH": 40 },
  "thresholds": { "blankThreshold": 0.20, "multiMargin": 0.10 }
}
```

### Tuning ROI Values

1. **Run with OMR_DEBUG=1** to generate debug images:
   ```bash
   OMR_DEBUG=1 node scripts/verify_omr_debug_preview.js
   ```

2. **Open `debug/04_warped_final.png`** - this shows the warped page at template dimensions.

3. **Measure ROI coordinates** using an image editor:
   - `x`: Left edge of first bubble column (AFTER question numbers)
   - `y`: Top edge of first question row
   - `w`: Width to include all 5 choices (A-E)
   - `h`: Height to include all questions in the column

4. **Update `templates/default_v1.json`** with measured values.

5. **Re-run verification** to confirm detection.

### Important Notes
- ROI coordinates are relative to `page.w` and `page.h` (warped size).
- ROI must start AFTER the question number column to avoid digit detection.
- Keep ROI tight to the bubble grid area only.
- **Auto-align**: If ROI drifts slightly, the worker will auto-adjust (±40px horizontal, ±20px vertical).
- If auto-align fails, manually tune `roi` x-coordinate to exclude question numbers.

---

## Files

| Path | Description |
|------|-------------|
| `infra/core/migrations/031_*.sql` | Templates table |
| `infra/core/migrations/032_*.sql` | Jobs table |
| `backend/omr/worker.py` | Python OpenCV worker |
| `backend/omr/runWorker.js` | Node wrapper |
| `backend/src/routes/omr.js` | API routes |
| `backend/scripts/verify_omr_debug_preview.js` | Debug verification |

