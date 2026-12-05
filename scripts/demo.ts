import { ethers } from "hardhat";
import fs from "fs";
import path from "path";
import type { VaultCards, CardMarket } from "../typechain-types";

// Scripted full flow against the contracts written by deploy.ts:
// Alice (#2) submits -> operator (#1) vaults -> Alice lists -> Bob (#3) buys -> Alice withdraws -> Bob redeems.
const STATES = ["None", "Submitted", "Vaulted", "Listed", "Redeemed", "Rejected"];

async function main() {
  const file = path.join(__dirname, "..", "frontend", "src", "deployments.json");
  if (!fs.existsSync(file)) throw new Error("Run scripts/deploy.ts first");
  const d = JSON.parse(fs.readFileSync(file, "utf8"));
  const [, operator, alice, bob] = await ethers.getSigners();
  const cards = (await ethers.getContractAt("VaultCards", d.VaultCards.address)) as unknown as VaultCards;
  const market = (await ethers.getContractAt("CardMarket", d.CardMarket.address)) as unknown as CardMarket;

  const step = async (label: string, tx: Promise<{ wait: () => Promise<unknown> }>) => {
    await (await tx).wait();
    console.log(`✔ ${label}`);
  };
  const show = async (id: bigint) => console.log(`   card #${id} state: ${STATES[Number(await cards.stateOf(id))]}`);

  const certNo = `PSA-${Date.now() % 1e8}`;
  const price = ethers.parseEther("0.5");
  console.log(`\nVaultchain demo — card cert ${certNo}\n`);

  await step(`Alice ${alice.address} submits card`, cards.connect(alice).submitCard(ethers.encodeBytes32String(certNo), "Charizard Base Set PSA 9"));
  const id = await cards.cardCount();
  await show(id);

  await step(`Operator ${operator.address} verifies and vaults #${id}`, cards.connect(operator).verifyAndVault(id));
  await show(id);

  await step("Alice approves the market", cards.connect(alice).approve(d.CardMarket.address, id));
  await step(`Alice lists #${id} for ${ethers.formatEther(price)} ETH`, market.connect(alice).list(id, price));
  await show(id);

  await step(`Bob ${bob.address} buys #${id}`, market.connect(bob).buy(id, { value: price }));
  console.log(`   owner: ${await cards.ownerOf(id)}`);
  await show(id);

  console.log(`   Alice pending: ${ethers.formatEther(await market.pending(alice.address))} ETH`);
  await step("Alice withdraws proceeds", market.connect(alice).withdraw());

  await step(`Bob redeems #${id} (token burned, physical card released)`, cards.connect(bob).redeem(id));
  await show(id);

  console.log("\nCustody history from events:");
  const names = ["CardSubmitted", "CardVaulted", "CardListed", "CardDelisted", "CardRedeemed"] as const;
  const logs = (await Promise.all(names.map((n) => cards.queryFilter(cards.filters[n](id)))))
    .flat()
    .sort((a, b) => a.blockNumber - b.blockNumber || a.index - b.index);
  for (const l of logs) console.log(`   block ${l.blockNumber}: ${l.fragment.name}`);
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
