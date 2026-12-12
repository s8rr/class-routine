# class-routine

Simple, easy-to-understand routine site for students.

## Branches and previews

| Branch | URL | Purpose |
| --- | --- | --- |
| `main` | https://routine.sabbir.cc/ | Production |
| `next` | https://routine.sabbir.cc/next/ | Development preview |
| `fallback` | https://routine.sabbir.cc/fallback/ | Backup copy |

Pushes to these branches are deployed to the same `gh-pages` branch by
`.github/workflows/deploy.yml`.

## Archived routines

Each archived session lives in its own folder under `archive/`:

```text
archive/
  sessions.json
  spring-2026/
    routine_data.json
    exam.json
    mid.json
    img_data.json
```

`archive/sessions.json` is the list shown in the session selector. To add an
old routine:

1. Create `archive/<session-folder>/`.
2. Copy that session's `routine_data.json` (and any other data files) into it.
3. Add an entry to `sessions.json`:

```json
{ "id": "spring-2026", "label": "Spring 2026", "folder": "spring-2026" }
```

The archive page is `archive/gallery.html`.

## Visitor analytics (optional)

Visit tracking is powered by a Cloudflare Worker and a tiny browser beacon. It
is **disabled by default**: `tracker.js` does nothing until `ENDPOINT` is set.

- `tracker.js` — sends one anonymous beacon per page load (path, referrer,
  screen size, language, timezone).
- `worker/` — receives the beacon, enriches it with Cloudflare country/city and
  device data, stores it in D1, and posts a summary embed to Discord every
  30 minutes.
- IP addresses are never stored; only a salted SHA-256 prefix is kept.
- `/next`, `/fallback`, localhost, automated browsers, and DNT/GPC visitors are
  skipped.

Setup, secrets, and deployment steps are in `worker/README.md`. Once deployed,
set the endpoint in `tracker.js`:

```js
var ENDPOINT = "https://track.sabbir.cc/track";
```

`routine.sabbir.cc` is currently a DNS-only CNAME to GitHub Pages, so the
Worker runs on its own hostname (`*.workers.dev` or a proxied custom domain
such as `track.sabbir.cc`). The main site does not need to be proxied.

To make a browser opt out permanently, open any page with `?notrack=1`.
