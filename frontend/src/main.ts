import {
  BrowserProvider,
  Contract,
  ZeroAddress,
  decodeBytes32String,
  encodeBytes32String,
  formatEther,
  parseEther,
  type ContractTransactionResponse,
  type Eip1193Provider,
} from "ethers";
import deployments from "./deployments.json";
import "./style.css";

declare global {
  interface Window {
    ethereum?: Eip1193Provider & { on?: (e: string, cb: () => void) => void };
  }
}

const CHAIN_ID = deployments.chainId;
const CHAIN_HEX = "0x" + CHAIN_ID.toString(16);
const STATES = ["None", "Submitted", "Vaulted", "Listed", "Redeemed", "Rejected"];
const HISTORY_EVENTS = ["CardSubmitted", "CardVaulted", "CardRejected", "CardListed", "CardDelisted", "CardRedeemed"];
const S = { Submitted: 1, Vaulted: 2, Listed: 3 };

type View = "collector" | "market" | "operator";
type Card = {
  id: bigint;
  cert: string;
  label: string;
  depositor: string;
  state: number;
  owner?: string;
  listing?: { seller: string; price: bigint };
};
type Offer = { id: bigint; offerer: string; offeredId: bigint; wantedId: bigint };

let cards: Contract;
let market: Contract;
let me = "";
let isOperator = false;
let view: View = "collector";
let allCards: Card[] = [];
let offers: Offer[] = [];
let pending = 0n;
const openHistory = new Set<string>();

const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector(sel) as T;
const app = $("#app");
const same = (a?: string, b?: string) => !!a && !!b && a.toLowerCase() === b.toLowerCase();
const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

// ---------- feedback ----------

function toast(msg: string, kind: "ok" | "err" | "info" = "info") {
  const el = document.createElement("div");
  el.className = `toast ${kind}`;
  el.textContent = msg;
  $("#toasts").append(el);
  setTimeout(() => el.remove(), kind === "err" ? 8000 : 4000);
}

const FRIENDLY: Record<string, string> = {
  CertAlreadyUsed: "This grading cert number has already been submitted.",
  EmptyCertId: "Enter a cert number.",
  InvalidState: "The card is not in the right state for this action.",
  NotTokenOwner: "You do not own this card.",
  NotSeller: "Only the seller can cancel this listing.",
  NotListed: "This card is no longer listed.",
  ZeroPrice: "Price must be greater than zero.",
  WrongPrice: "You must pay exactly the listed price.",
  NothingToWithdraw: "You have no proceeds to withdraw.",
  NoSuchOffer: "This swap offer no longer exists.",
  NotOfferer: "Only the offerer can cancel this swap.",
  SameToken: "Pick a different card to swap for.",
  AccessControlUnauthorizedAccount: "Your account does not have the vault operator role.",
  ERC721NonexistentToken: "That card does not exist (or was redeemed).",
};

function errorMessage(e: any): string {
  if (e?.code === "ACTION_REJECTED") return "Transaction rejected in MetaMask.";
  const data = e?.data ?? e?.info?.error?.data ?? e?.error?.data;
  for (const c of [cards, market]) {
    try {
      const parsed = c.interface.parseError(typeof data === "string" ? data : data?.data);
      if (parsed) return FRIENDLY[parsed.name] ?? parsed.name;
    } catch {
      /* not this contract's error */
    }
  }
  if (e?.revert?.name) return FRIENDLY[e.revert.name] ?? e.revert.name;
  return e?.shortMessage ?? e?.message ?? String(e);
}

async function send(label: string, fn: () => Promise<ContractTransactionResponse>) {
  try {
    toast(`${label}: confirm in MetaMask…`);
    const tx = await fn();
    await tx.wait();
    toast(`${label} ✓`, "ok");
  } catch (e) {
    console.warn(label, e);
    toast(`${label} failed — ${errorMessage(e)}`, "err");
  }
  await refresh();
}

async function ensureApproval() {
  if (await cards.isApprovedForAll(me, deployments.CardMarket.address)) return;
  toast("First, approve the market to hold your cards in escrow (one-time).");
  await (await cards.setApprovalForAll(deployments.CardMarket.address, true)).wait();
}

// ---------- wallet ----------

