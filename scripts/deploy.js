const fs = require("fs");
const path = require("path");
const hre = require("hardhat");

async function main() {
  const voting = await hre.ethers.deployContract("Voting");
  await voting.waitForDeployment();

  const address = await voting.getAddress();
  const { abi } = await hre.artifacts.readArtifact("Voting");
  const { chainId } = await hre.ethers.provider.getNetwork();
  const [admin] = await hre.ethers.getSigners();

  // Hand the address + ABI to the backend
  const config = { address, chainId: Number(chainId), abi };
  const file = process.env.CONTRACT_FILE || path.join(__dirname, "..", "backend", "contract.json");
  fs.writeFileSync(file, JSON.stringify(config, null, 2));

  console.log(`Voting deployed to ${address}`);
  console.log(`Admin wallet:      ${admin.address}`);
  console.log("Config written to backend/contract.json");
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
