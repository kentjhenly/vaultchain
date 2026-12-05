# Kickoff prompt for Claude Code

Start Claude Code in an empty folder, put AGENTS.md and PLAN.md there, then paste:

---
You are building "Vaultchain" for my CSCI2730 Blockchain course project. Read AGENTS.md and PLAN.md in this
folder fully before doing anything.

Task: implement the project phase by phase exactly as PLAN.md describes, obeying every rule in AGENTS.md.

Process:
1. Start in plan mode. Summarise the architecture in under 20 lines and list any ambiguities. Wait for my OK.
2. Execute Phase 0, then stop and show me the output of `npx hardhat compile` and `npx hardhat test`.
3. For each later phase: list 3–5 bullets of what you will change, implement it, run compile + tests,
   commit with a conventional message, then give me a 5-line summary including real command output.
4. Do not start the next phase until I say "next".
5. Never invent test results. If something fails, show the error and fix it, or tell me what is blocking.

Constraints: local Hardhat network only, no real funds, no extra dependencies without justification,
and the vault is simulated by an operator account (state this honestly in the README).

Begin with step 1.
---

Useful follow-ups once it is running:
- "Review contracts/ against the Solidity conventions in AGENTS.md and list violations only."
- "Write docs/report.md (max 2 pages) from the code as it actually exists, no claims beyond what is tested."
- "Do a fresh-clone check: clone to /tmp, install, run tests, and report what breaks."

Tip: create CLAUDE.md containing only `@AGENTS.md` so Claude Code loads these rules automatically.
