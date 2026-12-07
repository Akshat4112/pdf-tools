# Interleave front and back scans (#336)

In Merge PDF, select your first PDF to reveal **Interleave front and back scans**. This mode needs exactly two PDFs: fronts first, backs second. The existing file arrows swap the stacks. A duplex scanner may return backs in last-to-first order; enable **Reverse the back stack before pairing** when that is the case.

Open **Show every output page** to inspect the proposed order before export. A 2-page front stack and a 3-page back stack interleave as front 1, back 1, front 2, back 2, then unmatched back 3. If reversed, the backs are traversed 3, 2, 1, so back 1 is unmatched. Surplus pages are appended at the end, marked unmatched in the preview, and never dropped. This is physical file order, not printed or viewer page labels.

The operation exports a separately named PDF within the normal Merge page and file limits. Source bytes stay untouched and there is no upload. Ordinary document-by-document Merge remains the default. As with ordinary Merge, interactive features or signatures should not be assumed to survive in the copy.

The viewer independently reads the source page counts, and the writer refuses to proceed if counts no longer match the proposed order. The new output is reopened independently before it becomes downloadable.
