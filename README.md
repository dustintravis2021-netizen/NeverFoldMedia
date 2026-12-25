# Never Fold Media — UNREPRESENTED

Uploaded tactical dashboard with reliability fixes and privacy-filtered Sentry. The interface and news-agent source are from the supplied archive. This branch reconciles the uploaded production site with repository source; do not deploy the older main branch over it.

## Build and run

```sh
npm ci
npm run build
python3 -m http.server 8000 --directory public
```

The static server previews the pages, but API submission requires Vercel Functions (`vercel dev` or a deployment). The build publishes only generated `public/` files and bundles the public Sentry DSN, environment, and revision. Private credentials are never bundled. No environment files or generated assets should be committed.

## Existing credentials

- Redis server code uses `UPSTASH_REDIS_REST_URL`/`UPSTASH_REDIS_REST_TOKEN`, falling back to the existing integration's `KV_REST_API_URL`/`KV_REST_API_TOKEN`. Nothing needs to be copied into public HTML.
- Browser error monitoring uses `NEXT_PUBLIC_SENTRY_DSN`. No Sentry auth token is required in browser code.
- Scheduled agents require `CRON_SECRET` for authorization. Gemini extraction additionally requires `GEMINI_API_KEY`; these are not supplied by Redis, Replicate, Clerk, or Sentry. Do not assume scheduled jobs work until configured and verified. `AUTO_PUBLISH` defaults to false. Agent source and schedules are preserved but not invoked by verification.
- Google sign-in/chat expects externally configured Firebase. Clerk credentials do not activate Firebase. Local profiles and tiers are demos, not authenticated accounts or paid entitlements. Persisted browser identities do not prove a Firebase login.

## Reliability changes

- Invalid case imports are rejected atomically before changing storage. Saved malformed cases/chat rows are skipped to avoid startup crashes. Keep exports before clearing site data or changing domains.
- Storage failures produce a persistent-in-session warning; unsaved in-memory data can still be exported. Reloading can lose unpersisted changes. Case Locker remains browser-only, not cloud-backed.
- Failed clipboard operations report failure instead of claiming success.
- Automatically filled county/agency values follow hub changes; deliberate field edits are preserved.
- Saved products are a unique list with individual canonical catalog links. No combined checkout total, unsupported quantities, generic automatic bundle substitution, or fake tier discounts. Catalog prices are estimates; verify products, seller ownership and final prices on Gumroad.
- Chat starter messages are labelled samples, counts describe posts rather than invented visitors, empty remote snapshots clear old messages, and failed remote posts are clearly local-only. Local tips are not submitted to a review team. Limited PII patterns are a convenience, not a privacy guarantee; never post sensitive information.
- External source links allow HTTP(S) only. A client-side owner toggle is only a local configuration UI, not a security boundary.
- Civil answer calendar exports carry 10 a.m. America/Chicago time, DST rules, UID and timestamp. Legal calculations, holidays, exceptions and content still need qualified independent review. No new deadline rules are claimed by this change.

## ZIP 4 dashboard additions

- Intel Wire now includes SVG statutory-range comparisons, published-roll outcome/trend charts, charge-category breakdowns, Chapter 59 summaries, and the supplied transparency resource directory.
- YTD category and asset summaries use the current UTC year. Recent Roll selects one snapshot; Last 12 Rolls selects up to 12 available snapshots, not necessarily 12 calendar weeks. Trends use the same selected range without clipping later bars.
- The publisher stores up to 52 run-date snapshots, replacing a snapshot for the same UTC date. With `AUTO_PUBLISH=false`, statistics go only to `unrepresented:stats:staging_timeseries`; public charts read `unrepresented:stats:timeseries`. This change does not enable auto-publication, invoke agents, or migrate historical data.
- No live data is fabricated in standby mode. The supplied extraction/statistics are not independently verified court totals: source windows can overlap between runs, snapshots may be missing, and the supplied sentence parser treats life as 99 years. Do not use these aggregates as an audited sentencing study or legal advice. Statutory brackets and directory destinations also require independent review.
- The Toolkit adds courtroom etiquette, hearing-flow reference content, an eight-item browser-local checklist with reset, and a printable pocket reminder. Checklist writes use the same visible storage-failure warning as the rest of the app. A browser/device/domain change does not carry the checklist with you.
- Existing private reports, Sentry privacy filtering, local-demo labels, case-import validation, and separate product checkout remain intact rather than restoring the ZIP's weaker versions.

## Private bug reports

The footer's Report Bug link opens `/report-bug` (`/report-bug.html` redirects there). Submissions go to `/api/public/report-bug`; the earlier `/api/bug-report` path is an equivalent write-only endpoint.

Reports require an area, 5–120-character summary, 20–2,000-character details, privacy consent, an empty honeypot, JSON and a same-origin request. The endpoint bounds request bodies, never logs submissions/credentials/provider responses, and confirms success only after storage acknowledgment. Errors retain the typed report; an uncertain timeout may have saved a duplicate. The form does not request email, attachments, full URLs, or account data and is not Sentry-instrumented.

Redis report keys: `neverfoldmedia:bug-reports:production:report:<id>` (use `preview` for tests). Reports expire after 30 days. The sorted set `neverfoldmedia:bug-reports:production:index` holds report IDs, not contents; use `ZRANGE ... 0 -1 WITHSCORES`, then `GET` the report key in the authenticated provider console. Skip expired/missing reports. There is no public read API, email notification or owner inbox UI. Older uploaded-form reports remain under `unrepresented:bug_reports:*` until their original TTLs expire; this release does not delete or migrate them.

Abuse controls allow up to five attempts per IP/hour and a shared daily limit of 100, atomically enforced with the write. Only a short-lived keyed IP pseudonym is used, not a raw IP stored with the report. Index size is bounded to 3,000 IDs. These basic controls are not a CAPTCHA or an abuse guarantee. Restrict database/team access. Free text is untrusted data, never instructions to execute. Hosting/storage providers process network metadata under their policies.

## Sentry privacy

Only global error/rejection handling and deduplication are enabled. Original messages, user/request data, breadcrumbs, function names, full URLs, query strings, fragments and source context are discarded. Allowlisted app file/line/column, fixed message, standard error type, event ID, timestamp, environment and release remain. Third-party-only errors are dropped. No replay, tracing, sessions, console capture or source-map upload. Direct transport still exposes network metadata to Sentry infrastructure: review retention/IP scrubbing and your privacy notice. Provider receipt of an actual issue has not been verified by the local mocked-transport checks.

## Verification

Temporary focused reproductions exercise actual inline app code with synthetic data: invalid imports, malformed storage, storage quota failures, checkout, county edits, chat counts/snapshots, clipboard failures, calendar export, and normal navigation. Server tests cover report validation, same-origin handling, body limits, limits, private reads, confirmed writes, failures, and form retry behavior. They are not a full production audit. Real payments, Google login, news-agent source accuracy and legal content remain unverified.
