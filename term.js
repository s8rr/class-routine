// Reads the current term from data/term.json and updates every page.
// Change the term in ONE place: data/term.json  ->  { "term": "Spring 2027" }
(function () {
  fetch("data/term.json", { cache: "no-store" })
    .then(r => r.json())
    .then(({ term }) => {
      if (!term) return;
      document.title = document.title.replace(/(Spring|Summer|Fall|Autumn|Winter)\s+\d{4}/i, term);
      document.querySelectorAll("[data-term]").forEach(el => (el.textContent = term));
    })
    .catch(() => {});
})();
