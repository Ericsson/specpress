# Changelog

All notable changes to the SpecPress library will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [3.5.0] - 2026-12-16

### Added

- **Cross references to headings, figures and tables** — Links like `[x](03%20Diagrams.md#x.x.1)`, `[x](03%20Diagrams.md#Figure-x.x.1-2)` or `[x](#Table-x.x-1)` (fragment = target's number as written in its file; for captions the enclosing heading's number plus the running number) are resolved when rendering: the link points to the target, and a link text of `x` is replaced by the resolved number (`4.3.1`, `Figure 4.3.1-2`). Numbered headings and captions get anchors in HTML (`sec_4_3_1`, `fig_…`, `tab_…`) and bookmarks of the same names in DOCX, where references become internal hyperlinks. Targets in files that are not part of the rendered content are read from disk. Unresolvable references are rendered with `E.R.R.O.R` (red in HTML, `a.broken-ref` in `3gpp.css`). `injectSectionNumbers()` / `injectAllSectionNumbers()` accept a new `refs` collector argument; new exports `parseReferenceFragment`, `referenceAnchor`, `collectReferenceTargets`, `buildReferenceLink`.
- **Link check: cross references** — `checkLinks()` also reports references whose target heading/caption does not exist, and reference-like links that contain a space and are therefore not recognised as links (`#Figure x.x.x-1`).
- **Check linked files** — `checkLinks()` and the CLI `lib/cli/check-links.js` (bin `specpress-check-links`) check, without exporting, that all images, linked JsonTable files (also for valid JSON) and other relative links of the markdown files exist, resolved like in the HTML/DOCX exports. Output: `file:line:column: message` lines, optional JUnit report (`--junit`) and markdown summary (`--markdown`); exit code 1 on problems unless `--warn-only`. A link target that looks like a web address without `https://` gets a hint.
- **CI: linked files** — `ci_templates/.gitlab-ci.yml`: `validate-cr` fails (blocking the merge) if linked files are missing; `export` checks the linked files before exporting, reports problems in the "Tests" tab (`output/link-check.xml`) without stopping, and `notify-mr` appends the list of problems to its MR comment.
- **Superscript and subscript** — `^text^` and `~text~` (markdown-it-sup / markdown-it-sub, pinned 2.0.0) in HTML and DOCX, including headings and JsonTable cells; DOCX also exports strikethrough `~~text~~`. Inline `$…$` math is protected from these rules in DOCX. New export `useSpecPressMarkdown(md)` applies the SpecPress syntax extensions to a markdown-it instance (used by the VS Code JsonTable editor).
- **Straight quotation marks** — Curly quotes in text are replaced by `"` / `'` in HTML and DOCX (not in code). The HTML typographer no longer converts straight quotes into curly ones; its other replacements are unchanged.
- **Letter suffixes in derived section numbers** — Sections inserted after the specification freeze can be numbered with a lowercase letter suffix in the folder or file name (e.g. `01a_Title.md` → `1.1a`, folder `05_Arch/02a_Topic/` → `5.2a`), and in manually written heading numbers below the derived level (e.g. `### x.x.1a`). Captions and auto-generated folder headings use the suffixed number. New exported helper `parseSegmentNumber()`.
- **`validateSectionNumbers(text, filePath, specRoot)`** — Returns the section numbering problems of a markdown file as positioned diagnostics (line, columns, code, explanatory message, optional fix), using the same checks as the renderer. Used by the VS Code extension for editor diagnostics and quick fixes.
- **`findSectionNumberConflicts(files, specRoot)`** — Reports sibling files/folders that derive the same section number.
- **`suggestHeadings(text, line, filePath, specRoot)`** — Proposes headings for a new heading line: the file's own heading (level and x-placeholder from the path) or the next sibling/first sub-section of the heading above, using a letter suffix when the natural next number already exists (`x.x.1a` between `x.x.1` and `x.x.2`). Used by the VS Code extension for heading auto-completion.
- **`suggestCaptions(text, line, filePath, specRoot)`** — Proposes figure/table captions: the x-placeholder of the nearest numbered heading above (one `x` per level) and the next running number of that caption type within its section (`Figure x.x.x-2: `), with a letter suffix when inserting between existing captions (`-1a`).
- **Explained numbering errors in HTML** — Headings and captions marked with `E.R.R.O.R` get a `data-numbering-error` attribute and the explanation as `title` tooltip; `3gpp.css` styles them red. DOCX output is unchanged.
- **`selectBaselineWindow()`** — Selects the baseline files corresponding to a window of current files (range-based by document order, crawling outwards to the window's first/last headings). Used by the VS Code live preview for change tracking.
- **`omitUnchangedSections(contents, { specRoot })`** — Reduces the concatenated markdown of two or more versions to the (sub-)sections that differ between them (sections matched like in the section-aligned diff), with `<!-- OMITTED -->` markers before, between and after the kept sections and FILE markers preserved for section numbering. Headings are compared as rendered (level and resolved number), so sections that were only renumbered count as changed. `exportHtml()` exposes it as option `omitUnchangedSections` for HTML diffs and returns `keptSections`.

### Changed

- **Section-aligned HTML diff** — `diffHtml()` (live preview change tracking, HTML DIFF export) no longer diffs the two complete bodies word by word. Both versions are cut into sections at top-level headings and file boundaries, sections are matched by their resolved heading (number + title, with title-only and content matches for renumbered sections and a similarity fallback), and only matched, changed sections are diffed word by word. Unchanged sections are passed through unmodified (faster, source line attributes preserved); unmatched sections are shown as deleted/inserted. This removes the large false changes caused by renamed, reordered, added, removed or split files. New option `trimUnmatchedBaselineEdges` drops baseline-only sections before the first and after the last matched section, for callers whose baseline deliberately covers more than the current content. `Md2Html.renderBody()` accepts a new trailing `renderOptions` argument (`{ markSections }`).

### Fixed

- **NOTE, Editor's Note or text between nested bullets was indented with the list in HTML** — When such a paragraph is indented to keep the following bullets nested (e.g. a NOTE between `2>` bullets), it now gets `data-list-depth="N"` and `3gpp.css` cancels the list indentation, so it is shown at body level like in DOCX (where only the bullet text gets a B1…B9 style).
- **A NOTE/Editor's Note at column 0 between nested bullets turned the following indented bullets into a code block** — e.g. a NOTE between `3>` and `4>` bullets: by Markdown rules the paragraph ends the list and the following `      - 4>` line became an indented code block (HTML and DOCX). Such a paragraph is now indented like the following bullet before parsing (only leading spaces are added, line numbers stay the same), so the bullets stay nested and the paragraph is shown at body level.
- **`FileResolver.listSpecFiles()` returned files folder by folder instead of in document order** — It now sorts its result like `collectFiles()`. Change tracking in the VS Code live preview builds the baseline from this list, so a context window spanning folders of different depths was concatenated in the wrong order and showed whole files as deleted and re-added.
- **Linked JsonTables in diffs used the local JSON file for both versions** — `[JsonTable](….json)` links are now read through the render's FileResolver, so the baseline render of `diffHtml()` (change tracking, HTML DIFF export) shows the baseline version of the table and table edits are tracked.

## [3.4.20] - 2026-10-23

### Added

- **6GSM TDoc numbers** — The CR cover page schema now accepts `6GSM-` TDoc numbers with 6 or 7 digits (e.g. `6GSM-123456`) in addition to the standard 3GPP formats.

### Removed

- **`TDOC_PATTERN` CI variable and the separate TDoc format check in `validate-cr`** — The TDoc number format is validated by the CR cover page schema. The `tdocPattern` option of the library functions remains available for callers such as the VS Code extension.
- **`expose_as` on the `export` artifacts** — It did not appear in the merge request; superseded by `notify-mr`.

## [3.4.19] - 2026-10-22

### Added

- **`USE_MR_IID_AS_CR_NUMBER` CI variable** — Makes the "CR number must equal the MR IID" check of `validate-cr` optional. When `"false"`, `validate-cr` only requires that a CR number is present and that no `CR####.json` with that number exists in the history folder.
- **`REQUIRE_TDOC_NUMBER_TAG` CI variable** — Default `"true"` (TDoc number shown on DIFF cover pages only if a matching git tag points at the commit). When `"false"`, the TDoc number is always shown.
- **`notify-mr` CI job** — Posts a comment with links to the exported HTML, DOCX and ZIP on the branch's open merge request. Requires the `CI_NOTE_TOKEN` CI variable (project access token with `api` scope); `CI_JOB_TOKEN` cannot post MR notes. Replaces the former in-job comment of the `export` job, which never worked for that reason.

### Changed

- **Incomplete CR cover pages are rendered in DIFF exports** — In lenient mode (`export-docx-diff.js`, `export-html-diff.js`) a schema-conformant `CRxxxx.json` that only lacks the CR number and/or TDoc number is now rendered as a draft with a warning instead of omitting the cover page. `loadCRCoverPageData` and `validateCRCoverPageData` expose this via a new `incompleteOnly` result flag. Schema violations still suppress the cover page.

## [3.4.18] - 2026-10-19

### Changed

- **Code fence color scheme (HTML and DOCX)** — Fenced code blocks (the `PL` DOCX style and the HTML `pre`/`code` rules) switched from a dark-grey background with light foreground to a light-grey (10%, `#E6E6E6`) background with black foreground, matching the printed 3GPP look. ASN.1 syntax highlighting (`.asn-keyword`, `.asn-comment`, `.asn-type`, `.asn-field` in CSS; the corresponding `TextRun` colors in `lib/md2docx/handlers/asnHandler.js`) was recolored to match the palette defined by eASN.1's RTF clipboard export (`RTF_COLORS` in `richCopy.ts`), keeping ASN.1 coloring consistent between SpecPress output and text pasted from the eASN.1 extension.

### Fixed

- **Cached diagram SVGs and SVG images could show spurious tracked changes in DOCX/HTML diff exports due to CRLF line endings** — Byte-identical SVG content (cached mermaid/MSC-Gen diagrams, and `.svg` files embedded via a plain markdown image link) could read back with CRLF instead of LF line endings, depending on the renderer, the contributor's local git config, or whether the content was read via a normal file read vs. `git archive` (used by `FileResolver` to unpack a git commit for diff export). Since `git archive` does not apply the same CRLF normalization a regular `git checkout` would, this produced spurious diffs even when nothing about the diagram or image had actually changed. Fixed by normalizing CRLF to LF for SVG content before embedding (both DOCX and HTML export) and for all recognized text file types (`.md`, `.markdown`, `.asn`, `.asn1`, `.json`, `.svg`, `.txt`, `.css`) when `FileResolver` unpacks a git commit to its temp directory — consistent with the existing CRLF-to-LF normalization already applied to local `.md`/`.asn` source files.
- **Stale/incomplete git-commit cache could cause `ENOENT` during DOCX/HTML export or diff** — `FileResolver._unpackIfNeeded()` used directory existence under `os.tmpdir()/specpress-cache/<commit>/` as the sole signal that a commit had already been unpacked. An interrupted process, a crashed export, or a transient `git archive` failure (previously swallowed silently for every path, not just ones genuinely absent from the commit) could leave behind a partially-populated directory that was then reused indefinitely — across VS Code sessions and reboots — causing later exports of that same commit to fail with `ENOENT` for files that exist in the commit but were never actually extracted. Fixed by writing a `.unpacked` sentinel file only after extraction fully succeeds; a missing sentinel now triggers a full wipe and clean re-unpack, and genuine `git archive` failures (checked via `git cat-file -e`) are no longer swallowed. Applies uniformly to DOCX export/diff and HTML export/diff, since both go through the same `createCommitResolver()`.

## [3.4.17] - 2026-10-13

### Fixed

- **`katex` prototype pollution vulnerability** — Bumped `katex` from `^0.16.38` to `^0.19.0` to resolve [GHSA-238p-pmpm-9mq7](https://github.com/advisories/GHSA-238p-pmpm-9mq7) (prototype pollution that could bypass trust restrictions), which affects katex 0.11.0–0.18.1. Only the stable `renderToString()` API and the `katex/dist/katex.min.css` stylesheet are used by specpress; both are unchanged across this range. `npm audit` reports 0 vulnerabilities after the bump.

## [3.4.16] - 2026-10-13

### Fixed

- **DOCX export of SVG images embedded via plain markdown links** — A plain markdown image link to an `.svg` file (as opposed to a rendered mermaid/mscgen diagram) fell back to `[Image: ...]` placeholder text in DOCX export instead of being embedded. Fixed in `exportImage()` so SVG files are embedded as a `w:drawing` with dimensions derived from the SVG's own `viewBox`/`width`/`height` (with a raster fallback for Word, which cannot render SVG natively).
- **Mermaid/MSC-Gen diagram cache leaked into the local `cached/` folder during change-tracking diffs** — `renderCached`/`renderCachedAsync` always derived the diagram cache directory from `specRoot` (i.e. always the real local filesystem `cached/` folder), even when rendering content read from a `FileResolver` backed by a git commit (unpacked to a temp directory). This caused diagram renders of the baseline/historical side of an HTML or DOCX diff to write their cached SVG/PNG files into the real local working tree, showing up as spurious untracked files in git. Fixed by threading an explicit `cacheDir` override through `renderCached`/`renderCachedAsync`, `renderMermaidCached`/`renderMscgenCached`, the HTML mermaid/mscgen fence handlers, and `Md2Docx`, sourced from the relevant `FileResolver`'s own `cacheDir` wherever one is available.
- **HTML export/diff: baseline images referenced relative to a co-located `assets/` folder were not embedded if renamed locally** — `exportHtml()`'s image-path resolution fell back to checking only the real local filesystem (`fs.existsSync`) for images referenced relative to their own markdown file's directory (the common convention of a sibling `assets/` folder), never consulting the baseline/compare `FileResolver`s. A baseline image that still exists in the baseline commit, but no longer exists at that exact local path because it was renamed or moved as part of unrelated local edits, was left as an unresolved raw path — rendering as an empty figure box in both diff and plain single-commit exports. Fixed by also checking both resolvers in that fallback path.
- **Updated dependencies to resolve known vulnerabilities** — `fast-uri` 3.1.7 → 3.1.8, `katex` 0.16.45 → 0.16.47, `markdown-it` 14.2.0 → 14.3.2.

## [3.4.15] - 2026-09-05

### Added

- **RAN4 validation improvements** — Several fixes to `lib/ran4/` validation:
  - **Wrong-folder detection** — Files placed in incorrect subfolders (e.g. a CA file in a DC
    folder) are now reported as errors. The check only fires when the file path contains a known
    `ts-38.101-x` segment, avoiding false positives in flat test directories.
  - **Intra-band EN-DC/NE-DC folder routing** — `DcBandCombinationList._getTargetSubfolder()`
    now correctly routes EN-DC/NE-DC entries where all band numbers share the same numeric value
    (e.g. `DC_1A_n1A`) to `Intra-band_DC_FR1` instead of `Inter-band_DC_FR1`.
  - **Malformed BWC component naming** — When a BC-ID component has a missing or invalid BWC
    suffix (e.g. `n48` instead of `n48A`), the error message now names the offending component:
    `Malformed component 'n48': The given string '' is neither a valid single- nor
    multi-component BWC.`
  - **File paths quoted in log output** — Paths containing parentheses or spaces are now quoted
    (e.g. `"...CA_n77(A-C).json"`) so the full path is copy-pasteable from the log. Use Ctrl+P
    in VS Code to open a copied path directly.
  - **File path context in content validation errors** — Content validation errors now include
    the source file path prepended to the error message.
  - **`jsonReadLimits` reset between validation runs** — `loadAndValidateAll()` now calls
    `jsonReadLimits.reset()` at the start of each run, preventing the cumulative byte-count from
    triggering a false "exceeded limit" error on repeated validation runs.

- **`--show-tdoc-number` flag for `export-docx-diff.js` and `export-html-diff.js`** — TDoc numbers are now suppressed by default in DOCX and HTML DIFF exports. Pass `--show-tdoc-number` to include the TDoc number from `CRxxxx.json` in the rendered cover page. This allows the CI pipeline to produce artifacts for every commit on a CR branch while ensuring the TDoc number only appears in the artifact that corresponds to the tagged (officially submitted) version. In the `export` CI job, the flag is activated automatically when the current commit has a git tag matching the `TDoc Number` in `CRxxxx.json` (exact string match via `git tag --points-at HEAD`).
- **`tdocPattern` option in `validateCRCoverPageData` and `loadCRCoverPageData`** — An optional `{ tdocPattern }` parameter overrides the schema's built-in TDoc Number regex for that call only. When provided, a non-standard TDoc (e.g. `6GSM-12345`) that matches the custom pattern is accepted even though the schema would reject it; conversely, a standard TDoc that does not match the custom pattern is rejected. All other schema constraints are unaffected.
- **`loadCRCoverPageData` always returns `data`** — Previously `data` was `null` when validation failed. It is now always the parsed JSON object (or `null` only when the file cannot be read/parsed). Callers that need to render the cover page regardless of validity (e.g. VS Code export with a warning) can now do so without a separate `JSON.parse` call.
- **`validate-cr` CI job: CR number must equal MR IID** — The CR number field in `CRxxxx.json` is now validated against `CI_MERGE_REQUEST_IID` instead of merely checking that it is present. Since one GitLab project maps to one specification and one MR maps to one CR, the MR IID serves as the CR number, eliminating the need for an external CR number assignment service. The error message tells the author exactly which value to set.
- **`validate-cr` CI job: TDoc Number pattern check** — A new check validates the `TDoc Number` field (when present) against a configurable `TDOC_PATTERN` CI variable. The default pattern matches standard 3GPP TDoc formats. Projects can override it to allow non-standard patterns (e.g. `^6GSM-[0-9]{6}$`) or restrict to a specific working group (e.g. `^R2-[0-9]{7}$`).
- **`TDOC_PATTERN` CI variable** — New variable in `ci_templates/.gitlab-ci.yml` with the standard 3GPP TDoc regex as default. Override in GitLab project Settings → CI/CD → Variables.
- **MR comment with artifact link after export** — The `export` CI job now posts a comment on the open MR (if any) after each successful build, linking directly to the job artifacts. Each commit on the CR branch gets its own comment, so all artifact versions remain accessible from the MR page.

### Changed

- **`validate-cr` check (c) renamed** — "CR number present" replaced by "CR number matches MR IID". The collision guard (check (g), formerly (e)) is retained as a defensive check against manually corrupted `history/` folders.

## [3.4.14] - 2026-08-05

### Fixed

- **Mermaid cache miss in `exportHtml()` when `mermaidConfig` is not passed** — `exportHtml()` defaulted `mermaidConfig` to `'{}'` (empty object string) instead of loading the built-in config file. This caused a cache key mismatch with `renderMermaidFence()`, which always uses the real config. On a cache miss the renderer falls back to a live browser render; in CI environments without a browser this produced `svg: null`, causing mermaid diagrams to fall back to `<pre>` blocks with no `<img>` tag. Fixed by defaulting to `loadMermaidConfig(null)` in `exportHtml()`.

## [3.4.13] - 2026-08-05

### Fixed

- **HTML DIFF export does not embed images** — `export-html-diff.js` defaulted `embedImages` to `false` (`opts.embedImages || false`), causing images to be written to a `media/` directory instead of embedded as base64 data URIs. Changed to default `true` (matching `export-html.js`), with a `--no-embed-images` flag to opt out.

## [3.4.12] - 2026-08-05

### Fixed

- **`export` CI job not triggered when a branch has an open MR** — When a project is configured to use merge request pipelines, GitLab replaces the branch pipeline with an MR pipeline for branches with open MRs. The `export` job (rules: `push` only) was therefore excluded. Fixed by adding `workflow: rules` at the top of the pipeline definition, which causes GitLab to create both a branch pipeline and an MR pipeline independently on each push — `export` runs in the branch pipeline, `validate-cr` runs in the MR pipeline.
- **HTML DIFF export aborts when CR metadata is invalid** — `export-html-diff.js` used `strict: true` for CR cover page loading, causing the export to fail with `exit 1` when `CRxxxx.json` contains validation errors. Changed to `strict: false` (warning + no cover page) to match the DOCX DIFF behaviour. The CI `export` job now always produces output regardless of CR metadata validity, consistent with the intent that `validate-cr` is the gating check.

## [3.4.11] - 2026-08-02

### Added

- **JUnit XML test report in `validate-cr` CI job** — Validation results are now written as a JUnit XML artifact (`cr-validation.xml`). GitLab renders this in the MR "Tests" tab, showing each check by name and surfacing failure messages (e.g. schema errors) directly on the MR page without requiring the user to open the job log.

### Fixed

- **DOCX DIFF fails with `ENOENT` when revision commit is a symbolic ref (e.g. `HEAD`)** — Two bugs in the DOCX DIFF pipeline, both introduced in the `38171f3` refactoring:
  - `export-docx-diff.js` passed `path.join(tempDir, 'rev1')` etc. as the temp directory for each revision DOCX, but never created those subdirectories with `mkdirSync`. The old `generateDocx` function wrote all files into the same flat `tempDir`; the subdirectory scheme was added during refactoring but the corresponding `mkdirSync` was omitted.
  - `convertToDocx` used the raw commit string (e.g. `HEAD`) as the DOCX filename label and passed it verbatim to `collectFilesFromCommit` and `createCommitResolver`. Symbolic refs now resolved to their full hash via a new `resolveCommit()` helper before any file operations.
- **`resolveCommit()` added to `lib/common/gitHelpers.js`** — New utility that calls `git rev-parse` to expand any ref (symbolic ref, branch name, short hash) to its full 40-character commit hash.

## [3.4.10] - 2026-08-02

### Changed

- **Image scaling syntax changed to GitLab-style `{width= height=}`** — The explicit image size is now specified with a curly-brace attribute block placed directly after the image link instead of the `=WxH` syntax inside the link parentheses:
  - `![alt](image.png){width=300}` — display at 300 pixels wide (height auto-calculated)
  - `![alt](image.png){width=50%}` — display at 50% of the page/body width
  - `![alt](image.png){width=300 height=200}` — explicit width and height in pixels
  - A trailing `px` unit is accepted and ignored (`{width=300px}` ≡ `{width=300}`).

  The image link itself stays a plain `![alt](path)`, so editors such as VS Code keep recognizing the path — rename/refactor (F2), go-to-file and broken-link detection now continue to work. The old `=WxH` syntax (`markdown-it-imsize`) is no longer supported.

### Removed

- **`markdown-it-imsize` dependency** — Replaced by a small self-contained `lib/common/mdImageSize.js` markdown-it plugin shared by the HTML and DOCX paths.

## [3.4.8] - 2026-07-29

### Fixed

- **Embedded images in HTML by default** - Fixed *lib\cli\export-html.js* so that BASE64 embedded images become the default upon HTML export.

## [3.4.7] - 2026-07-29

### Fixed

- **HTML export image tests** — `htmlExportImages.test.js` rewritten to use `exportHtml()` directly (replacing the removed `exportHtmlFromDirectory` method) and extended to cover both the default embedded (data URI) mode and the `embedImages: false` media/ copy mode.
- **Test runner** — e2e tests are now skipped when the unit test batch fails, preventing their summary from hiding unit test failures.

## [3.4.6] - 2026-07-29

### Changed

- **HTML export embeds images by default** — `exportHtml()` now embeds all images as base64 data URIs directly in the HTML file instead of copying them to a `media/` directory. This makes exported HTML files fully self-contained: a single file that renders correctly in any browser regardless of how it is served (e.g. as a GitLab artifact link). The `--embed-images` CLI flag is still accepted but is now a no-op. Pass `embedImages: false` to `exportHtml()` to restore the old `media/` behaviour.

## [3.4.5] - 2026-07-27

### Fixed

- **Mermaid test skip** - If bundle cannot be downloaded, skip the test.

## [3.4.4] - 2026-07-27

### Added

- **Explicit image width** — Images can now be sized explicitly using the `=WxH` syntax after the image URL (provided by `markdown-it-imsize`):
  - `![alt](image.png =300x)` — display at 300 pixels wide, height auto-calculated from aspect ratio
  - `![alt](image.png =50%x)` — display at 50% of the page/body width
  - Respected in both HTML preview/export and DOCX export. The automatic `scaleToFit` logic remains the fallback when no explicit size is given.

### Changed

- **Image scaling refactored** — `getImageDimensions` and `scaleToFit` moved from `md2docx/md2docx.js` to `common/imageUtils.js` for shared use by both HTML and DOCX paths.
- **CSS `img` rule** — Changed from `width: 80%` to `max-width: 100%` so that explicitly sized images are rendered at their specified width rather than being overridden by the stylesheet.

## [3.4.0] - 2026-07-22

### Added

- **MSC-Gen diagram support** — Fenced code blocks tagged `mscgen` are rendered as MSC-Gen sequence, block, or graph diagrams in both HTML and DOCX output.
  - Diagram type is auto-detected (`graph { ... }` → Graphviz DOT) or set explicitly with an `@type=` directive (`signalling`, `block`, `graph`).
  - Configurable preamble (hscale, defstyle) via `lib/css/mscgen-config.json` or a user-supplied config file.
  - Rendered at 2× resolution (PNG) and cached on disk alongside mermaid SVGs.
  - Requires the [msc-generator](https://gitlab.com/msc-generator/msc-generator) CLI tool to be installed.
- **`exportHtml()` library function** (`lib/md2html/exportHtml.js`) — Unified HTML export for both plain and diff output. Handles local files and any git commit/branch/tag as source, resolver-aware image copying to a `media/` directory (two-pass for diffs: deleted images get `_old` suffix), and omitted-section markers. Used by both CLI scripts and SpecPressExt.
- **`htmlDiff()` library function** (`lib/md2html/htmlDiff.js`) — Word-level HTML tracked-changes diff between two versions of a markdown specification. Produces `<ins>`/`<del>` markup with side-by-side display for changed images and diagrams. Used by both the `export-html-diff.js` CLI and SpecPressExt's change tracking preview.
- **`FileResolver` class** (`lib/common/fileResolver.js`) — Unified file access abstraction for local files and git commits. For git commits, unpacks the commit to a persistent temp directory (`os.tmpdir()/specpress-cache/<hash>/`) on first use. Factory functions `createLocalResolver()` and `createCommitResolver()` simplify construction.
- **`diagramRenderers.js`** (`lib/common/diagramRenderers.js`) — Shared cached-render wrappers (`renderMermaidCached`, `renderMscgenCached`) used by both the HTML and DOCX pipelines.
- **`diagramCache.js`** (`lib/common/diagramCache.js`) — Shared caching infrastructure for all diagram types: cache directory resolution, SHA-256 cache key computation, executable discovery, SVG dimension extraction, `renderCached`/`renderCachedAsync` pipelines, unified `cleanupDiagramCache()`, and `scopeSvgIds()` to prevent ID collisions when multiple SVGs are embedded in the same HTML page.
- **`export-html-diff.js` CLI** (`lib/cli/export-html-diff.js`) — New CLI script for generating tracked-changes HTML output between two git versions, with correct image copying to a `media/` directory.
- **LibreOffice merge backend** — Cross-platform alternative to MS Word for DOCX DIFF generation.
- **Automatic author derivation** — When `--authors` is omitted and `--cr-cover-page-data` is provided, the author name is derived automatically from the CR JSON (e.g. `CR0042_Ericsson`).
- **`htmldiff-js` dependency** — Added for word-level HTML diffing in `htmlDiff()`.
- **CI templates** — Individual GitLab CI templates for CR validation (blocks merges with missing/invalid CR metadata) and CR finalization (renames `CRxxxx.json` to `CR####.json` after merge).
- **Architecture documentation** (`documentation/html-export-architecture.md`) — Documents the HTML export call graph and the design rationale for `exportHtml()`.

### Changed

- **Test framework migrated to `node:test`** — All 26 `.test.js` files and the RAN4 TypeScript tests migrated from a custom mini-framework (`let passed/failed`, manual `try/catch`) to Node.js built-in `node:test` (`test()`, `describe()`, `before()`, `after()`). All JS and RAN4 tests now run in a single unified `node --test --import tsx` invocation, producing one combined summary (907 tests). Conditional tests (msc-gen not installed, LibreOffice not installed, Word not installed) use `{ skip: '...' }` instead of silent early returns. `docxExport-e2e.test.js` (fires up MS Word) is excluded from `--quick` mode.

- **`MarkdownToDocxConverter` renamed to `Md2Docx`** — The DOCX converter class is now exported as `Md2Docx` from `lib/md2docx/md2docx.js` and `lib/index.js`. The old name is no longer exported.
- **Mermaid renderer extracted to `lib/common/mermaidRenderer.js`** — `renderMermaidBatch`, `renderMermaidToSvg`, `ensureMermaidBundle`, `findBrowser`, and `buildMermaidPageScript()` moved from `md2docx/handlers/mermaidHandler.js` into a VS Code-free common module. Still exported from `lib/index.js`. `renderMermaidViaWebview`, `renderWithCache`, and `cleanupMermaidCache` removed from the public API (caching is now handled by `diagramRenderers.js`; `renderMermaidViaWebview` lives in SpecPressExt).
- **MSC-Gen renderer extracted to `lib/common/mscgenRenderer.js`** — CLI-based MSC-Gen rendering in a standalone VS Code-free module.
- **`export-docx-diff.js` CLI** — Renamed from `lib/cli/docx-diff.js` for consistency with the other CLI scripts.
- **`lib/cli/docx-export-utils.js` renamed to `lib/cli/cli-utils.js`** — Internal CLI utility module renamed for clarity.
- **HTML export no longer embeds mermaid from CDN** — Mermaid diagrams are rendered to SVG/PNG at export time and referenced as external files, eliminating the CDN dependency and SVG ID collision issues.
- **`Md2Html` constructor** — Now accepts a `fileResolver` option (a `FileResolver` instance) instead of a `resolveImageUri` callback. The resolver's `resolveImageUri` property is set externally by the caller.
- **`getFileFromCommit`, `getBinaryFileFromCommit`, `extractFilesFromCommit` removed** from `lib/common/gitHelpers.js` — superseded by `FileResolver`.
- **`package.json` exports trimmed to single entry point** — All deep-path `exports` entries (e.g. `./lib/common/...`, `./lib/md2docx/...`) removed. Only `"."`, `"./lib/css/*"`, and `"./lib/ran4/*"` remain. All public API is accessed via `require('specpress')` / `lib/index.js`.
- **`export-document` CI job** — The unified CI pipeline now exports both DOCX and HTML (plain or diff) in a single job, sharing all CR detection and version resolution logic. HTML artifact is exposed as a browsable link on the MR/pipeline page via `expose_as`. The job was previously named `export-docx`.

### Removed

- **Individual CI templates** — `ci_templates/individual/` deleted. The unified `ci_templates/.gitlab-ci.yml` covers all use cases; users who need a subset can remove jobs from it directly.

### Fixed

- **Scroll sync with change tracking** — Fixed scroll sync breaking when change tracking was enabled in the live preview.
- **Double front page injection** — Fixed front page being injected twice in certain export paths.
- **vscode-resource URIs leaking into HTML export** — Fixed webview-specific URIs appearing in exported HTML files.
- **Tar parser** — `FileResolver` correctly handles GNU long-name headers, pax headers, ustar prefix, and directory entries when unpacking git commits.
- **File filtering** — DOCX DIFF no longer includes non-spec files (.json, .png) in generated documents.
- **Process hang** — Fixed `setTimeout` never cleared in merge backends, keeping Node.js alive after completion.
- **CR cover page path** — Use `path.resolve()` before passing to loader to fix Windows path normalization.

## [3.2.6] - 2025-07-02

### Added

- **RAN4 Band Combinations library** (`lib/ran4/`) - Library for loading, validating, and rendering 3GPP TS 38.101 band combination data
  - Parse and validate Band (`n*.json`), CA (`CA_*.json`), and DC (`DC_*.json`) JSON files
  - BC_ID parser with properties: intra/inter-band, FR1/FR2, contiguous/non-contiguous, NR only, SUL
  - Schema and content validation with detailed error reporting
  - HTML table rendering for band combinations
  - JSON normalization (canonical key ordering, consistent formatting)
  - CLI tools: `validate-38101.js` and `normalize-json-file.js`

## [3.2.4] - 2026-06-12

### Added

- **CI template** - DOCX export pipeline now automatically includes a cover page:
  - Includes CR cover page when `CRxxxx.json` is detected in the spec root's `history/` folder
  - Includes standard front page when `FRONT_PAGE_DATA` variable is configured
  - No configuration needed for CR cover page — auto-detected from repository content

### Security

- Updated dependencies to fix 4 vulnerabilities: `follow-redirects` (moderate), `linkify-it` (high), `markdown-it` (moderate), `qs` (moderate)

## [3.2.3] - 2026-06-01

### Added

- **.vscode/settings.json** - Settings for indentation and JSON formatting.

### Changed

- **CR Cover Page Schema** - Updated CR cover page JSON schema
  - `Release` field changed from string to integer (minimum: 8)
  - Release number is now displayed with "Rel-" prefix (e.g., 18 → "Rel-18")
  - `CR` field is now optional (shows "-" when absent for draft CRs)
  - CR number shows "-" instead of "0000" when not set
  - `Clauses affected` field now accepts free text (pattern constraint removed)
  - `Work item code` field now accepts any work item codes (enum constraint removed)
  - Work item code descriptions moved to field description for reference
- **CR Cover Page Rendering** - Improved formatting
  - CR number and revision number are now centered in their cells (HTML and DOCX)

## [3.2.2] - 2026-05-28

### Added

- **CR Cover Page** - Automatic Change Request cover page for DOCX and HTML exports
  - Explicit API via `--cr-cover-page-data` CLI parameter or `crCoverPageData` option
  - Draft CR detection: looks for `CRxxxx.json` in `history/` folder
  - Approved CR collection: `collectApprovedCRs()` finds all `CR####.json` files (for future history table)
  - Template-based rendering with placeholder substitution
  - 10-column grid layout for consistent formatting
  - Support for all 3GPP CR metadata fields (CR number, revision, work item codes, etc.)
  - HTML rendering via `lib/md2html/crCoverPageRenderer.js`
  - DOCX rendering via `lib/md2docx/crCoverPageRenderer.js`
  - Clean HTML template in `lib/templates/cr_cover_template.htm`
  - JSON schema for VS Code autocomplete in `lib/templates/CR_COVER_PAGE_SCHEMA.json`
  - Comprehensive validation with detailed error messages
  - Validation function in `lib/common/crCoverPageLoader.js`
  - Data loading helpers with type and range validation
  - New DOCX styles: `CRCoverPage` (Arial 10pt) and `CRSeparator` (Times New Roman 18pt, blue)
  - Takes precedence over standard front page when provided

### Changed

- **Front Page Terminology** - Renamed "cover page" to "front page" throughout codebase
  - `lib/md2html/frontPage.js` (renamed from coverPage.js)
  - `lib/md2docx/frontPage.js` (renamed from coverPage.js)
  - Configuration parameter `frontPageTemplate` and `frontPageData` (old names still work)
  - Backward compatible with existing configurations

## [3.1.2] - 2024-01-10

### Fixed

- Mermaid diagram caching improvements
- Section numbering edge cases

## [3.1.0] - 2024-01-05

### Added

- Mermaid diagram caching with SHA-256 hash-based filenames
- Automatic cleanup of unused cached SVG files
- Front page support with HTML template and JSON data
- CLI commands for HTML and DOCX export
- GitLab CI templates for automated builds

### Changed

- Improved section numbering algorithm
- Better handling of auto-generated folder headings
- Updated dependencies (docx 9.6.1, markdown-it 14.1.1)

### Fixed

- Image scaling in DOCX export (preserve aspect ratio, no upscaling beyond 125 DPI)
- ASN.1 syntax highlighting edge cases
- JsonTable rendering with merged cells

## [3.0.0] - 2023-11-15

### Added

- CommonJS exports for VS Code extension compatibility
- Dual module support (ESM and CommonJS)
- Comprehensive test suite with 50+ tests

### Changed

- **BREAKING**: Reorganized lib/ directory structure
  - `lib/common/` - Shared utilities
  - `lib/md2html/` - HTML renderer
  - `lib/md2docx/` - DOCX converter
  - `lib/cli/` - Command-line tools
- **BREAKING**: Renamed configuration parameters for consistency
- Improved performance with better caching

### Removed

- **BREAKING**: Dropped Node.js 14 support (now requires Node.js 16+)

## [2.5.0] - 2023-10-01

### Added

- JsonTable support with markdown in cells
- LaTeX equation rendering with KaTeX
- ASN.1 file auto-inclusion in multi-file mode
- Figure and table caption detection

### Changed

- Improved bullet list parsing and rendering
- Better handling of nested lists

### Fixed

- Whitespace handling in code blocks
- Hyperlink rendering in DOCX

## [2.0.0] - 2023-08-15

### Added

- Initial public release
- Markdown to HTML conversion with 3GPP styling
- Markdown to DOCX conversion with 3GPP paragraph styles
- Section numbering from folder/file hierarchy
- Mermaid diagram rendering
- ASN.1 syntax highlighting
- PlantUML diagram generation (optional)

### Changed

- Complete rewrite from original internal tool
- Modular architecture with separate HTML and DOCX paths

[Unreleased]: https://github.com/Ericsson/specpress/compare/v3.5.0...HEAD
[3.5.0]: https://github.com/Ericsson/specpress/compare/v3.4.20...v3.5.0
[3.4.20]: https://github.com/Ericsson/specpress/compare/v3.4.19...v3.4.20
[3.4.19]: https://github.com/Ericsson/specpress/compare/v3.4.18...v3.4.19
[3.4.18]: https://github.com/Ericsson/specpress/compare/v3.4.17...v3.4.18
[3.4.17]: https://github.com/Ericsson/specpress/compare/v3.4.16...v3.4.17
[3.4.16]: https://github.com/Ericsson/specpress/compare/v3.4.15...v3.4.16
[3.4.15]: https://github.com/Ericsson/specpress/compare/v3.4.14...v3.4.15
[3.4.14]: https://github.com/Ericsson/specpress/compare/v3.4.13...v3.4.14
[3.4.13]: https://github.com/Ericsson/specpress/compare/v3.4.12...v3.4.13
[3.4.12]: https://github.com/Ericsson/specpress/compare/v3.4.11...v3.4.12
[3.4.11]: https://github.com/Ericsson/specpress/compare/v3.4.10...v3.4.11
[3.4.8]: https://github.com/Ericsson/specpress/compare/v3.4.7...v3.4.8
[3.4.7]: https://github.com/Ericsson/specpress/compare/v3.4.6...v3.4.7
[3.4.6]: https://github.com/Ericsson/specpress/compare/v3.4.5...v3.4.6
[3.4.4]: https://github.com/Ericsson/specpress/compare/v3.4.0...3.4.4
[3.4.0]: https://github.com/Ericsson/specpress/compare/v3.2.6...v3.4.0
[3.2.6]: https://github.com/Ericsson/specpress/compare/v3.2.4...v3.2.6
[3.2.4]: https://github.com/Ericsson/specpress/compare/v3.2.3...v3.2.4
[3.2.3]: https://github.com/Ericsson/specpress/releases/tag/v3.2.3
[3.2.2]: https://github.com/Ericsson/specpress/releases/tag/v3.2.2
[3.1.2]: https://github.com/Ericsson/specpress/releases/tag/v3.1.2
[3.1.0]: https://github.com/Ericsson/specpress/releases/tag/v3.1.0
[3.0.0]: https://github.com/Ericsson/specpress/releases/tag/v3.0.0
[2.5.0]: https://github.com/Ericsson/specpress/releases/tag/v2.5.0
[2.0.0]: https://github.com/Ericsson/specpress/releases/tag/v2.0.0
