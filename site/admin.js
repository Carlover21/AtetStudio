// The admin page: Supabase Auth sign-in (password grant, no library) and the `admin` Edge Function for everything
// else. The access token lives in sessionStorage for this tab only.
(function () {
  const cfg = window.CS_CONFIG;
  const FN = `${cfg.supabaseUrl}/functions/v1/admin`;
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  let token = sessionStorage.getItem("cs_admin_token") || "";
  let users = [];

  function show(el, text, kind) {
    el.className = `note ${kind || ""}`;
    el.innerHTML = text;
    el.classList.remove("hidden");
  }
  function hide(el) {
    el.classList.add("hidden");
  }

  async function signIn(email, password) {
    const r = await fetch(`${cfg.supabaseUrl}/auth/v1/token?grant_type=password`, {
      method: "POST",
      headers: { apikey: cfg.publishableKey, "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    const body = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(body.error_description || body.msg || body.message || `Sign-in failed (${r.status})`);
    return body.access_token;
  }

  async function call(action, payload) {
    const r = await fetch(FN, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, apikey: cfg.publishableKey, "Content-Type": "application/json" },
      body: JSON.stringify({ action, ...(payload || {}) }),
    });
    const body = await r.json().catch(() => ({}));
    if (r.status === 401) {
      signOut();
      throw new Error("Your session ended. Sign in again.");
    }
    if (!r.ok) throw new Error(body.message || `${action} failed (${r.status})`);
    return body;
  }

  function signOut() {
    token = "";
    sessionStorage.removeItem("cs_admin_token");
    $("panel").classList.add("hidden");
    $("login").classList.remove("hidden");
    $("signout").classList.add("hidden");
    $("who").textContent = "";
  }

  const fmtDate = (s) => (s ? new Date(s).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }) : "–");
  const tone = (st) => ({ active: "ok", trial: "ok", expired: "warn", suspended: "bad" }[st] || "");

  function render() {
    const q = $("filter").value.trim().toLowerCase();
    const rows = users.filter((u) => !q || u.email.toLowerCase().includes(q));
    $("count").textContent = `· ${users.length}`;
    $("users").innerHTML = rows
      .map((u) => {
        const l = u.license;
        const status = l ? l.status : "no license yet";
        const ends = l ? `${esc(l.plan)} · ${l.expires_at ? "ends " + fmtDate(l.expires_at) : "no end"}` : "trial starts at first sign-in";
        const pcs = l ? `${l.devices.length} / ${l.max_devices}` + l.devices.map((d) => `<div class="tiny">${esc(d.name)} · ${esc(d.app_version || "?")} · ${fmtDate(d.last_seen)} <a href="#" data-act="device" data-id="${u.id}" data-device="${d.id}">free</a></div>`).join("") : "–";
        return `<tr data-id="${u.id}">
          <td>${esc(u.email)}${u.admin ? ' <span class="tiny">admin</span>' : ""}${u.confirmed ? "" : ' <span class="tiny">unconfirmed</span>'}<div class="tiny">since ${fmtDate(u.created_at)}</div></td>
          <td><span class="dot ${tone(status)}"></span>${esc(status)}</td>
          <td>${ends}</td>
          <td>${pcs}</td>
          <td>${fmtDate(u.last_sign_in_at)}</td>
          <td><div class="actions">
            ${l && l.status === "suspended" ? `<button class="btn small" data-act="activate">Activate</button>` : `<button class="btn small" data-act="suspend">Suspend</button>`}
            <button class="btn small" data-act="extend">+365 days</button>
            <button class="btn small" data-act="pro">Pro</button>
            <button class="btn small" data-act="password">New password</button>
            <button class="btn small" data-act="admin">${u.admin ? "Not admin" : "Make admin"}</button>
            <button class="btn small danger" data-act="delete">Delete</button>
          </div></td>
        </tr>`;
      })
      .join("");
  }

  async function load() {
    hide($("panel-msg"));
    try {
      const r = await call("list");
      users = r.users;
      $("who").textContent = r.me.email;
      $("signout").classList.remove("hidden");
      $("login").classList.add("hidden");
      $("panel").classList.remove("hidden");
      render();
    } catch (e) {
      if (token) show($("panel-msg"), esc(e.message), "err");
      else show($("login-msg"), esc(e.message), "err");
    }
  }

  $("login-form").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    $("login-msg").textContent = "Signing in…";
    try {
      token = await signIn($("email").value.trim(), $("password").value);
      sessionStorage.setItem("cs_admin_token", token);
      $("password").value = "";
      $("login-msg").textContent = "";
      await load();
    } catch (e) {
      $("login-msg").textContent = e.message;
    }
  });
  $("signout").addEventListener("click", (ev) => {
    ev.preventDefault();
    signOut();
  });
  $("reload").addEventListener("click", load);
  $("filter").addEventListener("input", render);

  $("add-form").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const btn = ev.target.querySelector("button[type=submit]");
    btn.disabled = true;
    hide($("add-msg"));
    try {
      const r = await call("create", {
        email: $("new-email").value.trim(),
        password: $("new-password").value || undefined,
        plan: $("new-plan").value,
        days: $("new-days").value,
        devices: $("new-devices").value,
      });
      show($("add-msg"), `Added <b>${esc(r.user.email)}</b>. Password, shown once: <code class="pw">${esc(r.password)}</code> · give it with the download link.`, "ok");
      $("new-email").value = "";
      $("new-password").value = "";
      await load();
    } catch (e) {
      show($("add-msg"), esc(e.message), "err");
    } finally {
      btn.disabled = false;
    }
  });

  $("users").addEventListener("click", async (ev) => {
    const el = ev.target.closest("[data-act]");
    if (!el) return;
    ev.preventDefault();
    const tr = el.closest("tr");
    const u = users.find((x) => x.id === (el.dataset.id || tr.dataset.id));
    if (!u) return;
    const act = el.dataset.act;
    hide($("panel-msg"));
    try {
      if (act === "delete") {
        if (!confirm(`Delete ${u.email}? The account, its license and its PCs are removed for good.`)) return;
        await call("delete", { id: u.id });
      } else if (act === "suspend") {
        if (!confirm(`Suspend ${u.email}? The app stops working for them until you activate again.`)) return;
        await call("license", { email: u.email, status: "suspended" });
      } else if (act === "activate") {
        await call("license", { email: u.email, status: "active" });
      } else if (act === "extend") {
        await call("license", { email: u.email, days: 365 });
      } else if (act === "pro") {
        await call("license", { email: u.email, plan: "pro", days: 365 });
      } else if (act === "password") {
        if (!confirm(`Make a new password for ${u.email}? The old one stops working.`)) return;
        const r = await call("password", { id: u.id });
        show($("panel-msg"), `New password for <b>${esc(u.email)}</b>, shown once: <code class="pw">${esc(r.password)}</code>`, "ok");
      } else if (act === "admin") {
        await call("admin", { id: u.id, admin: !u.admin });
      } else if (act === "device") {
        if (!confirm(`Free this PC's slot for ${u.email}? They sign in again on that PC to use it.`)) return;
        await call("device", { id: u.id, device_id: el.dataset.device });
      }
      await load();
    } catch (e) {
      show($("panel-msg"), esc(e.message), "err");
    }
  });

  if (token) load();
})();
