/**
 * routine-tracker — Cloudflare Worker
 *
 *   POST /track        receive one anonymous page visit
 *   GET  /digest-now   send the digest immediately (requires ?key=TEST_KEY)
 *   GET  /             health check
 *
 * A Cron Trigger (see wrangler.toml) posts a Discord summary every 30 minutes.
 * The Discord webhook URL lives in the Worker secret DISCORD_WEBHOOK and is
 * never exposed to the browser.
 */

const MAX_BODY_BYTES = 2048;
const FALLBACK_WINDOW_MINUTES = 30;
const FALLBACK_RETENTION_DAYS = 90;

const BOT_RE =
  /bot|crawler|spider|crawling|slurp|bingpreview|facebookexternalhit|whatsapp|telegrambot|discordbot|embedly|pinterest|slackbot|twitterbot|linkedinbot|applebot|semrush|ahrefs|mj12|dotbot|petalbot|headlesschrome|lighthouse|pingdom|uptime|statuscake|curl\/|wget\/|python-requests|go-http-client|okhttp|axios\//i;

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const origin = request.headers.get("Origin") || "";
    const cors = corsHeaders(origin, env);

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: cors });
    }

    if (url.pathname === "/track") {
      if (request.method !== "POST") {
        return json({ error: "method not allowed" }, 405, cors);
      }
      return handleTrack(request, env, cors);
    }

    if (url.pathname === "/digest-now") {
      const key = url.searchParams.get("key") || "";
      if (!env.TEST_KEY || key !== env.TEST_KEY) {
        return json({ error: "not found" }, 404, cors);
      }
      // Look back over one full window from now.
      const end = Date.now();
      const start = end - windowMs(env);
      const sent = await sendDigest(env, start, end);
      return json({ ok: true, sent }, 200, cors);
    }

    if (url.pathname === "/" || url.pathname === "") {
      return new Response("Routine tracker is running.", {
        status: 200,
        headers: { "Content-Type": "text/plain;charset=UTF-8" },
      });
    }

    return new Response("Not found", { status: 404 });
  },

  async scheduled(controller, env, ctx) {
    const end = Number(controller.scheduledTime) || Date.now();
    const start = end - windowMs(env);

    ctx.waitUntil(
      (async () => {
        try {
          await sendDigest(env, start, end);
        } catch (err) {
          console.error("digest failed", err);
        }

        try {
          const days = Number(env.RETENTION_DAYS) || FALLBACK_RETENTION_DAYS;
          const cutoff = end - days * 86400000;
          await env.DB.prepare("DELETE FROM visits WHERE ts < ?").bind(cutoff).run();
        } catch (err) {
          console.error("retention cleanup failed", err);
        }
      })()
    );
  },
};

/* ------------------------------------------------------------------ */
/* Visit collection                                                    */
/* ------------------------------------------------------------------ */

