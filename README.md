# SpecPress

SpecPress is a library for converting 3GPP specifications — written as a tree of Markdown, JSON, and ASN.1 files — into consistent HTML or DOCX documents that match the look and feel of traditional 3GPP Word specifications.

The core library lives in the `lib/` directory and provides a programmatic API for:

- Parsing and concatenating specification files from a folder hierarchy
- Rendering markdown to HTML with 3GPP-style formatting
- Exporting to DOCX with proper 3GPP paragraph styles, section numbering, equations, and diagrams

SpecPress is used by the [SpecPress Extension for VS Code](https://github.com/Ericsson/SpecPressExt) but is equally suited for CI pipelines, local scripts, or integration with other editors.

## Installation

```bash
npm install specpress
```

Requires Node.js 16 or higher.

## CLI Usage

SpecPress includes command-line scripts for converting a set of files and/or folders to HTML or DOCX without VS Code.

### Export to HTML

```bash
node node_modules/specpress/lib/cli/export-html.js <inputDir> <outputDir> [--css <file>] [--mermaid-config <file>] [--mscgen-config <file>] [--spec-root <dir>]
```

This collects all `.md`, `.markdown`, and `.asn` files from `<inputDir>` (recursively), converts them to a single HTML file at `<outputDir>/index.html`, with all images embedded as base64 data URIs. The resulting file is fully self-contained.

### Export to HTML DIFF

```bash
node node_modules/specpress/lib/cli/export-html-diff.js <inputPaths...> --output <file> \
  --base <commit> --revision <commit> \
  [--spec-root <dir>] [--css <file>] [--mermaid-config <file>] [--mscgen-config <file>]
```

Generates a tracked-changes HTML file comparing two git versions. Use `local` as a commit identifier to compare against the current working copy. All images are embedded as base64 data URIs, producing a fully self-contained HTML file.

### Export to DOCX

```bash
node node_modules/specpress/lib/cli/export-docx.js <inputDir> <outputFile> [--spec-root <dir>] [--mermaid-config <file>]
```

This collects all spec files from `<inputDir>`, processes section numbers (if `--spec-root` is provided), renders mermaid diagrams via a headless Chromium browser, and generates a DOCX file with 3GPP-style formatting.

Options:

- `--spec-root <dir>` — Specification root for section numbering. Enables x-placeholder resolution. Omit to disable section numbering.
- `--mermaid-config <file>` — Path to a mermaid configuration JSON file. Falls back to the built-in default.
- `--mscgen-config <file>` — Path to an MSC-Gen configuration JSON file. Falls back to the built-in default.

Mermaid rendering requires Chrome or Edge to be installed on the system. MSC-Gen rendering requires the [msc-generator](https://gitlab.com/msc-generator/msc-generator) CLI tool.

### Validate Band Combination Data

Validates RAN4 band, CA, and DC JSON files against schemas and cross-checks data consistency (TS 38.101):

```bash
node node_modules/specpress/lib/cli/validate-38101.js [--skip-validation] [--skip-schema] [--no-abort] [--output <file>] <rootFolder>
```

### Normalize a RAN4 JSON File

Rewrites a single RAN4 JSON file with canonical key ordering and consistent formatting:

```bash
node node_modules/specpress/lib/cli/normalize-json-file.js <path-to-json-file>
```

For detailed documentation of the RAN4 library, see [Band Combinations](documentation/Band-Combinations.md).

### DOCX DIFF (Tracked Changes)

Generates a tracked-changes DOCX comparing two or more versions of a specification:

```bash
node node_modules/specpress/lib/cli/export-docx-diff.js <inputPaths...> --output <file> \
  --base <commit> --revisions <commit...> [--authors <name...>] \
  [--spec-root <dir>] [--backend auto|word|libreoffice] \
  [--cr-cover-page-data <file>]
```

Use `local` as a commit identifier to compare against the current working copy. When `--authors` is omitted and `--cr-cover-page-data` is provided, the author name is derived automatically from the CR JSON (e.g. `CR0042_Ericsson`).

Requires Microsoft Word (Windows) or LibreOffice Writer (cross-platform) for the merge step.

For full documentation, see [DOCX DIFF — CLI and CI Pipeline](documentation/DOCX-DIFF-Headless.md).

### Check Linked Files

Checks that all files linked from the markdown files exist, without exporting: images (`![alt](path)`, also with `{width=…}`, and HTML `<img src>`), linked JsonTables (`[JsonTable](file.json)`, which must also contain valid JSON) and other relative links (`[text](path)`). Paths are resolved relative to the linking markdown file, as in the HTML and DOCX exports. External links (`https:`, `mailto:` …), anchors (`#…`) and code are not checked.

```bash
node node_modules/specpress/lib/cli/check-links.js <specRoot or paths...> \
  [--spec-root <dir>] [--junit <file>] [--markdown <file>] [--warn-only]
```

Prints one line per problem (`file:line:column: message`) and exits with 1 if problems were found (0 with `--warn-only`). `--junit` writes a JUnit report (shown in GitLab's "Tests" tab), `--markdown` a short summary for an MR comment (only when problems were found). The same check is available as `checkLinks()` in the library.

### CI Pipeline Integration

The `ci_templates/` directory contains ready-to-use GitLab CI configurations.

**Recommended: use the unified pipeline** — copy `ci_templates/.gitlab-ci.yml` to the root of your specification repository. It combines all three jobs in a single file:

- **`export-docx`** — Runs on every push. Generates a DOCX DIFF (with CR cover page) if `CRxxxx.json` exists in `history/`; otherwise generates a normal DOCX export. Before exporting, it checks the linked files; missing ones are reported in the job log, the pipeline's "Tests" tab and the MR comment of `notify-mr`, without stopping the export.
- **`validate-cr`** — Runs on merge requests targeting `main` or `Rel-*` branches. Blocks the merge if CR metadata is missing, invalid, or conflicts with an existing CR number, or if linked files (images, JsonTables, ...) are missing.
- **`finalize-cr`** — Runs on pushes to `main` or `Rel-*` branches. Renames `CRxxxx.json` to `CR####.json` and pushes the commit. Requires `CI_PUSH_TOKEN` to be set in CI/CD variables.

Individual single-purpose templates are available in `ci_templates/individual/` for use cases where only a subset of jobs is needed (e.g. HTML export only, or DOCX DIFF only).

All templates clone specpress at build time, so no local installation is needed in the CI runner.

## Testing

After `npm install`, run the full test suite:

```bash
npm test
```

This executes all unit tests covering the conversion logic (markdown-to-HTML, markdown-to-DOCX, section numbering, ASN.1 handling, JsonTable, mermaid caching, etc.).

### Regression Testing

The `scripts/regression-test.js` script helps verify that refactoring does not change the output. It clones a specification repository, exports HTML and DOCX, and compares the results against a stored baseline:

```bash
node scripts/regression-test.js generate   # export and store as baseline
node scripts/regression-test.js validate   # export again and compare against baseline
```

Configure the spec repository via environment variables `SPEC_REPO` and `SPEC_SUBDIR`, or edit the defaults in the script.

## Conversion Features

The markdown-to-HTML/DOCX conversion goes beyond regular markdown rendering. The intention is to produce styles in the output documents which markdown does not support out of the box. At the same time, we want to be able to use regular markdown in the source files so that the markdown documents render well also without these tools (e.g. in the Gitlab web-view). The following special adaptations are performed by SpecPress:

- Semi-automated **section numbering** based on leading numbers in folder- and file names. See [Section Numbering](#section-numbering) for a detailed description.
- A level-1 heading starting with "**Annex**" is treated as an Annex heading with a line break after the first colon (Heading8 style in DOCX).
- An unordered **bullet list** in markdown is converted into a Bx-Style list in HTML and DOCX. I.e., it is assumed that the first "word" in the bullet text is the "bullet character". The script extracts those one or more first characters and declares them accordingly in the corresponding "\<li\>" statements in the generated HTML. Furthermore, the CSS for the corresponding _li_/_ul_ styles is adjusted so that bullet lists are indented properly. This scheme allows using various bullets styles (e.g. -, 1>, 2>, [1], [2], ...) as it used to be done with the traditional B1, B2, B3... styles in DOCX.
- **Images** are embedded in DOCX with their native aspect ratio preserved. Large images are scaled to fit the page width; small images are not upscaled beyond 125 DPI to avoid pixelation. An explicit display size can be specified using a GitLab-style `{width= height=}` attribute block placed **directly after** the image link (no space in between):
  - `![alt](image.png){width=300}` — display at 300 pixels wide (height auto-calculated)
  - `![alt](image.png){width=50%}` — display at 50% of the page/body width
  - `![alt](image.png){width=300 height=200}` — explicit width and height in pixels
  - A trailing `px` unit is accepted and ignored (`{width=300px}` ≡ `{width=300}`).
  - When no explicit size is given, the automatic scaling applies as the fallback.
  - The explicit size is respected in both HTML preview/export and DOCX export.
  - Because the image link itself stays a plain `![alt](path)`, editors such as VS Code keep recognizing the path (rename/refactor, go-to-file and broken-link detection continue to work).
- A fenced code-block with the content **mermaid** is interpreted as a graph and rendered as a figure.
- A fenced code-block with the content **mscgen** is interpreted as an MSC-Gen diagram (sequence, block, or graph) and rendered as a figure. The diagram type is auto-detected from the content or set explicitly with an `@type=` directive (`signalling`, `block`, `graph`). Requires the [msc-generator](https://gitlab.com/msc-generator/msc-generator) CLI tool.
- **JsonTable** is a table format where columns and rows are defined in JSON (in separate JSON files linked into MD files or embedded directly into a MD code fence). The JsonTable supports markdown formatting in cells (including equations, line-breaks, ...) as well as horizontally and vertically merged cells.
- **Equations** in LaTeX format are rendered in the HTML preview and embedded as native equations in an exported DOCX file.
- **ASN.1 files** (`.asn`) are automatically included when collecting files from a folder. In multi-file mode, SpecPress extracts leading comments and the module name to generate a section heading and descriptive paragraph before the ASN.1 code block.
- A fenced code block with the content descriptor **asn** is interpreted as ASN.1 code block. The text therein is parsed for keywords, comments, type-names and field-names. Each of those is associated with an appropriate CSS class which are formatted accordingly. Long lines are wrapped and indented appropriately.
- A fenced code block with any other language tag (or no tag) is rendered with the **PL** style (Courier New, black background) in DOCX.
- A paragraph that begins with the word "Figure" and that appears immediately after an embedded image or after a fenced code block is interpreted as a **figure caption**. SpecPress associates it with a dedicated CSS class (".figure-caption") with an appropriate style in DOCX.
- A paragraph that begins with the word "Table" and that precedes an embedded table is interpreted as a **table caption**. SpecPress associates it with a dedicated CSS class (".table-caption") with an appropriate style in DOCX.
- A paragraph that begins with "**NOTE**" or "**NOTE N:**" (where N is a number) is interpreted as an informative note and associated with a special CSS class (".note") and DOCX style NO. Inside table cells, NOTE paragraphs get the TAN style with hanging indentation.
- A paragraph that begins with "**EXAMPLE**" is interpreted as an example and associated with CSS class ".example" and DOCX style EX.
- A paragraph that begins with the word "**Editor's Note**" is interpreted as an editor's note and associated with a special CSS class (".editors-note") which is rendered in red font and indented accordingly.
- **Hyperlinks** in markdown are exported as clickable hyperlinks in both HTML and DOCX (with the Hyperlink character style: blue, underlined).
- **Cross references** to headings, figures and tables, also in other files: a link whose fragment is the target's number *as written in the target file* is resolved to the actual number. With the link text `x`, the text is replaced by the number:
  - `[x](03%20Diagrams.md#x.x.1)` → `4.3.1` (heading `### x.x.1 …` in that file)
  - `[x](03%20Diagrams.md#Figure-x.x.1-2)` → `Figure 4.3.1-2` (second figure below heading `x.x.1`)
  - `[x](#Table-x.x-1)` → `Table 4.1-1` (same file); any other link text is kept.

  For figures and tables, the fragment uses the number of the *enclosing heading* (`x.x.1`) plus the running number, because a caption placeholder like `x.x.x-1` is not unique within a file; it must not contain spaces (`#Figure-…`, not `#Figure …`). In HTML, numbered headings and captions get anchors (`id="sec_4_3_1"`, `fig_4_3_1_2`, `tab_4_1_1`) and references link to them; in DOCX they get bookmarks of the same names and references become internal hyperlinks. Unresolvable references are shown as `E.R.R.O.R` and reported by the link check.
- **Superscript** `^text^` and **subscript** `~text~` (e.g. `10^-3^`, `H~2~O`) are rendered in HTML and exported as superscript/subscript runs in DOCX, also in headings and JsonTable cells. As in pandoc, the text must not contain unescaped spaces (`x^a\ b^`). Strikethrough `~~text~~` is exported to DOCX as well. Inside code spans and equations, `^` and `~` keep their usual meaning.
- **Straight quotation marks only**: curly (typographic) quotes such as “ ” ‘ ’ „ in the text are replaced by `"` and `'` in HTML and DOCX, as 3GPP specifications use the basic variants only. Straight quotes are no longer turned into curly ones in the HTML output. Code spans and code blocks are left unchanged.
- Specpress auto-generates a **specification front page** based on data provided in a JSON data file, which should be stored in the specification repository.
- Instead of the specification front page specpress prepends a **change request (CR) cover page**. It auto-generates it from data that the user provides in a JSON data file and that is stored in the specification repository, too. For more information, take a look at the [detailed description of the CR cover page functionality](documentation/CR-Cover-Page.md).
- From all CR cover page data files specpress generates a **history table** if the user includes the `{ChangeHistory}` placeholder e.g. in a corresponding Annex.
- A paragraph containing **{TableOfContent(N-M)}** generates a clickable table of contents covering heading levels N through M in both HTML and DOCX.

### Section Numbering

SpecPress can derive section numbers automatically from the folder and file hierarchy.

#### Folder and file structure

The specification is organized as a tree of numbered folders and files:

```txt
spec/                          ← specificationRootPath
  01 Scope/
    00 Scope.md                ← section 1 (from folder "01")
  02 References/
    00 References.md           ← section 2
  03 Definitions/
    01 Terms.md                ← section 3.1
    02 Abbreviations.md        ← section 3.2
```

Each folder and file name starts with a number. The numbers are collected along the path from the spec root to the file, skipping zeros (which denote "this file provides the heading for its parent folder"). The collected numbers form the **derived section number**.

For example, `spec/03 Definitions/02 Abbreviations.md` derives section number `3.2`.

#### Sections inserted after the freeze (letter suffixes)

After the formal freeze of a specification, existing section numbers must not change. A section inserted later between two existing sections gets a lowercase letter suffix appended to the number in its folder or file name:

```txt
spec/
  03 Definitions/
    01 Terms.md                ← section 3.1
    01a Symbols.md             ← section 3.1a (inserted after the freeze)
    01b Conventions.md         ← section 3.1b
    02 Abbreviations.md        ← section 3.2
    02a New topic/             ← section 3.2a
      00 New topic.md          ← section 3.2a (heading file of the folder)
      01 Details.md            ← section 3.2a.1
```

Plain alphabetical sorting puts these in the right order: `01`, `01a`, `01aa`, `01b`, `02`. A suffix with several letters therefore sorts *between* single letters (`3.1aa` lies between `3.1a` and `3.1b`), which allows inserting further sections at any position without renumbering.

The suffix must be followed by a separator (`_`, `-`, `.` or a space), so `01abstract.md` is still section `1` with the name `abstract`. Without a separator, only one or two letters are taken as a suffix (`02b`). Uppercase letters are never a suffix.

Within a file, headings below the derived level can carry a suffix after their manually written number, e.g. `### x.x.1a Inserted sub-section`.

#### x-placeholders in headings

Inside each markdown file, headings use **x-placeholders** instead of hardcoded section numbers:

```markdown
## x.x Definitions

### x.x.1 Terms

### x.x.2 Abbreviations
```

The `x` components are replaced by the derived section number at render time. The number of `x` components must match the depth of the derived section number. For example, in a file with derived number `3.2`:

- `## x.x Abbreviations` → `## 3.2 Abbreviations`
- `### x.x.1 General` → `### 3.2.1 General`
- `### x.x.2 Specific` → `### 3.2.2 Specific`

Headings without x-placeholders and without leading numbers are left unchanged (unnumbered headings). Headings with manually written section numbers (e.g. `## 3.2 Abbreviations`) produce an **E.R.R.O.R** marker to flag the inconsistency.

All numbering problems (manual numbers, placeholder depth or heading level mismatches, a second heading at the file's level, unresolvable placeholders, wrong caption placeholders) are marked with **E.R.R.O.R** in HTML and DOCX output. In HTML, the affected heading or caption additionally gets a `data-numbering-error` attribute and the explanation as `title` tooltip (styled red by `3gpp.css`). For editors, `validateSectionNumbers(text, filePath, specRoot)` returns the same problems as positioned diagnostics with optional fixes, and `findSectionNumberConflicts(files, specRoot)` reports sibling files/folders that derive the same section number.

#### x-placeholders in captions

Figure and table captions also support x-placeholders:

```markdown
Table x.x-1: My table caption

Figure x.x.x-1: My figure caption
```

The `x.x` part is replaced by the section number of the most recent resolved heading. The number after the dash is a sequential identifier within the section.

#### Auto-generated folder headings

When a folder does not have a `00`-prefixed file to provide its heading, SpecPress automatically generates a heading title from the folder name. These auto-generated headings are marked with `<!-- AUTO-HEADING -->` comments internally and are not flagged as errors.

### Diagram Caching (Mermaid and MSC-Gen)

Mermaid and MSC-Gen diagrams are rendered to SVG and PNG and cached on disk for fast re-exports and stable DOCX diffs.

#### Cache location

Rendered files are stored in a `cached/` directory as a sibling of the specification root folder:

```txt
repo/
  spec/           ← specificationRootPath
    03 Building blocks/
      05 Diagrams.md
  cached/          ← diagram cache (sibling of spec)
    a1b2c3d4...svg
    a1b2c3d4...png
    e5f6a7b8...svg
    e5f6a7b8...png
```

Both SVG and 2× resolution PNG files are cached for each diagram.

#### Cache key

Each file is named by the SHA-256 hash of the diagram source code combined with the configuration. This means:

- **Same source → same file** — unchanged diagrams produce identical bytes across exports, eliminating false tracked changes in DOCX DIFF comparisons.
- **Fast re-exports** — cached diagrams are served from disk without re-rendering.
- **Shareable via git** — the `cached/` directory should be committed to the repository. Colleagues who clone the repo get the pre-rendered diagrams and don't need to re-render them.

#### Automatic cleanup

After each local export, SpecPress scans all markdown files in the spec root for mermaid and mscgen fences and deletes any cached files that are no longer referenced. Cleanup is skipped when exporting from a git commit.

#### Standalone rendering

When running from the command line (outside VS Code), mermaid diagrams are rendered using a headless Chromium-based browser (Edge or Chrome). SpecPress auto-detects the browser from common installation paths. If no browser is found, mermaid diagrams are skipped and a placeholder is inserted.

MSC-Gen diagrams are rendered using the `msc-gen` CLI tool from [msc-generator](https://gitlab.com/msc-generator/msc-generator). SpecPress auto-detects it from common installation paths. If not found, MSC-Gen diagrams are skipped.

## Contributing

### Architecture

The `lib/` directory is organized by concern:

- **`common/`** — Shared utilities (paragraph classification, section numbering, file collection, bullet parsing, git helpers, `FileResolver`, diagram caching and rendering). No dependency on markdown-it or docx.
- **`md2html/`** — HTML renderer built on markdown-it. `md2html.js` is the main class; `handlers/` contains format-specific logic (ASN.1 highlighting, JsonTable).
- **`md2docx/`** — DOCX converter built on the docx library. `md2docx.js` walks markdown-it tokens and emits docx elements; `handlers/` contains specialized converters (equations, mermaid, JsonTable, ASN.1); `styles/` defines 3GPP paragraph styles.
- **`cli/`** — Thin command-line wrappers around the library classes.
- **`ran4/`** — RAN4 band combination library for loading, validating, and rendering 3GPP TS 38.101 band combination data (bands, CA, DC configurations).
- **`css/`** — Default stylesheet and mermaid configuration.

The `src/` directory provides local development tools (`sp_start`, `sp_publish`, `sp_watch`, `sp_export`, etc.) that delegate to the `lib/` converters for all markdown-to-HTML and markdown-to-DOCX processing.

Key principles:

- **Single responsibility** — each module does one thing. Handlers are isolated and testable independently.
- **No VS Code dependency** — the entire `lib/` directory must run in plain Node.js (CLI, CI, tests). VS Code integration lives exclusively in the [SpecPressExt](https://github.com/Ericsson/SpecPressExt) repository.
- **Shared classification** — paragraph type detection (`classifyParagraph`) is defined once in `common/specProcessor.js` and used by both HTML and DOCX paths, ensuring consistent behavior.
- **Injected dependencies** — renderers, image resolvers, and mermaid render functions are passed in via constructor options or function parameters, never hardcoded.
- **`FileResolver`** — all file access (local or from a git commit) goes through `common/fileResolver.js`. This eliminates ad-hoc `getFileFromCommit` calls scattered across the codebase and makes git-sourced image resolution consistent between HTML and DOCX paths.

### Coding style

- **CommonJS** modules (`require()` / `module.exports`) inside `lib/`
- **ES modules** (`import` / `export`) inside `src/`
- **2-space indentation**, no semicolons
- **Single quotes** for strings, template literals for HTML/multi-line
- **camelCase** for functions and variables, **PascalCase** for classes
- Import dependencies at the top, grouped: Node.js built-ins, then npm packages, then local modules

### Anti-patterns to avoid

- Duplicating classification logic between HTML and DOCX paths — use `common/specProcessor.js`
- Adding VS Code or editor-specific code to `lib/` — that belongs in SpecPressExt
- Hardcoded path separators — use `path.join()`
- Synchronous file I/O in async code paths (mermaid rendering, DOCX export) — use async where the caller expects it
- Duplicating diagram render/cache logic between HTML and DOCX paths — use `common/diagramRenderers.js`
- Bypassing `FileResolver` for git-commit file access — always use `createCommitResolver()` / `createLocalResolver()`

## Local 3GPP Specifications Development Tools

The specpress repository also contains standalone tools for local 3GPP specifications development workflows via the `src/` directory.

### WYSIWYG-like experience while working on your specifications

SpecPress enables you to have a "what you see is what you get"-like experience when editing your specifications by displaying the specification as a webpage.

Follow the instructions below to start using the 3GPP specifications local development tools provided by specpress:

```bash
mkdir myPress
```

```bash
cd myPress
```

```bash
npm init
```

```bash
npm install specpress --save-dev
```

```bash
npx sp_init
```

```bash
cd src
```

```bash
git clone https://forge.3gpp.org/rep/fs_6gspecs_new/ericsson_multifiletypes_onem2m_example.git
```

```bash
cd ericsson_multifiletypes_onem2m_example
```

Run the `npx sp_start` command in the terminal and SpecPress will convert and concatenate the specification files from your working directory into a single HTML file which is published on a local http server. The resulting web page can be displayed in any browser that points at `http://localhost:8080`.

```bash
npx sp_start
```

The `sp_start` command is equivalent to running in parallel the `sp_publish`, `sp_watch` and `sp_serve` commands described below.

### Display the specification as a web page

Execute the following commands to display your specification as a webpage on your local http server:

```bash
# create the /mySpecifications/public/index.html file
npx sp_publish

# start the http server from the /mySpecifications/public folder
# the server is accessible at http://localhost:8080
npx sp_serve
```

### Watch for changes in your source files

```bash
npx sp_watch
```

The `sp_watch` command will:

- watch for changes in your specification's source files `[".asn", ".json", ".md"]` and update the `index.html` file according to your changes,
- watch for changes in your UML sequence diagrams source files `[".puml", ".txt"]` and generate the corresponding PNG files in the `/mySpecifications/src/38423/assets/figures` folder

### Generate UML diagrams from text files using PlantUML

SpecPress enables you to automatically generate `.png` files containing UML diagrams using as an input a text file containing a textual description of the UML diagram as presented in the example below:

```text
#/mySpecifications/src/38423/example.txt
@startuml
Alice -> Bob: Authentication Request
Boby --> Alice: Authentication Response
@enduml
```

The `.png` files are saved in the specification's subfolder indicated in the `sp.config.json` file.

```bash
# generate .png files for all the .txt files in the working folder
npx sp_generateUML

# generate .png file for a specific .txt file in the working folder
npx sp_generateUML-file ./example.txt
```

### Export a .docx or .html file

SpecPress enables you to export a file which contains all the specification files from the working folder. The exported file will be saved in the `/mySpecifications/export` folder.

```bash
# export a docx file
npx sp_export docx

# export an html file
npx sp_export html
```

## Repository

[https://github.com/Ericsson/specpress](https://github.com/Ericsson/specpress)
