# NeverFoldMedia

**UNREPRESENTED** is a static, browser-based Texas pro se resource dashboard. It includes county resource links, deadline tools, a local Case Locker, a public-chat interface, and a Gumroad book catalog.

## Run locally

The site is served directly from `index.html`. There is no package installation, build command, or backend in this repository.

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

- **Accounts and tiers:** profile and tier controls are explicitly labelled as local demos, not authenticated accounts or paid entitlements. Demo tiers do not change product prices or unlock paid services. Displayed plan prices/features are previews only.
- **Chat:** without externally supplied Firebase configuration, chat runs locally with labelled sample messages. Status counts posts, not online visitors. Local posts are not published, including when a live write fails; an empty remote snapshot clears old messages. Real-time sync expects `__firebase_config`, an optional `__app_id`, and an optional `__initial_auth_token`. This repository does not provision Firebase or include its server-side security rules. Client-side PII scrubbing is not a privacy guarantee.
- **Checkout:** the default Gumroad handle is `neverfoldmedia`; the configuration modal only changes it in the current browser. Confirm seller ownership and product slugs before accepting purchases. The saved product list provides a separate Gumroad link for every selected SKU; there is no combined checkout, quantity selection, or promised discount. Repeated saves keep one entry per SKU. Legacy saved carts are converted to unique known catalog products, ignoring stale prices and slugs. Final checkout prices must be verified on Gumroad.
- **Legal content:** calculators, templates, court links, and legal statements require independent review against current official sources. They are not a substitute for advice from a licensed attorney.

## Verify changes

There is currently no automated test suite or build step. Before merging, serve the page and check navigation, both themes, county filtering, and Case Locker add/import/export/delete. Confirm that invalid JSON, `null`, and mixed valid/invalid arrays leave existing cases unchanged, and reload to verify the page still works. Also check saving two different products, opening the saved list, removing products, switching demo tiers without changing catalog prices, and local chat status/sample labels. For UI changes, check desktop and mobile layouts on the pull request preview.

Keep `.env` files, `.vercel/`, local tool configuration, and case backups out of commits.
