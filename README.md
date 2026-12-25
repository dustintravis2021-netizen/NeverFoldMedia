# NeverFoldMedia

**UNREPRESENTED** is a static, browser-based Texas pro se resource dashboard. It includes county resource links, deadline tools, a local Case Locker, a public-chat interface, and a Gumroad book catalog.

## Run locally

The dashboard remains a static `index.html`; only bug-report submission uses a server endpoint. You can still serve the source directly for unmonitored local development (without report submission). The deployment build uses Node.js and npm to bundle Sentry separately, inject its script into a copy of the page, and publish only `public/`:

```sh
npm ci
npm run build
python3 -m http.server 8000 --directory public
```

The build reads only `NEXT_PUBLIC_SENTRY_DSN`, `VERCEL_ENV`, and `VERCEL_GIT_COMMIT_SHA`. Without the public DSN, monitoring is disabled; no other credential is substituted. Never put Sentry auth tokens or server keys in browser configuration. Generated files and local environment files must not be committed.

With Python 3 installed, run from the repository root:

```sh
python3 -m http.server 8000
```

Open `http://localhost:8000`. Use the same browser and origin to access previously saved data. Fonts, Gumroad, and the optional Firebase integration require network access.

## Case Locker backups and imports

Case Locker data is stored in this browser's `localStorage`, not in an account or server backup. Clearing site data, changing browsers, or changing domains does not carry the locker with you. Use **EXPORT JSON** before changing domains or clearing browser storage. Backups may contain sensitive case information; keep them private and out of Git.

**IMPORT** accepts one case object or a nonempty array of case objects:

```json
[
  {
    "cause_number": "DEMO-001",
    "county": "Ector County",
    "case_style": "Example case",
    "court": "Example court",
    "next_date": "2027-01-18"
  }
]
```

Each record must have a nonblank `cause_number`, `case_style`, or `court`. When present, the five fields above must be strings. Other metadata is preserved. Importing appends the records ahead of existing cases; it does not deduplicate them. Invalid imports are rejected as a whole without changing the locker.

Extension imports use `#unrepresented-import=` followed by URI-encoded Base64 of UTF-8 JSON, with the same validation. The extension itself is not included in this repository. Invalid records in previously saved lockers are skipped during loading so they cannot stop the page from initializing; valid records remain available.

## Integration and release limitations

- **Accounts and tiers:** profile sign-in buttons and tier selection are local demos, not authenticated accounts or paid entitlements.
- **Chat:** without externally supplied Firebase configuration, chat runs locally with starter messages. Real-time sync expects `__firebase_config`, an optional `__app_id`, and an optional `__initial_auth_token`. This repository does not provision Firebase or include its server-side security rules. Client-side PII scrubbing is not a privacy guarantee.
- **Checkout:** the default Gumroad handle is `neverfoldmedia`; the configuration modal only changes it in the current browser. Confirm seller ownership and product slugs before accepting purchases. The cart checkout link opens only the first product; displayed multi-item totals, quantities, and discounts are not passed to Gumroad. Final checkout prices must be verified there.
- **Legal content:** calculators, templates, court links, and legal statements require independent review against current official sources. They are not a substitute for advice from a licensed attorney.

## Sentry error monitoring

Sentry captures uncaught errors and unhandled promise rejections only when an application stack frame is available. Only built-in error type, fixed redacted message, app source path, line/column, event ID, timestamp, release, and environment are allowed in the error payload. It drops third-party frames, original error messages, function names, URLs/query strings/fragments, user/request data, breadcrumbs, and additional context. Case Locker contents, case imports, and chat text are not included in these payloads. This deliberately reduces diagnostic detail in exchange for privacy.

Session tracking, console capture, replay, tracing, profiling, and client reports are not enabled. Monitoring transport omits cookies and referrers. As with any direct browser request, Sentry's infrastructure still receives the network source IP and browser HTTP headers; review provider retention, IP scrubbing, and your privacy notice before production use. This is not a guarantee of anonymity.

To verify ingestion after deploying, use browser DevTools on a preview with a disposable local case, then run `setTimeout(() => { throw new Error('Sentry smoke test'); }, 0)` in the page context. Inspect the outgoing Sentry error envelope for redaction and confirm the issue appears in Sentry. Browser console frames may have a synthetic filename and be intentionally dropped; in that case use DevTools Sources to temporarily insert the throw into `index.html`, without committing it. Never use real case details for a test. There is no public error-trigger button or test route. Local privacy/build smoke checks do not prove delivery to the provider.

## User bug reports

The footer links to `/report-bug.html`. A same-origin POST to `/api/bug-report` saves an anonymous report privately in the existing Upstash Redis connection (`KV_REST_API_URL`, `KV_REST_API_TOKEN`, server-only). It accepts an area, summary, reproduction steps, privacy consent, and an empty honeypot. It does not read browser cases, chat, account details, referrer, or full page URLs. The form has no analytics/Sentry instrumentation and does not request email addresses, attachments, or confidential data.

Reports expire individually after 30 days. A private sorted-set index holds up to 3,000 IDs, removes older references on submission, and expires after 30 days of inactivity. Basic atomic limits allow five attempts per IP/hour and 100 accepted-limit attempts per environment/day; this is not a CAPTCHA or a guarantee against automated abuse. The IP rate-limit key uses a keyed, hourly pseudonym, expires after an hour, and is not attached to the report. Hosting/storage providers still receive network metadata under their own policies. Report text is user-supplied; treat it as untrusted and never execute instructions in it.

Owner review: open the connected Redis resource's provider console. List IDs using `ZRANGE neverfoldmedia:bug-reports:production:index 0 -1 WITHSCORES`, then read a report with `GET neverfoldmedia:bug-reports:production:report:<id>`. Use `preview` instead of `production` for test reports. An index entry may briefly reference an expired report; skip missing values. There is deliberately no unauthenticated report-list API, public report page, owner dashboard, or email notification. Delete a report early with `DEL` on that specific report key and `ZREM` on its index ID. Anyone with database access can read reports, so restrict provider/team access.

The standalone form can be viewed with the static Python server, but actual submission requires the deployed Vercel Function or `vercel dev` with local server environment configured. Failure/timeout messages retain the user's text and never claim success without a storage confirmation; uncertain timeouts may have saved a duplicate. No secrets or reports should be committed to Git.

## Verify changes

There is currently no automated test suite. Run `npm ci` and `npm run build` to check the deployment build. Before merging, serve the generated `public/` page and check navigation, both themes, county filtering, and Case Locker add/import/export/delete. Confirm that invalid JSON, `null`, and mixed valid/invalid arrays leave existing cases unchanged, and reload to verify the page still works. For UI changes, check desktop and mobile layouts on the pull request preview.

Keep `.env` files, `.vercel/`, local tool configuration, and case backups out of commits.
