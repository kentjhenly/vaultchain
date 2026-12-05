import { expect } from "chai";
import { ethers } from "hardhat";
import { loadFixture } from "@nomicfoundation/hardhat-toolbox/network-helpers";

const State = { None: 0, Submitted: 1, Vaulted: 2, Listed: 3, Redeemed: 4, Rejected: 5 };
const cert = (s: string) => ethers.encodeBytes32String(s);

describe("VaultCards", () => {
  async function deploy() {
    const [admin, operator, alice, bob, marketEOA] = await ethers.getSigners();
    const cards = await ethers.deployContract("VaultCards", [admin.address]);
    await cards.grantRole(await cards.VAULT_OPERATOR_ROLE(), operator.address);
    return { cards, admin, operator, alice, bob, marketEOA };
  }

  async function vaulted() {
    const f = await deploy();
    await f.cards.connect(f.alice).submitCard(cert("PSA-1"), "ipfs://card1");
    await f.cards.connect(f.operator).verifyAndVault(1);
    return f;
  }

  describe("deployment", () => {
    it("rejects zero admin", async () => {
      const F = await ethers.getContractFactory("VaultCards");
      await expect(F.deploy(ethers.ZeroAddress)).to.be.revertedWithCustomError(F, "ZeroAddress");
    });

    it("supports ERC721 and AccessControl interfaces", async () => {
      const { cards } = await loadFixture(deploy);
      expect(await cards.supportsInterface("0x80ac58cd")).to.equal(true); // ERC721
      expect(await cards.supportsInterface("0x7965db0b")).to.equal(true); // AccessControl
    });
  });

  describe("submitCard", () => {
    it("records a Submitted card and emits CardSubmitted", async () => {
      const { cards, alice } = await loadFixture(deploy);
      await expect(cards.connect(alice).submitCard(cert("PSA-1"), "ipfs://card1"))
        .to.emit(cards, "CardSubmitted")
        .withArgs(1, alice.address, cert("PSA-1"), "ipfs://card1");
      const c = await cards.cards(1);
      expect(c.depositor).to.equal(alice.address);
      expect(await cards.stateOf(1)).to.equal(State.Submitted);
      expect(await cards.cardCount()).to.equal(1);
    });

    it("rejects a duplicate certId", async () => {
      const { cards, alice, bob } = await loadFixture(deploy);
      await cards.connect(alice).submitCard(cert("PSA-1"), "a");
      await expect(cards.connect(bob).submitCard(cert("PSA-1"), "b"))
        .to.be.revertedWithCustomError(cards, "CertAlreadyUsed")
        .withArgs(cert("PSA-1"));
    });

    it("rejects an empty certId", async () => {
      const { cards, alice } = await loadFixture(deploy);
      await expect(cards.connect(alice).submitCard(ethers.ZeroHash, "a")).to.be.revertedWithCustomError(
        cards,
        "EmptyCertId",
      );
    });
  });

  describe("verifyAndVault / rejectCard", () => {
    it("mints to the depositor and emits CardVaulted", async () => {
      const { cards, operator, alice } = await loadFixture(deploy);
      await cards.connect(alice).submitCard(cert("PSA-1"), "ipfs://card1");
      await expect(cards.connect(operator).verifyAndVault(1))
        .to.emit(cards, "CardVaulted")
        .withArgs(1, alice.address, operator.address);
      expect(await cards.ownerOf(1)).to.equal(alice.address);
      expect(await cards.stateOf(1)).to.equal(State.Vaulted);
      expect(await cards.tokenURI(1)).to.equal("ipfs://card1");
    });

    it("blocks unauthorised minting", async () => {
      const { cards, alice } = await loadFixture(deploy);
      await cards.connect(alice).submitCard(cert("PSA-1"), "a");
      await expect(cards.connect(alice).verifyAndVault(1))
        .to.be.revertedWithCustomError(cards, "AccessControlUnauthorizedAccount")
        .withArgs(alice.address, await cards.VAULT_OPERATOR_ROLE());
    });

    it("cannot vault twice or vault an unknown card", async () => {
      const { cards, operator } = await loadFixture(vaulted);
      await expect(cards.connect(operator).verifyAndVault(1))
        .to.be.revertedWithCustomError(cards, "InvalidState")
        .withArgs(1, State.Vaulted);
      await expect(cards.connect(operator).verifyAndVault(99))
        .to.be.revertedWithCustomError(cards, "InvalidState")
        .withArgs(99, State.None);
    });

    it("rejects a submission (terminal, cert stays used)", async () => {
      const { cards, operator, alice } = await loadFixture(deploy);
      await cards.connect(alice).submitCard(cert("PSA-1"), "a");
      await expect(cards.connect(operator).rejectCard(1)).to.emit(cards, "CardRejected").withArgs(1, operator.address);
      expect(await cards.stateOf(1)).to.equal(State.Rejected);
      await expect(cards.connect(operator).verifyAndVault(1)).to.be.revertedWithCustomError(cards, "InvalidState");
      await expect(cards.connect(alice).submitCard(cert("PSA-1"), "a")).to.be.revertedWithCustomError(
        cards,
        "CertAlreadyUsed",
      );
    });

    it("only operators can reject", async () => {
      const { cards, alice } = await loadFixture(deploy);
      await cards.connect(alice).submitCard(cert("PSA-1"), "a");
      await expect(cards.connect(alice).rejectCard(1)).to.be.revertedWithCustomError(
        cards,
        "AccessControlUnauthorizedAccount",
      );
    });
  });

  describe("redeem", () => {
    it("burns the token and marks Redeemed", async () => {
      const { cards, alice } = await loadFixture(vaulted);
      await expect(cards.connect(alice).redeem(1)).to.emit(cards, "CardRedeemed").withArgs(1, alice.address);
      expect(await cards.stateOf(1)).to.equal(State.Redeemed);
      await expect(cards.ownerOf(1)).to.be.revertedWithCustomError(cards, "ERC721NonexistentToken");
      await expect(cards.tokenURI(1)).to.be.revertedWithCustomError(cards, "ERC721NonexistentToken");
    });

    it("blocks double redemption", async () => {
      const { cards, alice } = await loadFixture(vaulted);
      await cards.connect(alice).redeem(1);
      await expect(cards.connect(alice).redeem(1))
        .to.be.revertedWithCustomError(cards, "InvalidState")
        .withArgs(1, State.Redeemed);
    });

    it("only the owner can redeem", async () => {
      const { cards, bob } = await loadFixture(vaulted);
      await expect(cards.connect(bob).redeem(1)).to.be.revertedWithCustomError(cards, "NotTokenOwner").withArgs(1);
    });

    it("a redeemed card cannot be vaulted again", async () => {
      const { cards, alice, operator } = await loadFixture(vaulted);
      await cards.connect(alice).redeem(1);
      await expect(cards.connect(operator).verifyAndVault(1)).to.be.revertedWithCustomError(cards, "InvalidState");
    });
  });

  describe("market custody", () => {
    it("setMarket is admin-only, one-shot, non-zero", async () => {
      const { cards, alice, marketEOA } = await loadFixture(deploy);
      await expect(cards.connect(alice).setMarket(marketEOA.address)).to.be.revertedWithCustomError(
        cards,
        "AccessControlUnauthorizedAccount",
      );
      await expect(cards.setMarket(ethers.ZeroAddress)).to.be.revertedWithCustomError(cards, "ZeroAddress");
      await expect(cards.setMarket(marketEOA.address)).to.emit(cards, "MarketSet").withArgs(marketEOA.address);
      await expect(cards.setMarket(alice.address)).to.be.revertedWithCustomError(cards, "MarketAlreadySet");
    });

    it("moving into the market lists, moving out vaults again", async () => {
      const { cards, alice, bob, marketEOA } = await loadFixture(vaulted);
      await cards.setMarket(marketEOA.address);
      await cards.connect(alice).approve(marketEOA.address, 1);
      await expect(cards.connect(marketEOA).transferFrom(alice.address, marketEOA.address, 1))
        .to.emit(cards, "CardListed")
        .withArgs(1, alice.address);
      expect(await cards.stateOf(1)).to.equal(State.Listed);
      await expect(cards.connect(alice).redeem(1)).to.be.revertedWithCustomError(cards, "InvalidState");
      await expect(cards.connect(marketEOA).transferFrom(marketEOA.address, bob.address, 1))
        .to.emit(cards, "CardDelisted")
        .withArgs(1, bob.address);
      expect(await cards.stateOf(1)).to.equal(State.Vaulted);
    });

    it("blocks direct transfers into the market", async () => {
      const { cards, alice, marketEOA } = await loadFixture(vaulted);
      await cards.setMarket(marketEOA.address);
      await expect(cards.connect(alice).transferFrom(alice.address, marketEOA.address, 1))
        .to.be.revertedWithCustomError(cards, "DirectTransferToMarket")
        .withArgs(1);
    });

    it("ordinary transfers keep the card Vaulted", async () => {
      const { cards, alice, bob, marketEOA } = await loadFixture(vaulted);
      await cards.setMarket(marketEOA.address);
      await cards.connect(alice).transferFrom(alice.address, bob.address, 1);
      expect(await cards.ownerOf(1)).to.equal(bob.address);
      expect(await cards.stateOf(1)).to.equal(State.Vaulted);
    });
  });
});
