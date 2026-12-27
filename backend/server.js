// VoteChain backend: REST API + static frontend
const path = require("path");
const crypto = require("crypto");
const express = require("express");
const { ethers } = require("ethers");
const { db, hashPassword, checkPassword, encrypt, decrypt } = require("./db");
const chain = require("./chain");

const PORT = process.env.PORT || 3000;
const SESSION_MS = 7 * 24 * 60 * 60 * 1000;
const now = () => Math.floor(Date.now() / 1000);

class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const fail = (status, message) => { throw new ApiError(status, message); };

// ---------- Users & sessions ----------
const sql = {
  userById: db.prepare("SELECT * FROM users WHERE id = ?"),
  userByName: db.prepare("SELECT * FROM users WHERE username = ?"),
  userByVoterId: db.prepare("SELECT id FROM users WHERE voter_id = ?"),
  insertUser: db.prepare(`INSERT INTO users (username, name, voter_id, password_hash, role, status, wallet_address, wallet_key, created_at)
                          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`),
  setStatus: db.prepare("UPDATE users SET status = ? WHERE id = ?"),
  voters: db.prepare("SELECT * FROM users WHERE role = 'voter' ORDER BY created_at DESC"),
  approvedVoters: db.prepare("SELECT * FROM users WHERE role = 'voter' AND status = 'approved'"),
  countApproved: db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'voter' AND status = 'approved'"),
  countPending: db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'voter' AND status = 'pending'"),
  userByWallet: db.prepare("SELECT name, username FROM users WHERE wallet_address = ? COLLATE NOCASE"),
  insertSession: db.prepare("INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)"),
  session: db.prepare("SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ? AND s.expires_at > ?"),
  deleteSession: db.prepare("DELETE FROM sessions WHERE token = ?"),
  insertReceipt: db.prepare("INSERT INTO receipts (user_id, campaign_id, tx_hash, block, created_at) VALUES (?, ?, ?, ?, ?)"),
  receiptsOf: db.prepare("SELECT * FROM receipts WHERE user_id = ? ORDER BY created_at DESC"),
  allReceipts: db.prepare("SELECT r.*, u.wallet_address FROM receipts r JOIN users u ON u.id = r.user_id"),
  deleteReceipt: db.prepare("DELETE FROM receipts WHERE user_id = ? AND campaign_id = ?"),
};

const publicUser = (u) => ({
  id: u.id, username: u.username, name: u.name, voterId: u.voter_id,
  role: u.role, status: u.status, wallet: u.wallet_address, createdAt: u.created_at,
});

function createSession(user) {
  const token = crypto.randomBytes(32).toString("hex");
  sql.insertSession.run(token, user.id, Date.now() + SESSION_MS);
  return { token, user: publicUser(user) };
}

function seedAdmin() {
  if (db.prepare("SELECT id FROM users WHERE role = 'admin'").get()) return;
  const username = process.env.ADMIN_USER || "admin";
  const password = process.env.ADMIN_PASSWORD || "admin123";
  sql.insertUser.run(username, "Election Admin", null, hashPassword(password), "admin", "approved", null, null, now());
  console.log(`Admin account created: ${username} / ${password}`);
}

// After a node restart / redeploy: re-register approved voters and drop stale receipts
async function syncChain() {
  let registered = 0, dropped = 0;
  for (const u of sql.approvedVoters.all()) {
    if (!(await chain.isVoter(u.wallet_address))) { await chain.registerVoter(u.wallet_address); registered++; }
  }
  for (const r of sql.allReceipts.all()) {
    if (!(await chain.hasVoted(r.campaign_id, r.wallet_address))) { sql.deleteReceipt.run(r.user_id, r.campaign_id); dropped++; }
  }
  if (registered || dropped) console.log(`Synced with chain: ${registered} voter(s) re-registered, ${dropped} stale receipt(s) removed`);
}

// ---------- Campaign view model ----------
function statusOf(c) {
  const t = now();
  return c.declared ? "declared" : t < c.startTime ? "upcoming" : t < c.endTime ? "active" : "closed";
}

async function campaignView(c, user, receipts) {
  const status = statusOf(c);
  const showCounts = user.role === "admin" || status === "declared";
  const view = {
    ...c,
    status,
    showCounts,
    candidates: c.candidates.map((x) => (showCounts ? x : { ...x, votes: null })),
    myVote: null,
    winner: null,
  };
  if (user.role === "voter") {
    const r = receipts.get(c.id);
    const voted = r ? true : user.status === "approved" ? await chain.hasVoted(c.id, user.wallet_address) : false;
    view.myVote = { voted, txHash: r?.tx_hash ?? null, block: r?.block ?? null };
  }
  if (status === "declared") {
    const max = Math.max(...c.candidates.map((x) => x.votes));
    const top = c.candidates.filter((x) => x.votes === max);
    view.winner = max === 0 ? { names: [], votes: 0, tie: false } : { names: top.map((x) => x.name), votes: max, tie: top.length > 1 };
  }
  return view;
}

