/**
 * Routine analytics + journey tracker.
 *
 * Sends a pageview to the Cloudflare Worker on load, stores the returned
 * session id in localStorage (the Worker is on a different origin, so cookies
 * cannot be shared), and sends clicks, selects, submits and SPA navigations
 * as events tied to that session.
 *
 * Leave ENDPOINT empty to disable tracking.
 *
 * Opt-out links (only people you share them with can use them):
 *   https://routine.sabbir.cc/?optout=KEY
 *   https://routine.sabbir.cc/?optin=KEY
 */
(function () {
  "use strict";

  var ENDPOINT = "https://tracker.unknownport.com/track";

  if (!ENDPOINT) return;
  if (location.protocol !== "http:" && location.protocol !== "https:") return;

  // Do not record embedded copies of the site (for example the private
  // session replay viewport, which runs the page in a sandboxed iframe).
  try {
    if (window.self !== window.top || window.origin === "null") return;
  } catch (e) {
    return;
  }

  var base = ENDPOINT.replace(/\/track\/?$/, "");
  var EVENT_ENDPOINT = base + "/event";
  var SID_KEY = "routine-sid";
  var DEVICE_KEY = "routine-did";

  var params;
  try {
    params = new URLSearchParams(location.search);
  } catch (e) {
    params = null;
  }

  function postKey(path, key) {
    try {
      return fetch(base + path, {
        method: "POST",
        mode: "cors",
        credentials: "omit",
        keepalive: true,
        headers: { "Content-Type": "text/plain;charset=UTF-8" },
        body: JSON.stringify({ key: key }),
      })
        .then(function (res) {
          return res.ok;
        })
        .catch(function () {
          return false;
        });
    } catch (e) {
      return Promise.resolve(false);
    }
  }

  function cleanUrl() {
    try {
      history.replaceState(null, "", location.pathname + location.hash);
    } catch (e) {}
  }

  function showToast(message) {
    function render() {
      var el = document.createElement("div");
      el.textContent = message;
      el.setAttribute("role", "status");
      el.style.cssText =
        "position:fixed;left:50%;bottom:24px;transform:translateX(-50%);" +
        "z-index:2147483647;background:#111;color:#fff;border:1px solid #333;" +
        "border-radius:10px;padding:12px 18px;max-width:90vw;text-align:center;" +
        "font:500 13px/1.4 system-ui,-apple-system,'Segoe UI',sans-serif;" +
        "box-shadow:0 8px 30px rgba(0,0,0,.5)";
      document.body.appendChild(el);
      setTimeout(function () {
        el.remove();
      }, 6000);
    }
    if (document.body) render();
    else document.addEventListener("DOMContentLoaded", render);
  }

  // Secret opt-out link. The Worker verifies the key and records this IP.
  var optOutKey = params && params.get("optout");
  if (optOutKey) {
    postKey("/optout", optOutKey).then(function (ok) {
      if (ok) {
        try {
          localStorage.setItem("routine-optout", "1");
          localStorage.removeItem(SID_KEY);
          localStorage.removeItem(DEVICE_KEY);
        } catch (e) {}
        cleanUrl();
        showToast("Analytics is now off for this browser and network.");
      } else {
        showToast("This opt-out link is not valid.");
      }
    });
    return;
  }

  // Secret opt-in link (undo an opt-out).
  var optInKey = params && params.get("optin");
  if (optInKey) {
    postKey("/optin", optInKey).then(function (ok) {
      if (ok) {
        try {
          localStorage.removeItem("routine-optout");
        } catch (e) {}
        cleanUrl();
        showToast("Analytics is now on for this browser.");
      } else {
        showToast("This opt-in link is not valid.");
      }
    });
    return;
  }

  try {
    if (localStorage.getItem("routine-optout") === "1") return;
  } catch (e) {}

  var host = location.hostname;
  if (/^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])$/.test(host)) return;

  // Do not count branch previews in the production numbers.
  var path = location.pathname;
  if (
    path === "/next" ||
    path.indexOf("/next/") === 0 ||
    path === "/fallback" ||
    path.indexOf("/fallback/") === 0
  ) {
    return;
  }

  // Skip automated browsers and pre-rendering.
  if (navigator.webdriver === true) return;

  // ---- session state ---------------------------------------------------

  var sid = null;
  try {
    sid = localStorage.getItem(SID_KEY);
  } catch (e) {}
  if (sid && !/^[a-zA-Z0-9-]{8,64}$/.test(sid)) sid = null;

  // ---- device identity ------------------------------------------------
  // A random Device ID lives in localStorage so repeat visits on the same
  // browser share one identity across 30-minute sessions. If localStorage is
  // unavailable or cleared, a coarse hash of stable browser traits is sent
  // as a fallback fingerprint. No canvas/audio probing is used.

  function newDeviceId() {
    try {
      if (window.crypto && typeof window.crypto.randomUUID === "function") {
        return window.crypto.randomUUID();
      }
      if (window.crypto && window.crypto.getRandomValues) {
        var bytes = new Uint8Array(16);
        window.crypto.getRandomValues(bytes);
        var hex = "";
        for (var i = 0; i < bytes.length; i++) {
          hex += (bytes[i] + 256).toString(16).slice(1);
        }
        return (
          hex.slice(0, 8) + "-" + hex.slice(8, 12) + "-" +
          hex.slice(12, 16) + "-" + hex.slice(16, 20) + "-" + hex.slice(20)
        );
      }
    } catch (e) {}
    return "d-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 12);
  }

  function loadDeviceId() {
    try {
      var stored = localStorage.getItem(DEVICE_KEY);
      if (stored && /^[a-zA-Z0-9-]{8,64}$/.test(stored)) return stored;
      var created = newDeviceId();
      localStorage.setItem(DEVICE_KEY, created);
      return localStorage.getItem(DEVICE_KEY) === created ? created : null;
    } catch (e) {
      return null;
    }
  }

  function fingerprintHash(text) {
    var h1 = 0xdeadbeef;
    var h2 = 0x41c6ce57;
    for (var i = 0; i < text.length; i++) {
      var ch = text.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507);
    h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507);
    h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (
      ("00000000" + (h2 >>> 0).toString(16)).slice(-8) +
      ("00000000" + (h1 >>> 0).toString(16)).slice(-8)
    );
  }

  function buildFingerprint() {
    var parts = [];
    try {
      parts.push(navigator.userAgent || "");
      parts.push(navigator.platform || "");
      parts.push(navigator.language || "");
      if (navigator.languages && navigator.languages.join) {
        parts.push(navigator.languages.join(","));
      }
      parts.push(String(navigator.hardwareConcurrency || ""));
      parts.push(String(navigator.deviceMemory || ""));
      parts.push(String(navigator.maxTouchPoints || ""));
      if (screen.width && screen.height) {
        parts.push(
          Math.max(screen.width, screen.height) + "x" + Math.min(screen.width, screen.height)
        );
      }
      parts.push(String(screen.colorDepth || ""));
      parts.push(String(window.devicePixelRatio || ""));
      try {
        parts.push(Intl.DateTimeFormat().resolvedOptions().timeZone || "");
      } catch (e) {}
    } catch (e) {}
    var text = parts.join("|");
    if (!text.replace(/\|/g, "")) return "";
    return fingerprintHash(text);
  }

  var deviceId = loadDeviceId();
  var fingerprint = buildFingerprint();

  var pending = [];

  function saveSid(value) {
    sid = value;
    try {
      localStorage.setItem(SID_KEY, value);
    } catch (e) {}
  }

  function clearSid() {
    sid = null;
    try {
      localStorage.removeItem(SID_KEY);
    } catch (e) {}
  }

  function basePayload() {
    return {
      path: location.pathname,
      ref: document.referrer || "",
      screen: (screen.width || 0) + "x" + (screen.height || 0),
      lang: navigator.language || "",
      tz: (function () {
        try {
          return Intl.DateTimeFormat().resolvedOptions().timeZone || "";
        } catch (e) {
          return "";
        }
      })(),
      title: document.title || "",
      device_id: deviceId || "",
      fingerprint: fingerprint || "",
    };
  }

  function sendTrack() {
    var data = basePayload();
    if (sid) data.sid = sid;
    try {
      fetch(ENDPOINT, {
        method: "POST",
        mode: "cors",
        credentials: "omit",
        keepalive: true,
        headers: { "Content-Type": "text/plain;charset=UTF-8" },
        body: JSON.stringify(data),
      })
        .then(function (res) {
          return res.ok ? res.json() : null;
        })
        .then(function (out) {
          if (out && out.sid) {
            saveSid(out.sid);
            flush();
          }
        })
        .catch(function () {});
    } catch (e) {}
  }

  function postEvent(ev) {
    try {
      fetch(EVENT_ENDPOINT, {
        method: "POST",
        mode: "cors",
        credentials: "omit",
        keepalive: true,
        headers: { "Content-Type": "text/plain;charset=UTF-8" },
        body: JSON.stringify(ev),
      })
        .then(function (res) {
          if (res.status === 404 && !ev._retried) {
            // Session expired or not stored yet: start a new one and retry once.
            ev._retried = true;
            clearSid();
            if (pending.length < 100) pending.push(ev);
            sendTrack();
          }
        })
        .catch(function () {});
    } catch (e) {}
  }

  function flush() {
    if (!sid || !pending.length) return;
    var batch = pending.splice(0, pending.length);
    for (var i = 0; i < batch.length; i++) {
      batch[i].sid = sid;
      postEvent(batch[i]);
    }
  }

  function sendEvent(type, target, action, detail) {
    var ev = {
      sid: sid || "",
      type: type,
      target: String(target || "").slice(0, 200),
      action: action || "",
      detail: detail || {},
      path: location.pathname,
      ref: document.referrer || "",
    };
    if (!sid) {
      if (pending.length < 100) pending.push(ev);
      return;
    }
    postEvent(ev);
  }

  // ---- detail helpers --------------------------------------------------

  function textOf(el, max) {
    if (!el) return "";
    var t = "";
    if (el.getAttribute) {
      t = el.getAttribute("aria-label") || el.getAttribute("title") || "";
    }
    if (!t) t = el.textContent || "";
    if (!t && el.value) t = el.value;
    return String(t).replace(/\s+/g, " ").trim().slice(0, max || 80);
  }

  function datasetOf(el) {
    var out = {};
    if (!el || !el.dataset) return out;
    var count = 0;
    for (var k in el.dataset) {
      if (Object.prototype.hasOwnProperty.call(el.dataset, k) && count < 12) {
        out[k] = String(el.dataset[k]).slice(0, 80);
        count++;
      }
    }
    return out;
  }

  function pageContext() {
    var ctx = {};
    var semBtn = document.querySelector("#semester-grid button.bg-blue-600");
    if (semBtn) {
      ctx.semester = (semBtn.textContent || "").replace(/[^0-9]/g, "") || textOf(semBtn, 20);
    }
    var examSem = document.querySelector("#exam-sem-grid button[aria-pressed='true']");
    if (examSem) ctx.examSemester = examSem.dataset.sem || textOf(examSem, 20);
    var modeBtn = document.querySelector("#mode-toggle button[aria-pressed='true']");
    if (modeBtn) ctx.mode = modeBtn.dataset.mode || textOf(modeBtn, 20);
    var semSel = document.getElementById("semester-select");
    if (semSel && semSel.value) ctx.semesterSelect = String(semSel.value).slice(0, 40);
    var secSel = document.getElementById("section-select");
    if (secSel && secSel.value) ctx.section = String(secSel.value).slice(0, 40);
    return ctx;
  }

  function mergeContext(detail) {
    var ctx = pageContext();
    for (var k in ctx) {
      if (Object.prototype.hasOwnProperty.call(ctx, k)) detail[k] = ctx[k];
    }
    return detail;
  }

  // ---- event listeners -------------------------------------------------

  function onClick(e) {
    var raw = e.target;
    if (!raw) return;
    if (raw.nodeType !== 1) raw = raw.parentElement;
    if (!raw || !raw.closest) return;
    var el = raw.closest(
      "button, a[href], summary, [role='button'], input[type='button'], input[type='submit']"
    );
    if (!el) return;
    var tag = el.tagName.toLowerCase();
    var text = textOf(el, 80);
    var target =
      el.id ||
      el.getAttribute("aria-label") ||
      el.getAttribute("data-mode") ||
      text ||
      tag;
    var detail = {
      tag: tag,
      text: text,
      id: el.id || "",
      href: el.href ? String(el.href).slice(0, 200) : "",
      data: datasetOf(el),
    };
    var role = el.getAttribute("role") || "";
    var isLink = tag === "a" && !!el.href;
    var isSubmitLike =
      tag === "input" ||
      role === "submit" ||
      (tag === "button" && el.form && el.type !== "button");
    if (isLink || isSubmitLike) {
      // Navigation may unload the page right away, so send immediately.
      sendEvent("click", target, "click", mergeContext(detail));
      return;
    }
    // Let the page's own click handler run first so state such as the newly
    // selected semester is included in the event detail.
    setTimeout(function () {
      sendEvent("click", target, "click", mergeContext(detail));
    }, 0);
  }

  function onChange(e) {
    var el = e.target;
    if (!el || !el.tagName) return;
    var tag = el.tagName.toLowerCase();
    var trackedInput =
      tag === "input" &&
      /^(checkbox|radio|date|time|range|month|week)$/.test(el.type || "");
    if (tag !== "select" && !trackedInput) return;
    var detail = mergeContext({
      value: String(el.value || "").slice(0, 160),
      id: el.id || "",
      name: el.name || "",
      text:
        tag === "select" && el.selectedIndex >= 0 && el.options[el.selectedIndex]
          ? String(el.options[el.selectedIndex].textContent || "").trim().slice(0, 120)
          : "",
      data: datasetOf(el),
    });
    var target =
      el.id ||
      el.name ||
      (el.dataset && (el.dataset.k || el.dataset.field)) ||
      tag;
    sendEvent("select", target, "change", detail);
  }

  function onSubmit(e) {
    var form = e.target;
    if (!form || !form.tagName || form.tagName.toLowerCase() !== "form") return;
    var fields = {};
    var count = 0;
    try {
      var fd = new FormData(form);
      fd.forEach(function (value, key) {
        if (count >= 20 || /pass(word)?|secret/i.test(key)) return;
        fields[key] = String(value).slice(0, 200);
        count++;
      });
    } catch (err) {}
    sendEvent(
      "submit",
      form.id || form.getAttribute("name") || "form",
      "submit",
      mergeContext({
        fields: fields,
        action: String(form.getAttribute("action") || "").slice(0, 200),
      })
    );
  }

  var lastHref = location.pathname + location.search;
  function checkNav() {
    var now = location.pathname + location.search;
    if (now !== lastHref) {
      var from = lastHref;
      lastHref = now;
      sendEvent("nav", location.pathname, "navigate", { from: from, to: now });
      sendTrack();
    }
  }

  var started = false;
  function start() {
    if (started) return;
    started = true;
    sendTrack();
    document.addEventListener("click", onClick, true);
    document.addEventListener("change", onChange, true);
    document.addEventListener("submit", onSubmit, true);
    setInterval(checkNav, 1000);
  }

  // Let the page finish rendering first.
  if (document.readyState === "complete") {
    setTimeout(start, 0);
  } else {
    window.addEventListener("load", function () {
      setTimeout(start, 0);
    });
  }
})();
