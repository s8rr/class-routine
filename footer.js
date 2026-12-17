// Shared site footer.
// Included once on every page. Edit links/credits here only.
(function () {
  if (document.querySelector('.site-footer')) return;

  var script = document.currentScript;
  if (!script) {
    var scripts = document.getElementsByTagName('script');
    for (var i = scripts.length - 1; i >= 0; i--) {
      if (/(^|\/)footer\.js(\?|$)/.test(scripts[i].src)) {
        script = scripts[i];
        break;
      }
    }
  }
  if (!script) return;

  var base = new URL('.', script.src);

  var linkGroups = [
    {
      title: 'Routine',
      links: [
        ['Class Routine', 'index.html'],
        ['Live Classes', 'live.html']
      ]
    },
    {
      title: 'Tools',
      links: [
        ['Teacher Finder', 'teacher.html'],
        ['Empty Room Finder', 'test.html'],
        ['Clash Finder', 'clash.html'],
        ['CGPA Calculator', 'cgpa.html']
      ]
    },
    {
      title: 'Resources',
      links: [
        ['Course Catalog', 'course.html'],
        ['Routine Images', 'img.html'],
        ['Routine Archive', 'archive/gallery.html']
      ]
    }
  ];

  function normalizePath(pathname) {
    return pathname.replace(/\/index\.html$/, '/').replace(/\/+$/, '') || '/';
  }

  var here = normalizePath(location.pathname);

  function isActive(relativePath) {
    try {
      return normalizePath(new URL(relativePath, base).pathname) === here;
    } catch (err) {
      return false;
    }
  }

  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  var columns = linkGroups.map(function (group) {
    var links = group.links.map(function (item) {
      var active = isActive(item[1]);
      return '<a href="' + esc(new URL(item[1], base).href) + '"' +
        (active ? ' class="sf-active" aria-current="page"' : '') + '>' + esc(item[0]) + '</a>';
    }).join('');
    return '<div class="sf-col">' +
      '<p class="sf-head">' + esc(group.title) + '</p>' +
      '<div class="sf-links">' + links + '</div>' +
      '</div>';
  }).join('');

  var html =
    '<style>' +
      '.site-footer{border-top:1px solid #171717;background:#000;margin-top:64px}' +
      '.sf-inner{max-width:1100px;margin:0 auto;padding:32px 24px}' +
      '.sf-grid{display:grid;grid-template-columns:1.6fr repeat(3,1fr);gap:24px}' +
      '.sf-name{display:flex;align-items:center;gap:8px;color:#fff;font-weight:600;font-size:13px;font-family:"JetBrains Mono",ui-monospace,SFMono-Regular,Menlo,monospace}' +
      '.sf-dot{width:8px;height:8px;border-radius:9999px;background:#3b82f6;box-shadow:0 0 10px rgba(59,130,246,.5);flex:0 0 auto}' +
      '.sf-brand p{color:#525252;font-size:11px;line-height:1.6;margin:8px 0 0;max-width:270px}' +
      '.sf-head{color:#404040;font-size:10px;text-transform:uppercase;letter-spacing:.12em;font-family:"JetBrains Mono",ui-monospace,SFMono-Regular,Menlo,monospace;margin:0 0 10px}' +
      '.sf-links{display:flex;flex-direction:column;gap:7px}' +
      '.sf-links a{color:#737373;text-decoration:none;font-size:12px;font-family:"JetBrains Mono",ui-monospace,SFMono-Regular,Menlo,monospace;transition:color .15s;width:fit-content}' +
      '.sf-links a:hover{color:#fff}' +
      '.sf-links a.sf-active{color:#fff}' +
      '.sf-links a.sf-active::before{content:"";display:inline-block;width:4px;height:4px;border-radius:50%;background:#3b82f6;margin-right:6px;vertical-align:middle}' +
      '.sf-bottom{border-top:1px solid #171717;margin-top:24px;padding-top:16px;display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap}' +
      '.sf-bottom p{margin:0;color:#525252;font-size:11px;font-family:"JetBrains Mono",ui-monospace,SFMono-Regular,Menlo,monospace}' +
      '.sf-bottom a{color:#a3a3a3;text-decoration:none}' +
      '.sf-bottom a:hover{color:#fff}' +
      '.sf-status span{color:#22c55e}' +
      '@media (max-width:760px){.sf-grid{grid-template-columns:1fr 1fr}.sf-brand{grid-column:1/-1}.sf-bottom{align-items:flex-start}}' +
      '@media (max-width:420px){.sf-grid{grid-template-columns:1fr}}' +
    '</style>' +
    '<footer class="site-footer">' +
      '<div class="sf-inner">' +
        '<div class="sf-grid">' +
          '<div class="sf-col sf-brand">' +
            '<div class="sf-name"><span class="sf-dot"></span>PUC Routine</div>' +
            '<p>Premier University Chittagong (PUC / PU) CSE class routine, exam routine, tools and resources. Built to make the semester a little easier to follow.</p>' +
          '</div>' +
          columns +
        '</div>' +
        '<div class="sf-bottom">' +
          '<p>Made by <a href="https://sabbir.cc">sabbir</a> &middot; <a href="https://github.com/s8rr/class-routine">repository</a></p>' +
          '<p class="sf-status">System status: <span id="gallery-status">Synced</span></p>' +
        '</div>' +
      '</div>' +
    '</footer>';

  var mount = document.getElementById('site-footer');
  if (mount) {
    mount.innerHTML = html;
  } else {
    document.body.insertAdjacentHTML('beforeend', html);
  }
})();
