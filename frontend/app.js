(() => {
  const STATUS = { active: "Live", upcoming: "Upcoming", closed: "Awaiting results", declared: "Results declared" };
  const RANK = { active: 0, upcoming: 1, closed: 2, declared: 3 };

  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const short = (a) => (a ? `${a.slice(0, 6)}…${a.slice(-4)}` : "");
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const initials = (n) => n.trim().split(/\s+/).filter((w) => /\w/.test(w[0])).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
  const party = (x) => (x.party ? esc(x.party) : "&nbsp;");
  const nowSec = () => Math.floor(Date.now() / 1000);
  const fmtDate = (t) => new Date(t * 1000).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
  const pad = (n) => String(n).padStart(2, "0");

  function fmtLeft(sec) {
    if (sec <= 0) return "now";
    const d = Math.floor(sec / 86400), h = Math.floor((sec % 86400) / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
    return d ? `${d}d ${h}h` : h ? `${h}h ${pad(m)}m` : m ? `${m}m ${pad(s)}s` : `${s}s`;
  }

  let token = null;
  try { token = localStorage.getItem("token"); } catch {}
  let me = null;
  let campaigns = [];
  let stats = {};
  let current = null;   // open campaign id
  let filter = "all";
  let lastKey = "";
  let busy = false;     // a vote / admin action is in flight

  // ---------- API ----------
  async function api(path, body) {
    const res = await fetch("/api" + path, {
      method: body ? "POST" : "GET",
      headers: { "Content-Type": "application/json", ...(token && { Authorization: `Bearer ${token}` }) },
      body: body && JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && me) logout(true);
    if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
    return data;
  }

  function setToken(t) {
    token = t;
    try { t ? localStorage.setItem("token", t) : localStorage.removeItem("token"); } catch {}
  }

  // ---------- Theme ----------
  const root = document.documentElement;
  try { const t = localStorage.getItem("theme"); if (t) root.dataset.theme = t; } catch {}
  $("#themeBtn").onclick = () => {
    const dark = root.dataset.theme ? root.dataset.theme === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
    root.dataset.theme = dark ? "light" : "dark";
    try { localStorage.setItem("theme", root.dataset.theme); } catch {}
  };

  // ---------- Feedback ----------
  function toast(html, type = "info", ms = 4000) {
    const t = document.createElement("div");
    t.className = `toast ${type}`;
    t.innerHTML = html;
    $("#toasts").appendChild(t);
    if (ms) setTimeout(() => t.remove(), ms);
    return t;
  }

  function settle(t, html, type, ms = 4500) {
    t.className = `toast ${type}`;
    t.innerHTML = html;
    setTimeout(() => t.remove(), ms);
  }

  function ask({ title, body = "", ok = "Confirm" }) {
    return new Promise((resolve) => {
      const m = $("#modal");
      $("#modalBody").innerHTML = `<h3>${title}</h3><div class="modal-text">${body}</div>`;
      $("#modalOk").textContent = ok;
      m.hidden = false;
      $("#modalOk").focus();
      const key = (e) => e.key === "Escape" && done(false);
      const done = (v) => {
        m.hidden = true;
        document.removeEventListener("keydown", key);
        resolve(v);
      };
      document.addEventListener("keydown", key);
      $("#modalOk").onclick = () => done(true);
      $("#modalCancel").onclick = () => done(false);
      m.onclick = (e) => e.target === m && done(false);
    });
  }

  // ---------- Tabs ----------
  $$(".tab").forEach((b) => (b.onclick = () => showTab(b.dataset.tab)));
  const activeTab = () => $(".tab.active")?.dataset.tab;
  function showTab(id) {
    $$(".tab").forEach((b) => b.classList.toggle("active", b.dataset.tab === id));
    $$(".panel").forEach((p) => p.classList.toggle("active", p.id === id));
    loadTab(id);
  }

  function loadTab(id) {
    if (id === "ledger") loadLedger();
    else if (id === "myvotes") loadMyVotes();
    else if (id === "voters") loadVoters();
  }

  // ---------- Auth ----------
  $$(".seg-btn").forEach((b) => (b.onclick = () => {
    $$(".seg-btn").forEach((x) => x.classList.toggle("active", x === b));
    $("#loginForm").hidden = b.dataset.auth !== "login";
    $("#registerForm").hidden = b.dataset.auth !== "register";
    $(`#${b.dataset.auth}Form input`).focus();
  }));

  async function submitAuth(e, path) {
    e.preventDefault();
    const form = e.target;
    const btn = $("button", form);
    btn.disabled = true;
    try {
      const { token: t, user } = await api(path, Object.fromEntries(new FormData(form)));
      setToken(t);
      me = user;
      form.reset();
      enterApp();
      toast(`<b>Welcome, ${esc(user.name)}</b>${user.status === "pending" ? "<br>Your account is waiting for admin approval." : ""}`, "ok");
    } catch (err) {
      toast(esc(err.message), "err");
    } finally {
      btn.disabled = false;
    }
  }
  $("#loginForm").onsubmit = (e) => submitAuth(e, "/auth/login");
  $("#registerForm").onsubmit = (e) => submitAuth(e, "/auth/register");

  function logout(expired) {
    if (!expired) api("/auth/logout", {}).catch(() => {});
    setToken(null);
    me = null;
    showAuth();
    if (expired) toast("Session expired. Please log in again.", "err");
  }
  $("#logoutBtn").onclick = () => logout(false);

  function showAuth() {
    $("#authView").hidden = false;
    $("#appView").hidden = true;
    $("#userBox").hidden = $("#logoutBtn").hidden = true;
  }

  function enterApp() {
    $("#authView").hidden = true;
    $("#appView").hidden = false;
    $("#userBox").hidden = $("#logoutBtn").hidden = false;
    $("#userName").textContent = me.name;
    $("#userRole").textContent = me.role === "admin" ? "Admin" : "Voter";
    $$("[data-role]").forEach((el) => (el.hidden = el.dataset.role !== me.role));
    $("#greeting").textContent = `Welcome, ${me.name}`;
    current = null;
    lastKey = "";
    campaigns = [];
    showTab("campaigns");
    loadAll();
  }

  // ---------- Data ----------
  async function health() {
    try {
      const h = await api("/health");
      const pill = $("#chainPill");
      pill.className = "pill " + (h.chain ? "on" : "off");
      pill.innerHTML = h.chain ? `Chain<span class="hide-sm"> · block #${h.block}</span>` : "Chain offline";
      pill.title = h.message;
      $("#addr").textContent = h.contract || "—";
      return h;
    } catch {
      $("#chainPill").className = "pill off";
      $("#chainPill").textContent = "Server offline";
    }
  }

  async function loadAll(quiet = false) {
    if (!me) return;
    try {
      const [m, data] = await Promise.all([api("/me"), api("/campaigns")]);
      if (me.status !== m.user.status && m.user.status === "approved") toast("<b>You're approved!</b><br>You can vote now.", "ok", 6000);
      const old = new Map(campaigns.map((c) => [c.id, c.status]));
      if (!quiet) data.campaigns.forEach((c) => {
        const was = old.get(c.id);
        if (!was || was === c.status) return;
        if (c.status === "declared") toast(`<b>Results declared</b><br>${esc(c.title)}`, "ok", 6000);
        else if (c.status === "active") toast(`<b>Voting is open</b><br>${esc(c.title)}`, "ok", 6000);
      });
      me = m.user;
      campaigns = data.campaigns;
      stats = data.stats;
      $("#banner").innerHTML = "";
      render();
    } catch (e) {
      $("#banner").innerHTML = `<div class="note bad">${esc(e.message)}</div>`;
    }
  }

  // ---------- Rendering ----------
  function render() {
    $("#sCamp").textContent = campaigns.length;
    $("#sLive").textContent = campaigns.filter((c) => c.status === "active").length;
    $("#sVoters").textContent = stats.voters ?? 0;
    $("#sVotes").textContent = campaigns.reduce((s, c) => s + c.totalVotes, 0);
    const badge = $("#pendingBadge");
    badge.hidden = !stats.pending;
    badge.textContent = stats.pending || "";

    if (me.role === "voter" && me.status !== "approved") {
      $("#banner").innerHTML = me.status === "pending"
        ? `<div class="note warn"><span><b>Waiting for approval.</b> You can browse campaigns; voting unlocks once the admin approves your account.</span></div>`
        : `<div class="note bad"><span><b>Registration rejected.</b> Contact the election admin.</span></div>`;
    }

    const key = JSON.stringify([campaigns, filter, current, me.status, busy]);
    if (key === lastKey) return tick();
    lastKey = key;
    $("#listView").hidden = current !== null;
    $("#detailView").hidden = current === null;
    current === null ? renderList() : renderDetail();
    tick();
  }

  const until = (t) => `<b data-until="${t}">${fmtLeft(t - nowSec())}</b>`;

  function timeLabel(c) {
    if (c.status === "upcoming") return `Starts in ${until(c.startTime)}`;
    if (c.status === "active") return `Ends in ${until(c.endTime)}`;
    return `Ended ${fmtDate(c.endTime)}`;
  }

  function cta(c) {
    if (me.role === "admin") {
      if (c.status === "closed") return ["Declare results →", "hot"];
      if (c.status === "active") return ["View live count →", ""];
      return [c.status === "declared" ? "View results →" : "View details →", ""];
    }
    if (c.myVote?.voted) return c.status === "declared" ? ["✓ Voted · View results →", ""] : ["✓ You voted", "done"];
    if (c.status === "active") return me.status === "approved" ? ["Vote now →", "hot"] : ["View candidates →", ""];
    if (c.status === "declared") return ["View results →", ""];
    if (c.status === "closed") return ["Awaiting results", "done"];
    return ["View candidates →", ""];
  }

  function renderList() {
    $$("#filters .chip-btn").forEach((b) => b.classList.toggle("active", b.dataset.filter === filter));
    const list = campaigns
      .filter((c) => filter === "all" || (filter === "ended" ? ["closed", "declared"].includes(c.status) : c.status === filter))
      .sort((a, b) => RANK[a.status] - RANK[b.status] || b.id - a.id);

    if (!list.length) {
      $("#campGrid").innerHTML = campaigns.length
        ? `<div class="empty"><b>Nothing here</b>No campaigns match this filter.</div>`
        : me.role === "admin"
          ? `<div class="empty"><b>No campaigns yet</b>Create the first one to start voting.<br><br><button class="btn accent" data-act="newcamp">+ New campaign</button></div>`
          : `<div class="empty"><b>No campaigns yet</b>Check back once the admin creates one.</div>`;
      return;
    }
    $("#campGrid").innerHTML = list.map((c) => {
      const [text, cls] = cta(c);
      return `<article class="camp" data-open="${c.id}" tabindex="0" role="button">
        <div class="camp-top"><span class="status st-${c.status}">${STATUS[c.status]}</span><span class="mono muted">#${pad(c.id + 1)}</span></div>
        <h3>${esc(c.title)}</h3>
        <p class="desc">${esc(c.description || "No description")}</p>
        <div class="camp-meta"><span><b>${c.candidates.length}</b> candidates</span><span><b>${c.totalVotes}</b> vote${c.totalVotes === 1 ? "" : "s"}</span><span>${timeLabel(c)}</span></div>
        <div class="camp-cta ${cls}">${text}</div>
      </article>`;
    }).join("");
  }

  const actBtn = (act, label, cls = "") => `<button class="btn ${cls}" data-act="${act}" ${busy ? "disabled" : ""}>${label}</button>`;
  const canVote = (c) => me.role === "voter" && me.status === "approved" && c.status === "active" && !c.myVote?.voted;

  function detailNote(c) {
    if (me.role === "admin") {
      if (c.status === "upcoming") return ["warn", "Voting hasn't started yet.", ""];
      if (c.status === "active") return ["go", "Voting is live. You can declare results anytime to close voting early.", actBtn("declare", "Declare results", "accent")];
      if (c.status === "closed") return ["warn", "Voting time is over. Declare the results to publish them.", actBtn("declare", "Declare results", "accent")];
      return ["", "Results are declared and final.", ""];
    }
    if (c.myVote?.voted) {
      const r = c.myVote.txHash ? ` · Block #${c.myVote.block} · <span class="mono">${short(c.myVote.txHash)}</span>` : "";
      return ["go", `<b>Vote recorded ✓</b>${r}`, c.myVote.txHash ? actBtn("copy", "Copy tx", "ghost") : ""];
    }
    if (c.status === "upcoming") return ["warn", "Voting hasn't started yet. Review the candidates below.", ""];
    if (c.status === "closed") return ["warn", "Voting has ended. Waiting for the admin to declare results.", ""];
    if (c.status === "declared") return ["", "Results have been declared.", ""];
    if (me.status !== "approved") return ["bad", "You can vote once the admin approves your account.", ""];
    return ["go", "Tap a candidate to cast your vote. You can vote only once.", ""];
  }

  function resultsHtml(c) {
    const turnout = stats.voters ? Math.round((c.totalVotes / stats.voters) * 100) : 0;
    let box;
    if (c.status === "declared") {
      const w = c.winner;
      const names = w.names.map((n) => `<mark>${esc(n)}</mark>`).join(" & ");
      box = !w.names.length ? `<small>Final result</small><h2>No votes were cast</h2>`
        : w.tie ? `<small>Final result · tie</small><h2>${names}</h2><p>${w.votes} votes each</p>`
        : `<small>Winner</small><h2>${names}</h2><p>${w.votes} of ${c.totalVotes} votes · ${turnout}% turnout</p>`;
    } else if (me.role === "admin") {
      const max = Math.max(0, ...c.candidates.map((x) => x.votes));
      const lead = c.candidates.filter((x) => max && x.votes === max).map((x) => `<mark>${esc(x.name)}</mark>`).join(" & ");
      box = `<small>Admin preview · live count</small><h2>${lead ? `Leading: ${lead}` : "No votes yet"}</h2>
        <p>Only you can see this until results are declared. ${c.totalVotes} of ${stats.voters} voters voted.</p>`;
    } else {
      box = `<small>Results locked</small><h2>Results will be declared after voting ends</h2>
        <p>${c.totalVotes} of ${stats.voters} voters have voted (${turnout}%)</p>
        <div class="track"><div class="fill" style="width:${turnout}%"></div></div>`;
    }
    let bars = "";
    if (c.showCounts) {
      const max = Math.max(0, ...c.candidates.map((x) => x.votes));
      bars = [...c.candidates].sort((a, b) => b.votes - a.votes).map((x) => {
        const pct = c.totalVotes ? Math.round((x.votes / c.totalVotes) * 100) : 0;
        return `<div class="row${max && x.votes === max ? " lead" : ""}">
          <div class="row-head"><b>${esc(x.name)}${x.party ? ` <span class="muted">· ${esc(x.party)}</span>` : ""}</b><span>${x.votes} · ${pct}%</span></div>
          <div class="track"><div class="fill" style="width:0" data-pct="${pct}"></div></div>
        </div>`;
      }).join("");
    }
    return `<div class="winner${c.status === "declared" ? " reveal" : ""}">${box}</div>${bars}`;
  }

  function renderDetail() {
    const c = campaigns.find((x) => x.id === current);
    if (!c) { current = null; return render(); }
    const open = canVote(c) && !busy;
    const [cls, text, acts] = detailNote(c);
    const third = c.status === "upcoming" ? ["Starts in", until(c.startTime)]
      : c.status === "active" ? ["Time left", until(c.endTime)]
      : ["Votes cast", `<b>${c.totalVotes}</b>`];

    $("#detailView").innerHTML = `
      <button class="back" data-act="back">← All campaigns</button>
      <div class="detail-head">
        <span class="status st-${c.status}">${STATUS[c.status]}</span>
        <h2>${esc(c.title)}</h2>
        <p class="sub">${esc(c.description || "")}</p>
        <div class="timeline">
          <div><label>Starts</label><b>${fmtDate(c.startTime)}</b></div>
          <div><label>Ends</label><b>${fmtDate(c.endTime)}</b></div>
          <div><label>${third[0]}</label>${third[1]}</div>
        </div>
      </div>
      <div class="note ${cls}"><span>${text}</span>${acts ? `<span class="acts">${acts}</span>` : ""}</div>
      <h3 class="section-h">Candidates</h3>
      <div class="grid">${c.candidates.map((x) => `
        <article class="cand${open ? " selectable" : ""}" data-cand="${x.id}" ${open ? `tabindex="0" role="button" aria-label="Vote for ${esc(x.name)}"` : ""}>
          <span class="num">${pad(x.id + 1)}</span>
          <div class="avatar">${esc(initials(x.name))}</div>
          <h3>${esc(x.name)}</h3>
          <p>${party(x)}</p>
          ${me.role === "voter" ? `<button class="btn wide" tabindex="-1" ${open ? "" : "disabled"}>${c.myVote?.voted ? "Voted" : "Vote"}</button>` : ""}
          ${c.showCounts ? `<p class="muted" style="margin:${me.role === "voter" ? "12px" : "auto"} 0 0">${x.votes} vote${x.votes === 1 ? "" : "s"}</p>` : ""}
        </article>`).join("")}</div>
      <h3 class="section-h">Results</h3>
      ${resultsHtml(c)}`;

    requestAnimationFrame(() => requestAnimationFrame(() =>
      $$("#detailView .fill[data-pct]").forEach((f) => (f.style.width = f.dataset.pct + "%"))));
  }

  // Live countdowns; refresh when a campaign starts or ends
  function tick() {
    let crossed = false;
    $$("[data-until]").forEach((el) => {
      const left = Number(el.dataset.until) - nowSec();
      el.textContent = fmtLeft(left);
      if (left <= 0) crossed = true;
    });
    return crossed;
  }
  let refreshing = false;
  setInterval(async () => {
    if (tick() && me && !refreshing) {
      refreshing = true;
      await new Promise((r) => setTimeout(r, 1200));
      await loadAll();
      refreshing = false;
    }
  }, 1000);

  // ---------- Other tabs ----------
  async function loadMyVotes() {
    try {
      const { votes } = await api("/my/votes");
      $("#myVotesList").innerHTML = votes.length
        ? votes.map((v) => `<li><span class="blk">Block #${v.block}</span>
            <span><b>${esc(v.title)}</b><br><span class="muted">${fmtDate(v.time)}</span></span>
            <span class="acts"><span class="tx">${short(v.txHash)}</span> <button class="open" data-open="${v.campaignId}">Open</button></span></li>`).join("")
        : `<li class="muted">You haven't voted yet.</li>`;
    } catch (e) {
      $("#myVotesList").innerHTML = `<li class="muted">${esc(e.message)}</li>`;
    }
  }

  async function loadLedger() {
    try {
      const { events } = await api("/activity");
      const LABEL = { CampaignCreated: "campaign", VoterRegistered: "voter", VoteCast: "vote", ResultsDeclared: "results" };
      $("#feed").innerHTML = events.length
        ? events.map((e) => {
            const who = e.voterName ? `<b>${esc(e.voterName)}</b> <span class="mono muted">${short(e.voter)}</span>` : `<span class="mono">${short(e.voter)}</span>`;
            const text = {
              CampaignCreated: `Campaign created: <b>${esc(e.title)}</b>`,
              VoterRegistered: `Voter registered ${who}`,
              VoteCast: `Vote cast in <b>${esc(e.title)}</b> by ${who}`,
              ResultsDeclared: `Results declared: <b>${esc(e.title)}</b>`,
            }[e.type];
            return `<li><span class="blk">Block #${e.block}</span><span><span class="kind ${LABEL[e.type] === "vote" ? "vote" : ""}">${LABEL[e.type]}</span>${text}</span><span class="tx">${short(e.txHash)}</span></li>`;
          }).join("")
        : `<li class="muted">No on-chain activity yet.</li>`;
    } catch (e) {
      $("#feed").innerHTML = `<li class="muted">${esc(e.message)}</li>`;
    }
  }

  let votersKey = "";
  async function loadVoters() {
    try {
      const { voters } = await api("/admin/voters");
      const key = JSON.stringify([voters, busy]);
      if (key === votersKey) return;
      votersKey = key;
      const row = (v, acts) => `<li><span class="who"><b>${esc(v.name)}</b><small>@${esc(v.username)} · ${esc(v.voterId)} · joined ${fmtDate(v.createdAt)}</small></span><span class="acts">${acts}</span></li>`;
      const pending = voters.filter((v) => v.status === "pending");
      $("#approveAllBtn").hidden = !pending.length;
      $("#approveAllBtn").disabled = busy;
      $("#pendingList").innerHTML = pending.length
        ? pending.map((v) => row(v, `<button class="btn sm" data-approve="${v.id}" ${busy ? "disabled" : ""}>Approve</button><button class="btn ghost sm" data-reject="${v.id}" ${busy ? "disabled" : ""}>Reject</button>`)).join("")
        : `<li class="muted">No pending registrations.</li>`;
      $("#voterList").innerHTML = voters.length
        ? voters.map((v) => row(v, v.status === "approved"
            ? `<span class="mono muted">${short(v.wallet)}</span><span class="chip acc">Approved</span>`
            : v.status === "rejected" ? `<span class="chip err">Rejected</span>` : `<span class="chip">Pending</span>`)).join("")
        : `<li class="muted">No voters have signed up yet.</li>`;
    } catch (e) {
      $("#pendingList").innerHTML = `<li class="muted">${esc(e.message)}</li>`;
    }
  }

  // ---------- Actions ----------
  function openCampaign(id) {
    current = id;
    if (activeTab() !== "campaigns") showTab("campaigns");
    render();
    window.scrollTo({ top: $(".tabs").offsetTop - 70, behavior: "smooth" });
  }

  async function withBusy(fn) {
    busy = true;
    render();
    try { return await fn(); } finally { busy = false; await loadAll(true); }
  }

  async function startVote(candidateId) {
    const c = campaigns.find((x) => x.id === current);
    const cand = c?.candidates.find((x) => x.id === candidateId);
    if (!cand || !canVote(c) || busy) return;
    const card = $(`[data-cand="${candidateId}"]`);
    card?.classList.add("selected");
    const ok = await ask({
      title: "Confirm your vote",
      body: `<div class="pick"><div class="avatar">${esc(initials(cand.name))}</div><div><b>${esc(cand.name)}</b>${cand.party ? `<p class="muted">${esc(cand.party)}</p>` : ""}</div></div>
             Your vote for <b>${esc(c.title)}</b> is final and will be recorded on the blockchain.`,
      ok: "Cast vote",
    });
    card?.classList.remove("selected");
    if (!ok) return;
    const t = toast(`<b>Casting your vote…</b><br>Sending transaction to the blockchain`, "pending", 0);
    await withBusy(async () => {
      try {
        const { receipt } = await api(`/campaigns/${c.id}/vote`, { candidateId });
        settle(t, `<b>Vote recorded ✓</b><br>Block #${receipt.block} · <span class="mono">${short(receipt.txHash)}</span>`, "ok", 6000);
      } catch (e) {
        settle(t, `<b>Vote failed</b><br>${esc(e.message)}`, "err", 6000);
      }
    });
  }

  async function declareResults() {
    const c = campaigns.find((x) => x.id === current);
    if (!c) return;
    const ok = await ask({
      title: "Declare results?",
      body: `Voting for <b>${esc(c.title)}</b> closes permanently and the winner is announced to everyone.<br><br><b>${c.totalVotes}</b> of ${stats.voters} voters have voted.`,
      ok: "Declare results",
    });
    if (!ok) return;
    const t = toast("<b>Declaring results…</b>", "pending", 0);
    await withBusy(async () => {
      try {
        await api(`/campaigns/${c.id}/declare`, {});
        settle(t, `<b>Results declared ✓</b><br>${esc(c.title)}`, "ok");
      } catch (e) {
        settle(t, `<b>Couldn't declare results</b><br>${esc(e.message)}`, "err", 6000);
      }
    });
  }

  async function voterAction(path, label) {
    await withBusy(async () => {
      try {
        const r = await api(path, {});
        toast(`<b>${label}</b>${r.approved !== undefined ? ` · ${r.approved} voter(s)` : ""}`, "ok");
      } catch (e) {
        toast(esc(e.message), "err");
      }
    });
    loadVoters();
  }

  document.addEventListener("click", async (e) => {
    const t = e.target;
    const act = t.closest("[data-act]")?.dataset.act;
    if (act === "back") { current = null; render(); }
    else if (act === "declare") declareResults();
    else if (act === "newcamp") openCampModal();
    else if (act === "copy") {
      const c = campaigns.find((x) => x.id === current);
      try { await navigator.clipboard.writeText(c.myVote.txHash); toast("Transaction hash copied", "ok", 2000); }
      catch { toast(c.myVote.txHash, "info", 8000); }
    }
    const open = t.closest("[data-open]");
    if (open) return openCampaign(Number(open.dataset.open));
    const cand = t.closest("#detailView [data-cand]");
    if (cand) return startVote(Number(cand.dataset.cand));
    const f = t.closest("[data-filter]");
    if (f) { filter = f.dataset.filter; render(); }
    if (t.closest("[data-approve]")) voterAction(`/admin/voters/${t.closest("[data-approve]").dataset.approve}/approve`, "Voter approved and registered on-chain");
    if (t.closest("[data-reject]")) voterAction(`/admin/voters/${t.closest("[data-reject]").dataset.reject}/reject`, "Voter rejected");
  });

  document.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    const el = e.target.closest?.("[data-open], #detailView [data-cand]");
    if (el && el === e.target) { e.preventDefault(); el.click(); }
  });

  $("#approveAllBtn").onclick = () => voterAction("/admin/voters/approve-all", "Voters approved");

  // ---------- New campaign form ----------
  const toLocalInput = (ms) => new Date(ms - new Date(ms).getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  const MAX_CANDIDATES = 10;

  function candRow() {
    return `<div class="cand-row"><span class="mono muted"></span>
      <input name="cname" placeholder="Candidate name" maxlength="40">
      <input name="cparty" placeholder="Party / group (optional)" maxlength="40">
      <button type="button" class="icon-btn" data-remove aria-label="Remove candidate">×</button></div>`;
  }

  function renumber() {
    const rows = $$("#candRows .cand-row");
    rows.forEach((r, i) => {
      $(".mono", r).textContent = pad(i + 1);
      $("[data-remove]", r).disabled = rows.length <= 2;
    });
    $("#addCandBtn").disabled = rows.length >= MAX_CANDIDATES;
  }

  function openCampModal() {
    const f = $("#campForm");
    f.reset();
    const start = Date.now();
    f.start.value = toLocalInput(start);
    f.end.value = toLocalInput(start + 86400000);
    $("#candRows").innerHTML = candRow() + candRow();
    renumber();
    $$(".quick .chip-btn").forEach((b) => b.classList.toggle("active", b.dataset.dur === "86400"));
    $("#campModal").hidden = false;
    f.title.focus();
  }
  const closeCampModal = () => ($("#campModal").hidden = true);

  $("#addCandBtn").onclick = () => {
    $("#candRows").insertAdjacentHTML("beforeend", candRow());
    renumber();
    $$("#candRows [name=cname]").pop().focus();
  };
  $("#candRows").onclick = (e) => {
    const b = e.target.closest("[data-remove]");
    if (b && !b.disabled) { b.parentElement.remove(); renumber(); }
  };
  $$(".quick .chip-btn").forEach((b) => (b.onclick = () => {
    const f = $("#campForm");
    const start = new Date(f.start.value).getTime() || Date.now();
    f.end.value = toLocalInput(start + Number(b.dataset.dur) * 1000);
    $$(".quick .chip-btn").forEach((x) => x.classList.toggle("active", x === b));
  }));
  $("#campForm").end.oninput = () => $$(".quick .chip-btn").forEach((x) => x.classList.remove("active"));
  $("[data-close]", $("#campModal")).onclick = closeCampModal;
  $("#campModal").onclick = (e) => e.target.id === "campModal" && closeCampModal();
  document.addEventListener("keydown", (e) => e.key === "Escape" && !$("#campModal").hidden && closeCampModal());

  $("#campForm").onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target;
    const candidates = $$("#candRows .cand-row")
      .map((r) => ({ name: $("[name=cname]", r).value.trim(), party: $("[name=cparty]", r).value.trim() }))
      .filter((c) => c.name);
    if (candidates.length < 2) return toast("Add at least 2 candidate names", "err");
    const startTime = Math.max(Math.floor(new Date(f.start.value).getTime() / 1000), nowSec());
    const endTime = Math.floor(new Date(f.end.value).getTime() / 1000);
    if (!(endTime > startTime)) return toast("End time must be after the start time", "err");

    const btn = $("button:not([type=button])", f);
    btn.disabled = true;
    const t = toast("<b>Creating campaign…</b><br>Writing it to the blockchain", "pending", 0);
    try {
      const { campaign } = await api("/campaigns", { title: f.title.value, description: f.description.value, startTime, endTime, candidates });
      settle(t, `<b>Campaign created ✓</b><br>${esc(campaign.title)}`, "ok");
      closeCampModal();
      await loadAll();
      openCampaign(campaign.id);
    } catch (err) {
      settle(t, `<b>Couldn't create campaign</b><br>${esc(err.message)}`, "err", 6000);
    } finally {
      btn.disabled = false;
    }
  };

  // ---------- Boot ----------
  async function boot() {
    health();
    if (token) {
      try {
        me = (await api("/me")).user;
        return enterApp();
      } catch {
        setToken(null);
      }
    }
    showAuth();
  }

  setInterval(() => {
    health();
    if (me && !busy) {
      loadAll();
      const tab = activeTab();
      if (tab !== "campaigns") loadTab(tab);
    }
  }, 4000);

  boot();
})();
