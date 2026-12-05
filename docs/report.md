# Vaultchain: Vault-Backed Tokenized Trading Cards

CSCI2730 Blockchain project report · Kent (1155199398) · Repository: https://github.com/kentjhenly/vaultchain

## 1. Problem

Trading graded collectible cards (for example, PSA-graded Pokémon cards) is slow and risky. Every trade means
shipping a fragile, valuable item, waiting for it to arrive, and trusting that it is genuine and undamaged. A card
that changes hands five times is shipped five times and checked five times. Ownership records are kept on separate
marketplaces and never connect.

## 2. Design

Vaultchain separates **custody** from **ownership**:

1. A collector sends the physical card to a vault and declares it on-chain (`submitCard`), giving its grading cert
   number.
2. A vault operator inspects the card and calls `verifyAndVault`, which mints an ERC-721 token to the depositor.
3. The token trades freely on an escrow marketplace (fixed-price sales and 1:1 swaps). The card never moves.
4. Whoever holds the token can `redeem` it. The token is burned and the card is released.

The vault is **simulated** by an operator account. The project shows the on-chain half of the system and does not
claim real custody.

## 3. Contracts

**VaultCards** (ERC-721 + AccessControl, OpenZeppelin v5) (Entriken et al. 2018; OpenZeppelin n.d.) stores one `Card {certId, depositor, state, metadataURI}`
per id. A `usedCert` mapping makes each grading certificate unique. Only `VAULT_OPERATOR_ROLE` can mint, and minting
happens only inside `verifyAndVault`. `redeem` requires the caller to own the token and the card to be `Vaulted`.

**CardMarket** (ReentrancyGuard) holds tokens in escrow while they are listed or offered for a swap. `buy` requires the
exact price, credits `pending[seller]` and sends the token to the buyer. Sellers collect ETH with `withdraw`
(pull payment). `offerSwap`/`acceptSwap` move both tokens in one transaction, and `cancelSwap` lets the offerer
take their token back.

## 4. Custody state machine

```
            submitCard            verifyAndVault (mint)        market takes custody
  [none] ─────────────► Submitted ─────────────────► Vaulted ◄──────────────────────► Listed
                            │                          │       market releases
                 rejectCard │                          │ redeem (burn)
                            ▼                          ▼
                         Rejected                   Redeemed
```

The key design choice is that `Listed`/`Vaulted` are **derived, not set**. `VaultCards` overrides the ERC-721
`_update` hook: when a token moves to the market address its state becomes `Listed`, and when it leaves the market it
becomes `Vaulted` again. Listing, cancelling, buying and swapping therefore cannot leave the state out of step with
the real holder. Direct transfers into the market are rejected unless the market itself makes them, so a token can
never be stuck in escrow without a listing. Every transition emits an event (`CardSubmitted`, `CardVaulted`,
`CardRejected`, `CardListed`, `CardDelisted`, `CardRedeemed`). The frontend rebuilds each card's full custody history
from these logs.

## 5. Security

- **Access control:** OpenZeppelin `AccessControl`. Minting and rejecting require the operator role, and `setMarket`
  requires the admin role and works only once.
- **Reentrancy:** `nonReentrant` on `buy`, `withdraw` and `acceptSwap`. All functions update state before making
  external calls (checks-effects-interactions; Solidity Team n.d.-b). Tests use an attacker contract that tries to re-enter `buy` from `onERC721Received` and `withdraw`
  from `receive`; both attempts revert.
- **Payments:** sellers are never paid directly in the purchase transaction. They withdraw, so a seller that rejects
  ETH cannot block a sale (the withdrawal pattern; Solidity Team n.d.-a).
- **Integrity:** a certId cannot be submitted twice, a redeemed card cannot be redeemed, minted or listed again, a
  listed card cannot be redeemed, and an approved operator cannot list someone else's card.
- **Style:** custom errors throughout, NatSpec on every external function, no loops over user data, no `tx.origin`.
- **Trust assumptions:** the operator is trusted to check physical cards honestly. This cannot be enforced on-chain.

## 6. Results

| Metric | Result |
|--------|--------|
| Tests | 36 passing on Hardhat (Nomic Foundation n.d.): VaultCards 18, CardMarket 17, end-to-end 1 |
| Line coverage | 100% VaultCards, 100% CardMarket (branch 100% / 96.9%) |
| Gas (avg) | submitCard 133k · verifyAndVault 81k · list 114k · buy 84k · redeem 37k · withdraw 33k |
| Frontend | Collector, Market and Operator views; the full flow was tested end to end in a browser |

## 7. Limitations and future work

The vault, the card authentication and the redemption shipping are all simulated. There are no platform fees,
auctions or royalties. The UI reads every card with one RPC call each, which is fine on a local chain but would need
an indexer at scale. Possible next steps are several operators with multi-signature approval, a proof-of-reserve audit
trail, and EIP-2981 royalties (Burks et al. 2020).

## References

Burks, Zach, James Morgan, Blaine Malone, and James Seibel. 2020. "ERC-2981: NFT Royalty Standard." Ethereum
Improvement Proposals, no. 2981. https://eips.ethereum.org/EIPS/eip-2981.

Entriken, William, Dieter Shirley, Jacob Evans, and Nastassia Sachs. 2018. "ERC-721: Non-Fungible Token Standard."
Ethereum Improvement Proposals, no. 721. https://eips.ethereum.org/EIPS/eip-721.

Nomic Foundation. n.d. "Hardhat Documentation." Accessed December 5, 2026. https://hardhat.org/docs.

OpenZeppelin. n.d. "OpenZeppelin Contracts 5.x Documentation." Accessed December 5, 2026.
https://docs.openzeppelin.com/contracts/5.x/.

Solidity Team. n.d.-a. "Common Patterns: Withdrawal from Contracts." Solidity Documentation. Accessed December 5,
2026. https://docs.soliditylang.org/en/latest/common-patterns.html.

Solidity Team. n.d.-b. "Security Considerations." Solidity Documentation. Accessed December 5, 2026.
https://docs.soliditylang.org/en/latest/security-considerations.html.
