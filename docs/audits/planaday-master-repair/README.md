# Planaday master repair progress

The baseline is Planaday **5.0.0**, commit `d11d18be5231ff95e40d30110825bf8b6de4d9ff`. The local branch `codex/planaday-master-repair-baseline` preserves it. Work continues on `codex/planaday-master-repair`. The attached 133-section master brief used for this pass has SHA-256 `acff480f3b5949c335e42300adf64353cf542cd987ed91c135d5b4965d56ea8f`.

## Implementation checklist

| Brief | Status and evidence |
| --- | --- |
| §120 Baseline | Clean lockfile install, 215 baseline tests and production build verified on a disposable checkout. Browser receipt reproduction and parser measurements captured. Repository-wide feature inventory, scale baselines and visual baselines are in progress. |
| §121 Critical repairs | Receipt payment-line parsing, discrepancy confirmation, local receipt profile checks, the Chromium toast crash and receipt reprocessing duplication are repaired. Two-device duplicates, attachment leases, remaining data integrity and security paths are open. |
| §122 Unified planning | Open. Inspect the current Flow Calendar, Today Spread and Period Planner as views of the existing records before changing date navigation, period aggregation, preferences or state restoration. |
| §123 Calendar, Notes, Tasks and Chores | Open. Verify and complete record workflows, unlimited independent notes and per-date order, recurrence, concurrent completion and contextual links across all four modules. |
| §124 Secondary modules | Open. Review every existing tab, subtab and control. Carry forward previous runtime evidence only for the workflows and revisions it demonstrates. |
| §125 Performance | Receipt parser baseline and candidate measured. High-volume state, database, rendering, attachment, search, engine, sync and long-session measurements are open. |
| §126 Desktop and Android design | Receipt discrepancy preview exercised at desktop and 390 px browser widths. Visual audits, desktop and Android design refinement, mobile bottom-navigation customization, accessibility and device verification are open. |
| §127 Native and deployment | Open. Verify builds, stable Android signing and update behavior, Windows behavior, release publishing, GPU and restore on isolated infrastructure. |
| §128 Final verification | Open. Run the brief’s full acceptance matrix across product modules, devices, data scales, offline sync and recovery after the repairs. |
| §129 Final stabilization and §130 deliverables | Open. Maintain the issue register and evidence as work progresses. Complete the requested matrices, architectural documentation, file-by-file report, comparisons, release identity and staging material during stabilization. |

## First repair checkpoint

- [Issue register](ISSUES.md)
- [Receipt evidence and before-and-after screenshots](evidence/receipt-browser-results.json)
- [Receipt parser benchmark](evidence/receipt-parser-benchmark.json)
- [Before the fix](evidence/receipt-before.png) · [Corrected preview](evidence/receipt-after.png) · [Mobile discrepancy confirmation](evidence/receipt-difference-mobile.png)

The candidate passed 218 tests and built both the client and server. Chromium 158 reproduced the reported double count and then confirmed the corrected receipt at **$72.24**. At 390 px, the discrepancy action stayed disabled until a reason was entered. The reason remained visible in the receipt’s audit history. The source fixture is a reconstruction from the brief, with synthetic entries for the products and payment fields the brief did not provide. The original photo and exact transcription are outstanding.

Baseline receipt parser p95 was 0.194 ms for the 26-line reconstruction and 3.824 ms for 505 lines. Candidate p95 was 0.103 ms and 3.924 ms in the same process. These are text parser measurements. Cold startup, OCR, memory, native UI and application-wide performance are separate acceptance checks.

## Receipt corrections checkpoint

In **Receipts & Catalog → Receipt Library**, open a saved receipt and select **Edit / Reprocess**. Edit the receipt, open **Preview Inventory & Finance Changes**, and select **Save corrections**. A correction updates the existing finance, pantry, grocery, household and catalog records as applicable. The confirmation screen offers **Undo correction** while the action is current and its records still match the saved state.

Chromium 158 verified that reopening and saving an unchanged receipt preserved all records, pending sync operations and undo entries. A quantity correction moved the receipt and linked expense from **$72.24** to **$74.23** and adjusted the original pantry lot from four to five. The undo action restored the previous values. A 390 px browser session retained the saved discrepancy reason and saved a new receipt note. The client and server production build, all **221 tests**, and Docker Compose configuration validation passed. [Browser evidence](evidence/receipt-browser-results.json)

Purchased quantities already assigned to inventory or groceries can be corrected in place. These saved destinations are fixed during correction. Automated tests cover consumption and refunds, shopping-session purchases, earlier receipts, stale editors and rollback. Recovery for duplicate records from older builds, two independent offline imports of the same receipt, and native-device verification remain open.

## Files changed in the first checkpoint

| File | Change |
| --- | --- |
| `src/core/receiptParser.ts` | Distinguish transaction and payment metadata from merchandise. Recognize a balance label as a fallback when a transaction total is absent. |
| `src/core/receiptMoney.ts` | Share integer-cent reconciliation and purchase-unit counting between parsing, preview and saving. |
| `src/core/receiptReconciliation.ts` | Recalculate at commit, require an override reason for a material discrepancy, and enforce local workspace/profile visibility for receipts and linked records. |
| `src/modules/kitchen/ReceiptsView.tsx` | Show the merchandise subtotal, tax, discounts, computed amount, printed total and the reason field when totals differ. |
| `src/components/Common/ToastStack.tsx` | Preserve the native accessibility API’s document receiver and keep the live-region fallback available. |
| `tests/receipt-intelligence.test.tsx` and `tests/fixtures/trader-joes-0272-reconstructed.txt` | Regress the reported totals and purchase units, rejected direct confirmation, audit reasons and protected profile records. |
| `tests/human-audit-v5.test.tsx` | Exercise the accessibility announcement with a DOM method that requires its receiver. |

## Reproduce the isolated checks

Build the checkpoint and candidate with `npm ci` and `npm run build` in their own folders. Use a separate Playwright installation with Chrome available. From the candidate root, run:

~~~text
node docs/audits/planaday-master-repair/evidence/verify-receipt-browser.mjs <built-baseline-root> <built-candidate-root> <output-folder> <absolute-playwright-index.mjs>
node --import tsx docs/audits/planaday-master-repair/evidence/benchmark-receipt-parser.mjs <baseline-root> <candidate-root>
~~~

The browser harness uses disposable local servers and isolated browser contexts. No live user database, production deployment or production GPU was involved.
