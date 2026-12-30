---
description: Review the Tandem codebase (or a given path/area) and report structured findings
agent: review
subagent: true
---

Review $ARGUMENTS. If no scope was given, review the ENTIRE Tandem codebase at the repository root (the current working directory): every source file under `src/`, plus `scripts/`, `tests/`, config files, and the README for intended behaviour. Read the files systematically; do not rely only on search results. Run `npm run typecheck` and `npm test` to establish a baseline.

Report ONLY structured, high-signal findings in the exact format from your system prompt: a Review summary, then numbered findings `[REV-1]`, `[REV-2]`, ... each with Severity, Category, Location (`path:line`), Issue, Why it matters, Evidence, Suggested fix, and Confidence. Order findings by severity, then confidence. Do not edit any files.
