import { ethers, network, artifacts } from "hardhat";
import fs from "fs";
import path from "path";

// Hardhat account #0 = admin/deployer, #1 = vault operator. Collectors use #2, #3...
async function main() {
  const [admin, operator] = await ethers.getSigners();

  const cards = await ethers.deployContract("VaultCards", [admin.address]);
  await cards.waitForDeployment();
  const market = await ethers.deployContract("CardMarket", [await cards.getAddress()]);
  await market.waitForDeployment();

  await (await cards.grantRole(await cards.VAULT_OPERATOR_ROLE(), operator.address)).wait();
  await (await cards.setMarket(await market.getAddress())).wait();

  const out = {
    chainId: Number(network.config.chainId ?? 31337),
    operator: operator.address,
    VaultCards: { address: await cards.getAddress(), abi: (await artifacts.readArtifact("VaultCards")).abi },
    CardMarket: { address: await market.getAddress(), abi: (await artifacts.readArtifact("CardMarket")).abi },
  };
  const file = path.join(__dirname, "..", "frontend", "src", "deployments.json");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(out, null, 2));

  console.log(`VaultCards  ${out.VaultCards.address}`);
  console.log(`CardMarket  ${out.CardMarket.address}`);
  console.log(`Operator    ${operator.address} (Hardhat account #1)`);
  console.log(`Wrote ${path.relative(process.cwd(), file)}`);
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
