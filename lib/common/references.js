/**
 * Cross references to headings, figures and tables, also in other files.
 *
 * A reference is a regular markdown link whose fragment names the target in the
 * placeholder form used in its file, and whose text may simply be `x`:
 *
 *     see clause [x](03%20Diagrams.md#x.x.1)             → see clause 4.3.1
 *     as shown in [x](03%20Diagrams.md#Figure-x.x.1-2)   → as shown in Figure 4.3.1-2
 *     see [x](#Table-x.x-1)                              → see Table 4.1-1 (same file)
 *
 * - Heading: the heading's number as written in the target file (`x.x.1`).
 * - Figure/Table: `Figure-` / `Table-`, the number of the enclosing heading as
 *   written in the target file (`x.x.1`), `-` and the caption's running number. (The
 *   caption's own placeholder `x.x.x-2` is not unique within a file.)
 *
 * When rendering, the link points to an anchor of the target (`sec_4_3_1`,
 * `fig_4_3_1_2`, `tab_4_1_1`, also used as DOCX bookmark names), and a link text of
 * `x` is replaced by the resolved number (`4.3.1`, `Figure 4.3.1-2`, `Table 4.1-1`).
 * References that cannot be resolved are rendered with E.R.R.O.R.
 */
const fs = require('fs')
const path = require('path')
const MarkdownIt = require('markdown-it')
const { injectSectionNumbers, collectFiles, ERROR_MARKER } = require('./specProcessor')
const { normalizeCrlf } = require('./lineEndings')

const EXTERNAL_RE = /^([a-z][a-z0-9+.-]*:|\/\/)/i
const PLACEHOLDER_NUMBER = 'x(?:\\.x)*(?:\\.\\d+[a-z]*)*'
const HEADING_KEY_RE = new RegExp(`^${PLACEHOLDER_NUMBER}$`)
const CAPTION_KEY_RE = new RegExp(`^(figure|table)[- ](${PLACEHOLDER_NUMBER})-(\\d+[a-z]*)$`, 'i')

/**
 * Parses a link fragment as reference key.
 * @param {string} fragment - Text after `#` (URL-encoded or not).
 * @returns {{ kind: 'heading'|'figure'|'table', key: string }|null} null = no reference
 */
function parseReferenceFragment(fragment) {
  let f = fragment || ''
  try { f = decodeURIComponent(f) } catch (e) { /* keep as written */ }
  f = f.trim()
  if (HEADING_KEY_RE.test(f)) return { kind: 'heading', key: f }
  const m = f.match(CAPTION_KEY_RE)
  if (m) {
    const kind = m[1].toLowerCase()
    return { kind, key: `${kind === 'figure' ? 'Figure' : 'Table'}-${m[2]}-${m[3]}` }
  }
  return null
}

/** Anchor id / DOCX bookmark name of a reference target (letters, digits, `_`). */
function referenceAnchor(kind, number) {
  const prefix = kind === 'heading' ? 'sec' : kind === 'figure' ? 'fig' : 'tab'
  return `${prefix}_${String(number).replace(/[^A-Za-z0-9]/g, '_')}`
}

/** Text that replaces a link text of `x`. */
function referenceText(ref) {
  if (ref.kind === 'figure') return `Figure ${ref.number}`
  if (ref.kind === 'table') return `Table ${ref.number}`
  return ref.number
}

const pathKey = (p) => {
  const n = path.normalize(p)
  return process.platform === 'win32' ? n.toLowerCase() : n
}

/**
 * Collects the reference targets (numbered headings and captions) of one file.
 * @param {string} text - Content of the file (.md or .asn).
 * @param {string} filePath - Absolute path (determines the section number).
 * @param {string} specRoot
 * @returns {Object[]} refs as produced by injectSectionNumbers (without tokens)
 */
