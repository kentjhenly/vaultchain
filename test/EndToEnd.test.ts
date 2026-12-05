import { expect } from "chai";
import { ethers } from "hardhat";
import { loadFixture } from "@nomicfoundation/hardhat-toolbox/network-helpers";

const State = { Submitted: 1, Vaulted: 2, Listed: 3, Redeemed: 4 };

describe("End to end: submit -> vault -> list -> buy -> redeem", () => {
  async function deploy() {
    const [admin, operator, alice, bob] = await ethers.getSigners();
    const cards = await ethers.deployContract("VaultCards", [admin.address]);
    const market = await ethers.deployContract("CardMarket", [await cards.getAddress()]);
    await cards.grantRole(await cards.VAULT_OPERATOR_ROLE(), operator.address);
    await cards.setMarket(await market.getAddress());
    return { cards, market, operator, alice, bob };
  }

  it("runs the full custody lifecycle and the log rebuilds the history", async () => {
    const { cards, market, operator, alice, bob } = await loadFixture(deploy);
    const marketAddr = await market.getAddress();
    const price = ethers.parseEther("0.5");
    const certId = ethers.encodeBytes32String("PSA-12345678");

    await expect(cards.connect(alice).submitCard(certId, "ipfs://charizard"))
      .to.emit(cards, "CardSubmitted")
      .withArgs(1, alice.address, certId, "ipfs://charizard");
    expect(await cards.stateOf(1)).to.equal(State.Submitted);

    await expect(cards.connect(operator).verifyAndVault(1)).to.emit(cards, "CardVaulted");
    expect(await cards.stateOf(1)).to.equal(State.Vaulted);

    await cards.connect(alice).approve(marketAddr, 1);
    await expect(market.connect(alice).list(1, price)).to.emit(cards, "CardListed").withArgs(1, alice.address);
    expect(await cards.stateOf(1)).to.equal(State.Listed);

    await expect(market.connect(bob).buy(1, { value: price }))
      .to.emit(cards, "CardDelisted")
      .withArgs(1, bob.address);
    expect(await cards.ownerOf(1)).to.equal(bob.address);
    expect(await cards.stateOf(1)).to.equal(State.Vaulted);

    await expect(market.connect(alice).withdraw()).to.changeEtherBalance(alice, price);

    await expect(cards.connect(bob).redeem(1)).to.emit(cards, "CardRedeemed").withArgs(1, bob.address);
    expect(await cards.stateOf(1)).to.equal(State.Redeemed);
    expect(await cards.balanceOf(bob.address)).to.equal(0);

    // custody history from logs, as the frontend does it
    const names = ["CardSubmitted", "CardVaulted", "CardListed", "CardDelisted", "CardRedeemed"] as const;
    const logs = (await Promise.all(names.map((n) => cards.queryFilter(cards.filters[n](1)))))
      .flat()
      .sort((a, b) => a.blockNumber - b.blockNumber || a.index - b.index);
    expect(logs.map((l) => l.fragment.name)).to.deep.equal([...names]);
  });
});
