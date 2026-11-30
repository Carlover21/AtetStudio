// The download button: the latest GitHub release's Windows installer (name, size, date). Without the API the
// button still leads to the releases page.
(function () {
  const cfg = window.CS_CONFIG;
  document.getElementById("year").textContent = String(new Date().getFullYear());
  const btn = document.getElementById("dl");
  const text = document.getElementById("dl-text");
  const meta = document.getElementById("dl-meta");
  const mb = (n) => `${Math.round(n / 1048576)} MB`;
  fetch(`https://api.github.com/repos/${cfg.repo}/releases/latest`, { headers: { Accept: "application/vnd.github+json" } })
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`GitHub answered ${r.status}`))))
    .then((rel) => {
      const asset = (rel.assets || []).find((a) => /setup\.exe$/i.test(a.name));
      if (!asset) throw new Error("no installer in the latest release");
      const version = String(rel.tag_name || "").replace(/^v/, "");
      btn.href = asset.browser_download_url;
      btn.setAttribute("download", asset.name);
      text.textContent = `Download ${cfg.productName} ${version} for Windows`;
      const when = rel.published_at ? new Date(rel.published_at).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }) : "";
      meta.textContent = `${mb(asset.size)} · ${asset.name}${when ? ` · ${when}` : ""}`;
    })
    .catch((e) => {
      meta.textContent = "The latest version is on the releases page.";
      console.warn(e);
    });
})();
