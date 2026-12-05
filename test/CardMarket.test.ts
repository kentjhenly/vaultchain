import { expect } from "chai";
import { ethers } from "hardhat";
import { loadFixture } from "@nomicfoundation/hardhat-toolbox/network-helpers";

const State = { Vaulted: 2, Listed: 3 };
const PRICE = ethers.parseEther("1");
const cert = (s: string) => ethers.encodeBytes32String(s);

describe("CardMarket", () => {
  // alice owns token 1, bob owns token 2, both vaulted and approved for the market
  async function deploy() {
    const [admin, operator, alice, bob, carol] = await ethers.getSigners();
    const cards = await ethers.deployContract("VaultCards", [admin.address]);
    const market = await ethers.deployContract("CardMarket", [await cards.getAddress()]);
    await cards.grantRole(await cards.VAULT_OPERATOR_ROLE(), operator.address);
    await cards.setMarket(await market.getAddress());
    for (const [who, id] of [[alice, "A-1"], [bob, "B-2"]] as const) {
      await cards.connect(who).submitCard(cert(id), `ipfs://${id}`);
      await cards.connect(who).setApprovalForAll(await market.getAddress(), true);
    }
    await cards.connect(operator).verifyAndVault(1);
    await cards.connect(operator).verifyAndVault(2);
    return { cards, market, admin, operator, alice, bob, carol };
  }

  async function listed() {
    const f = await deploy();
    await f.market.connect(f.alice).list(1, PRICE);
    return f;
  }

  describe("list / cancel", () => {
    it("escrows the token and marks it Listed", async () => {
      const { cards, market, alice } = await loadFixture(deploy);
      await expect(market.connect(alice).list(1, PRICE)).to.emit(market, "Listed").withArgs(1, alice.address, PRICE);
      expect(await cards.ownerOf(1)).to.equal(await market.getAddress());
      expect(await cards.stateOf(1)).to.equal(State.Listed);
      const l = await market.listings(1);
      expect(l.seller).to.equal(alice.address);
      expect(l.price).to.equal(PRICE);
    });

    it("rejects zero price and non-owners", async () => {
      const { market, alice, bob } = await loadFixture(deploy);
      await expect(market.connect(alice).list(1, 0)).to.be.revertedWithCustomError(market, "ZeroPrice");
      await expect(market.connect(bob).list(1, PRICE)).to.be.revertedWithCustomError(market, "NotTokenOwner");
    });

    it("an approved operator cannot list someone else's card", async () => {
      const { cards, market, alice, carol } = await loadFixture(deploy);
      await cards.connect(alice).approve(carol.address, 1);
      await expect(market.connect(carol).list(1, PRICE)).to.be.revertedWithCustomError(market, "NotTokenOwner");
    });

    it("seller can cancel and gets the token back as Vaulted", async () => {
      const { cards, market, alice } = await loadFixture(listed);
      await expect(market.connect(alice).cancel(1)).to.emit(market, "Cancelled").withArgs(1, alice.address);
      expect(await cards.ownerOf(1)).to.equal(alice.address);
      expect(await cards.stateOf(1)).to.equal(State.Vaulted);
    });

    it("blocks cancel by non-seller", async () => {
      const { market, bob } = await loadFixture(listed);
      await expect(market.connect(bob).cancel(1)).to.be.revertedWithCustomError(market, "NotSeller").withArgs(1);
    });

    it("a listed card cannot be redeemed", async () => {
      const { cards, alice } = await loadFixture(listed);
      await expect(cards.connect(alice).redeem(1)).to.be.revertedWithCustomError(cards, "InvalidState");
    });
  });

  describe("buy / withdraw", () => {
    it("transfers the token and credits the seller", async () => {
      const { cards, market, alice, bob } = await loadFixture(listed);
      await expect(market.connect(bob).buy(1, { value: PRICE }))
        .to.emit(market, "Sold")
        .withArgs(1, alice.address, bob.address, PRICE);
      expect(await cards.ownerOf(1)).to.equal(bob.address);
      expect(await cards.stateOf(1)).to.equal(State.Vaulted);
      expect(await market.pending(alice.address)).to.equal(PRICE);
      expect((await market.listings(1)).seller).to.equal(ethers.ZeroAddress);
    });

    it("rejects wrong price", async () => {
      const { market, bob } = await loadFixture(listed);
      await expect(market.connect(bob).buy(1, { value: PRICE - 1n }))
        .to.be.revertedWithCustomError(market, "WrongPrice")
        .withArgs(PRICE, PRICE - 1n);
      await expect(market.connect(bob).buy(1, { value: PRICE + 1n })).to.be.revertedWithCustomError(
        market,
        "WrongPrice",
      );
    });

    it("rejects buying an unlisted token", async () => {
      const { market, bob } = await loadFixture(deploy);
      await expect(market.connect(bob).buy(1, { value: PRICE })).to.be.revertedWithCustomError(market, "NotListed");
    });

    it("seller withdraws proceeds exactly once", async () => {
      const { market, alice, bob } = await loadFixture(listed);
      await market.connect(bob).buy(1, { value: PRICE });
      await expect(market.connect(alice).withdraw()).to.changeEtherBalances([alice, market], [PRICE, -PRICE]);
      expect(await market.pending(alice.address)).to.equal(0);
      await expect(market.connect(alice).withdraw()).to.be.revertedWithCustomError(market, "NothingToWithdraw");
    });
  });

  describe("reentrancy", () => {
    async function withAttacker() {
      const f = await deploy();
      const attacker = await ethers.deployContract("Attacker", [await f.cards.getAddress(), await f.market.getAddress()]);
      return { ...f, attacker };
    }

    it("blocks re-entering buy from onERC721Received", async () => {
      const { market, alice, bob, attacker } = await loadFixture(withAttacker);
      await market.connect(alice).list(1, PRICE);
      await market.connect(bob).list(2, PRICE);
      await expect(attacker.attackBuy(1, 2, { value: PRICE })).to.be.revertedWithCustomError(
        market,
        "ReentrancyGuardReentrantCall",
      );
    });

    it("blocks re-entering withdraw from receive", async () => {
      const { cards, market, operator, bob, attacker } = await loadFixture(withAttacker);
      await attacker.submit(cert("ATK"));
      await cards.connect(operator).verifyAndVault(3);
      await attacker.list(3, PRICE);
      await market.connect(bob).buy(3, { value: PRICE });
      await expect(attacker.attackWithdraw()).to.be.revertedWithCustomError(market, "TransferFailed");
      expect(await market.pending(await attacker.getAddress())).to.equal(PRICE);
    });
  });

  describe("swap", () => {
    async function offered() {
      const f = await deploy();
      await f.market.connect(f.alice).offerSwap(1, 2);
      return f;
    }

    it("escrows the offered token", async () => {
      const { cards, market, alice } = await loadFixture(deploy);
      await expect(market.connect(alice).offerSwap(1, 2)).to.emit(market, "SwapOffered").withArgs(1, alice.address, 1, 2);
      expect(await cards.ownerOf(1)).to.equal(await market.getAddress());
      expect(await market.offerCount()).to.equal(1);
    });

    it("rejects offers by non-owners, for the same token, or for missing tokens", async () => {
      const { cards, market, alice, bob } = await loadFixture(deploy);
      await expect(market.connect(bob).offerSwap(1, 2)).to.be.revertedWithCustomError(market, "NotTokenOwner");
      await expect(market.connect(alice).offerSwap(1, 1)).to.be.revertedWithCustomError(market, "SameToken");
      await expect(market.connect(alice).offerSwap(1, 99)).to.be.revertedWithCustomError(
        cards,
        "ERC721NonexistentToken",
      );
    });

    it("accept swaps both tokens atomically", async () => {
      const { cards, market, alice, bob } = await loadFixture(offered);
      await expect(market.connect(bob).acceptSwap(1)).to.emit(market, "SwapAccepted").withArgs(1, bob.address);
      expect(await cards.ownerOf(1)).to.equal(bob.address);
      expect(await cards.ownerOf(2)).to.equal(alice.address);
      expect(await cards.stateOf(1)).to.equal(State.Vaulted);
      expect(await cards.stateOf(2)).to.equal(State.Vaulted);
      await expect(market.connect(bob).acceptSwap(1)).to.be.revertedWithCustomError(market, "NoSuchOffer");
    });

    it("blocks accept by a non-owner of the wanted token", async () => {
      const { market, carol } = await loadFixture(offered);
      await expect(market.connect(carol).acceptSwap(1))
        .to.be.revertedWithCustomError(market, "NotTokenOwner")
        .withArgs(2);
    });

    it("offerer can cancel; others cannot", async () => {
      const { cards, market, alice, bob } = await loadFixture(offered);
      await expect(market.connect(bob).cancelSwap(1)).to.be.revertedWithCustomError(market, "NotOfferer");
      await expect(market.connect(alice).cancelSwap(1)).to.emit(market, "SwapCancelled").withArgs(1);
      expect(await cards.ownerOf(1)).to.equal(alice.address);
      await expect(market.connect(alice).cancelSwap(1)).to.be.revertedWithCustomError(market, "NoSuchOffer");
    });
  });
});
