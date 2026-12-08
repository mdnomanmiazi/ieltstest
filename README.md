# ieltsai.net

Free IELTS Reading / Listening / Writing library (1,200+ tests, exam timer + Focus Mode) and a paid
real-time **AI Speaking Examiner** (৳499 / 30 days via SSLCOMMERZ).

**Stack:** Node 20 + Express (ES modules) · PostgreSQL · Tailwind (CDN) + vanilla JS · Whisper STT · Gemini 2.5 Flash · Kokoro TTS.

```
server.js          Express app: auth, single-device lock, speaking pipeline, SSLCOMMERZ
db/init.js         pg pool + automatic table creation on startup
data/tests.json    1,211 tests parsed from your Engnovate links
public/            index, exam, speaking, dashboard (+ js/ and css/)
scripts/build_tests.py   regenerates data/tests.json from the links spreadsheet
```

## 1. Push to GitHub
```bash
cd ieltsai
git init && git add . && git commit -m "ieltsai.net initial"
git branch -M main
git remote add origin git@github.com:<you>/ieltsai-net.git
git push -u origin main
```
`.env` is git-ignored — never commit real secrets.

## 2. Deploy on Coolify
1. **PostgreSQL:** Project → *+ New* → *Database* → PostgreSQL. Start it and copy its **internal** connection URL (`postgres://user:pass@<host>:5432/<db>`).
2. **Application:** *+ New* → *Public/Private Repository* → pick the repo → Build Pack **Dockerfile**. Set **Ports Exposes = 3000**.
3. **Domain:** set `https://ieltsai.net` (Coolify provisions HTTPS). Enable *Connect to Predefined Network* if the voice containers live on it.
4. **Environment variables** (Configuration → Environment Variables) — copy from `.env.example`:

| Variable | Notes |
|---|---|
| `NODE_ENV` | `production` |
| `APP_URL` | `https://ieltsai.net` (payment callbacks are built from this) |
| `JWT_SECRET` | `openssl rand -hex 32` — **required** |
| `DATABASE_URL` | internal Postgres URL from step 1 (`PGSSL=true` only if it needs SSL) |
| `STT_URL` / `TTS_URL` | internal URLs, default `http://whisper-stt:8000` / `http://kokoro-tts:8880` |
| `STT_URL_FALLBACK` / `TTS_URL_FALLBACK` | `https://stt.station.com.bd` / `https://tts.station.com.bd` |
| `STT_MODEL` | `Systran/faster-whisper-small.en` |
| `GEMINI_API_KEY`, `GEMINI_MODEL` | key from Google AI Studio; model `gemini-2.5-flash` |
| `SSL_STORE_ID`, `SSL_STORE_PASSWORD`, `SSL_SANDBOX` | `true` for sandbox, `false` for live |
| `PLAN_PRICE`, `PLAN_DAYS`, `DEMO_ENABLED` | `499`, `30`, `true` |

5. **Deploy.** Tables are created automatically on boot (`[db] schema ready` in the logs). Health check: `GET /health`.

**Internal hostnames:** `whisper-stt` / `kokoro-tts` only resolve if those containers share a Docker network with the app and have that exact network alias. In Coolify, use the hostname shown on each service's page (it may carry a random suffix) as `STT_URL` / `TTS_URL`. If the internal call fails, the server automatically retries the public HTTPS fallback.

## 3. SSLCOMMERZ setup
- Sandbox: create a sandbox store, put its ID/password in the env vars, keep `SSL_SANDBOX=true`.
- IPN: in the merchant panel set the IPN URL to `https://ieltsai.net/api/payment/ipn`.
- The success/fail/cancel URLs are sent per request (`/api/payment/success|fail|cancel`) and redirect to `/dashboard?payment=…`.
- A plan is activated **only** after the server verifies the transaction with the Order Validation API (`status` VALID/VALIDATED, `amount ≥ 499`, BDT, known `tran_id`). Duplicate IPNs never double-credit.
- Renewing adds 30 days on top of any remaining time: `GREATEST(COALESCE(expiry, NOW()), NOW()) + 30 days`.
- Go live: switch to live credentials and `SSL_SANDBOX=false`.

