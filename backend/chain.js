// Blockchain access: provider, admin wallet, contract reads and transactions
const fs = require("fs");
const path = require("path");
const { ethers } = require("ethers");

const RPC_URL = process.env.RPC_URL || "http://127.0.0.1:8545";
// Hardhat test account #0 = contract deployer = admin. Local test key only, never use on a real network.
const ADMIN_KEY = process.env.ADMIN_PRIVATE_KEY || "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
const CONFIG = process.env.CONTRACT_FILE || path.join(__dirname, "contract.json");
const VOTER_FUNDING = ethers.parseEther("1"); // gas money for each voter wallet

let provider, admin, contract, address, configMtime;
let ready = false;
let message = "Connecting to blockchain...";

const same = (a, b) => !!a && !!b && a.toLowerCase() === b.toLowerCase();

async function rpcReachable() {
  try {
    const r = await fetch(RPC_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }),
    });
    return r.ok;
  } catch {
    return false;
  }
}

async function connect() {
  if (!fs.existsSync(CONFIG)) throw new Error("Contract not deployed. Run: npm run deploy");
  if (!(await rpcReachable())) throw new Error(`Blockchain not reachable at ${RPC_URL}. Run: npm run node`);

  configMtime = fs.statSync(CONFIG).mtimeMs;
  const cfg = JSON.parse(fs.readFileSync(CONFIG, "utf8"));
  provider?.destroy();
  // cacheTimeout -1: always read fresh state (nonces, votes) instead of ethers' 250ms cache
  provider = new ethers.JsonRpcProvider(RPC_URL, cfg.chainId, { staticNetwork: true, cacheTimeout: -1 });
  if ((await provider.getCode(cfg.address)) === "0x") throw new Error("Contract not found on chain. Run: npm run deploy");

  address = cfg.address;
  admin = new ethers.Wallet(ADMIN_KEY, provider);
  contract = new ethers.Contract(cfg.address, cfg.abi, admin);
  if (!same(await contract.admin(), admin.address)) throw new Error("ADMIN_PRIVATE_KEY is not the contract admin");
}

/** Keeps the connection alive; reconnects after node restarts / redeploys and calls onConnect. */
function start(onConnect) {
  const tick = async () => {
    try {
      if (ready && fs.existsSync(CONFIG) && fs.statSync(CONFIG).mtimeMs !== configMtime) ready = false; // redeployed
      if (!ready) {
        await connect();
        await onConnect();
        ready = true;
        message = "ok";
        console.log(`Blockchain connected - contract ${address}`);
      } else if ((await provider.getCode(address)) === "0x") {
        throw new Error("Contract not found on chain. Run: npm run deploy");
      }
    } catch (e) {
      if (ready || message !== e.message) console.warn(`Blockchain: ${e.message}`);
      ready = false;
      message = e.message;
    }
    setTimeout(tick, 3000);
  };
  tick();
}

// Admin transactions run one at a time to keep nonces in order
let queue = Promise.resolve();
function adminTx(send) {
  const run = queue.then(async () => (await send()).wait());
  queue = run.catch(() => {});
  return run;
}

async function registerVoter(wallet) {
  if (await contract.isVoter(wallet)) return;
  if ((await provider.getBalance(wallet)) < VOTER_FUNDING / 10n)
    await adminTx(() => admin.sendTransaction({ to: wallet, value: VOTER_FUNDING }));
  await adminTx(() => contract.registerVoter(wallet));
}

async function createCampaign({ title, description, startTime, endTime, candidates }) {
  const receipt = await adminTx(() =>
    contract.createCampaign(title, description, startTime, endTime, candidates.map((c) => c.name), candidates.map((c) => c.party))
  );
  const log = receipt.logs.map((l) => contract.interface.parseLog(l)).find((l) => l?.name === "CampaignCreated");
  return Number(log.args.campaignId);
}

const declareResults = (id) => adminTx(() => contract.declareResults(id));

async function castVote(privateKey, campaignId, candidateId) {
  const voter = new ethers.Wallet(privateKey, provider);
  const tx = await contract.connect(voter).vote(campaignId, candidateId);
  const receipt = await tx.wait();
  return { txHash: tx.hash, block: receipt.blockNumber };
}

async function getCampaign(id) {
  const [c, list] = await Promise.all([contract.getCampaign(id), contract.getCandidates(id)]);
  return {
    id: Number(c.id),
    title: c.title,
    description: c.description,
    startTime: Number(c.startTime),
    endTime: Number(c.endTime),
    declared: c.resultsDeclared,
    totalVotes: Number(c.totalVotes),
    candidates: list.map((x) => ({ id: Number(x.id), name: x.name, party: x.party, votes: Number(x.voteCount) })),
  };
}

async function getCampaigns() {
  const n = Number(await contract.campaignCount());
  return Promise.all([...Array(n).keys()].map(getCampaign));
}

const blockTimes = new Map();
async function getEvents(limit = 60) {
  const logs = (await contract.queryFilter("*", 0)).filter((l) => l.fragment).slice(-limit).reverse();
  await Promise.all(
    [...new Set(logs.map((l) => l.blockNumber))]
      .filter((b) => !blockTimes.has(b))
      .map(async (b) => blockTimes.set(b, (await provider.getBlock(b)).timestamp))
  );
  return logs.map((l) => ({
    type: l.fragment.name,
    block: l.blockNumber,
    time: blockTimes.get(l.blockNumber),
    txHash: l.transactionHash,
    campaignId: l.args.campaignId === undefined ? null : Number(l.args.campaignId),
    title: l.args.title ?? null,
    voter: l.args.voter ?? null,
  }));
}

module.exports = {
  start,
  isReady: () => ready,
  status: () => message,
  address: () => address,
  adminAddress: () => admin?.address,
  blockNumber: () => provider.getBlockNumber(),
  isVoter: (w) => contract.isVoter(w),
  hasVoted: (id, w) => contract.hasVoted(id, w),
  registerVoter,
  createCampaign,
  declareResults,
  castVote,
  getCampaign,
  getCampaigns,
  getEvents,
};
