# PT-GROW-002 — Organic launch and feedback package

Status (2026-12-23): **DRAFT; DO NOT PUBLISH.** This is an evidence-led review of the existing outreach package (#81), not permission to promote. Owner review, release/legal gates and channel-specific checks remain required.

## Truthful product description and evidence

**PDF Tools at MyPDFPlace** is a free, MIT-licensed, open-source browser-based PDF toolkit. Selected documents are processed locally in supported workflows; public HTML, scripts, fonts and other assets are delivered by GitHub Pages. No account is necessary for the document tools (GitHub issue submission is separate). Keep originals and review outputs. Do not equate local processing with offline operation, zero network contact, secure erasure, universal compatibility, anonymous access or a legal/security certification.

Public destination: [mypdfplace.de](https://mypdfplace.de/) · [Merge PDF](https://mypdfplace.de/merge/) · [Privacy](https://mypdfplace.de/privacy/) · [Limitations](https://mypdfplace.de/limitations/) · [Source and MIT license](https://github.com/Akshat4112/pdf-tools). Use the dedicated-domain URLs, not the former project prefix or the maintainer's separate portfolio site.

| Claim | Dated evidence / qualification |
| --- | --- |
| Dedicated domain deployed on 2026-12-23 | [Pages deployment](https://github.com/Akshat4112/pdf-tools/actions/runs/51438263555), commit `cb98380360c39820d626d203d6d38ee0586b8116`: deploy job [158951623399](https://github.com/Akshat4112/pdf-tools/actions/runs/51438263555/job/158951623399) reports `https://mypdfplace.de/`. |
| 23 implemented English tool entries; 50 indexable route artifacts (not 50 distinct tools) | [Registry at the deployed commit](https://github.com/Akshat4112/pdf-tools/blob/cb98380360c39820d626d203d6d38ee0586b8116/app/src/registry.ts), [exact-build canary](https://github.com/Akshat4112/pdf-tools/actions/runs/51438263555/job/158951783419) matched the published receipt/sitemap and tested synthetic outputs. Nine German and four Spanish pages are limited published scope, not full translation. |
| Supported local merge, split and PDF-to-JPG outputs | Same exact canary ran synthetic local downloads and independent readback. [Deployed privacy smoke](https://github.com/Akshat4112/pdf-tools/actions/runs/51438263555/job/158951783478) passed 26 privacy cases and one PDF-to-JPG case. These are scoped browser tests, not physical-device acceptance or universal data-security guarantees. |
| No OCR, universal Office conversion, password protection/unlock, permanent redaction, certificate signing or broad editable native annotations in that release | [Deployed limitations source](https://github.com/Akshat4112/pdf-tools/blob/cb98380360c39820d626d203d6d38ee0586b8116/app/src/lib/publicInfo.ts). The signing tool places a visual mark, not a certificate. Research prototypes and draft PRs are not advertised. MIT covers this project; dependencies may carry separate licenses. |
| No on-site analytics or document-processing telemetry in the scoped release | [Privacy source](https://github.com/Akshat4112/pdf-tools/blob/cb98380360c39820d626d203d6d38ee0586b8116/app/src/lib/publicInfo.ts) and smoke above. Hosting and external-link request metadata remain. |

On 2026-12-25 UTC, GitHub Actions also reported a successful deployment on exact main `2c3b79e7641d7833e49db97afc2a07667013ccfd` ([Pages run 51680055531](https://github.com/Akshat4112/pdf-tools/actions/runs/51680055531)): both deployment-base builds, [deployed privacy smoke](https://github.com/Akshat4112/pdf-tools/actions/runs/51680055531/job/159753882841), and [exact-build output canary](https://github.com/Akshat4112/pdf-tools/actions/runs/51680055531/job/159753882866) all succeeded. Those hosted readbacks support the same conservative product description, not new independent bare-URL, Search Console, manual or physical-device checks. Do not treat newer optional tools as broad advertised capabilities. The public GitHub About Website field still points to the former project prefix and two misleading/misspelled topics remain; see the [repository discovery runbook](PT-GROW-001-repository-discovery.md) for precise owner steps.

The original Actions records were re-read on 2026-12-23; the exact published canary uses a commit query parameter. A separate fresh bare-URL web/curl request from this review environment could not complete, so this is **last verified deployment evidence**, not a fresh live browser/crawl result. Before publication independently revisit the bare home and chosen tool in a clean browser, verify the current receipt and output, check mobile/native QA and legal publisher/privacy information; stop if CSS, downloads, release identity or privacy claims differ. #155, #159, #153, and #154 remain separate acceptance dependencies. No claim of Search Console ownership, indexed pages or traffic.

## Channel order, rules and disposition

Prioritize owned discovery and one genuine feedback community at a time. Avoid duplicate promotions, automated comments, vote solicitation, fabricated reviews, paid backlinks or directory spam.

| Priority | Channel | Why / condition |
| --- | --- | --- |
| 1 | GitHub repository discovery | Review README/About homepage, relevant topics and contributor links under [#154](https://github.com/Akshat4112/pdf-tools/issues/154), check public visibility. [GitHub Topics guidance](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/classifying-your-repository-with-topics). No settings changed by this review. |
| 2 | Show HN | Strong developer/engineering feedback fit after complete public acceptance. [Show HN rules](https://news.ycombinator.com/showhn.html) require something readers can try and a creator available to discuss; [HN guidelines](https://news.ycombinator.com/newsguidelines.html) prohibit generated or AI-edited posts/comments, automated posting and vote solicitation. Maintainer writes/posts independently in their own words, with no supplied copy. Hold. |
| 3 | Reddit r/SideProject | Genuine specific UX question for feedback. [Rules page](https://www.reddit.com/r/SideProject/about/rules) did not expose full rules without account access; not cleared. [Reddit spam policy](https://support.reddithelp.com/hc/en-us/articles/360043504051-Spam) disallows unsolicited/repetitive promotion and advises authentic community participation. Hold until the owner reads the complete community rules and explicitly chooses the channel. |
| 4 | Reddit r/opensource | Technical privacy/testing discussion, not another promotional cross-post. [Rules page](https://www.reddit.com/r/opensource/about/rules) did not expose the full rules; same Reddit policy and hold. Respect self-promotion limits, identify maintainer relationship, skip if rule uncertainty persists. |
| 5 | DEV Community | An educational engineering article, **not an outreach/backlink funnel**. [Content terms](https://dev.to/terms#11-content-policy) require substantial, genuine material. [AI assistance rules](https://dev.to/guidelines-for-ai-assisted-articles-on-dev) require disclosure and factual review, prohibit AI-assisted promotion of one's own program/business, and prohibit AI-generated comments with limited translation/grammar/accessibility exceptions. If the owner writes an independent technical article, keep it educational; no copy-ready AI-assisted promotional article or comments. |
| 6 | AlternativeTo (optional directory research) | [Listing FAQ](https://alternativeto.net/faq/#add-a-new-application) describes account/email verification and moderation; [terms](https://alternativeto.net/about/terms/) prohibit disguised advertising/spam. Check for an existing listing first; if the owner elects to submit, use standard free review, truthful attributes and current synthetic screenshot. No paid acceleration, sponsorship, badges/tracking, fake recommendations or self-reviews. Existing listing status and acceptance unknown. |

Public HN, DEV, Reddit policy/rules and AlternativeTo/GitHub guidance were checked on 2026-12-23. Recheck immediately before any authorized publication; no sign-in, moderator contact, post, submission, review, payment or scheduling performed.

## Ready-to-review drafts (not approved to publish)

### Show HN — maintainer-authored only

There is deliberately no post, title or comment draft. If chosen after full release acceptance, the maintainer should use the working tool, independently explain why they built it and its trade-offs, and be present for questions. Do not use generated or AI-edited text, including this document, as the submission.

### r/SideProject — hold until community rules confirmed

**Title:** Built an open-source PDF toolkit that processes selected files locally. Feedback on the merge workflow?

**Body:** I maintain PDF Tools at MyPDFPlace, a free, MIT-licensed browser-based app for supported PDF tasks. The file processing happens locally, but the site itself loads assets from GitHub Pages. I’m interested in making the limits and download/reset flow clear. If the rules allow links, you can try merging the two synthetic PDFs in the practical guide and reopen the result. Which part needs improvement: finding the tool, ordering the files, or understanding the output? Please use only invented documents if reporting a problem. I'm the maintainer.

Link only where permitted: https://mypdfplace.de/merge/

### r/opensource — discussion-first, not a cross-post

**Title:** How do you communicate privacy boundaries in browser-local document software?

**Body:** I maintain an MIT-licensed static PDF utility. We distinguish local conversion from normal hosting network requests, and use synthetic fixtures plus download and storage/network checks rather than claiming independent certification. How would you make that distinction clearer for nontechnical users? If permitted, the source and privacy/limitations pages show the precise implementation boundaries.

Relevant source if permitted: https://github.com/Akshat4112/pdf-tools

### DEV — technical reading/research outline only

Topics the maintainer may independently explore: why browser-local and zero-network are different, fixture design, actual download/reopen readback, static canonical routes, and limitations of emulated browser QA. Refer to real code/test paths from the deployed SHA. No product promotion, generated comments, copied excerpts or article whose purpose is advertising or SEO.

### Directory listing notes — no submission

Name: PDF Tools at MyPDFPlace; platform: browser; price: free local tools; project license: MIT (third-party licenses separately); homepage and source as above; launch/version date must match actual deployment. Description must list only verified features, not roadmap prototypes. Prepare an original synthetic screenshot and never add own rating/review. The owner must first establish whether this is already listed.

## Synthetic demo assets and feedback

The existing [practical guides](https://mypdfplace.de/guides/) publish invented sample files generated by [the build-time fixture module](https://github.com/Akshat4112/pdf-tools/blob/cb98380360c39820d626d203d6d38ee0586b8116/app/src/lib/guideExamples.ts). Reuse `/examples/cover.pdf` and `/examples/appendix.pdf`; no personal/work content.

Supplemental source-build proof (2026-12-23): the custom-domain build verified 50 route artifacts, and the practical-guide synthetic output test passed in desktop and mobile-emulated Chromium 158 (2/2). This confirms the sample workflow locally, not fresh hosted or physical-device evidence.

Suggested 30-second demo storyboard: open direct Merge route, select cover then appendix, review input order, download, independently reopen and show three pages in the order `SYNTHETIC_COVER`, `SYNTHETIC_APPENDIX_1`, `SYNTHETIC_APPENDIX_2`, then Start over. Reproduce in a clean browser at current deployed SHA; capture only synthetic content and scrub account, path, browser-profile and machine identifiers. Record browser/device/date and label source-build proof separately from hosted proof. Existing README brand artwork is not a UI screenshot. No ready-to-publish fresh screen recording or screenshot is claimed.

Feedback prompt: “What tool were you trying? Browser/OS? Expected vs actual behavior? Can you reproduce the issue using only invented text?” Public reports are not private support inboxes. Never solicit real documents, names, credentials or sensitive screenshots.

## Publication decision checklist

- [ ] Accepted exact deployment and direct bare-URL review, native/manual critical and legal/notice gates satisfied
- [ ] Search Console ownership/sitemap state recorded honestly under #153 (no rank promise)
- [ ] Repository About/topics and all chosen links/demo assets verified
- [ ] Complete current channel rules checked, owner reviews the specific material and independently authors HN content
- [ ] Owner explicitly chooses and authorizes any future channel/publication action
- [ ] Feedback owner and response cadence assigned; handle reproducible findings without exposing private data

The scope of #156 is a reviewed, credible package, not publishing. Owner can accept this preparation independently of whether a future post is desirable. No outreach is authorized by the review or its merge.
