# Demo video script (5–10 min)

Requirements: your own voice and face on screen, at least 1024x768, saved as .mp4.

**Before recording:** start `npx hardhat node`, run `scripts/deploy.ts`, start the frontend, clear MetaMask activity
data, and import accounts #1, #2 and #3. Open the README diagrams in a browser tab.

| Time | Section | What to show / say |
|------|---------|--------------------|
| 0:00 | Problem (~1 min) | Trading graded cards means shipping a fragile, valuable item for every trade, and each buyer must trust it is genuine. Idea: keep the card in a vault and trade a token. |
| 1:00 | Design (~2 min) | README architecture diagram: VaultCards and CardMarket. State diagram: Submitted → Vaulted ⇄ Listed → Redeemed. Explain that `_update` derives Listed/Vaulted from custody. Say clearly that the vault is simulated by an operator account. |
| 3:00 | Live demo (~4 min) | Account #2 submits `PSA-12345678` → account #1 *Verify & vault* → account #2 lists for 1 ETH (approve + list) → account #3 buys on Market → account #2 withdraws → account #3 redeems → open *History* on the card. Also show one error: submit the same cert again → "already been submitted". |
| 7:00 | Tests and wrap-up (~2 min) | Run `npx hardhat test` (36 passing), show `docs/coverage.txt` (100% lines). Mention reentrancy tests, pull payments and custom errors. Limitations: trusted operator, simulated vault, no fees. Conclusion. |

**Fallback:** if MetaMask misbehaves, record `npx hardhat run scripts/demo.ts --network localhost`. It prints every
step and the custody history.
