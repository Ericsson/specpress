/**
 * Checks that all files linked from the markdown files of a specification exist:
 * images (`![alt](path)`, also with `{width=…}`), linked JsonTables
 * (`[JsonTable](path.json)`, which must also contain valid JSON), HTML `<img src>`
 * and other relative links (`[text](path)`).
 *
 * Paths are resolved relative to the linking markdown file, as the HTML and DOCX
 * exports do. External links (`http:`, `mailto:`, `data:` …) and in-page anchors
 * (`#…`) are not checked. Inline code, code blocks, ASN.1 and diagrams are ignored.
 *
 * Works on the working tree or, via readFile/exists callbacks, on any other source
 * (e.g. a git commit through a FileResolver), so it can run without an export.
 */
const fs = require('fs')
const path = require('path')
const MarkdownIt = require('markdown-it')
const mdImageSize = require('./mdImageSize')
const { collectFiles } = require('./specProcessor')
const { normalizeCrlf } = require('./lineEndings')

const EXTERNAL_RE = /^([a-z][a-z0-9+.-]*:|\/\/)/i
const IMG_TAG_RE = /<img\b[^>]*?\ssrc\s*=\s*("([^"]*)"|'([^']*)')/gi

/**
 * Extracts the local link targets of one markdown file.
 * @param {string} text - Markdown source.
 * @returns {{ kind: 'image'|'jsonTable'|'link', target: string, line: number, column: number }[]}
 *   `line`/`column` are 0-based positions of the target in the source (best effort).
 */
