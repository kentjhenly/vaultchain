# Vaultchain Implementation Plan

Deadline per guide: 5-Dec-2026 (late penalty 10% per day). Total: ~12 working hours. Cut Phase 6 first if short.

## Phase 0 — Scaffold (30 min)
- `npm init`, install Hardhat (TypeScript), OpenZeppelin v5, ethers v6, chai; `git init`, `.gitignore`.
- Add AGENTS.md, README stub, empty contracts/tests folders.
- Done when: `npx hardhat compile` and `npx hardhat test` both run (even with zero tests).

## Phase 1 — VaultCards.sol (1.5 h)
- ERC721 + AccessControl; roles `DEFAULT_ADMIN_ROLE`, `VAULT_OPERATOR_ROLE`.
- Struct `Card { certId, depositor, state, metadataURI }`; `mapping(bytes32 => bool) usedCert`.
- Functions: `submitCard(certId, uri)` → Submitted; `verifyAndVault(cardId)` (operator) → mint, Vaulted;
  `rejectCard(cardId)` (operator); `redeem(tokenId)` (owner) → burn, Redeemed.
- `_update` override: owner becomes market → Listed; leaves market → Vaulted. `setMarket(address)` admin only.
- Events for every transition; view `stateOf(id)`.
- Done when: unit tests for roles, duplicate certId, double redeem, unauthorised mint pass.

## Phase 2 — CardMarket.sol (1.5 h)
- `list(tokenId, price)` pulls the token into escrow; `cancel(tokenId)`; `buy(tokenId)` payable exact price.
- Proceeds credited to `pending[seller]`; `withdraw()`.
- Optional platform fee (default 0) kept simple; no loops.
- `offerSwap(myId, theirId)` / `acceptSwap(offerId)`: both tokens in escrow, swapped atomically.
- ReentrancyGuard on buy/withdraw/accept. Done when: tests for wrong price, non-seller cancel, reentrancy pass.

## Phase 3 — Tests and coverage (1 h)
- Fixtures; one end-to-end test: submit → vault → list → buy → redeem; verify events and final states.
- Run coverage, fill gaps to ≥ 90%. Done when: green and coverage report saved to docs/.

## Phase 4 — Deploy + demo scripts (45 min)
- `deploy.ts`: deploy both, grant operator role, call `setMarket`, write `frontend/src/deployments.json`.
- `demo.ts`: scripted full flow with readable console output (useful for the video backup).

## Phase 5 — Frontend (2.5 h)
- Vite + TS; connect MetaMask, check chainId, load deployments.json.
- Collector view, Market view, Operator view, per-card custody history from event logs.
- Done when: the full demo flow runs through the UI with two MetaMask accounts without console errors.

## Phase 6 — Hardening (1 h)
- Slither or manual review against AGENTS.md Solidity conventions; fix findings; add missing tests.
- Gas report; note limitations (simulated vault, trusted operator) in README.

## Phase 7 — Docs and submission (2 h)
- README: prerequisites, setup, run, test, architecture diagram, contract reference.
- `docs/report.md` → 1–2 pages: problem, design, contracts, state machine, security, results, GitHub link.
- Push to GitHub, tag `v1.0`, zip the repo (exclude node_modules, artifacts, cache) with `git archive`.
- Fresh-clone test: clone into a new folder, `npm install`, `npx hardhat test`, start frontend.

## Phase 8 — Video, 5–10 min (1 h)
Own voice and face on screen, ≥1024x768, .mp4.
1. 0:00 Problem: shipping/authenticity friction in card trading (≈1 min)
2. 1:00 Design: state machine and contract diagram (≈2 min)
3. 3:00 Live demo: deposit → operator vaults → list → buy with second account → redeem (≈4 min)
4. 7:00 Tests, security choices, limitations, conclusion (≈2 min)

## Risks
- MetaMask/network issues → keep demo.ts as a fallback recording.
- Scope creep → swap and fee are optional; core flow is submit/vault/list/buy/redeem.
