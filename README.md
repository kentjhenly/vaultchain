# Vaultchain

Vault-backed tokenized trading cards on Ethereum. CSCI2730 Blockchain course project (CUHK, programming stream).

A collector sends a graded card to a vault. A **vault operator** checks the physical card and mints an ERC-721
token that stands for it. The token can be sold or swapped through an **escrow marketplace** with no shipping
between trades. Whoever holds the token can **redeem** it: the token is burned and the physical card is released.

> **The vault is simulated.** A Hardhat account with `VAULT_OPERATOR_ROLE` plays the vault operator. No physical
> custody, card authentication or real payments exist in this project. It runs only on a local Hardhat network.

## Prerequisites

- Node.js 18 or newer (tested on Node 22) and npm
- MetaMask browser extension (for the UI)
- Git

## Setup and run

```bash
npm install                                            # contracts + tooling
npx hardhat compile
npx hardhat test                                       # 36 tests
```

Run the full app (three terminals):

```bash
# 1. local chain (chainId 31337), prints 20 funded test accounts and their private keys
npx hardhat node

# 2. deploy; writes addresses + ABIs to frontend/src/deployments.json
npx hardhat run scripts/deploy.ts --network localhost
#    optional: scripted flow with console output (no browser needed)
npx hardhat run scripts/demo.ts --network localhost

# 3. frontend at http://localhost:5173
cd frontend && npm install && npm run dev
```

MetaMask setup:

1. Add network: RPC `http://127.0.0.1:8545`, chain id `31337`, symbol `ETH` (the app also offers to add/switch it).
2. Import these Hardhat test accounts with the private keys printed by `npx hardhat node`:
   - **Account #1** – vault operator
   - **Account #2** and **#3** – collectors (e.g. seller and buyer)
3. These keys are public test keys. Never send real funds to them.

| Account | Role |
|---------|------|
| #0 | Admin / deployer (holds `DEFAULT_ADMIN_ROLE`) |
| #1 | Vault operator (`VAULT_OPERATOR_ROLE`) |
| #2, #3, ... | Collectors |

### Demo walkthrough in the UI

1. Account #2 → **Collector** → submit a cert number such as `PSA-12345678` and a description.
2. Account #1 → **Operator** → *Verify & vault*. The token is minted to account #2.
3. Account #2 → **Collector** → enter a price → *List*. The first time, MetaMask asks to approve the market.
4. Account #3 → **Market** → *Buy*.
5. Account #2 → **Collector** → *Withdraw* the sale proceeds.
6. Account #3 → **Collector** → *Redeem*. The token is burned. Click *History* on any card to see its custody log.

### Troubleshooting

- **MetaMask "nonce too high" or a stuck transaction after restarting `hardhat node`:** in MetaMask go to
  Settings → Advanced → *Clear activity tab data*. A restarted node is a new, empty chain, so you also need to run
  the deploy script again.
- **"Contracts not found on this chain":** the node was restarted without redeploying. Run step 2 again.
- **Windows: tests fail with `Invalid Chai property: revertedWithCustomError`:** your shell's working directory
  has a lowercase drive letter (`c:\...`), so Node loads chai twice. `cd C:\path\to\vaultchain` with an
  uppercase `C:` and run the tests again. (This happens in some VS Code terminals.)

## Architecture

```mermaid
flowchart LR
  C[Collector<br/>MetaMask] -- submitCard / redeem --> V
  O[Vault operator<br/>account #1] -- verifyAndVault / rejectCard --> V
  C -- list / cancel / buy / withdraw<br/>offerSwap / acceptSwap --> M
  subgraph Chain[Hardhat local chain]
    V[VaultCards<br/>ERC-721 + AccessControl<br/>custody state machine]
    M[CardMarket<br/>escrow + ReentrancyGuard<br/>pull payments]
    M -- transferFrom / safeTransferFrom --> V
  end
  UI[Frontend<br/>Vite + TS + ethers v6] -. reads state + event logs .-> V
  UI -. reads listings / offers .-> M
```

Custody state machine (one per physical card; `Rejected` and `Redeemed` are terminal):

```mermaid
stateDiagram-v2
  [*] --> Submitted: submitCard
  Submitted --> Vaulted: verifyAndVault (operator, mints)
  Submitted --> Rejected: rejectCard (operator)
  Vaulted --> Listed: market takes custody (list / offerSwap)
  Listed --> Vaulted: market releases (cancel / buy / swap)
  Vaulted --> Redeemed: redeem (owner, burns)
```

