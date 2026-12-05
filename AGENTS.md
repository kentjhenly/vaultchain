# AGENTS.md — Vaultchain

Vault-backed tokenized Pokémon cards (CSCI2730 Blockchain project, CUHK, programming stream).
A vault operator verifies a physical graded card, an ERC-721 token is minted, the token trades via an
escrow marketplace, and redeeming burns the token. Student: Kent (1155199398). Individual project.

## Goal and grading (keep every decision aligned with this)
- Deliverables: working GitHub repo + zip, 1–2 page report, 5–10 min demo video.
- Marks: Usability 25% (runs first try, clean UI, stable), Functionality 50% (all components work together,
  modular, documented, good blockchain depth), Docs 25% (README, comments, reproducible).
- Prefer a smaller feature set that works end to end over a larger one that is half done.

## Stack
- Solidity ^0.8.24, Hardhat (TypeScript), OpenZeppelin Contracts v5, ethers v6.
- Frontend: Vite + vanilla TypeScript (no framework), MetaMask via `window.ethereum`.
- Local chain: `npx hardhat node` (chainId 31337). No testnet, no real funds, no private keys in the repo.

## Commands
- Install: `npm install`
- Compile: `npx hardhat compile`
- Test: `npx hardhat test` (must be green before any commit)
- Coverage: `npx hardhat coverage`
- Local node: `npx hardhat node`
- Deploy locally: `npx hardhat run scripts/deploy.ts --network localhost`
- Demo script: `npx hardhat run scripts/demo.ts --network localhost`
- Frontend: `cd frontend && npm install && npm run dev`

## Repo layout
```
contracts/VaultCards.sol      ERC-721 + custody state machine + roles
contracts/CardMarket.sol      escrow marketplace (fixed-price buy, 1:1 swap)
test/                         Hardhat tests (one file per contract + one end-to-end)
scripts/deploy.ts             deploys, writes addresses to frontend/src/deployments.json
scripts/demo.ts               scripted deposit → vault → list → buy → redeem
frontend/                     MetaMask UI
docs/                         report.md, architecture diagram, demo-script.md
README.md                     setup, architecture, usage, test instructions
```

## Domain rules (do not violate)
1. Custody states: `Submitted → Vaulted → Listed → Redeemed`. `Listed` can return to `Vaulted` on cancel/sale.
2. A token is minted ONLY by `verifyAndVault`, called by an address with `VAULT_OPERATOR_ROLE`.
3. Redeem burns the token and sets `Redeemed`. A redeemed card can never be minted, listed or redeemed again.
4. A listed card sits in the marketplace's custody (transferred into `CardMarket`); its state is derived in
   `_update` when the owner becomes/stops being the market contract.
5. Every state change emits an event (`CardSubmitted`, `CardVaulted`, `CardListed`, `CardDelisted`,
   `CardRedeemed`) so the custody history can be rebuilt from logs.
6. Each card has a unique `certId` (grading cert number); the same `certId` cannot be submitted twice.
7. The physical vault is simulated by an operator account. Say so in docs; never claim real custody.

## Solidity conventions
- Use OpenZeppelin (`ERC721`, `AccessControl`, `ReentrancyGuard`); do not hand-roll standards.
- Custom errors, not revert strings. NatSpec on every external function.
- Checks-effects-interactions; pull payments (`withdraw`) for seller proceeds, no push transfers.
- No `tx.origin`, no `selfdestruct`, no unbounded loops over user data.
- Keep contracts small; if a function needs more than ~25 lines, split it.

## Testing rules
- Cover happy path plus: unauthorised mint, duplicate certId, double redemption, redeem while listed,
  buy with wrong price, cancel by non-seller, swap with non-owner, reentrancy attempt on buy.
- Use fixtures (`loadFixture`). No sleeping, no network access in tests.
- Target ≥ 90% line coverage on both contracts.

## Frontend rules
- Three views: Collector (my cards, submit, redeem), Market (listings, buy, swap), Operator (verify queue).
- Show custody history per card from events. Show clear errors for rejected transactions.
- Wallet must be on chainId 31337; prompt to switch otherwise.

## Working agreement for the agent
- Work one phase at a time following PLAN.md. Before each phase, state what you will change in 3–5 bullets.
- After each phase: run compile + tests, then commit with a conventional message (`feat:`, `test:`, `docs:`).
- Never commit `.env`, private keys, `node_modules`, `artifacts`, `cache`, or `typechain-types`.
- Do not add dependencies beyond those in Stack without saying why.
- If a requirement is ambiguous, choose the simplest option, note it in `docs/decisions.md`, and continue.
- Do not claim something works unless you ran it. Paste the real test/command output in your summary.
- Out of scope: real payments, real card authentication, KYC, mainnet/testnet deployment, upgradeable proxies.