function collectFileReferences(text, filePath, specRoot) {
  if (!specRoot) return []
  let source = normalizeCrlf(text || '')
  if (/\.asn1?$/i.test(filePath)) {
    const { asnToMarkdown } = require('../md2html/handlers/asnHandler')
    source = asnToMarkdown(source, specRoot, filePath)
  }
  const tokens = new MarkdownIt({ html: true }).parse(source, {})
  const refs = []
  injectSectionNumbers(tokens, filePath, specRoot, null, refs)
  return refs.map(({ token, ...r }) => r)
}

/**
 * Collects all reference targets of a specification (e.g. for a reference picker).
 * @param {string} specRoot
 * @param {object} [opts]
 * @param {string[]} [opts.files] - Files to scan (default: all spec files).
 * @param {(absPath: string) => string} [opts.readFile]
 * @returns {Object[]} `{ kind, file, key, number, title, line }` in document order
 */
function collectReferenceTargets(specRoot, opts = {}) {
  const readFile = opts.readFile || ((p) => fs.readFileSync(p, 'utf8'))
  const files = opts.files || collectFiles([specRoot])
  const all = []
  for (const f of files) {
    let text
    try { text = String(readFile(f)) } catch (e) { continue }
    all.push(...collectFileReferences(text, f, specRoot))
  }
  return all
}

/**
 * Builds the markdown link for a reference target, relative to the linking file.
 * @param {{kind: string, file: string, key: string}} target
 * @param {string} fromFile - Absolute path of the file that receives the link.
 * @param {string} [text='x']
 * @returns {string} e.g. `[x](../03%20Diagrams.md#Figure-x.x.1-2)`
 */
function buildReferenceLink(target, fromFile, text = 'x') {
  let rel = ''
  if (pathKey(target.file) !== pathKey(fromFile)) {
    rel = path.relative(path.dirname(fromFile), target.file).split(path.sep)
      .map(seg => encodeURIComponent(seg)).join('/')
  }
  return `[${text}](${rel}#${target.key})`
}

/**
 * Resolves the reference links of a parsed document (after injectAllSectionNumbers):
 * - every target in `renderedRefs` gets its anchor (`id` attribute, and
 *   `token.meta.refAnchor` for the DOCX bookmark);
 * - every link with a reference fragment gets `href="#anchor"` plus
 *   `data-ref-file` / `data-ref-line` attributes, and a link text of `x` is replaced
 *   by the resolved number. Targets in files that are not part of the document are
 *   read from disk (or through `readFile`).
 *
 * @param {Object[]} tokens - markdown-it tokens (with FILE markers in multi-file mode).
 * @param {object} opts
 * @param {string} opts.specRoot
 * @param {string|null} [opts.filePath] - Source file in single-file mode.
 * @param {Object[]} [opts.renderedRefs] - Targets collected while numbering `tokens`.
 * @param {(absPath: string) => string} [opts.readFile] - Reads other files.
 * @returns {{ resolved: number, unresolved: Array<{ file: string, href: string, line: number|null }> }}
 */
