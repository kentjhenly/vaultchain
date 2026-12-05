# Design decisions

Where PLAN.md / AGENTS.md left something open, the simplest option was chosen and recorded here.

| # | Question | Decision | Why |
|---|----------|----------|-----|
| 1 | What happens to a rejected submission? | New terminal state `Rejected`; its `certId` stays used. | Prevents re-submitting a cert the operator already judged fake. A genuine typo needs a new cert string. |
| 2 | Card id vs token id | Same number. Ids start at 1 and are assigned on `submitCard`. | One id per physical card through its whole life; no mapping table. |
| 3 | Can `setMarket` be changed? | No, it can be set once. | Changing it while the old market holds tokens would leave them in a wrong state. |
| 4 | Direct transfer of a token to the market address | Reverts (`DirectTransferToMarket`). Only the market may pull tokens in. | Otherwise a token could be `Listed` with no listing and be stuck forever. |
| 5 | Platform fee | Not implemented. | Optional in PLAN.md, default was 0. Adds no blockchain depth. |
| 6 | Swap escrow | Offered token is escrowed on `offerSwap`; wanted token passes through escrow on `acceptSwap`. Added `cancelSwap` so offers can be withdrawn. | Matches "both tokens in escrow, swapped atomically"; without cancel an offer for a redeemed card would lock the offered token. |
| 7 | State of a token escrowed for a swap | `Listed` (it is in market custody). The UI labels it "In swap". | State is derived purely from custody, as rule 4 requires. |
| 8 | How `certId` is encoded | `bytes32` via `ethers.encodeBytes32String` (max 31 chars). | Readable when decoded; cheaper than `string`. |
| 9 | Outbound token transfers from the market | `safeTransferFrom`. | Protects contract buyers from receiving tokens they cannot handle; makes the reentrancy test meaningful. |
| 10 | Frontend data loading | Reads every card with one RPC call each (no indexer). | Fine for a local demo; would need an indexer (e.g. The Graph) at scale. |
| 11 | Toolchain | Hardhat 2.x + `@nomicfoundation/hardhat-toolbox` 5 (bundles ethers v6, chai, coverage, gas reporter). TypeScript pinned to 5.6 for ts-node. `evmVersion: cancun` because current OpenZeppelin v5 uses `mcopy`. | Matches the commands in AGENTS.md (`npx hardhat coverage`, `loadFixture`). |
