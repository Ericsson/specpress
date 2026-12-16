const MarkdownIt = require('markdown-it')
const { extractSectionNumber, parsePlaceholder } = require('./specProcessor')
const { normalizeCrlf } = require('./lineEndings')

/**
 * Heading suggestions for editors (e.g. auto-completion after typing `#`).
 *
 * Given a markdown file and the line where a new heading is being written, proposes
 * headings with correct level and x-placeholder:
 * - the file's own heading (level and number of `x` derived from the file path) when
 *   the file has none yet,
 * - otherwise the next sibling at each level of the heading above the cursor and the
 *   first sub-section of it.
 *
 * Section numbers of the existing headings are respected: when the natural next number
 * already exists below the cursor (frozen specification), a letter suffix is used
 * instead, e.g. `x.x.1a` between `x.x.1` and `x.x.2`, or `x.x.1aa` between `x.x.1a`
 * and `x.x.1b`.
 *
 * suggestCaptions() does the same for figure and table captions (`Figure x.x.x-2: `).
 */

const xs = (n) => Array(n).fill('x').join('.')

/** Splits a number component like `12ab` into { n: 12, s: 'ab' }. */
function splitComponent(c) {
  const m = String(c).match(/^(\d+)([a-z]*)$/)
  return m ? { n: parseInt(m[1], 10), s: m[2] } : { n: 0, s: '' }
}

/** Compares two number components in document order: 1 < 1a < 1aa < 1b < 2. */
function compareComponents(a, b) {
  const x = splitComponent(a)
  const y = splitComponent(b)
  if (x.n !== y.n) return x.n - y.n
  return x.s < y.s ? -1 : x.s > y.s ? 1 : 0
}

/** Next suffix in document order that is not an extension of `s`: a → b, z → za. */
function nextSuffix(s) {
  const last = s.slice(-1)
  if (last && last !== 'z') return s.slice(0, -1) + String.fromCharCode(last.charCodeAt(0) + 1)
  return s + 'a'
}

/**
 * Returns the simplest number component strictly between `prev` and `next`
 * (`next` may be null = no following sibling), or null if none exists
 * (nothing fits between `1` and `1a`).
 *
 * @param {string} prev - Existing component before the insertion point (e.g. '1', '1a').
 * @param {string|null} next - Existing component after the insertion point, or null.
 * @returns {string|null}
 */
function componentBetween(prev, next) {
  const p = splitComponent(prev)
  const plain = String(p.n + 1)
  if (next === null || compareComponents(plain, next) < 0) return plain
  // Natural next number is taken (frozen specification) → letter suffix after prev
  const candidates = [`${p.n}${nextSuffix(p.s)}`, `${p.n}${p.s}a`]
  return candidates.find(c => compareComponents(prev, c) < 0 && compareComponents(c, next) < 0) || null
}

/**
 * Collects the numbered headings of a file with their position relative to `lineIndex`.
 * @returns {{ headings: {line: number, level: number, parts: string[]}[], inCode: boolean }}
 */
function scanHeadings(source, lineIndex, derivedLevel) {
  const tokens = new MarkdownIt({ html: true }).parse(source, {})
  const headings = []
  let inCode = false
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]
    if (!t.map) continue
    if ((t.type === 'fence' || t.type === 'code_block' || t.type === 'html_block') &&
        lineIndex >= t.map[0] && lineIndex < t.map[1]) inCode = true
    if (t.type !== 'heading_open' || t.map[0] === lineIndex) continue
    const inline = tokens[i + 1]
    const parsed = inline && inline.type === 'inline' ? parsePlaceholder(inline.content.trimStart()) : null
    if (!parsed || parsed.placeholder.split('.').length !== derivedLevel) continue
    const parts = parsed.actualSectionNumber.split('.').slice(derivedLevel)
    headings.push({ line: t.map[0], level: parseInt(t.tag.slice(1), 10), parts })
  }
  return { headings, inCode }
}

/**
 * Suggests headings for a new heading written at `lineIndex`.
 *
 * @param {string} text - Markdown source of the file.
 * @param {number} lineIndex - 0-based line of the new heading (excluded from analysis).
 * @param {string} filePath - Absolute path of the file.
 * @param {string} specRootPath - Absolute path to the specification root.
 * @returns {{ insertText: string, level: number, sectionNumber: string,
 *   kind: 'fileHeading'|'sibling'|'child', description: string }[]}
 *   In order of relevance. `insertText` is the complete heading prefix including `#`s
 *   (e.g. `### x.x.1a `); `sectionNumber` is the resolved number (e.g. `5.1.1a`).
 */
