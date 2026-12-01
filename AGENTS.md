# Planaday development

This is the shared instruction file for OpenAI Codex, Anthropic Claude Code and Google Antigravity. All three have the same responsibilities and standards, and any of them may implement any authorized task. Only one works at a time, in the same local checkout and GitHub repository. [CLAUDE.md](CLAUDE.md) imports this file. Codex and Antigravity read it directly. Do not add a competing `GEMINI.md`, `AGENTS.override.md` or rules folder.

Start with the [development handoff](docs/development-program/DEVELOPMENT_HANDOFF.md), [prompt index](docs/development-program/PROMPT_INDEX.md) and [GitHub and release procedure](docs/development-program/GITHUB_RELEASE_MANAGEMENT.md). These records govern the 45 implementation batches (Phase 01 as prompts 1.1–1.14, then 02–32), later verification, bug fixes, and future updates.

## Branch

The active development branch is `codex/planaday-prompt-01` until Phase 01 is safely integrated. `main` then becomes the permanent branch for all developers. Do not create agent-specific branches, worktrees or duplicate checkouts. Never force-push, rewrite history, or merge to `main` before the [transition gate](docs/development-program/GITHUB_RELEASE_MANAGEMENT.md#main-branch-transition) is satisfied.

## Before every task

1. Confirm the repository, `origin` and active branch. Inspect staged, unstaged and untracked changes, then fetch and compare histories. Confirm no other developer is mid-task. Synchronize without discarding, resetting or overwriting work.
2. Read this file, the handoff, and the complete authorized prompt. Review its requirement records, source and tests.
3. Determine exactly what remains. Verify earlier claims and extend existing code instead of duplicating it.

## Scope

Implement only the batch the owner has provided for execution. Archived prompts are references. Deliver working functionality for every actionable requirement. Record a blocked requirement with its exact reason and remaining acceptance step. Stop at the batch boundary and wait for the next prompt.

Preserve existing data, behavior, accounts, sessions, settings, integrations, app identities and signing lineage. Keep Android package `com.dayplana.planner` with increasing version codes, the Android and Windows storage origins, and database migration compatibility. Test migrations on fixtures or copies. Never uninstall the owner's app, erase data, reset a database or replace signing credentials as a shortcut.

Prompts 01–30 use the current authorized hosting and Home Assistant Green. Production deployment, destructive or irreversible production work, and the deferred Prompts 31–32 require separate authorization. Publishing a release does not authorize deployment.

## Public repository

The GitHub repository is public. Detailed review findings, unresolved vulnerability descriptions, affected locations and security-sensitive prompts stay in `docs/development-program/private/`, which is ignored by Git and readable by all three developers on the owner's computer. Read its README before any Phase 01 batch.

- Open ignored files by path, because searches and listings can skip them. If your tool blocks ignored files, ask the owner to enable access. Do not weaken the ignore rules.
- Never commit, force-add or quote that material, or `prompt-import/`. Keep public records to requirement IDs, neutral titles, statuses and non-sensitive verification.
- Never commit credentials, signing keys, personal data, local databases, environment files or new private addresses and paths.
- Review every staged diff, commit message, pull request, release note and workflow log for disclosure.
- Never run `git clean -x` or `git clean -X`. Never delete the owner's archives in `prompt-import/`.

## After every task

Run applicable [verification](docs/development-program/TESTING_AND_VERIFICATION.md). Review the full diff, stage only intended files, commit with the prompt number, push to the active branch, and verify the remote commit and its Actions results. Update the phase record, [progress ledger](docs/development-program/IMPLEMENTATION_PROGRESS.md), [handoff](docs/development-program/DEVELOPMENT_HANDOFF.md) and affected registers. Report tests, limits and unverified behavior truthfully. Repository records must let another developer continue without this conversation.
