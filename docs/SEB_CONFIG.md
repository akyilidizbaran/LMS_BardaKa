# SEB Config v2

SEB Config v2 adds exam-level policy controls for Safe Exam Browser (SEB) when downloading `/api/exams/:id/config.seb`.
Policies are stored in `exams.seb_policy` and can be set via the existing exam create/update endpoints.

## API payload

Use `sebPolicy` in `POST /api/exams` and `PATCH /api/exams/:id`:

```json
{
  "sebRequired": true,
  "sebPolicy": {
    "allowedUrls": ["https://lms.example.com/*"],
    "blockedUrls": ["https://example.com/blocked"],
    "allowClipboard": false,
    "allowDevTools": false,
    "allowPrintScreen": false,
    "allowedApplications": ["SafeExamBrowser"],
    "blockedApplications": ["chrome.exe"],
    "browserExamKey": "optional-custom-key"
  }
}
```

All fields are optional. Empty lists are allowed. Defaults are permissive:
`allowClipboard`, `allowDevTools`, and `allowPrintScreen` default to `true`.

## Mapping to SEB config

The generated `.seb` config is a plist that includes:

- `startURL` (existing behavior)
- If `proctoring_required` is enabled for the exam:
  - `enableMediaCapture`, `allowMediaCapture`
  - `enableCamera`, `allowCamera`
  - `enableVideoCapture`, `allowVideoCapture`
- `URLFilterEnable` and `URLFilterRules`
  - `allowedUrls` become rules with `action=1`
  - `blockedUrls` become rules with `action=0` and are added first
  - `regex:` prefix is treated as a raw regex; otherwise `*` is converted to `.*`
- `allowClipboard` -> `allowClipboard`
- `allowDevTools` -> `allowDeveloperTools`
- `allowPrintScreen` -> `allowPrintScreen` and `allowScreenCapture`
- `allowedApplications` -> `permittedApplications`
- `blockedApplications` -> `prohibitedApplications`

If any application rules exist, `allowSwitchToApplications` is set to `false`.

## Browser Exam Key (BEK)

The config always sets:

- `sendBrowserExamKey = true`
- `browserExamKey = <derived or custom>`

If `sebPolicy.browserExamKey` is not set, the server derives it as:

```
sha256(`${SEB_BROWSER_EXAM_KEY_SECRET || JWT_ACCESS_SECRET}:${examId}`)
```

Requests coming from SEB may include `x-safeexambrowser-browserexamkey`
or `x-safeexambrowser-browserexamkeyhash`. When these headers are present,
the backend validates them against the configured BEK. If the headers are
absent, the request is not rejected to avoid breaking non-SEB flows.

## Environment

Optional:

```
SEB_BROWSER_EXAM_KEY_SECRET=your-secret
```

If omitted, `JWT_ACCESS_SECRET` is used.