async function handleTrack(request, env, cors) {
  const origin = request.headers.get("Origin") || "";
  const allowed = allowedOrigins(env);
  if (origin && allowed.length && !allowed.includes(origin)) {
    return json({ error: "origin not allowed" }, 403, cors);
  }

  let raw = "";
  try {
    raw = await request.text();
  } catch {
    return json({ error: "unreadable body" }, 400, cors);
  }
  if (raw.length > MAX_BODY_BYTES) {
    return json({ error: "payload too large" }, 413, cors);
  }

  let data = {};
  try {
    data = JSON.parse(raw || "{}");
  } catch {
    data = {};
  }

  const ip = request.headers.get("CF-Connecting-IP") || "";
  const ua = (request.headers.get("User-Agent") || "").slice(0, 500);
  const cf = request.cf || {};
  const isBot = BOT_RE.test(ua) ? 1 : 0;

  const row = {
    ts: Date.now(),
    path: clean(data.path, 300) || "/",
    referrer: clean(data.ref, 400),
    country: clean(cf.country, 2),
    region: clean(cf.region, 80),
    city: clean(cf.city, 80),
    timezone: clean(cf.timezone || data.tz, 60),
    device: detectDevice(ua),
    os: detectOS(ua),
    browser: detectBrowser(ua),
    lang: clean(data.lang, 20),
    screen: clean(data.screen, 20),
    ip: clean(ip, 45) || null,
    ua,
    is_bot: isBot,
    colo: clean(cf.colo, 10),
    asn: Number(cf.asn) || null,
  };

  try {
    await env.DB.prepare(
      `INSERT INTO visits
        (ts, path, referrer, country, region, city, timezone,
         device, os, browser, lang, screen, ip, ua, is_bot, colo, asn)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        row.ts,
        row.path,
        row.referrer,
        row.country,
        row.region,
        row.city,
        row.timezone,
        row.device,
        row.os,
        row.browser,
        row.lang,
        row.screen,
        row.ip,
        row.ua,
        row.is_bot,
        row.colo,
        row.asn
      )
      .run();
  } catch (err) {
    console.error("insert failed", err);
    return json({ error: "storage failed" }, 500, cors);
  }

  return new Response(null, { status: 204, headers: cors });
}

/* ------------------------------------------------------------------ */
/* Digest                                                              */
/* ------------------------------------------------------------------ */

async function sendDigest(env, start, end) {
  const db = env.DB;

  const total = await db
    .prepare(
      `SELECT COUNT(*) AS visits, COUNT(DISTINCT ip) AS uniques
         FROM visits
        WHERE ts >= ? AND ts < ? AND is_bot = 0`
    )
    .bind(start, end)
    .first();

  const visits = Number(total?.visits || 0);
  const uniques = Number(total?.uniques || 0);

  if (visits === 0 && String(env.DIGEST_EMPTY).toLowerCase() !== "true") {
    console.log("digest skipped: no visits in window");
    return false;
  }

  // Strip query strings so deep links count as the same page.
  const pageExpr = `CASE WHEN instr(path, '?') > 0
      THEN substr(path, 1, instr(path, '?') - 1)
      ELSE path END`;

  const [pages, countries, cities, devices, referrers, ips] = await Promise.all([
    db
      .prepare(
        `SELECT ${pageExpr} AS page, COUNT(*) AS c
           FROM visits
          WHERE ts >= ? AND ts < ? AND is_bot = 0
          GROUP BY page ORDER BY c DESC LIMIT 5`
      )
      .bind(start, end)
      .all(),
    db
      .prepare(
        `SELECT country, COUNT(*) AS c
           FROM visits
          WHERE ts >= ? AND ts < ? AND is_bot = 0
            AND country IS NOT NULL AND country != ''
          GROUP BY country ORDER BY c DESC LIMIT 5`
      )
      .bind(start, end)
      .all(),
    db
      .prepare(
        `SELECT city, country, COUNT(*) AS c
           FROM visits
          WHERE ts >= ? AND ts < ? AND is_bot = 0
            AND city IS NOT NULL AND city != ''
          GROUP BY city, country ORDER BY c DESC LIMIT 3`
      )
      .bind(start, end)
      .all(),
    db
      .prepare(
        `SELECT device, COUNT(*) AS c
           FROM visits
          WHERE ts >= ? AND ts < ? AND is_bot = 0
          GROUP BY device ORDER BY c DESC LIMIT 3`
      )
      .bind(start, end)
      .all(),
    db
      .prepare(
        `SELECT referrer, COUNT(*) AS c
           FROM visits
          WHERE ts >= ? AND ts < ? AND is_bot = 0
            AND referrer IS NOT NULL AND referrer != ''
          GROUP BY referrer ORDER BY c DESC LIMIT 3`
      )
      .bind(start, end)
      .all(),
    db
      .prepare(
        `SELECT ip, COUNT(*) AS c
           FROM visits
          WHERE ts >= ? AND ts < ? AND is_bot = 0
            AND ip IS NOT NULL AND ip != ''
          GROUP BY ip ORDER BY c DESC LIMIT 10`
      )
      .bind(start, end)
      .all(),
  ]);

  const pagesText = (pages.results || [])
    .map((r) => `${r.page} — ${fmt(r.c)}`)
    .join("\n");
  const countriesText = (countries.results || [])
    .map((r) => `${flag(r.country)} ${countryName(r.country)} — ${fmt(r.c)}`)
    .join("\n");
  const citiesText = (cities.results || [])
    .map((r) => `${r.city}, ${countryName(r.country)} — ${fmt(r.c)}`)
    .join("\n");
  const devicesText = (devices.results || [])
    .map((r) => `${titleCase(r.device || "unknown")} — ${fmt(r.c)}`)
    .join("\n");
  const referrersText = (referrers.results || [])
    .map((r) => `${hostOf(r.referrer)} — ${fmt(r.c)}`)
    .join("\n");
  const ipsText = (ips.results || [])
    .map((r) => `${r.ip} — ${fmt(r.c)}`)
    .join("\n");

  const tz = env.DIGEST_TIMEZONE || "Asia/Dhaka";
  const windowLabel = `${Math.round(windowMs(env) / 60000)} min`;

  const fields = [
    { name: "Top pages", value: pagesText, inline: true },
    { name: "Countries", value: countriesText, inline: true },
    { name: "Devices", value: devicesText, inline: true },
    { name: "Cities", value: citiesText, inline: true },
    { name: "Referrers", value: referrersText, inline: true },
    { name: "Top IPs", value: ipsText, inline: true },
  ]
    .filter((f) => f.value)
    .map((f) => ({ ...f, value: truncate(f.value, 1024) }));

  const payload = {
    username: "Routine Analytics",
    allowed_mentions: { parse: [] },
    embeds: [
      {
        title: `Traffic · last ${windowLabel}`,
        description: `**${fmt(visits)}** visits from **${fmt(
          uniques
        )}** unique visitors`,
        color: 0x10b981,
        fields,
        footer: {
          text: `Routine analytics · ${formatTime(end, tz)} (${tz})`,
        },
        timestamp: new Date(end).toISOString(),
      },
    ],
  };

  if (!env.DISCORD_WEBHOOK) {
    console.error("DISCORD_WEBHOOK secret is missing");
    return false;
  }

  const res = await fetch(env.DISCORD_WEBHOOK, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    console.error("discord webhook failed", res.status, detail.slice(0, 300));
    return false;
  }

  console.log(
    `digest sent: ${visits} visits, ${uniques} uniques (${new Date(
      start
    ).toISOString()} → ${new Date(end).toISOString()})`
  );
  return true;
}

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

function windowMs(env) {
  const minutes = Number(env.DIGEST_WINDOW_MINUTES) || FALLBACK_WINDOW_MINUTES;
  return minutes * 60000;
}

function allowedOrigins(env) {
  return String(env.ALLOWED_ORIGINS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

function corsHeaders(origin, env) {
  const allowed = allowedOrigins(env);
  const ok = !origin || !allowed.length || allowed.includes(origin);

  const headers = new Headers({ Vary: "Origin" });
  if (ok) {
    headers.set("Access-Control-Allow-Origin", origin || "*");
    headers.set("Access-Control-Allow-Methods", "POST, OPTIONS");
    headers.set("Access-Control-Allow-Headers", "Content-Type");
    headers.set("Access-Control-Max-Age", "86400");
  }
  return headers;
}

function json(obj, status, headers) {
  const out = new Headers(headers);
  out.set("Content-Type", "application/json;charset=UTF-8");
  return new Response(JSON.stringify(obj), { status, headers: out });
}

function clean(value, max) {
  if (typeof value !== "string") return "";
  return value
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .trim()
    .slice(0, max);
}

function detectDevice(ua) {
  if (/ipad|tablet|playbook|silk|(android(?!.*mobile))/i.test(ua)) return "tablet";
  if (/mobile|iphone|ipod|android.*mobile|windows phone|blackberry|opera mini|iemobile/i.test(ua))
    return "mobile";
  return "desktop";
}

function detectOS(ua) {
  if (/windows nt 10/i.test(ua)) return "Windows";
  if (/windows/i.test(ua)) return "Windows";
  if (/android/i.test(ua)) return "Android";
  if (/iphone|ipad|ipod/i.test(ua)) return "iOS";
  if (/mac os x|macintosh/i.test(ua)) return "macOS";
  if (/cros/i.test(ua)) return "ChromeOS";
  if (/linux/i.test(ua)) return "Linux";
  return "Unknown";
}

function detectBrowser(ua) {
  if (/edg\//i.test(ua)) return "Edge";
  if (/opr\/|opera/i.test(ua)) return "Opera";
  if (/samsungbrowser/i.test(ua)) return "Samsung Internet";
  if (/fbav|fban/i.test(ua)) return "Facebook";
  if (/instagram/i.test(ua)) return "Instagram";
  if (/chrome\//i.test(ua)) return "Chrome";
  if (/firefox\//i.test(ua)) return "Firefox";
  if (/safari\//i.test(ua)) return "Safari";
  return "Unknown";
}

function fmt(n) {
  return Number(n || 0).toLocaleString("en-US");
}

function truncate(str, max) {
  return str.length > max ? `${str.slice(0, max - 1)}…` : str;
}

function titleCase(str) {
  return str.charAt(0).toUpperCase() + str.slice(1);
}

function hostOf(value) {
  try {
    return new URL(value).hostname.replace(/^www\./, "");
  } catch {
    return String(value || "").slice(0, 60);
  }
}

function countryName(code) {
  if (!code) return "Unknown";
  try {
    const names = new Intl.DisplayNames(["en"], { type: "region" });
    return names.of(code) || code;
  } catch {
    return code;
  }
}

function flag(code) {
  if (!/^[A-Z]{2}$/.test(code || "")) return "🌐";
  return String.fromCodePoint(
    ...[...code].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65)
  );
}

function formatTime(ms, tz) {
  try {
    return new Intl.DateTimeFormat("en-GB", {
      timeZone: tz,
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date(ms));
  } catch {
    return new Date(ms).toISOString();
  }
}