function suggestHeadings(text, lineIndex, filePath, specRootPath) {
  if (!specRootPath || !filePath) return []
  const { sectionNumber, sectionHeading } = extractSectionNumber(filePath, specRootPath)
  if (!sectionNumber) return []
  const L = sectionNumber.split('.').length
  const source = normalizeCrlf(text || '')
  const { headings, inCode } = scanHeadings(source, lineIndex, L)
  if (inCode) return []

  const above = headings.filter(h => h.line < lineIndex)
  const below = headings.filter(h => h.line > lineIndex)
  const resolve = (parts) => [sectionNumber, ...parts].join('.')
  const make = (parts, kind, description) => {
    const level = L + parts.length
    if (level > 6) return null
    const number = [xs(L), ...parts].join('.')
    return { insertText: `${'#'.repeat(level)} ${number} `, level, sectionNumber: resolve(parts), kind, description }
  }

  const fileHeadingExists = headings.some(h => h.parts.length === 0)
  if (!fileHeadingExists) {
    if (above.length) return [] // deeper headings above but no file heading: let the diagnostics explain
    const plain = make([], 'fileHeading', `Heading of this file (section ${sectionNumber})`)
    const result = plain ? [plain] : []
    if (plain && sectionHeading) {
      result.push({ ...plain, insertText: plain.insertText + sectionHeading,
        description: `Heading of this file (section ${sectionNumber}) with the name derived from the file name` })
    }
    return result
  }

  const prev = above[above.length - 1]
  if (!prev) return [] // cursor above the file heading

  const P = prev.parts
  const samePrefix = (parts, n) => parts.slice(0, n).every((c, i) => c === P[i])

  /** First existing sibling at depth d below the cursor (same parent), or null. */
  const followingAt = (d) => {
    for (const h of below) {
      if (h.parts.length < d || !samePrefix(h.parts, d - 1)) return null
      if (h.parts.length === d) return h.parts[d - 1]
    }
    return null
  }

  const suggestions = []

  // Siblings, from the current depth up to the top-most level below the file heading
  for (let d = P.length; d >= 1; d--) {
    const prevComp = P[d - 1]
    const next = followingAt(d)
    const comp = componentBetween(prevComp, next)
    if (comp === null) continue
    const parts = [...P.slice(0, d - 1), comp]
    const prevNumber = resolve([...P.slice(0, d - 1), prevComp])
    const description = next !== null
      ? `Section ${resolve(parts)}, inserted between ${prevNumber} and ${resolve([...P.slice(0, d - 1), next])}`
      : `Next section ${resolve(parts)} after ${prevNumber}`
    const s = make(parts, 'sibling', description)
    if (s) suggestions.push(s)
  }

  // First sub-section of the heading above (only if it has none below the cursor)
  if (followingAt(P.length + 1) === null) {
    const c = make([...P, '1'], 'child', `First sub-section of ${resolve(P)}`)
    if (c) suggestions.splice(P.length ? 1 : 0, 0, c)
  }

  return suggestions
}

/** Matches a figure/table caption and captures keyword and running number (after the dash). */
const CAPTION_NUMBER_RE = /^(Figure|Table)\s+(?:x(?:\.x)*|\d+[a-z]*(?:\.\d+[a-z]*)*)-(\d+[a-z]*)/

/**
 * Suggests figure and table captions for a caption written at `lineIndex`.
 *
 * A caption inherits the section number of the nearest numbered heading above it,
 * written as x-placeholder with one `x` per level (e.g. `Figure x.x.x-2: ` below
 * `### x.x.1` in a file deriving `5.1`), followed by a dash and a running number per
 * caption type within that section. The running number continues after the last
 * caption of the same type above the cursor; when the next number already exists
 * below (frozen specification), a letter suffix is used (`-1a` between `-1` and `-2`).
 *
 * @param {string} text - Markdown source of the file.
 * @param {number} lineIndex - 0-based line of the new caption (excluded from analysis).
 * @param {string} filePath - Absolute path of the file.
 * @param {string} specRootPath - Absolute path to the specification root.
 * @returns {{ keyword: 'Figure'|'Table', insertText: string, captionNumber: string, description: string }[]}
 *   One entry per keyword that can be numbered; `insertText` is e.g. `Figure x.x.x-2: `,
 *   `captionNumber` the resolved number (e.g. `5.1.1-2`).
 */
function suggestCaptions(text, lineIndex, filePath, specRootPath) {
  if (!specRootPath || !filePath) return []
  const { sectionNumber } = extractSectionNumber(filePath, specRootPath)
  if (!sectionNumber) return []
  const L = sectionNumber.split('.').length
  const source = normalizeCrlf(text || '')
  const { headings, inCode } = scanHeadings(source, lineIndex, L)
  if (inCode) return []

  const parent = headings.filter(h => h.line < lineIndex).pop()
  if (!parent) return []
  const nextHeading = headings.find(h => h.line > lineIndex)
  const sectionEnd = nextHeading ? nextHeading.line : Infinity
  const resolvedSection = [sectionNumber, ...parent.parts].join('.')
  const placeholder = xs(L + parent.parts.length)

  // Captions of the parent section, other than the line being written
  const captions = []
  const tokens = new MarkdownIt({ html: true }).parse(source, {})
  for (const t of tokens) {
    if (t.type !== 'inline' || !t.map || t.map[0] === lineIndex) continue
    if (t.map[0] <= parent.line || t.map[0] >= sectionEnd) continue
    const m = t.content.match(CAPTION_NUMBER_RE)
    if (m) captions.push({ line: t.map[0], keyword: m[1], number: m[2] })
  }

  const result = []
  for (const keyword of ['Figure', 'Table']) {
    const own = captions.filter(c => c.keyword === keyword)
    const prev = own.filter(c => c.line < lineIndex).pop()
    const next = own.find(c => c.line > lineIndex)
    let number
    if (prev) number = componentBetween(prev.number, next ? next.number : null)
    else number = !next || compareComponents('1', next.number) < 0 ? '1' : null
    if (number === null) continue

    const captionNumber = `${resolvedSection}-${number}`
    let description
    if (prev && next) description = `${keyword} ${captionNumber}, inserted between ${keyword.toLowerCase()}s ${resolvedSection}-${prev.number} and ${resolvedSection}-${next.number}`
    else if (prev) description = `Next ${keyword.toLowerCase()} ${captionNumber} in section ${resolvedSection}`
    else description = `First ${keyword.toLowerCase()} ${captionNumber} in section ${resolvedSection}`
    result.push({ keyword, insertText: `${keyword} ${placeholder}-${number}: `, captionNumber, description })
  }
  return result
}

module.exports = { suggestHeadings, suggestCaptions, componentBetween, compareComponents }
