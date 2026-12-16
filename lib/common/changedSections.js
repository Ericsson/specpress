/**
 * Reduces the concatenated markdown of several versions of a specification to the
 * sections that differ between them, e.g. for a DIFF export that should only show the
 * changed (sub-)sections.
 *
 * The versions are cut into sections at headings and file boundaries (the same units
 * as the section-aligned HTML diff), consecutive versions are aligned section by
 * section (matching by resolved heading number/title and content, see
 * md2html/sectionDiff.alignSections), and every section that is not identical in all
 * versions is kept, together with its counterparts in the other versions. All other
 * sections are dropped; an `<!-- OMITTED -->` marker ("=== unmodified sections
 * omitted ===") is inserted before, between and after the kept sections wherever
 * content was dropped. FILE markers are re-emitted so that section numbers are still
 * derived from the right file paths.
 */
const MarkdownIt = require('markdown-it')
const { injectAllSectionNumbers, extractText } = require('./specProcessor')
const { normalizeCrlf } = require('./lineEndings')
const { alignSections } = require('../md2html/sectionDiff')

const OMITTED = '<!-- OMITTED -->'
const FILE_LINE_RE = /^<!--\s*FILE:\s*(.+?)\s*-->\s*$/
const isComment = (t, re) => t.type === 'html_block' && t.level === 0 && re.test(t.content)
const collapse = (s) => s.replace(/\s+/g, ' ').trim()

/**
 * Splits concatenated markdown into sections (line ranges).
 * @param {string} content - Concatenated markdown (with FILE markers).
 * @param {string} specRoot - Spec root for resolving heading numbers ('' = none).
 * @returns {Array<object>} Section records usable by alignSections().
 */
function splitMarkdownSections(content, specRoot) {
  const source = normalizeCrlf(content || '')
  const lines = source.split('\n')
  const tokens = new MarkdownIt({ html: true }).parse(source, {})
  injectAllSectionNumbers(tokens, specRoot)

  // Section start lines (same boundary rules as Md2Html._insertSectionMarkers)
  const starts = [{ line: 0, kind: 'preamble' }]
  let atBoundary = false
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]
    const isFile = isComment(t, /^<!--\s*FILE:/)
    const isAuto = isComment(t, /^<!--\s*AUTO-HEADING\s*-->/)
    const isOmitted = isComment(t, /^<!--\s*OMITTED\s*-->/)
    const isHeading = t.type === 'heading_open' && t.level === 0
    if (t.map && (isFile || isOmitted || ((isAuto || isHeading) && !atBoundary))) {
      starts.push({ line: t.map[0], kind: isOmitted ? 'omitted' : 'section' })
    }
    if (t.map && isOmitted) starts.push({ line: t.map[1], kind: 'section' }) // content after a marker
    atBoundary = isFile || isAuto
  }
  // Heading of each section: the first top-level heading at/after its start line
  const headings = []
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i].type === 'heading_open' && tokens[i].level === 0 && tokens[i].map) {
      headings.push({ start: tokens[i].map[0], end: tokens[i].map[1], tag: tokens[i].tag, text: collapse(extractText(tokens[i + 1])) })
    }
  }

  // Deduplicate/sort starts; later entries for the same line win (e.g. section after a marker)
  const byLine = new Map()
  for (const s of starts) {
    if (!byLine.has(s.line) || s.kind === 'omitted' || byLine.get(s.line).kind === 'preamble') byLine.set(s.line, s)
  }
  const ordered = [...byLine.values()].sort((a, b) => a.line - b.line)

  const sections = []
  let file = null
  ordered.forEach((s, k) => {
    const end = k + 1 < ordered.length ? ordered[k + 1].line : lines.length
    const sectionLines = lines.slice(s.line, end)
    for (const l of sectionLines) {
      const m = l.match(FILE_LINE_RE)
      if (m) file = m[1]
    }
    const text = sectionLines.join('\n')
    const bodyLines = sectionLines.filter(l => !FILE_LINE_RE.test(l))
    const h = headings.find(x => x.start >= s.line && x.start < end)
    let heading = null, number = null, title = null, bodyNorm = collapse(bodyLines.join('\n'))
    let norm = bodyNorm
    // Only a heading at the start of the section (after FILE/AUTO-HEADING comments) names it
    const lead = sectionLines.findIndex(l => l.trim() && !/^<!--[\s\S]*-->\s*$/.test(l.trim()))
    if (h && lead >= 0 && s.line + lead === h.start) {
      heading = h.text
      const nm = heading.match(/^((?:\d+[a-z]*|[A-Z])(?:\.\d+[a-z]*)*)\s+(.*)$/)
      if (nm) { number = nm[1]; title = nm[2] } else title = heading
      bodyNorm = collapse(lines.slice(h.end, end).filter(l => !FILE_LINE_RE.test(l)).join('\n'))
      // Compare the heading as rendered (level + resolved number): the source only
      // contains the x-placeholder, so a renumbered section would otherwise look unchanged
      norm = collapse(`<${h.tag}> ${heading}\n${bodyNorm}`)
    }
    sections.push({
      text,
      file,
      html: bodyLines.join('\n'), // used for similarity by alignSections
      norm,
      bodyNorm,
      heading, number, title,
      isAuto: /<!--\s*AUTO-HEADING\s*-->/.test(text),
      isOmitted: s.kind === 'omitted',
      isPreamble: s.kind === 'preamble' && !heading,
      isEmpty: !collapse(bodyLines.join('\n')),
    })
  })
  return sections
}

