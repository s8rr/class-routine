/**
 * Routine analytics beacon.
 *
 * Leave ENDPOINT empty to disable tracking. After deploying the Worker
 * (see worker/README.md) set it to the /track URL, for example:
 *
 *   var ENDPOINT = "https://track.sabbir.cc/track";
 *
 * The beacon sends one small POST per page load. It never sends anything
 * identifying: the server derives a country/city from Cloudflare and stores
 * only a salted hash of the IP address.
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

  // Skip automated browsers and pre-rendering unless explicitly forced.
  var params;
  try {
    params = new URLSearchParams(location.search);
  } catch (e) {
    params = null;
  }
  var forced = params && params.has("track");
  if (navigator.webdriver === true && !forced) return;

  // Respect Do Not Track / Global Privacy Control.
  var dnt = navigator.doNotTrack || window.doNotTrack || navigator.msDoNotTrack;
  if (!forced && (dnt === "1" || dnt === "yes" || navigator.globalPrivacyControl === true)) {
    return;
  }

  // Local opt-out: visit any page with ?notrack=1 to stop reporting.
  try {
    if (params && params.has("notrack")) {
      localStorage.setItem("routine-notrack", "1");
      return;
    }
    if (!forced && localStorage.getItem("routine-notrack") === "1") return;
  } catch (e) {}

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