`Listed` and `Vaulted` are never set by hand. `VaultCards._update` sets them whenever a token moves into or out of the
`CardMarket` address, so the state always matches who holds the token.

### Repo layout

```
contracts/VaultCards.sol      ERC-721 + custody state machine + roles
contracts/CardMarket.sol      escrow marketplace (fixed-price buy, 1:1 swap)
contracts/test/Attacker.sol   test-only reentrancy attacker
test/                         VaultCards, CardMarket and end-to-end tests
scripts/deploy.ts             deploys, grants roles, writes frontend/src/deployments.json
scripts/demo.ts               scripted submit → vault → list → buy → withdraw → redeem
frontend/                     MetaMask UI (Collector / Market / Operator views)
docs/                         report, decisions, demo script, coverage and gas reports
```

## Contract reference

### VaultCards (`VCARD`)

| Function | Who | Effect |
|----------|-----|--------|
| `submitCard(bytes32 certId, string metadataURI) → cardId` | anyone | New card in `Submitted`. Reverts `CertAlreadyUsed` / `EmptyCertId`. |
| `verifyAndVault(uint256 cardId)` | operator | `Submitted → Vaulted`, mints token `cardId` to the depositor. |
| `rejectCard(uint256 cardId)` | operator | `Submitted → Rejected` (terminal). |
| `redeem(uint256 tokenId)` | token owner | `Vaulted → Redeemed`, burns the token. Listed cards must be delisted first. |
| `setMarket(address)` | admin, once | Sets the marketplace whose custody means `Listed`. |
| `stateOf(id)`, `cards(id)`, `cardCount()`, `usedCert(certId)`, `tokenURI(id)` | view | |

Events: `CardSubmitted`, `CardVaulted`, `CardRejected`, `CardListed`, `CardDelisted`, `CardRedeemed`, `MarketSet`.

### CardMarket

| Function | Who | Effect |
|----------|-----|--------|
| `list(uint256 tokenId, uint256 price)` | token owner (approved market) | Escrows the token at a fixed price in wei. |
| `cancel(uint256 tokenId)` | seller | Returns the token. |
| `buy(uint256 tokenId)` payable | anyone | Must send exactly `price`. Token goes to the buyer, ETH is credited to `pending[seller]`. |
| `withdraw()` | seller | Pull payment of all pending proceeds. |
| `offerSwap(uint256 offeredId, uint256 wantedId) → offerId` | owner of `offeredId` | Escrows the offered token. |
| `acceptSwap(uint256 offerId)` | owner of `wantedId` | Swaps both tokens in one transaction. |
| `cancelSwap(uint256 offerId)` | offerer | Returns the offered token. |

`buy`, `withdraw` and `acceptSwap` are `nonReentrant`. All state changes happen before external calls.

## Testing

```bash
npx hardhat test                   # 36 passing
npx hardhat coverage               # 100% lines on both contracts (docs/coverage.txt)
REPORT_GAS=true npx hardhat test   # writes docs/gas-report.txt (PowerShell: $env:REPORT_GAS='true')
```

The tests cover the happy path plus: unauthorised mint, duplicate certId, double redemption, redeem while listed,
wrong price, cancel by a non-seller, swap by a non-owner, reentrancy on `buy` (from `onERC721Received`) and on
`withdraw` (from `receive`), and direct transfers into the market. The end-to-end test rebuilds a card's custody
history from event logs, the same way the frontend does.

## Security notes and limitations

- **Trusted operator.** Whoever holds `VAULT_OPERATOR_ROLE` decides which cards get minted. The admin decides who
  holds that role. Nothing on-chain can prove a physical card exists.
- **Simulated vault.** Redeeming burns the token. Shipping the card back happens off-chain and is not modelled.
- **No fees, no auctions, no royalties**, so the scope stays small (see `docs/decisions.md`).
- **The frontend reads every card** with one RPC call each. This is fine locally. A real deployment would need an indexer.
- **Review:** the contracts were checked by hand against the conventions in `AGENTS.md` (custom errors, NatSpec,
  checks-effects-interactions, pull payments, no loops). Slither was not run because it needs a separate Python toolchain.
