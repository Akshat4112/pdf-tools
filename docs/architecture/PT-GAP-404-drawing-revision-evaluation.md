# PT-GAP-404: fixed drawing revision research

Status: local feasibility evidence only; not a released workflow or product decision.
The gated Node evaluation generates three old drawing sheets A101, A102, A103
with revision A and two shuffled donors A103, A101 with revision B. All are
ordinary simple project-owned pages. No user files or general annotation parser
are admitted. Visible title-block text and position are checked using the locked
PDF.js reader. The mapping explicitly keeps absent unmarked A102 and rejects
duplicate/unknown sheet IDs, a missing marked sheet, visible box mismatch,
shifted registration anchors, and unconfirmed preview. All pages use a fixed
90-degree rotation, offset crop, UserUnit 1; three noncollinear colored
registration samples are verified in the actual preview render.

A101 contains one ordinary native rectangle authored using the existing
safe editor writer. The evaluation checks the actual old annotation type,
appearance, and exact PDF rectangle; it does not copy an annotated graph.
It recreates only this known rectangle with the existing writer on a separate
guarded static-sheet copy, using actual source pages, including A102 from the
original static authored receipt. The final candidate is rendered before
explicit acceptance and returns the exact reviewed bytes. This is a fixed
evaluation, not a browser UI or a solution for general annotated PDFs.

Independent PyMuPDF and Pillow readback checks exact sheet IDs/revisions,
page order, crop/media geometry, rotation, unchanged source text and full
annotation-suppressed page pixels, native rectangle subtype/ID/bounds/stroke/
opacity and appearance rendering, plus preview size and colored interiors.
Original buffers are compared unchanged. No uploads, new runtime dependencies,
or production changes. The workflow pins existing independent reader versions
and verifies both deployment targets exclude this research.

Coordinate validation is for identical physical registration only; no
automatic arbitrary drawing recognition, scanned OCR, page transforms,
scale correction, partial/ambiguous matching, markup comments, replies,
custom appearances, vectors extracted from arbitrary annotations, other
annotation types, PDF navigation, object identity, construction accuracy,
or general fidelity claim is established. Product design and native/browser
or broader workflow acceptance remain separate from this research result.
