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
