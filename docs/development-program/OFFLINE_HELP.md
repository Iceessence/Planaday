# Offline Help and discovery

## Delivery boundary

2.4.1A9 shipped a version-matched library with no public route. Prompt 2.4.1A10 (5.1.19) completed the documentation and activated it. **Guide & Help → Help Center** opens the reader, which loads on demand from its own bundled entry. It has no URL route, startup import or debug switch. The Guide's directory and changelog, and Layout Explorer, remain in place. Layout Explorer's Help fact names the Help Center topic for each delivered feature.

The library has 138 authored articles: one overview for each of the 59 layout modules, plus task, troubleshooting and settings articles. It also generates entries for Settings Center categories, the 127 registered settings, the 57 actions, the 19 widgets, the delivered registered features and the bundled release notes. Help is written in English. One Spanish troubleshooting article exists to exercise the language fallback and index rebuild. It is not translation coverage.

## Edition asset

The authored articles ship as data, not code. At build time `vite.config.ts` serializes `authored()` from [the authoring sources](../../src/help/authored.ts) into `assets/help-<SHA-256>.json` with the release version and a format number. The production reader carries only the expected digest. [The edition reader](../../src/help/edition.ts) fetches that same-origin file without credentials or redirects. It rejects a damaged, truncated or empty copy, another release's edition and an unknown format before it builds the index, then installs the complete library at once. A missing or damaged copy shows a Try again message and leaves the Guide usable. Development builds and tests read the same sources directly.

The file is listed in the offline manifest and packaged with the Android, Windows and Docker web assets, so Help needs no download and no Planaday server. The existing text validation rejects markup and URL schemes in every article field. Settings, action, widget and release entries are still generated in code from their registries. The runtime JavaScript budget and its measurement are unchanged. Moving documentation out of code freed about 133 KB of JavaScript. Keep executable logic out of the edition.

## Authoring and validation

- Use one stable, lowercase article key in [the authoring sources](../../src/help/authored.ts). Write plain text, a meaningful title and ordered instructions. Use a category from the vocabulary. Add synonyms and optional language, platform and layout variants to the same article. The fallback is English. Mark unimplemented capabilities planned and keep them out of actionable article destinations.
- Bind destinations and related topics by canonical ID. Modules and views come from layoutModules, controls from the Settings, action and widget registries, and releases from the installed changelog. The existing generated feature digest supplies capabilities, platform support, placements, conditions, versions and permission metadata. Update the source registry, review changed dispositions and regenerate with `npm run features -- doc --write`. Never write new routes as strings in an article.
- Use `module.`, `feature.`, `setting.`, `center.`, `action.`, `widget.`, `article.` or `release.` followed by the corresponding identity. Use facets for later editorial grouping only. New article IDs must remain stable. If a destination retires, update or remove its reference at the same time, preserve the original history and test the missing-topic fallback. Do not use record IDs, private data, machine paths, markup, executable URLs or confidential configuration.
- When changing any presentation, verify effective module overrides, controls, names, navigation, screenshots, permission loss, availability, disabled modules, hidden links and existing user placements. Check the rendered destination and outcome. Labels and registry membership alone cannot prove that an instruction works. Minimalist and Custom remain future obligations.
- The content and index are bundled together for the installed version. Search builds one in-memory index on demand with no writes or external calls. Changing releases or reverting the bundle reconstructs the matching index and preserves existing preferences, Guide and historical notes. No migration of personal records, keys, layouts or trust state is needed. Do not roll back a signed channel sequence.

## Interaction and safety

Guide remains the public entry. The internal reader follows the Guide design contract with search first, topics and focused reading. Phone uses single-panel Back. Simple presents beginner prompts. Advanced opens reference filters. Computer supports side-by-side browsing. Game Menu provides directional focus, previews and optional controller support. The host maintains original work beneath the modal and must supply live workspace authorization and a leave guard. Denial keeps the reader open. Opening a destination never executes a record operation. Settings use the same target builder as Settings Center.

The Guide is the host. Its permission check returns false only for an Android notification or exact-alarm permission that the device reports as denied. A restricted full-screen intent does not block, because alarms then ring through a notification. An unknown state never blocks. The library reads module visibility, hidden links, presentation, sign-in and role from the live settings. The Guide holds no unsaved work, so its leave guard always allows a destination. A future host that holds unsaved work must supply its own guard.

## Maintenance

Every assignment that adds, changes or retires a feature, setting, action, widget, route or label updates the Help Center in the same change ([new-feature workflow](FEATURE_ARCHITECTURE.md#5-new-feature-workflow)). `tests/helpCoverage241A10.test.ts` refuses the following:

- a layout module without a meaningful overview;
- an action label that no article for its module names;
- a delivered registered feature that no authored article links;
- a setting without its default or panel description;
- a Settings Center category that no article reaches;
- an empty or alias-duplicated article;
- a server-dependent overview marked offline;
- unshipped terms (Menu Pages, Zoom Canvas, Master Library, Control Center and the other planned names) outside a sentence that says they are planned or not available.

`buildLibrary` refuses broken links and invalid destinations. These checks prove coverage, not accuracy. Check each new instruction against the running application in the affected presentations before release. When Minimalist, Custom, Menu Pages, Zoom Canvas or a Master-family capability ships, rewrite the planned statements in the same assignment.

Exercise `tests/helpCenter241A9.test.tsx`, `tests/helpActivation241A10.test.tsx`, feature generation checks, the full suite, workflow, interaction, visual, privacy, compatibility and performance gates. The browser workflows open the bundled reader on synthetic loopback fixtures, exercise the actual profile and placement controls, reload and compare unrelated records. Require negative controls, package-specific offline checks and independent evidence for each future change. Keep translated, planned, physical and isolated claims separate.