async function connect() {
  const eth = window.ethereum;
  if (!eth) return toast("MetaMask not found. Install it and reload.", "err");
  try {
    await eth.request({ method: "eth_requestAccounts" });
    if ((await eth.request({ method: "eth_chainId" })) !== CHAIN_HEX) await switchChain(eth);
    const provider = new BrowserProvider(eth);
    if ((await provider.getCode(deployments.VaultCards.address)) === "0x") {
      return toast("Contracts not found on this chain. Run the deploy script against your node.", "err");
    }
    const signer = await provider.getSigner();
    me = await signer.getAddress();
    cards = new Contract(deployments.VaultCards.address, deployments.VaultCards.abi, signer);
    market = new Contract(deployments.CardMarket.address, deployments.CardMarket.abi, signer);
    isOperator = await cards.hasRole(await cards.VAULT_OPERATOR_ROLE(), me);
    const acct = $("#account");
    acct.textContent = short(me) + (isOperator ? " · operator" : "");
    acct.classList.toggle("op", isOperator);
    $("#connect").hidden = true;
    $("#tabs").hidden = false;
    await refresh();
  } catch (e) {
    toast(errorMessage(e), "err");
  }
}

async function switchChain(eth: Eip1193Provider) {
  try {
    await eth.request({ method: "wallet_switchEthereumChain", params: [{ chainId: CHAIN_HEX }] });
  } catch (e: any) {
    if (e?.code !== 4902) throw new Error(`Please switch MetaMask to chainId ${CHAIN_ID}.`);
    await eth.request({
      method: "wallet_addEthereumChain",
      params: [
        {
          chainId: CHAIN_HEX,
          chainName: "Hardhat Local",
          rpcUrls: ["http://127.0.0.1:8545"],
          nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
        },
      ],
    });
  }
}

// ---------- data ----------

// ponytail: reads every card/offer with one RPC call each; fine for a local demo, use an indexer at scale.
async function loadCard(i: number): Promise<Card> {
  const c = await cards.cards(i);
  const state = Number(c.state);
  const card: Card = { id: BigInt(i), cert: decodeBytes32String(c.certId), label: c.metadataURI, depositor: c.depositor, state };
  if (state === S.Vaulted || state === S.Listed) card.owner = await cards.ownerOf(i);
  if (state === S.Listed) {
    const l = await market.listings(i);
    if (l.seller !== ZeroAddress) card.listing = { seller: l.seller, price: l.price };
  }
  return card;
}

async function refresh() {
  if (!cards) return;
  const [count, offerCount, owed] = await Promise.all([cards.cardCount(), market.offerCount(), market.pending(me)]);
  pending = owed;
  allCards = await Promise.all(Array.from({ length: Number(count) }, (_, i) => loadCard(i + 1)));
  const raw = await Promise.all(Array.from({ length: Number(offerCount) }, (_, i) => market.swapOffers(i + 1)));
  offers = raw
    .map((o, i) => ({ id: BigInt(i + 1), offerer: o.offerer, offeredId: o.offeredId, wantedId: o.wantedId }))
    .filter((o) => o.offerer !== ZeroAddress);
  render();
}

async function history(id: bigint): Promise<string> {
  const logs = (await Promise.all(HISTORY_EVENTS.map((n) => cards.queryFilter(cards.filters[n](id)))))
    .flat()
    .sort((a, b) => a.blockNumber - b.blockNumber || a.index - b.index);
  const items = logs.map((l: any) => {
    const who = l.args?.[1] ? ` · ${short(String(l.args[1]))}` : "";
    return `<li><b>${l.fragment.name.replace("Card", "")}</b>${who} <span class="meta">block ${l.blockNumber}</span></li>`;
  });
  return `<div class="history"><ol>${items.join("")}</ol></div>`;
}

// ---------- rendering ----------

function cardView(c: Card, actions = "", extra = ""): string {
  const key = c.id.toString();
  return `
    <article class="card">
      <div class="card-top">
        <div>
          <div class="card-title">#${key} · ${esc(c.label || "Untitled card")}</div>
          <div class="meta">cert ${esc(c.cert)}</div>
        </div>
        <span class="badge s${c.state}">${swapOfferFor(c.id) ? "In swap" : STATES[c.state]}</span>
      </div>
      ${extra}
      ${c.owner ? `<div class="meta">owner ${same(c.owner, me) ? "you" : short(c.owner)}</div>` : ""}
      <div class="actions">
        ${actions}
        <button class="ghost small" data-action="history" data-id="${key}">${openHistory.has(key) ? "Hide" : "History"}</button>
      </div>
      <div id="h-${key}"></div>
    </article>`;
}

