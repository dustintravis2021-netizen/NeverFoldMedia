# Never Fold Media — UNREPRESENTED

Texas *pro se* tactical toolbox, public-record ledger, Bookstore, B2B Civil Distress Data Hub, Newsroom/Press Wire, and targeted Docket-Diff Watcher suite built for Vercel (`neverfold.digital`).

- **Locked Navigation:** `Command | Tools | Store | Records | Intel` + slide-over `Comms`
- **Aesthetic:** Tactical Command HUD (`#090B0D` matte gunmetal, `#12161B` armor slate, `#ECE8DF` bone-white, `#E09F3E` tactical amber, `#C1121F` crimson, `#4B6B4F` olive, `0px` square edges, WCAG AA >= 4.5:1 dark & light mode)
- **Compliance:** Non-UPL educational notice (Tex. Gov't Code § 81.101), non-FCRA B2B research terms, `SEX_OFFENSE_POLICY_MODE=QUARANTINE`, 1-click Correction/Expunction/Sealed Record takedown endpoint (`api/public/takedown-request.js`)

## Local Syntax Verification
```bash
npm run check
```
## Docket data (no synthetic fallback)

Records, civil lists, sentencing charts, and CSVs read `/api/public/felony-wire`.
Docket movements and ingestion health read `/api/public/docket-watch`. Missing
sources, empty storage, or upstream failures show empty/unavailable states, not
sample cases. Sentence averages use convicted rows with numeric sentence years;
date ranges filter by `filed_date` (30 or 84 days), excluding undated rows.

Server-only configuration:
- Existing Redis REST URL/token (`KV_REST_API_URL`/`KV_REST_API_TOKEN` or
  `UPSTASH_REDIS_REST_URL`/`UPSTASH_REDIS_REST_TOKEN`) and `CRON_SECRET`.
- `ECTOR_DOCKET_FEED_URL`: an authorized structured county JSON feed, not a
  public portal HTML page. Accepts an array, `{ "records": [...] }`,
  `{ "dockets": [...] }`, or a single docket for targeted watches. The weekly
  publisher accepts the array/envelope forms. Rows use `case_number`, `court`,
  `status` (or `disposition`), `charge`, `next_hearing_date`, `bond_amount`,
  `events: [{ date, code, description }]`, and an optional public `source_url`.
  Rollups also use `sentence_years` and `filed_date`. Watches append `case` to
  the feed query and refuse unrelated or ambiguous case-number matches.
- Alternatively, `COURTLISTENER_API_TOKEN` for federal RECAP watches. Bankruptcy
  uses `txwb`, district court uses `txwd`. The adapter reads actual docket
  entries, not just the search result's original filing date. CourtListener
  docket-entry API access is required; a token alone may not grant it. See
  [CourtListener PACER API documentation](https://courtlistener.com/help/api/rest/pacer/).
  All entry pages must succeed (maximum 25 pages within a 12-second timeout);
  partial/failed fetches never replace the last snapshot. RECAP reflects its
  available collection, not guaranteed real-time coverage of every PACER filing.
- Civil lists use `FORECLOSURE_PUBLIC_FEED_URL`, `EVICTION_PUBLIC_FEED_URL`,
  and/or CourtListener bankruptcy search.
- `AUTO_PUBLISH=true` allows the weekly felony publisher to save its rollup;
  otherwise it remains a dry run. No setting is enabled by this code change.

Source URLs must be public record links, never URLs carrying credentials. Enter
credentials directly in project environment variables; never commit them.
After source configuration, deployment, and adding a real watch, verify a
scheduled run's `fetched`, `failed`, `no_match`, and `ran_at` in the Intel status.
A successful HTTP response or a configured variable alone is not proof of ingestion.
The first fetch establishes a baseline; only subsequent changes enter the public
movement queue. The watcher runs every six hours (up to 25 watch targets per invocation), civil daily, felony weekly.
Watch registration saves a target; it does not guarantee coverage or send email.
Local Comms notes are browser-only and are not an agent data source.
