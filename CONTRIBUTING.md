# Contributing to PDF Tools

Thank you for helping improve a free, browser-first PDF utility.

## Before starting

Read the [README](README.md) and [contributor workflow](docs/operations/PT-OPS-001-pr-task-workflow.md). Check [GitHub Issues](https://github.com/Akshat4112/pdf-tools/issues) for existing work, current scope and dependencies. Keep changes focused; discuss large changes before implementation. Use the GitHub issue number and retain its existing `PT-…` task ID where present. Do not update the archived spreadsheet.

## Development

Use Node.js 24 and npm. From the repository root:

```bash
cd app
npm ci
npm run dev
npm run lint
npm test
npm run build
```

See [app/README.md](app/README.md) for browser tests, preview commands and prerequisites. Check relevant English and German routes. Do not introduce remote document processing or telemetry without an explicit product and privacy decision.

## Pull request checklist

- [ ] Explain the problem, scope and expected behavior.
- [ ] Include relevant tests with synthetic fixtures, including independent output validation where applicable.
- [ ] Verify affected browser flows, accessibility and privacy boundaries.
- [ ] Review dependencies, licenses and security implications.
- [ ] Link the GitHub issue, retain the existing `PT-…` ID where present, and document known limitations.
- [ ] Confirm required CI checks for the latest commit.

Report bugs using the [issue templates](https://github.com/Akshat4112/pdf-tools/issues/new/choose), with browser version, steps and expected versus observed behavior. Never attach real private documents, credentials or personal information. For security concerns, follow [SECURITY.md](SECURITY.md). Contributions are under the project's [MIT license](LICENSE).