const swapOfferFor = (id: bigint) => offers.find((o) => o.offeredId === id);
const grid = (items: string[], empty: string) =>
  items.length ? `<div class="grid">${items.join("")}</div>` : `<p class="hint">${empty}</p>`;

function collectorView(): string {
  const others = allCards.filter((c) => c.state === S.Vaulted && !same(c.owner, me));
  const options = others.map((c) => `<option value="${c.id}">#${c.id} ${esc(c.label)}</option>`).join("");
  const mine = allCards.filter(
    (c) =>
      same(c.owner, me) ||
      same(c.listing?.seller, me) ||
      same(swapOfferFor(c.id)?.offerer, me) ||
      (same(c.depositor, me) && (c.state === S.Submitted || c.state === 5)),
  );
  const items = mine.map((c) => {
    const id = c.id.toString();
    let actions = "";
    if (c.state === S.Vaulted) {
      actions = `
        <input type="number" min="0" step="0.01" placeholder="Price ETH" id="price-${id}" aria-label="Price in ETH" />
        <button class="small" data-action="list" data-id="${id}">List</button>
        <button class="danger small" data-action="redeem" data-id="${id}">Redeem</button>
        ${options ? `<select id="want-${id}" aria-label="Card to swap for">${options}</select>
        <button class="ghost small" data-action="offer" data-id="${id}">Offer swap</button>` : ""}`;
    } else if (c.listing) {
      actions = `<button class="ghost small" data-action="cancel" data-id="${id}">Cancel listing</button>`;
    } else if (swapOfferFor(c.id)) {
      actions = `<button class="ghost small" data-action="cancelSwap" data-id="${swapOfferFor(c.id)!.id}">Cancel swap offer</button>`;
    }
    const extra = c.listing ? `<div class="price">${formatEther(c.listing.price)} ETH</div>` : "";
    return cardView(c, actions, extra);
  });
  return `
    <h2>Submit a physical card to the vault</h2>
    <form class="panel" id="submit-form">
      <div class="row">
        <input id="cert" required maxlength="31" placeholder="Grading cert no. (e.g. PSA-12345678)" aria-label="Cert number" />
        <input id="label" required placeholder="Card description (e.g. Charizard Base Set PSA 9)" aria-label="Description" />
        <button type="submit">Submit</button>
      </div>
      <p class="hint">An operator verifies the physical card and then mints your token. (The vault is simulated.)</p>
    </form>
    <h2>Sale proceeds</h2>
    <div class="panel row">
      <span class="price">${formatEther(pending)} ETH</span>
      <button data-action="withdraw" ${pending === 0n ? "disabled" : ""}>Withdraw</button>
    </div>
    <h2>My cards</h2>
    ${grid(items, "No cards yet. Submit one above.")}`;
}

function marketView(): string {
  const listings = allCards
    .filter((c) => c.listing)
    .map((c) => {
      const own = same(c.listing!.seller, me);
      const extra = `<div class="price">${formatEther(c.listing!.price)} ETH</div><div class="meta">seller ${own ? "you" : short(c.listing!.seller)}</div>`;
      const btn = own ? "" : `<button class="small" data-action="buy" data-id="${c.id}">Buy</button>`;
      return cardView({ ...c, owner: undefined }, btn, extra);
    });
  const byId = (id: bigint) => allCards.find((c) => c.id === id);
  const swaps = offers.map((o) => {
    const give = byId(o.offeredId)!;
    const want = byId(o.wantedId);
    const canAccept = want && same(want.owner, me);
    return `
      <article class="card">
        <div class="card-title">Offer ${o.id}</div>
        <div>${short(o.offerer)} gives <b>#${give.id} ${esc(give.label)}</b></div>
        <div>for <b>#${o.wantedId} ${esc(want?.label ?? "")}</b> (${want?.owner ? (same(want.owner, me) ? "yours" : short(want.owner)) : "unavailable"})</div>
        <div class="actions">
          ${canAccept ? `<button class="small" data-action="accept" data-id="${o.id}">Accept swap</button>` : ""}
        </div>
      </article>`;
  });
  return `
    <h2>Listings</h2>
    ${grid(listings, "Nothing listed right now.")}
    <h2>Swap offers</h2>
    ${grid(swaps, "No open swap offers.")}`;
}

