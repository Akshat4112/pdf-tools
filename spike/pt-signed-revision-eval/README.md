# #411 — Standalone signed PDF verification feasibility

**Decision (2026-12-23): defer a production verifier.** The current Document Information tool exposes signature indicators only ([existing contract](../../docs/tools/PT-CORE-017-document-information.md)); visual signature placement is not a cryptographic signature. This local synthetic probe demonstrates why three distinct results must be presented. No user-facing code, signing feature, keys, dependency, upload or trust service is introduced.

## Three independent result dimensions

1. **Cryptographic integrity of the covered revision:** identify the actual signature field and CMS payload, prove that the declared byte range covers the entire signed revision aside from its exact Contents string, then verify every supported signer and signed digest. An indicator or visible mark is not cryptographic evidence.
2. **Signed revision and modification status:** reopen the actual signed prefix, resolve objects and signature associations, detect later revisions, and compare permitted content under a chosen policy. A valid detached signature on an earlier revision does not prove that the document currently displayed is unchanged. Byte coverage reaching EOF alone also does not establish semantic permission or robustness.
3. **Certificate path and revocation:** separately report the anchor set/policy, provenance, validity time, signer certificate binding, timestamp and revocation evidence. An offline verifier lacking authenticated/current CRLs or OCSP and a trusted time must say unknown, not valid or revoked. Embedded certificates are not automatically trusted. No legal identity, qualified signature, authorization, legal validity or document authenticity claim follows.

[ETSI EN 319 142-1 v1.3.1 (PAdES)](https://www.etsi.org/deliver/etsi_en/319100_319199/31914201/01.03.01_60/en_31914201v010301p.pdf) identifies signed revision coverage and baseline profiles; selecting and independently validating an actual profile and policy is separate. This test generates only a simple legacy adbe.pkcs7.detached CMS, **not** PAdES certification or a trust service. Coordinate shared verification requirements with [#244](https://github.com/Akshat4112/pdf-tools/issues/244): independent verification of newly signed output is part of that separate issue, but it does not cover incoming arbitrary documents, and this probe cannot approve signing keys or a provider.

## Executed synthetic checks

The Python probe creates two ephemeral, artificial RSA CA and leaf chains in process memory with cryptography 50.0.0. No private key is written, accepted or committed. It constructs a fixed, single-field, one-page PDF and signs the detached covered byte sequence using SHA-256. It generates an independently valid incremental PDF revision containing changed visible text. Temporary public test anchor, CMS and covered-byte files are removed by the harness. No trust store or online service is consulted.

A bounded fixture-specific parser validates the ByteRange numbers, exact hex gap and CMS DER envelope and zero padding, checks EOF boundary and reopens the signed revision with pypdf strict parsing. The probe then executes OpenSSL 3.5.10 CMS verification over covered bytes: first with -noverify (signature/content verification without certificate trust), then if integrity succeeds with an explicit artificial CA file and system CA paths/stores disabled. The fixture-only -purpose any is not a production PAdES purpose policy. See [OpenSSL CMS options](https://docs.openssl.org/master/man1/openssl-cms/) and [CMS verification](https://docs.openssl.org/master/man3/CMS_verify/). The separate PyMuPDF and pypdf readers confirm the current rendered/text revision A/B. The incremental file contains the entire unchanged signed initial revision.

| Fixture | Signed-byte integrity | Revision coverage | Explicit synthetic CA | Offline revocation |
| --- | --- | --- | --- | --- |
| Pristine | Pass | ends at 17,406-byte file end | chains to test anchor | unknown |
| Same-size covered-byte change | Fail | reaches file end, but cryptographic integrity failed | not evaluated | unknown |
| Valid incremental update | Pass on signed bytes | initial 17,406 bytes remain; current file 17,611 bytes, visible text B instead of A | chains to test anchor only | unknown |
| Unrelated CA/leaf | Pass | reaches file end | fails against supplied test anchor set | unknown |
| ByteRange first offset changed from 0 to 1 | rejected before CMS | not evaluated | not evaluated | unknown |
| Repository visual mark F-009 | no signed field | not evaluated | not evaluated | unknown |

All six assertions passed on the reviewed main base; see report.json for actual exit codes/statuses (OpenSSL exit 4 in the altered-content integrity and unrelated-anchor path tests). The independent pypdf parser reported a nonzero-index xref warning on the deliberate incremental fixture but reopened it for the text check. Cryptographic integrity status and revision byte coverage are reported separately even when one fails. A chain to our fabricated test root is explicitly **not** public certificate trust. Neither a trusted timestamp nor revocation data was provided, so all rows remain unknown for revocation.

## Reproduce (no network, synthetic only)

From repository root, an isolated Python 3.12 environment with cryptography 50.0.0, pypdf 6.21.4, PyMuPDF 1.26.6 and OpenSSL 3.5.10:

```sh
python3 -B spike/pt-signed-revision-eval/probe.py
```

The program has no input PDF/certificate/key arguments and only examines generated fixtures plus F-009. Test certificates and signature bytes are random; lengths and verification evidence are one observed run, not promised identical file hashes. It is not a safe general parser, signing tool or legal/trust assessment.

## Remaining acceptance

- Qualify a maintained local parser and independent signature-validation engine with exact version, license and resource limits. Test cross-reference and incremental chains, duplicate/multiple fields, multiple signatures, unsupported SubFilters/digests, malformed ASN.1, object shadowing, hybrid xref, encryption, huge data, missing/extra contents, malicious ByteRange/gap semantics, timestamps, and signed revisions with valid/invalid DocMDP/FieldMDP changes. This fixture-specific byte-range/DER check is intentionally not general.
- Verify PAdES CMS/CAdES binding, signer association and modification policy with a separately approved implementation and representative signed documents. Never equate covering the original prefix with current-document validity.
- Design an explicit, approved trust-anchor policy with trusted timestamp and revocation handling, including unknown/outdated status, offline-only behavior and safe user consent before any external lookup. This test does not consult system-wide CA trust, trust lists, CRLs or OCSP.
- Prove browser/device and memory behavior, no upload/storage/logging, fail-closed UI states and independent reference readback before release. Keep all synthetic key material local and no signing secret in the client.

This advances #411 evaluation but not a production verification decision or #244 completion. Keep both issues open for their distinct release gates.