function extractLinks(text) {
  const source = normalizeCrlf(text || '')
  const lines = source.split('\n')
  const md = new MarkdownIt({ html: true })
  md.use(mdImageSize)
  const tokens = md.parse(source, {})
  const found = []

  const locate = (target, map) => {
    const from = map ? map[0] : 0
    const to = map ? map[1] : lines.length
    for (let l = from; l < to; l++) {
      const c = lines[l].indexOf(target)
      if (c >= 0) return { line: l, column: c }
    }
    return { line: from, column: 0 }
  }
  const add = (kind, target, map) => {
    if (!target || EXTERNAL_RE.test(target)) return
    // In-page anchors are only of interest when they are cross references (#x.x.1)
    if (target.startsWith('#') && !require('./references').parseReferenceFragment(target.slice(1))) return
    found.push({ kind, target, ...locate(target, map) })
  }
  const addImgTags = (html, map) => {
    for (const m of html.matchAll(IMG_TAG_RE)) add('image', m[2] !== undefined ? m[2] : m[3], map)
  }

  for (const t of tokens) {
    if (t.type === 'html_block') addImgTags(t.content, t.map)
    if (t.type !== 'inline' || !t.children) continue
    t.children.forEach((c, i) => {
      if (c.type === 'image') add('image', c.attrGet('src'), t.map)
      else if (c.type === 'html_inline') addImgTags(c.content, t.map)
      else if (c.type === 'text') {
        // [x](file.md#Figure x.x.1-2): a space in the destination stops Markdown from
        // recognising the link at all
        for (const m of c.content.matchAll(/\]\(([^()\s]*#(?:Figure|Table) [^()]*)\)/gi)) {
          found.push({ kind: 'badReference', target: m[1], ...locate(m[1], t.map) })
        }
      } else if (c.type === 'link_open') {
        const next = t.children[i + 1]
        const isJsonTable = next && next.type === 'text' && next.content === 'JsonTable' &&
          /\.json$/i.test(c.attrGet('href') || '')
        add(isJsonTable ? 'jsonTable' : 'link', c.attrGet('href'), t.map)
      }
    })
  }
  return found
}

/** Turns a link target into a file path (without #fragment/?query, URL-decoded). */
function targetToPath(target) {
  let p = target.replace(/[?#].*$/, '')
  try { p = decodeURI(p) } catch (e) { /* keep as written */ }
  return p
}

/**
 * Checks the links of the given markdown files.
 *
 * @param {object} opts
 * @param {string[]} [opts.files] - Markdown files to check (absolute paths). Default:
 *   all `.md`/`.markdown` files below `specRoot` (or below `inputPaths`).
 * @param {string[]} [opts.inputPaths] - Files/folders to collect the markdown files from.
 * @param {string} [opts.specRoot=''] - Specification root (for relative paths in the report).
 * @param {(absPath: string) => string} [opts.readFile] - Reads a file (default: working tree).
 * @param {(absPath: string) => boolean} [opts.exists] - Tests a path (default: working tree).
 * @param {string} [opts.numberingRoot] - Spec root used for section numbering when
 *   checking cross references (`#x.x.1`, `#Figure-x.x.1-2`); default `specRoot`,
 *   '' = do not check reference targets.
 * @returns {{ files: number, links: number, problems: Array<{ file: string, relFile: string,
 *   line: number, column: number, kind: string, target: string, path: string,
 *   problem: 'missing'|'invalidJson', message: string }> }}
 *   `line`/`column` are 0-based; `message` is a ready-to-print description.
 */
function checkLinks(opts = {}) {
  const specRoot = opts.specRoot || ''
  const readFile = opts.readFile || ((p) => fs.readFileSync(p, 'utf8'))
  const exists = opts.exists || ((p) => fs.existsSync(p))
  const files = (opts.files || collectFiles(opts.inputPaths || [specRoot]))
    .filter(f => /\.(md|markdown)$/i.test(f))

  const problems = []
  let links = 0
  // Cross references (#x.x.1, #Figure-x.x.1-2) need section numbering
  const numberingRoot = opts.numberingRoot !== undefined ? opts.numberingRoot : specRoot
  const { parseReferenceFragment, collectFileReferences } = require('./references')
  const targetCache = new Map()
  const targetsOf = (file) => {
    if (!targetCache.has(file)) {
      let refs = []
      try { refs = collectFileReferences(String(readFile(file)), file, numberingRoot) } catch (e) { /* reported as missing */ }
      targetCache.set(file, new Set(refs.map(r => r.key)))
    }
    return targetCache.get(file)
  }
  for (const file of files) {
    let text
    try { text = String(readFile(file)) } catch (e) { continue }
    const relFile = specRoot ? path.relative(specRoot, file).replace(/\\/g, '/') : file
    for (const link of extractLinks(text)) {
      links++
      if (link.kind === 'badReference') {
        const kind = /#(Figure|Table)/i.exec(link.target)[1]
        problems.push({ file, relFile, ...link, path: file, problem: 'invalidReference',
          message: `Not a link: the reference "${link.target}" contains a space. Write "#${kind}-<heading>-<n>" with the number of the enclosing heading as written in the target file, e.g. "#${kind}-x.x.1-2" (or use "SpecPress: Insert Reference").` })
        continue
      }
      const rel = targetToPath(link.target)
      const abs = !rel ? file : path.isAbsolute(rel) ? rel : path.resolve(path.dirname(file), rel)
      const report = (problem, message) => problems.push({ file, relFile, ...link, path: abs, problem, message })
      const what = link.kind === 'image' ? 'Image' : link.kind === 'jsonTable' ? 'JsonTable file' : 'Linked file'
      if (!exists(abs)) {
        // e.g. [forge.3gpp.org](forge.3gpp.org/rep/): a web address without scheme
        const looksLikeUrl = link.kind === 'link' && /^(www\.|[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}(\/|$))/i.test(link.target)
        report('missing', `${what} not found: ${link.target}${looksLikeUrl ? ' (if this is a web address, add "https://")' : ''}`)
        continue
      }
      if (link.kind === 'jsonTable') {
        try { JSON.parse(String(readFile(abs))) } catch (e) {
          report('invalidJson', `JsonTable file is not valid JSON: ${link.target} (${e.message})`)
        }
      }
      const hash = link.target.indexOf('#')
      const ref = hash >= 0 && numberingRoot && /\.(md|markdown|asn1?)$/i.test(abs) ? parseReferenceFragment(link.target.slice(hash + 1)) : null
      if (ref && !targetsOf(abs).has(ref.key)) {
        const what = ref.kind === 'heading' ? 'Heading' : ref.kind === 'figure' ? 'Figure caption' : 'Table caption'
        const where = abs === file ? 'this file' : path.basename(abs)
        report('missingReference', `Reference target not found: ${what} '${ref.key}' in ${where}`)
      }
    }
  }
  return { files: files.length, links, problems }
}

/**
 * Formats a check result as plain text (one line per problem, `file:line:column`).
 * @param {ReturnType<typeof checkLinks>} result
 * @returns {string}
 */
function formatLinkCheck(result) {
  const head = result.problems.length
    ? `${result.problems.length} problem(s) with linked files (${result.links} link(s) in ${result.files} file(s) checked):`
    : `All ${result.links} linked file(s) in ${result.files} markdown file(s) found.`
  return [head, ...result.problems.map(p => `  ${p.relFile}:${p.line + 1}:${p.column + 1}: ${p.message}`)].join('\n')
}

module.exports = { checkLinks, extractLinks, formatLinkCheck }
