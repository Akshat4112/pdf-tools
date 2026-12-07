# Odd/even Split PDF (#335)

In Split PDF, choose **Odd and even pages**. A ZIP contains one `-odd.pdf` and one
`-even.pdf` in original order within each group. A one-page input produces only
`-odd.pdf`; there is never an empty second file. Parity is the one-based physical
position in the source PDF, not the printed page number or reader page label.

The existing verification, input-size/page caps, and browser-local file lifecycle
still apply. Page rotations stay with the copied pages. Like the other Split
modes, this creates a copy and is not a way to preserve digital signatures,
document-level labels, bookmarks or every interactive feature.