## 4. How the speaking test works
`POST /api/speaking-turn`: subscription + session-lock check → Whisper STT → Gemini examiner (server controls the part/question schedule: 4× Part 1, cue card, 1 rounding-off, 4× Part 3, closing; replies capped at 35 words) → Kokoro TTS (MP3, base64) → `{ studentText, examinerText, audioBase64, part, history, cueCard, finished }`.
If TTS is down the browser's built-in British voice is used instead.
`POST /api/speaking-score` returns the band scorecard and stores it in `speaking_results`.

**Single-device lock:** each login gets its own session token (inside the JWT). Starting a test binds it to `users.active_session_token`; another device gets a 409 with a clear message. The lock refreshes on every turn/heartbeat (45 s), is released on finish/quit/logout/tab close, and expires after 3 minutes without activity.

**Free demo:** non-subscribers get one answer (≤60 s), once per account. Noise-only clips don't burn it.

## 5. Updating the test catalog
```bash
python3 scripts/build_tests.py path/to/links.xlsx data/tests.json   # needs: pip install openpyxl
```
One URL per row, one sheet per skill. Slugs like `cambridge-ielts-13-academic-listening-test-2-questions-21-25` are parsed into skill / module / book / test / task / question range.

## 6. Local development
```bash
cp .env.example .env   # fill in values; use a local Postgres
npm install
node --env-file=.env server.js
```

## Notes & caveats
- **Engnovate embedding:** the exam page loads Engnovate in an `<iframe>`. If Engnovate sends `X-Frame-Options`/CSP `frame-ancestors`, the browser will refuse to show it; the page always offers an **Open on Engnovate ↗** button. Please confirm with Engnovate that embedding and linking is acceptable, and keep the attribution banner/footer.
- **F11 triple-press** is captured on the exam page. Key presses inside the cross-origin iframe don't reach the page, so click outside the test (or use the Focus Mode button) first.
- **Pronunciation** in the scorecard is inferred from the transcript only; the UI says so.
- Band scores are practice estimates, not official IELTS results.
- No `package-lock.json` is included (generated offline). Run `npm install` once and commit the lock file, then switch the Dockerfile to `npm ci`.
- Browsers: Chrome/Edge/Firefox use `audio/webm`; Safari records `audio/mp4` (also accepted).

## 7. Login, Chrome extension gate, notes & completion
- **Login required:** the library blocks launching a test for logged-out users (login/signup modal) and `/exam` shows a blocking login screen. The test's source URL is only returned by `GET /api/tests/:id` (authenticated); the public `GET /api/tests` catalog omits it.
- **Extension required:** `extension/` is the Chrome extension (`manifest.json`, `content.js`, `background.js`). On ieltsai.net its content script sets `<html data-ieltsai-extension>` and answers a `postMessage` ping; the site (`public/js/gates.js`) pings live before opening any test and shows "Chrome Extension Required to Start Test" otherwise. `background.js` injects the script into already-open ieltsai.net tabs on install, so **Check Again** works without a reload.
- **Domains:** the extension is scoped to `ieltsai.net`, `www.ieltsai.net` and `http://localhost/*`. If your domain changes, edit `matches`/`host_permissions` in `extension/manifest.json` and the `SITE_HOSTS` list in `extension/content.js`.
- **Rebuilding the download:** after editing `extension/`, regenerate `public/downloads/ieltsai-extension.zip` (the zip must contain a top-level `ieltsai-extension/` folder with the three files).
- **Progress API (table `user_test_progress`):** `GET /api/user/progress`, `POST /api/user/progress/complete {testId, completed}`, `GET /api/user/progress/note/:testId`, `POST /api/user/progress/note {testId, note}` (max 4,000 characters; an empty note deletes it).
- The extension gate is a *soft* gate (client-side): a technical user can fake the handshake. Login is enforced server-side.
