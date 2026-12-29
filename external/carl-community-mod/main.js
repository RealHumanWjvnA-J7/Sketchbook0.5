(() => {
  const m = window.MOD || {}, $ = id => document.getElementById(id);
  const web = u => /^https:\/\//.test(u || "");
  if (web(m.downloadUrl)) { $("download").href = m.downloadUrl; $("pending").hidden = true; }
  else $("download").setAttribute("aria-disabled", "true");
  if (web(m.repoUrl)) {
    $("repo").href = m.repoUrl; $("repo").hidden = false;
    $("contact").querySelector("a").href = m.repoUrl.replace(/\/+$/, "") + "/issues";
    $("contact").hidden = false;
  }
  if (web(m.originalUrl)) {
    const a = document.createElement("a");
    a.href = m.originalUrl; a.textContent = $("credit").textContent;
    $("credit").replaceChildren(a);
  }
  if (m.changes && m.changes.length) {
    for (const c of m.changes) {
      const li = document.createElement("li"); li.textContent = c;
      $("changes").querySelector("ul").append(li);
    }
    $("changes").hidden = false;
  }
})();