function resolveReferences(tokens, opts) {
  const { specRoot, filePath = null, renderedRefs = [] } = opts
  const readFile = opts.readFile || ((p) => fs.readFileSync(p, 'utf8'))
  const result = { resolved: 0, unresolved: [] }
  if (!specRoot) return result

  // Targets of this document: anchors + lookup table
  const byFile = new Map()
  const index = (refs, file) => {
    const map = new Map()
    for (const r of refs) map.set(r.key, r)
    byFile.set(pathKey(file), map)
    return map
  }
  // Line offsets of the files in a concatenated document: the file's own text starts
  // after its FILE marker and after the folder headings generated before it
  const fileStartLine = new Map()
  for (let i = 0; i < tokens.length; i++) {
    const m = tokens[i].type === 'html_block' && tokens[i].content.match(/^<!--\s*FILE:\s*(.+?)\s*-->/)
    if (!m || !tokens[i].map) continue
    let start = tokens[i].map[1]
    let j = i + 1
    while (tokens[j] && tokens[j].type === 'html_block' && /^<!--\s*AUTO-HEADING\s*-->/.test(tokens[j].content) &&
           tokens[j + 1] && tokens[j + 1].type === 'heading_open' && tokens[j + 1].map) {
      start = tokens[j + 1].map[1] + 1 // generated "# n Title" line plus blank line
      j += 4 // html_block, heading_open, inline, heading_close
    }
    fileStartLine.set(pathKey(m[1]), start)
  }

  const renderedByFile = new Map()
  for (const r of renderedRefs) {
    if (!renderedByFile.has(pathKey(r.file))) renderedByFile.set(pathKey(r.file), [])
    renderedByFile.get(pathKey(r.file)).push(r)
    if (r.line !== null && r.line !== undefined && fileStartLine.has(pathKey(r.file))) {
      r.line = r.line - fileStartLine.get(pathKey(r.file))
    }
    if (r.token) {
      const anchor = referenceAnchor(r.kind, r.number)
      r.token.meta = Object.assign({}, r.token.meta, { refAnchor: anchor })
      // Headings get the id right away; caption paragraphs get it from the HTML
      // paragraph_open rule, after their caption class (keeps `<p class=… id=…>`)
      if (r.token.type === 'heading_open') {
        if (!r.token.attrs) r.token.attrs = []
        if (r.token.attrGet && r.token.attrGet('id') !== null) r.token.attrSet('id', anchor)
        else r.token.attrs.push(['id', anchor])
      }
    }
  }
  for (const [k, refs] of renderedByFile) index(refs, refs[0].file)
  const targetsOf = (file) => {
    const k = pathKey(file)
    if (byFile.has(k)) return byFile.get(k)
    let refs = []
    try { refs = collectFileReferences(String(readFile(file)), file, specRoot) } catch (e) { /* missing file */ }
    return index(refs, file)
  }

  let currentFile = filePath
  for (const t of tokens) {
    if (t.type === 'html_block') {
      const m = t.content.match(/^<!--\s*FILE:\s*(.+?)\s*-->/)
      if (m) currentFile = m[1]
      continue
    }
    if (t.type !== 'inline' || !t.children || !currentFile) continue
    t.children.forEach((link, i) => {
      if (link.type !== 'link_open') return
      const href = link.attrGet('href') || ''
      const hash = href.indexOf('#')
      if (hash < 0 || EXTERNAL_RE.test(href)) return
      const ref = parseReferenceFragment(href.slice(hash + 1))
      if (!ref) return
      let rel = href.slice(0, hash)
      try { rel = decodeURI(rel) } catch (e) { /* keep as written */ }
      const targetFile = rel ? path.resolve(path.dirname(currentFile), rel) : currentFile
      const target = targetsOf(targetFile).get(ref.key)
      const textTok = t.children[i + 1]
      const isPlaceholderText = textTok && textTok.type === 'text' && textTok.content.trim() === 'x' &&
        t.children[i + 2] && t.children[i + 2].type === 'link_close'
      if (target && target.kind === ref.kind) {
        link.attrSet('href', '#' + referenceAnchor(target.kind, target.number))
        link.attrSet('data-ref-file', targetFile)
        if (target.line !== null && target.line !== undefined) link.attrSet('data-ref-line', String(target.line))
        if (isPlaceholderText) textTok.content = referenceText(target)
        result.resolved++
      } else {
        link.attrSet('class', 'broken-ref')
        link.attrSet('title', `Reference target not found: ${href}`)
        link.meta = Object.assign({}, link.meta, { brokenRef: true })
        if (isPlaceholderText) textTok.content = `${ERROR_MARKER} ${ref.key}`
        result.unresolved.push({ file: currentFile, href, line: t.map ? t.map[0] : null })
      }
    })
  }
  return result
}

module.exports = {
  parseReferenceFragment,
  referenceAnchor,
  referenceText,
  collectFileReferences,
  collectReferenceTargets,
  buildReferenceLink,
  resolveReferences,
}