function operatorView(): string {
  if (!isOperator) {
    return `<section class="empty"><h2>Operator only</h2><p>Switch MetaMask to the vault operator account (Hardhat account #1).</p></section>`;
  }
  const queue = allCards
    .filter((c) => c.state === S.Submitted)
    .map((c) =>
      cardView(
        c,
        `<button class="small" data-action="vault" data-id="${c.id}">Verify &amp; vault</button>
         <button class="danger small" data-action="reject" data-id="${c.id}">Reject</button>`,
        `<div class="meta">depositor ${short(c.depositor)}</div>`,
      ),
    );
  return `
    <h2>Verification queue</h2>
    <p class="hint">Confirm the physical card has arrived and matches its cert before minting.</p>
    ${grid(queue, "No cards waiting for verification.")}`;
}

function render() {
  app.innerHTML = view === "collector" ? collectorView() : view === "market" ? marketView() : operatorView();
  document.querySelectorAll<HTMLButtonElement>("#tabs button").forEach((b) => b.classList.toggle("active", b.dataset.view === view));
  openHistory.forEach((id) => showHistory(BigInt(id)));
}

async function showHistory(id: bigint) {
  const el = document.getElementById(`h-${id}`);
  if (el) el.innerHTML = await history(id);
}

// ---------- actions ----------

const ACTIONS: Record<string, (id: bigint) => unknown> = {
  history: (id) => {
    const k = id.toString();
    openHistory.has(k) ? openHistory.delete(k) : openHistory.add(k);
    render();
  },
  list: (id) => {
    const v = $<HTMLInputElement>(`#price-${id}`).value;
    if (!v || Number(v) <= 0) return toast("Enter a price greater than 0.", "err");
    return send(`List #${id}`, async () => {
      await ensureApproval();
      return market.list(id, parseEther(v));
    });
  },
  redeem: (id) => send(`Redeem #${id}`, () => cards.redeem(id)),
  cancel: (id) => send(`Cancel listing #${id}`, () => market.cancel(id)),
  buy: (id) => {
    const c = allCards.find((x) => x.id === id)!;
    return send(`Buy #${id}`, () => market.buy(id, { value: c.listing!.price }));
  },
  withdraw: () => send("Withdraw", () => market.withdraw()),
  offer: (id) => {
    const want = BigInt($<HTMLSelectElement>(`#want-${id}`).value);
    return send(`Offer #${id} for #${want}`, async () => {
      await ensureApproval();
      return market.offerSwap(id, want);
    });
  },
  accept: (id) =>
    send(`Accept swap ${id}`, async () => {
      await ensureApproval();
      return market.acceptSwap(id);
    }),
  cancelSwap: (id) => send(`Cancel swap ${id}`, () => market.cancelSwap(id)),
  vault: (id) => send(`Vault #${id}`, () => cards.verifyAndVault(id)),
  reject: (id) => send(`Reject #${id}`, () => cards.rejectCard(id)),
};

app.addEventListener("click", (e) => {
  const btn = (e.target as HTMLElement).closest<HTMLButtonElement>("button[data-action]");
  if (!btn) return;
  btn.disabled = true;
  Promise.resolve(ACTIONS[btn.dataset.action!](BigInt(btn.dataset.id ?? 0))).finally(() => (btn.disabled = false));
});

app.addEventListener("submit", (e) => {
  e.preventDefault();
  const cert = $<HTMLInputElement>("#cert").value.trim();
  const label = $<HTMLInputElement>("#label").value.trim();
  let certId: string;
  try {
    certId = encodeBytes32String(cert);
  } catch {
    return toast("Cert number must be at most 31 characters.", "err");
  }
  send(`Submit ${cert}`, () => cards.submitCard(certId, label));
});

$("#tabs").addEventListener("click", (e) => {
  const v = (e.target as HTMLElement).closest<HTMLButtonElement>("button")?.dataset.view as View | undefined;
  if (v) {
    view = v;
    render();
  }
});

$("#connect").addEventListener("click", connect);
window.ethereum?.on?.("accountsChanged", () => location.reload());
window.ethereum?.on?.("chainChanged", () => location.reload());