const receiptMap = (user) => new Map(sql.receiptsOf.all(user.id).map((r) => [r.campaign_id, r]));

async function loadCampaign(id, user) {
  const n = Number(id);
  if (!Number.isInteger(n) || n < 0) fail(404, "Campaign not found");
  const c = await chain.getCampaign(n).catch(() => fail(404, "Campaign not found"));
  return campaignView(c, user, receiptMap(user));
}

// ---------- Validation ----------
const str = (v, max) => (typeof v === "string" ? v.trim().slice(0, max) : "");

function validateCampaign(body) {
  const title = str(body.title, 80);
  const description = str(body.description, 500);
  const startTime = Math.floor(Number(body.startTime)) || now();
  const endTime = Math.floor(Number(body.endTime));
  const candidates = (Array.isArray(body.candidates) ? body.candidates : [])
    .map((c) => ({ name: str(c?.name, 40), party: str(c?.party, 40) }))
    .filter((c) => c.name);

  if (!title) fail(400, "Title is required");
  if (!endTime || endTime <= startTime) fail(400, "End time must be after the start time");
  if (endTime <= now() + 30) fail(400, "End time must be in the future");
  if (candidates.length < 2) fail(400, "Add at least 2 candidates");
  if (candidates.length > 10) fail(400, "Maximum 10 candidates");
  if (new Set(candidates.map((c) => c.name.toLowerCase())).size !== candidates.length) fail(400, "Candidate names must be unique");
  return { title, description, startTime, endTime, candidates };
}

// ---------- App ----------
const app = express();
app.use(express.json({ limit: "100kb" }));
app.use(express.static(path.join(__dirname, "..", "frontend")));

const wrap = (fn) => (req, res, next) =>
  Promise.resolve(fn(req, res)).then((data) => res.json(data ?? { ok: true })).catch(next);

function auth(req, res, next) {
  const token = (req.get("authorization") || "").replace(/^Bearer\s+/i, "");
  const user = token && sql.session.get(token, Date.now());
  if (!user) return res.status(401).json({ error: "Please log in" });
  req.user = user;
  req.token = token;
  next();
}
const adminOnly = (req, res, next) => (req.user.role === "admin" ? next() : res.status(403).json({ error: "Admin only" }));
const needChain = (req, res, next) => (chain.isReady() ? next() : res.status(503).json({ error: chain.status() }));

// Health
app.get("/api/health", wrap(async () => ({
  chain: chain.isReady(),
  message: chain.status(),
  contract: chain.isReady() ? chain.address() : null,
  block: chain.isReady() ? await chain.blockNumber() : null,
})));

// Auth
app.post("/api/auth/register", wrap(async (req) => {
  const name = str(req.body?.name, 60);
  const voterId = str(req.body?.voterId, 30);
  const username = str(req.body?.username, 20);
  const password = typeof req.body?.password === "string" ? req.body.password : "";
  if (!name || !voterId) fail(400, "Name and voter ID are required");
  if (!/^[A-Za-z0-9_]{3,20}$/.test(username)) fail(400, "Username: 3–20 letters, numbers or _");
  if (password.length < 6) fail(400, "Password must be at least 6 characters");
  if (sql.userByName.get(username)) fail(409, "Username already taken");
  if (sql.userByVoterId.get(voterId)) fail(409, "Voter ID already registered");

  const wallet = ethers.Wallet.createRandom();
  const { lastInsertRowid } = sql.insertUser.run(
    username, name, voterId, hashPassword(password), "voter", "pending", wallet.address, encrypt(wallet.privateKey), now()
  );
  return createSession(sql.userById.get(lastInsertRowid));
}));

app.post("/api/auth/login", wrap(async (req) => {
  const user = sql.userByName.get(str(req.body?.username, 20));
  if (!user || !checkPassword(String(req.body?.password ?? ""), user.password_hash)) fail(401, "Wrong username or password");
  return createSession(user);
}));

app.post("/api/auth/logout", auth, wrap(async (req) => { sql.deleteSession.run(req.token); }));
app.get("/api/me", auth, wrap(async (req) => ({ user: publicUser(req.user) })));

// Campaigns
app.get("/api/campaigns", auth, needChain, wrap(async (req) => {
  const receipts = receiptMap(req.user);
  const campaigns = await Promise.all((await chain.getCampaigns()).map((c) => campaignView(c, req.user, receipts)));
  const stats = { voters: sql.countApproved.get().n };
  if (req.user.role === "admin") stats.pending = sql.countPending.get().n;
  return { campaigns, stats };
}));