/**
 * @param {string[]} contents - Concatenated markdown of each version, in version order
 *   (2 or more). Partial-selection OMITTED markers already contained are respected.
 * @param {object} [opts]
 * @param {string} [opts.specRoot=''] - Spec root for resolving heading numbers.
 * @returns {{ contents: string[], keptSections: number, totalSections: number }}
 *   `contents`: reduced markdown per version; `keptSections`/`totalSections` refer to the
 *   last version (for messages). When nothing differs, each version consists of a single
 *   OMITTED marker.
 */
function omitUnchangedSections(contents, opts = {}) {
  const specRoot = opts.specRoot || ''
  const versions = contents.map(c => splitMarkdownSections(c, specRoot).filter(s => !s.isEmpty || s.isOmitted))
  const real = versions.map(v => v.filter(s => !s.isOmitted))

  // Union-find over (version, section) nodes connected by alignment matches
  const offsets = []
  let total = 0
  for (const r of real) { offsets.push(total); total += r.length }
  const parent = Array.from({ length: total }, (_, i) => i)
  const find = (x) => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x] } return x }
  const changedNode = new Uint8Array(total)
  const id = (v, s) => offsets[v] + s

  const opsPerPair = []
  for (let v = 0; v + 1 < real.length; v++) {
    const ops = alignSections(real[v], real[v + 1])
    opsPerPair.push(ops)
    for (const [a, b] of ops) {
      if (a !== null && b !== null) {
        parent[find(id(v, a))] = find(id(v + 1, b))
        if (real[v][a].norm !== real[v + 1][b].norm) changedNode[id(v, a)] = changedNode[id(v + 1, b)] = 1
      } else if (a !== null) changedNode[id(v, a)] = 1
      else changedNode[id(v + 1, b)] = 1
    }
  }
  const changedRoot = new Set()
  for (let n = 0; n < total; n++) if (changedNode[n]) changedRoot.add(find(n))

  // Merged document order of all components (sections matched across versions share
  // one component): start with version 0, then insert the sections that only appear
  // in later versions after the preceding section of the previous version.
  let merged = real[0].map((s, i) => find(id(0, i)))
  for (let v = 1; v < real.length; v++) {
    const known = new Set(merged)
    const after = new Map() // anchor root (or null = front) → roots to insert
    let anchor = null
    for (const [a, b] of opsPerPair[v - 1]) {
      if (a !== null) { anchor = find(id(v - 1, a)); continue }
      const r = find(id(v, b))
      if (known.has(r)) continue
      if (!after.has(anchor)) after.set(anchor, [])
      after.get(anchor).push(r)
      known.add(r)
    }
    const next = [...(after.get(null) || [])]
    for (const r of merged) next.push(r, ...(after.get(r) || []))
    merged = next
  }

  // Which components each version contains, and OMITTED markers (partial selection)
  // preceding them
  const nodeOf = real.map((r, v) => new Map(r.map((s, i) => [find(id(v, i)), s])))
  const markerBefore = versions.map((sections, v) => {
    const set = new Set()
    let pending = false, ri = 0, trailing = false
    for (const s of sections) {
      if (s.isOmitted) { pending = true; continue }
      if (pending) set.add(find(id(v, ri)))
      pending = false
      ri++
    }
    trailing = pending
    return { set, trailing }
  })

  // Kept slots in merged order; a separator precedes a slot when, in any version,
  // content was dropped (or already omitted) since the previous kept slot. The same
  // separators are used in every version, so they never show up as changes, and a
  // section that exists in one version only stays at its own position.
  const isKept = (r) => changedRoot.has(r) || real.some((rv, v) => nodeOf[v].has(r) && nodeOf[v].get(r).isPreamble)
  const slots = []
  let gap = false
  for (const r of merged) {
    for (let v = 0; v < real.length; v++) if (markerBefore[v].set.has(r)) gap = true
    if (isKept(r)) {
      const preamble = real.some((rv, v) => nodeOf[v].has(r) && nodeOf[v].get(r).isPreamble)
      slots.push({ root: r, gapBefore: gap && !preamble })
      if (!preamble) gap = false
    } else {
      gap = true // present in at least one version and dropped
    }
  }
  const gapAfter = gap || markerBefore.some(m => m.trailing)

  const out = real.map((r, v) => {
    const parts = []
    let lastFile = null
    // Separators of slots missing in this version run together: emit only one
    const pushMarker = () => { if (parts[parts.length - 1] !== OMITTED) parts.push(OMITTED) }
    for (const slot of slots) {
      if (slot.gapBefore) pushMarker()
      const s = nodeOf[v].get(slot.root)
      if (!s) continue
      const body = s.text.split('\n').filter(l => !FILE_LINE_RE.test(l)).join('\n').trim()
      if (s.file && s.file !== lastFile) { parts.push(`<!-- FILE: ${s.file} -->\n${body}`); lastFile = s.file }
      else parts.push(body)
    }
    if (gapAfter) pushMarker()
    const text = parts.filter(x => x !== '').join('\n\n')
    return text ? text + '\n' : OMITTED + '\n'
  })

  const lastV = real.length - 1
  return {
    contents: out,
    keptSections: slots.filter(sl => nodeOf[lastV].has(sl.root) && !nodeOf[lastV].get(sl.root).isPreamble).length,
    totalSections: real[lastV].filter(s => !s.isPreamble).length,
  }
}

module.exports = { omitUnchangedSections, splitMarkdownSections }
