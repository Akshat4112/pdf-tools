#!/usr/bin/env bash
# Verify one clean committed build. This does not deploy or sign off live R2.
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$root"
if [[ -n "$(git status --porcelain)" ]]; then
  printf '%s\n' 'Refusing to record a dirty candidate.' >&2
  exit 1
fi
expected_sha="$(git rev-parse --verify HEAD)"
printf 'R2 candidate %s\n' "$expected_sha"
command -v qpdf >/dev/null
python3 -c 'import pymupdf'
cd app
npm run build
node ../scripts/check_privacy_surface.mjs
export PDF_TOOLS_PRODUCTION_SMOKE=0
export PDF_TOOLS_EXPECTED_SHA="$expected_sha"
PDF_TOOLS_EXPECTED_RECEIPT_SHA256="$(node ../scripts/write-release-canary-manifest.mjs dist "$PDF_TOOLS_EXPECTED_SHA")"
export PDF_TOOLS_EXPECTED_RECEIPT_SHA256
printf 'Candidate receipt SHA-256 %s\n' "$PDF_TOOLS_EXPECTED_RECEIPT_SHA256"
npm run test:pages-ui -- productionCanary.spec.ts --project=desktop-chromium
npx playwright test pdfEditor.spec.ts pdfSign.spec.ts fillForms.spec.ts cropPdf.spec.ts \
  documentMetadata.spec.ts readerNavigation.spec.ts privacy.spec.ts publicInfo.spec.ts
npx playwright test independentOutputs.spec.ts --grep 'independent output: (edit-pdf|sign-pdf|fill-forms|crop|doc-info|reader)$'
[[ "$(git rev-parse --verify HEAD)" == "$expected_sha" ]]
printf 'Local R2 suite passed on %s. This is not a deployment result.\n' "$expected_sha"
