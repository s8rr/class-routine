/**
 * Routine analytics beacon.
 *
 * Leave ENDPOINT empty to disable tracking. After deploying the Worker
 * (see worker/README.md) set it to the /track URL, for example:
 *
 *   var ENDPOINT = "https://track.sabbir.cc/track";
 *
 * The beacon sends one small POST per page load. The Worker reads the client
 * IP from Cloudflare and includes it in the Discord report.
 */
(function () {
  "use strict";

  var ENDPOINT = "";

  if (!ENDPOINT) return;
  if (location.protocol !== "http:" && location.protocol !== "https:") return;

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
