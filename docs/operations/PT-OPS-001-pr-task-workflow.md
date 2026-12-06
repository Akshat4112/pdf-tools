# PT-OPS-001 — Contributor issue and pull-request workflow

[GitHub Issues](https://github.com/Akshat4112/pdf-tools/issues) is the source of truth for work in `Akshat4112/pdf-tools`. Use the GitHub issue number for links and keep any existing `PT-…` task ID in the issue and pull request. The earlier spreadsheet is an archive; do not edit it for new work.

## Task lifecycle

1. **Planned:** confirm scope, dependencies and acceptance criteria in the issue. If a dependency is unresolved, select an unblocked task. Check for an existing pull request before starting.
2. **Implementation:** branch from the current `main` as `feat/<task-id-or-issue-number>-short-topic`, `fix/...`, `test/...` or `docs/...`. Never commit directly to main.
3. **Review:** open a PR identifying the issue and any original task ID. Include scope, evidence, current risks and tests actually run. Link the PR in the issue and record review status there. Confirm required CI results on the exact head SHA.
4. **Done:** close the issue only after the PR merges and its acceptance criteria are verified, including deployment checks where applicable. Record the merge commit and evidence in the issue. Use a closing keyword such as `Closes #123` only if merging satisfies the whole issue without later verification. Otherwise use a plain issue link and close after verification. Keep partial work open.
5. **Blocked or deferred:** document the blocker or decision and next action in the issue. Do not close unfinished work as completed.

## PR body template

```markdown
## Task
GitHub issue #123 — name; original task ID PT-XXX-000, if present.

## Scope
What changed, user-visible behavior, and explicitly excluded follow-ups.

## Privacy and behavior
Document-data boundary, cleanup, and relevant app behavior changes (or "none").

## Acceptance criteria
List each acceptance item with evidence or a reason it remains open.

## Validation
Commands and counts, browser/device coverage, build/corpus results, exact commit SHA and CI URL. Clearly label anything not run.

## Review notes
Known limitations, migrations, accessibility checks, screenshots with synthetic data only, and dependencies.
```

## Merge gates

- Required build, lint, typing, unit and applicable browser/fixture tests pass at the reviewed head. Do not treat an old run as final.
- Any inline review findings are resolved, with code and tests updated where relevant.
- No leaked document content, filenames, passwords, screenshots with sensitive inputs, credentials or unauthorized upload/analytics/storage behavior.
- Verify that a task which changes copy, SEO or available tools still matches the released registry and documented privacy evidence.
- Ensure branch is based on current main where necessary; GitHub mergeability and CI must be rechecked after competing PRs merge.
- Only merge with a green reviewed head. An open PR is not evidence that the issue is done.

## Workflow while several tasks are underway

Independent tasks may have separate PRs simultaneously. Prefer finishing the oldest review and fixing failing CI, but continue an independent unblocked task when a run is pending. Do not merge one PR based on another branch's checks. Record dependency or shared-file conflicts explicitly, and rebase/merge main and rerun checks as necessary.

## Example

[Issue #148](https://github.com/Akshat4112/pdf-tools/issues/148) records the Spanish pilot and retains its original task ID `PT-LOC-002`. Keep follow-up PR links and verification evidence on that issue.

## Scope and privacy hygiene

Tests should use reproducible synthetic PDFs. Never attach a user's private documents to issues/PRs or CI artifacts. Request sanitized reproduction instructions and browser versions in public issues. Keep the repository's single-client local-processing and resource-cleanup promises under review for each new feature.

This workflow is governance documentation; it is not an automated GitHub branch-protection policy, and no claim is made that reviewers or CI enforce it unless repository settings are separately verified.
