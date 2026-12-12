# routine-tracker

Cloudflare Worker that collects visit data and posts a summary embed to a
Discord webhook every 30 minutes.

## What it stores

| Field | Example | Notes |
| --- | --- | --- |
| `path` | `/teacher.html` | Page pathname only, no query string |
| `referrer` | `https://facebook.com/...` | `document.referrer` |
| `country` / `region` / `city` | `BD` / `Dhaka` / `Dhaka` | From Cloudflare |
| `device` / `os` / `browser` | `mobile` / `Android` / `Chrome` | Parsed from the user agent |
| `screen` | `390x844` | Screen size |
| `ip` | `103.xx.xx.xx` | Raw client IP from Cloudflare |
| `is_bot` | `0` | Common crawlers/preview bots are flagged and excluded from reports |

No cookies are used. The site sends a single POST per page load.

The digest includes a **Top IPs** field with the 10 addresses that visited most
during the window. Keep the Discord channel private — anyone who can read it can
see those IPs.

## One-command deploy

From PowerShell:

```powershell
cd D:\Project\class-routine\worker
powershell -ExecutionPolicy Bypass -File .\deploy.ps1
```

The script logs you in, creates the D1 database, creates the table, asks for your
Discord webhook, deploys the Worker, and writes the Worker URL into `../tracker.js`.
Then commit and push `tracker.js` so the live site starts sending visits.

## Manual deploy

### 1. Create the database

```powershell
cd worker
npx.cmd wrangler login
npx.cmd wrangler d1 create routine-analytics
```

Copy the returned `database_id` into `wrangler.toml`, then create the table:

```powershell
npx.cmd wrangler d1 execute routine-analytics --remote --file=schema.sql --yes
```

### 2. Add secrets

```powershell
npx.cmd wrangler secret put DISCORD_WEBHOOK   # channel > Edit Channel > Integrations > Webhooks
npx.cmd wrangler secret put TEST_KEY          # optional, enables /digest-now?key=...
```

### 3. Deploy

```powershell
npx.cmd wrangler deploy
```

This prints a URL like `https://routine-tracker.<account>.workers.dev`.

### Optional: nicer endpoint

In the Cloudflare dashboard open **Workers & Pages → routine-tracker → Settings →
Domains & Routes → Add custom domain** and use `track.sabbir.cc`. Cloudflare
proxies that hostname automatically, so you do **not** need to change the
`routine` CNAME or put the main site behind the proxy.

Then set it in `tracker.js`:

```js
var ENDPOINT = "https://track.sabbir.cc/track";
```

## 4. Test

```powershell
# send a fake visit
curl.exe -X POST "https://track.sabbir.cc/track" `
  -H "Content-Type: text/plain" `
  -d '{\"path\":\"/test\",\"ref\":\"\",\"screen\":\"390x844\",\"lang\":\"en-US\",\"tz\":\"Asia/Dhaka\"}'

# force a digest now (requires TEST_KEY)
curl.exe "https://track.sabbir.cc/digest-now?key=YOUR_TEST_KEY"
```

Watch live logs with:

```powershell
npx.cmd wrangler tail
```

## Notes

- Free plan limits: 100k Worker requests/day and the included D1 quota are far
  above this site's traffic.
- Cron triggers are also available on the free plan.
- `wrangler.toml` reads `DIGEST_WINDOW_MINUTES`; if you change it, update the
  cron expression too.
- Visits older than `RETENTION_DAYS` are deleted automatically.
- If you ever leak the webhook URL, delete it in Discord and create a new one.
- The main site (`routine.sabbir.cc`) stays DNS-only; only the tracker hostname
  needs Cloudflare proxying.
