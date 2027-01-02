# Synthetic DEFLATE admission and selection feasibility (#230)

The prior [fixed ZIP selection and separate-PDF feasibility](../../docs/spikes/PT-CONV-021-fixed-zip-batch.md) executed the existing approved image-to-PDF engine on three authored stored members and independently verified all outputs. The [format-admission evaluation](../../docs/spikes/PT-CONV-010-011-format-admission.md) covered stored archive limits and deliberately refused DEFLATE. This probe addresses only the missing synthetic DEFLATE admission-budget evidence. It does not duplicate that converter or create any PDF, extraction location, backend, product route or new dependency.

The flat ZIP profile is an offline Python standard-library feasibility experiment, not an approved browser parser. It admits only conventional nonempty regular entries, stored or raw DEFLATE (method 0 or 8), without extra fields, descriptors, comments, encryption, ZIP64 or multi-disk. It validates metadata before payload processing: local/central names and fields, exact archive boundaries, no gaps/overlap, flat ASCII safe names, case-insensitive duplicates, declared sizes, and aggregate. Limits are 256 KiB input, 16 entries, 32 KiB/member, 96 KiB aggregate, and a deliberately conservative 64:1 expansion ratio. Actual DEFLATE output is separately capped using incremental stdlib zlib calls, with declaration/CRC/end-of-stream checks; processing stops before returning a member if the actual byte budget is exceeded. This is not a general archive or malware scanner, and these fixed limits do not establish safe production behavior for arbitrary ZIPs.

Nested path and listed nested-format extensions are refused; payloads with recognizable ZIP signatures are refused. This is a conservative test profile, not comprehensive embedded format detection. A PNG extension plus signature marks a synthetic candidate only, not a verified format or authorization to decode user files. Nonoffered members remain in the inventory. The selection binds exact source SHA-256, preserves explicit order, rejects stale, unsupported or duplicate selections and refuses both implicit and requested merge. The only output is a plan of separate names; no arbitrary archive extraction, filesystem writes, external requests or conversion.

## Reproduce

From this directory, offline Python 3.12 with already-installed Pillow 13.0.0:

```sh
python probe.py > /tmp/pt-zip-deflate-quota-230.json
diff -u report.json /tmp/pt-zip-deflate-quota-230.json
```

Actual positive tests: stored and deflated independently authored synthetic PNG/note packs, independently validated with stdlib ZipFile CRC/readback and Pillow pixels on the known authored PNGs. The user order Alpha then Beta deliberately reverses archive order; two mislabeled file-type controls are nonoffered. Twenty-five refusal cases include traversal, absolute/nested paths, duplicate names, count/input/member/aggregate quotas, declaration ratio, nested archive, forged smaller size (actual decompressed limit), forged larger size (actual size mismatch), local-size/offset mismatch, CRC, unsupported method or encryption flag, truncation, and rejected selection/merge modes. Malformed tests are tiny authored payloads or fixed metadata mutations; no malware or real customer archive.

Keep #230 open: production R4 gates PT-CONV-011, PT-CONV-014/#219, PT-SEC-001, approved maintained browser archive decoder, independently qualified decompression, safe admission/selection/cancellation, genuine file-type validation, per-output independent PDF verification, explicit merge approval plus order checks, local-only and native/privacy/release verification remain unresolved. Prior stored actual image conversion evidence remains valid only for its original narrow fixture scope.
