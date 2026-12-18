# Agent notes

## Version bumps

Every change that alters what the installed plugin does (anything under `hooks/` or `types/`) must
raise `version` in `.claude-plugin/plugin.json` in the same PR. Patch for fixes, minor for features.

A PR that changes behaviour without a version bump is a bug: `claude plugin update toks` compares
versions only, so installed copies keep running the old code and report "already at the latest
version". Check for the bump in review, before merging.