app.get("/api/campaigns/:id", auth, needChain, wrap(async (req) => ({ campaign: await loadCampaign(req.params.id, req.user) })));

app.post("/api/campaigns", auth, adminOnly, needChain, wrap(async (req) => {
  const id = await chain.createCampaign(validateCampaign(req.body || {}));
  return { campaign: await loadCampaign(id, req.user) };
}));

app.post("/api/campaigns/:id/declare", auth, adminOnly, needChain, wrap(async (req) => {
  const c = await loadCampaign(req.params.id, req.user);
  if (c.status === "declared") fail(400, "Results already declared");
  if (c.status === "upcoming") fail(400, "Voting hasn't started yet");
  await chain.declareResults(c.id);
  return { campaign: await loadCampaign(c.id, req.user) };
}));

const voting = new Set(); // users with a vote in flight
app.post("/api/campaigns/:id/vote", auth, needChain, wrap(async (req) => {
  const u = req.user;
  if (u.role !== "voter") fail(403, "Only voters can vote");
  if (u.status !== "approved") fail(403, "Your account is not approved yet");
  if (voting.has(u.id)) fail(429, "Your previous vote is still being processed");

  const c = await loadCampaign(req.params.id, u);
  const candidateId = Number(req.body?.candidateId);
  if (c.status !== "active") fail(400, c.status === "upcoming" ? "Voting hasn't started yet" : "Voting is closed");
  if (c.myVote.voted) fail(400, "You have already voted in this campaign");
  if (!c.candidates.some((x) => x.id === candidateId)) fail(400, "Invalid candidate");

  voting.add(u.id);
  try {
    const receipt = await chain.castVote(decrypt(u.wallet_key), c.id, candidateId);
    sql.insertReceipt.run(u.id, c.id, receipt.txHash, receipt.block, now());
    return { receipt };
  } finally {
    voting.delete(u.id);
  }
}));

app.get("/api/my/votes", auth, needChain, wrap(async (req) => {
  const rows = sql.receiptsOf.all(req.user.id);
  const titles = new Map((await chain.getCampaigns()).map((c) => [c.id, c.title]));
  return { votes: rows.map((r) => ({ campaignId: r.campaign_id, title: titles.get(r.campaign_id) ?? "—", txHash: r.tx_hash, block: r.block, time: r.created_at })) };
}));

app.get("/api/activity", auth, needChain, wrap(async (req) => {
  const titles = new Map((await chain.getCampaigns()).map((c) => [c.id, c.title]));
  const events = (await chain.getEvents()).map((e) => {
    const who = e.voter && sql.userByWallet.get(e.voter);
    return {
      ...e,
      title: e.title ?? (e.campaignId !== null ? titles.get(e.campaignId) : null),
      voterName: req.user.role === "admin" && who ? who.name : null,
    };
  });
  return { events };
}));

// Admin: voter management
app.get("/api/admin/voters", auth, adminOnly, wrap(async () => ({ voters: sql.voters.all().map(publicUser) })));

async function approve(user) {
  if (!user || user.role !== "voter") fail(404, "Voter not found");
  if (user.status === "approved") fail(400, "Already approved");
  await chain.registerVoter(user.wallet_address);
  sql.setStatus.run("approved", user.id);
}

app.post("/api/admin/voters/:id/approve", auth, adminOnly, needChain, wrap(async (req) => {
  await approve(sql.userById.get(Number(req.params.id)));
}));

app.post("/api/admin/voters/approve-all", auth, adminOnly, needChain, wrap(async () => {
  const pending = sql.voters.all().filter((u) => u.status === "pending");
  for (const u of pending) await approve(u);
  return { approved: pending.length };
}));

app.post("/api/admin/voters/:id/reject", auth, adminOnly, wrap(async (req) => {
  const user = sql.userById.get(Number(req.params.id));
  if (!user || user.role !== "voter") fail(404, "Voter not found");
  if (user.status !== "pending") fail(400, "Only pending voters can be rejected");
  sql.setStatus.run("rejected", user.id);
}));

// Errors
app.use("/api", (req, res) => res.status(404).json({ error: "Not found" }));
app.use((err, req, res, next) => {
  if (err instanceof ApiError) return res.status(err.status).json({ error: err.message });
  if (err.type === "entity.parse.failed") return res.status(400).json({ error: "Invalid JSON" });
  if (err.code === "CALL_EXCEPTION" && err.reason) return res.status(400).json({ error: err.reason });
  console.error(err);
  res.status(500).json({ error: err.shortMessage || err.message || "Server error" });
});

seedAdmin();
db.prepare("DELETE FROM sessions WHERE expires_at < ?").run(Date.now());
chain.start(syncChain);
app.listen(PORT, () => console.log(`VoteChain running at http://localhost:${PORT}`));
