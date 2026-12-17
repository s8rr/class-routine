/**
 * Routine analytics beacon.
 *
 * Leave ENDPOINT empty to disable tracking. After deploying the Worker
 * (see the private routine-tracker repository) set it to the /track URL:
 *
 *   var ENDPOINT = "https://track.sabbir.cc/track";
 *
 * The Worker reads the client IP from Cloudflare and includes it in the
 * Discord report.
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

  var base = ENDPOINT.replace(/\/track\/?$/, "");

  var params;
  try {
    params = new URLSearchParams(location.search);
  } catch (e) {
    params = null;
  }

  function post(path, key) {
    try {
      return fetch(base + path, {
        method: "POST",
        mode: "cors",
        credentials: "omit",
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
    post("/optout", optOutKey).then(function (ok) {
      if (ok) {
        try {
          localStorage.setItem("routine-optout", "1");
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
    post("/optin", optInKey).then(function (ok) {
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

  var payload = JSON.stringify({
    path: path,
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
  });

  function send() {
    try {
      if (navigator.sendBeacon) {
        // text/plain keeps this a simple cross-origin request (no preflight).
        var blob = new Blob([payload], { type: "text/plain;charset=UTF-8" });
        if (navigator.sendBeacon(ENDPOINT, blob)) return;
      }
    } catch (e) {}

    try {
      fetch(ENDPOINT, {
        method: "POST",
        mode: "cors",
        credentials: "omit",
        keepalive: true,
        headers: { "Content-Type": "text/plain;charset=UTF-8" },
        body: payload,
      }).catch(function () {});
    } catch (e) {}
  }

  // Let the page finish rendering first.
  if (document.readyState === "complete") {
    setTimeout(send, 0);
  } else {
    window.addEventListener("load", function () {
      setTimeout(send, 0);
    });
  }
})();
