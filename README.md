# VoteChain: Decentralized E-Voting dApp

Blockchain Technology mini project. An e-voting system where the voting rules and every vote live in an Ethereum smart contract, with a Node.js backend for accounts and a simple web UI.

**Stack:** Solidity 0.8.24 · Hardhat (local blockchain) · Node.js + Express · SQLite (`node:sqlite`) · ethers.js v6 · HTML/CSS/JS

## Features
**Admin**
- Creates voting campaigns: title, description, start/end time, 2–10 candidates
- Approves or rejects voter sign-ups (approval registers the voter's wallet on-chain)
- Sees a live vote count, declares results (closes voting early if still open)

**Voter**
- Signs up with name, voter ID, username and password (no MetaMask needed)
- Votes once per campaign after approval; gets a receipt (block number + tx hash)
- Results stay locked until the admin declares them

**Everyone**
- Live countdowns and status: Upcoming → Live → Awaiting results → Results declared
- Ledger tab: every on-chain event with block number and tx hash
- Black & white UI with lime accent, light/dark mode, mobile friendly

## Architecture
```
Browser (frontend/)  ──REST/JSON──▶  Express backend (backend/)  ──ethers.js──▶  Voting.sol on Hardhat node
                                     │ SQLite: users, sessions, vote receipts
                                     │ one encrypted wallet per voter
```
- **Smart contract** (`contracts/Voting.sol`) enforces the rules: only registered wallets vote, one vote per campaign, only inside the time window, only the admin creates campaigns and declares results.
- **Backend** stores accounts (scrypt-hashed passwords) and gives each voter a custodial Ethereum wallet (private key AES-256-GCM encrypted). Votes are signed with the voter's own wallet, so each vote on-chain comes from a different address.
- The backend never stores which candidate a voter picked. It stores only the transaction hash as a receipt.
- If the blockchain restarts, the backend automatically re-registers approved voters on the new contract.

## Project structure
```
contracts/Voting.sol     Smart contract
test/Voting.js           Contract tests (9)
scripts/deploy.js        Deploys contract, writes backend/contract.json
scripts/dev.js           One command: node + deploy (if needed) + backend
scripts/seed.js          Demo voters and campaigns
backend/server.js        Express REST API + serves the frontend
backend/chain.js         Blockchain access (ethers.js)
backend/db.js            SQLite schema, password + key crypto
frontend/                index.html, style.css, app.js
```

## Run it
Requires **Node.js 22.5+** (for built-in SQLite).

```bash
npm install
```
```bash
npm run dev
```
Open http://localhost:3000 and keep the terminal running.

Optional, in a second terminal: add demo voters and campaigns.
```bash
npm run seed
```

| Login | Username | Password |
|---|---|---|
| Admin | `admin` | `admin123` |
| Demo voters (after seed) | `aarav`, `diya`, `kabir`, `ananya`, `vihaan`, `isha` | `voter123` |

Run contract tests:
```bash
npm test
```

> Stopping `npm run dev` stops the blockchain too, so campaigns and votes reset. Accounts stay in `backend/data/evoting.db`. Delete that folder to reset everything.

Manual alternative to `npm run dev`: `npm run node` (terminal 1), then `npm run deploy` and `npm start` (terminal 2).

## Demo flow
1. Log in as **admin** → **+ New campaign** → add title, time window, candidates → **Create campaign**.
2. In a private window, **Sign up as voter** → the account shows *Waiting for approval*.
3. Admin → **Voters** tab → **Approve** (registers the wallet on the blockchain).
4. Voter → open the live campaign → tap a candidate → **Cast vote** → receipt appears.
5. Admin → open the campaign → **Declare results** → everyone sees the winner.
6. **Ledger** tab shows each step as a blockchain event.

## REST API
| Method | Path | Who |
|---|---|---|
| POST | `/api/auth/register` · `/api/auth/login` · `/api/auth/logout` | public / user |
| GET | `/api/me` | user |
| GET | `/api/campaigns` · `/api/campaigns/:id` | user |
| POST | `/api/campaigns` | admin |
| POST | `/api/campaigns/:id/declare` | admin |
| POST | `/api/campaigns/:id/vote` `{ candidateId }` | approved voter |
| GET | `/api/my/votes` | voter |
| GET | `/api/activity` | user |
| GET | `/api/admin/voters` | admin |
| POST | `/api/admin/voters/:id/approve` · `/reject` · `/api/admin/voters/approve-all` | admin |
| GET | `/api/health` | public |

Auth: `Authorization: Bearer <token>` from login.

## Configuration (optional env vars)
`PORT` (3000) · `RPC_URL` (http://127.0.0.1:8545) · `APP_SECRET` (wallet-key encryption secret) · `ADMIN_USER` / `ADMIN_PASSWORD` (first-run admin) · `ADMIN_PRIVATE_KEY` (defaults to Hardhat test account #0)

## Limitations
- Custodial wallets: the backend holds voters' keys, so voters trust the server operator. Production systems would use voter-held wallets or MetaMask.
- On-chain data is public. Which wallet voted is visible, and with effort, its choice can be read from the transaction. Secret ballots need commit-reveal or zero-knowledge proofs.
- The default keys and secrets are for local development only.
