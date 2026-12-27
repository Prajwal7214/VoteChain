// One command for local development: blockchain node + contract (if missing) + backend
const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");

const ROOT = path.join(__dirname, "..");
const RPC_URL = "http://127.0.0.1:8545";
const CONFIG = path.join(ROOT, "backend", "contract.json");
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function rpc(method, params = []) {
  try {
    const r = await fetch(RPC_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    return (await r.json()).result;
  } catch {
    return undefined;
  }
}

async function contractDeployed() {
  if (!fs.existsSync(CONFIG)) return false;
  const { address } = JSON.parse(fs.readFileSync(CONFIG, "utf8"));
  const code = await rpc("eth_getCode", [address, "latest"]);
  return !!code && code !== "0x";
}

const run = (cmd, args, stdio = "inherit") => spawn(cmd, args, { cwd: ROOT, stdio, shell: true });

(async () => {
  let node;
  if ((await rpc("eth_chainId")) === undefined) {
    console.log("Starting Hardhat node on 8545...");
    node = run("npx", ["hardhat", "node"], ["ignore", "ignore", "inherit"]);
    while ((await rpc("eth_chainId")) === undefined) await wait(500);
  } else {
    console.log("Using the blockchain already running on 8545");
  }

  if (!(await contractDeployed())) {
    const code = await new Promise((res) => run("npx", ["hardhat", "run", "scripts/deploy.js", "--network", "localhost"]).on("exit", res));
    if (code) process.exit(code);
  }

  const server = run("node", ["--disable-warning=ExperimentalWarning", "backend/server.js"]);
  const stop = () => { server.kill(); node?.kill(); process.exit(); };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  server.on("exit", stop);
})();
