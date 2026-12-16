const fs = require('fs')
const path = require('path')
const { parseBullet, DEFAULT_BULLET } = require('./bullets')
const { normalizeCrlf } = require('./lineEndings')

/**
 * Shared utilities for specification processing.
 *
 * Provides paragraph classification, file collection, and helper functions
 * used by both the HTML renderer (md2html) and the DOCX converter (md2docx).
 */

/** Paragraph classification constants returned by classifyParagraph. */
const PARA = {
  NOTE: 'note',
  EDITORS_NOTE: 'editorsNote',
  EXAMPLE: 'example',
  TOC: 'toc',
  CR_HISTORY: 'crHistory',
  TABLE_CAPTION: 'tableCaption',
  FIGURE_CAPTION: 'figureCaption',
  DISPLAY_MATH: 'displayMath',
  IMAGE: 'image',
  PARAGRAPH: 'paragraph',
}

/**
 * Extracts plain text from a markdown-it inline token.
 *
 * @param {Object} token - A markdown-it token.
 * @returns {string}
 */
function extractText(token) {
  if (!token) return ''
  if (token.children) return token.children.map(t => t.content || '').join('')
  return token.content || ''
}

/**
 * Checks whether the token at idx is a paragraph containing a {ChangeHistory} placeholder.
 */
function isChangeHistoryPlaceholder(tokens, idx) {
  if (tokens[idx].type !== 'paragraph_open') return false
  const inline = tokens[idx + 1]
  if (!inline || inline.type !== 'inline') return false
  return /^\{ChangeHistory\}$/.test(extractText(inline).trim())
}

/**
 * Checks whether the token at idx is a paragraph containing a JsonTable link.
 *
 * @param {Object[]} tokens - markdown-it token array.
 * @param {number} idx - Index of the paragraph_open token.
 * @returns {boolean}
 */
function isJsonTableLink(tokens, idx) {
  if (tokens[idx].type !== 'paragraph_open') return false
  const inline = tokens[idx + 1]
  if (!inline || inline.type !== 'inline' || !inline.children) return false
  return inline.children.some((c, i) =>
    c.type === 'link_open' && c.attrGet('href')?.endsWith('.json') &&
    inline.children[i + 1]?.type === 'text' && inline.children[i + 1].content === 'JsonTable'
  )
}

/**
 * Scans a token array and returns a Set of indices where inline tokens
 * represent [JsonTable](*.json) links.
 *
 * @param {Object[]} tokens - markdown-it token array.
 * @returns {Set<number>}
 */
function buildJsonTableIndices(tokens) {
  const indices = new Set()
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i].type === 'inline' && tokens[i].children) {
      const children = tokens[i].children
      if (children.length === 3 &&
        children[0].type === 'link_open' &&
        children[1].type === 'text' && children[1].content === 'JsonTable' &&
        children[2].type === 'link_close') {
        const href = children[0].attrGet('href')
        if (href && href.endsWith('.json')) indices.add(i)
      }
    }
  }
  return indices
}

/**
 * Classifies a paragraph_open token based on its content and surrounding
 * context. Returns a classification string from PARA.
 *
 * Used by both the HTML paragraph_open renderer rule and the DOCX
 * walkTokens dispatch loop, ensuring consistent classification.
 *
 * @param {Object[]} tokens - Full token array.
 * @param {number} idx - Index of the paragraph_open token.
 * @param {Set<number>} jsonTableIndices - Indices of JsonTable link inline tokens.
 * @returns {string} One of the PARA.* classification constants.
 */
function classifyParagraph(tokens, idx, jsonTableIndices) {
  const content = tokens[idx + 1]
  if (!content || content.type !== 'inline') return PARA.PARAGRAPH
  const text = extractText(content)

  if (/^\$\$[\s\S]+\$\$$/.test(content.content)) return PARA.DISPLAY_MATH

  if (content.children && content.children.some(c => c.type === 'image')) return PARA.IMAGE

  if (/^(\*\*)?Editor[\u2019']s Note(\*\*)?/.test(text)) return PARA.EDITORS_NOTE

  if (/^(\*\*)?NOTE(\*\*)?( \d+)?:/.test(text)) return PARA.NOTE

  if (/^(\*\*)?EXAMPLE(\*\*)?/.test(text)) return PARA.EXAMPLE

  if (/^\{TableOfContent\(\d+-\d+\)\}$/.test(text.trim())) return PARA.TOC

  if (/^\{ChangeHistory\}$/.test(text.trim())) return PARA.CR_HISTORY

  if (/^(\*\*)?Table/i.test(text)) {
    let followIdx = idx + 2
    while (followIdx < tokens.length && tokens[followIdx].type === 'paragraph_close') followIdx++
    if (followIdx < tokens.length && (
      tokens[followIdx].type === 'table_open' ||
      (tokens[followIdx].type === 'fence' && tokens[followIdx].info === 'jsonTable') ||
      isJsonTableLink(tokens, followIdx) ||
      jsonTableIndices.has(followIdx + 1) ||
      isChangeHistoryPlaceholder(tokens, followIdx)
    )) return PARA.TABLE_CAPTION
  }

  if (/^(\*\*)?Figure/i.test(text)) {
    let prevIdx = idx - 1
    while (prevIdx >= 0 && (tokens[prevIdx].type === 'paragraph_close' || tokens[prevIdx].hidden)) prevIdx--
    if (prevIdx >= 0) {
      const prevToken = tokens[prevIdx]
      if (prevToken.type === 'fence' ||
        (prevToken.type === 'inline' && prevToken.children && prevToken.children.some(c => c.type === 'image'))) {
        return PARA.FIGURE_CAPTION
      }
    }
  }

  return PARA.PARAGRAPH
}

/**
 * Recursively collects markdown and ASN.1 files from paths.
 *
 * @param {string|string[]} paths - Absolute path(s) to files or directories.
 * @returns {string[]} Sorted array of absolute file paths.
 */
function collectFiles(paths) {
  if (typeof paths === 'string') paths = [paths]
  const results = []
  const walk = (dir) => {
    for (const item of fs.readdirSync(dir)) {
      const full = path.join(dir, item)
      if (fs.statSync(full).isDirectory()) walk(full)
      else if (/\.(md|markdown|asn)$/.test(item)) results.push(full)
    }
  }
  for (const p of paths) {
    if (fs.statSync(p).isDirectory()) walk(p)
    else results.push(p)
  }
  return results.sort()
}

/**
 * Generates markdown heading lines for intermediate folders that haven't
 * been seen yet. For each ancestor folder between specRootPath and the
 * file's parent directory, emits a heading if the folder has a valid
 * section number and hasn't been emitted before.
 *
 * @param {string} filePath - Absolute path to the current file.
 * @param {string} specRootPath - Absolute path to the specification root.
 * @param {Set<string>} emittedFolders - Set of folder paths already emitted.
 * @returns {string} Markdown heading lines to prepend (may be empty).
 */
function generateFolderHeadings(filePath, specRootPath, emittedFolders) {
  const dir = path.dirname(filePath)
  const rel = path.relative(specRootPath, dir).replace(/\\/g, '/')
  if (!rel || rel.startsWith('..')) return ''

  // If this file covers its parent folder's heading (leading 0 in filename),
  // mark that folder as emitted so we don't duplicate it
  const basename = path.basename(filePath).replace(/\.[^.]+$/, '')
  const bm = parseSegmentNumber(basename)
  if (bm && bm.isZero) {
    emittedFolders.add(dir.replace(/\\/g, '/'))
  }

  const parts = rel.split('/')
  let result = ''
  for (let i = 0; i < parts.length; i++) {
    const folderPath = parts.slice(0, i + 1).join('/')
    const absFolderPath = path.join(specRootPath, folderPath).replace(/\\/g, '/')
    if (emittedFolders.has(absFolderPath)) continue
    emittedFolders.add(absFolderPath)

    const parsed = parseSegmentNumber(parts[i])
    if (!parsed || parsed.isZero) continue

    const numbers = []
    for (let j = 0; j <= i; j++) {
      const p = parseSegmentNumber(parts[j])
      if (p && !p.isZero) numbers.push(p.number)
    }
    if (numbers.length === 0) continue

    const sectionNumber = numbers.join('.')
    const level = numbers.length
    const heading = parsed.rest
    const hashes = '#'.repeat(level)
    result += `<!-- AUTO-HEADING -->\n${hashes} ${sectionNumber} ${heading}\n\n`
  }
  return result
}

/**
 * Reads and concatenates files into a single markdown string.
 *
 * @param {string[]} files - Sorted array of absolute file paths.
 * @param {Function} [readFile] - Optional callback `(filePath) => string`.
 * @param {string} [specRootPath=''] - Specification root for ASN heading level derivation.
 * @returns {string} Concatenated markdown content.
 */
function concatenateFiles(files, readFile, specRootPath) {
  const { asnToMarkdown } = require('../md2html/handlers/asnHandler')
  if (!readFile) readFile = (f) => fs.readFileSync(f, 'utf8')
  const emittedFolders = new Set()
  return files.map(f => {
    const text = normalizeCrlf(readFile(f))
    const folderHeadings = specRootPath ? generateFolderHeadings(f, specRootPath, emittedFolders) : ''
    if (f.endsWith('.asn')) return `<!-- FILE: ${f} -->\n` + folderHeadings + asnToMarkdown(text, specRootPath, f)
    return `<!-- FILE: ${f} -->\n` + folderHeadings + text
  }).join('\n\n')
}

/**
 * Formats a consistent export completion message.
 *
 * @param {string} fileType - Output format (e.g. 'HTML', 'DOCX').
 * @param {number} fileCount - Number of source files processed.
 * @param {number} imageCount - Number of images embedded.
 * @param {string} [extra] - Optional extra info appended inside the parentheses.
 * @returns {string}
 */
function formatExportMessage(fileType, fileCount, imageCount, extra) {
  const parts = [`${imageCount} image${imageCount !== 1 ? 's' : ''}`]
  if (extra) parts.push(extra)
  return `Generated ${fileType} file from ${fileCount} source file${fileCount !== 1 ? 's' : ''} (${parts.join(', ')}).`
}

/**
 * Parses the leading section number of a single folder or file name segment
 * (file names without extension).
 *
 * Supports the 3GPP convention for sections inserted after the specification
 * freeze: a lowercase letter suffix directly after the digits, e.g.
 * `01a_Title` → `1a`, `01aa_Title` → `1aa`. Plain string sorting orders these
 * as `01_`, `01a_`, `01aa_`, `01b_`, `02_`, i.e. `aa` lies between `a` and `b`.
 * The suffix is only recognised when followed by a separator (`_`, `-`, `.`,
 * whitespace), or, for at most two letters, the end of the segment (`02b`).
 * So `01abstract` still yields `1` with the name `abstract`.
 *
 * @param {string} seg - Folder name or file base name.
 * @returns {{ number: string, isZero: boolean, rest: string }|null}
 *   `number` is the normalised number without leading zeros (e.g. `1a`),
 *   `isZero` is true for a plain `0`/`00` (heading file for the parent folder),
 *   `rest` is the remainder after the number and separators.
 *   null if the segment does not start with a digit.
 */
function parseSegmentNumber(seg) {
  const m = seg.match(/^(\d+)([a-z]+)(?=[_\s.-])/) || seg.match(/^(\d+)([a-z]{1,2})$/) || seg.match(/^(\d+)/)
  if (!m) return null
  const n = parseInt(m[1], 10)
  const suffix = m[2] || ''
  const rest = seg.slice(m[0].length).replace(/^[_\s-]*/, '').trim()
  return { number: `${n}${suffix}`, isZero: n === 0 && !suffix, rest }
}

/**
 * Extracts a section number and heading name from a file path relative to
 * the specification root.
 *
 * Walks each path segment (folders + filename without extension) from rootPath
 * to filePath. If a segment starts with a number (optionally followed by a
 * letter suffix, see parseSegmentNumber), that number is collected. Zeros are
 * skipped. The collected numbers are joined with dots.
 *
 * The derivedSectionHeading is the filename remainder after stripping the
 * leading number, the extension, and surrounding whitespace/underscores.
 *
 * @param {string} filePath - Absolute path to the source file.
 * @param {string} rootPath - Absolute path to the specification root directory.
 * @returns {{ sectionNumber: string, sectionHeading: string }}
 */
function extractSectionNumber(filePath, rootPath) {
  const rel = path.relative(rootPath, filePath)
  if (!rel || rel.startsWith('..')) return { sectionNumber: '', sectionHeading: '' }
  const segments = rel.replace(/\\/g, '/').split('/')
  const last = segments.length - 1
  const baseName = segments[last].replace(/\.[^.]+$/, '')
  segments[last] = baseName
  const numbers = []
  for (const seg of segments) {
    const p = parseSegmentNumber(seg)
    if (p && !p.isZero) numbers.push(p.number)
  }
  const baseParsed = parseSegmentNumber(baseName)
  const sectionHeading = baseParsed ? baseParsed.rest : baseName.trim()
  return { sectionNumber: numbers.join('.'), sectionHeading }
}

const ERROR_MARKER = 'E.R.R.O.R'

/** Special `locate` value of numbering errors: highlight the heading's `#` characters. */
const NUMBERING_LOCATE_HASHES = '#hashes'

/**
 * Parses a heading text for an x-placeholder and trailing numeric parts.
 *
 * The placeholder is one or more literal 'x' separated by dots (e.g. x, x.x,
 * x.x.x), optionally followed by dot-delimited numbers. Together they form
 * the actualSectionNumber. Each number may carry a lowercase letter suffix
 * for sections inserted after the freeze (e.g. `x.x.1a`).
 *
 * @param {string} text - Heading text content.
 * @returns {{ placeholder: string, actualSectionNumber: string, actualHeadingLevel: number, actualHeadingName: string }|null}
 *   null if no placeholder found.
 */
function parsePlaceholder(text) {
  const m = text.match(/^(x(?:\.x)*)((?:\.\d+[a-z]*)*)\s*(.*)/)
  if (!m) return null
  const placeholder = m[1]
  const actualSectionNumber = m[1] + m[2]
  const actualHeadingLevel = actualSectionNumber.split('.').length
  const actualHeadingName = m[3].trim()
  return { placeholder, actualSectionNumber, actualHeadingLevel, actualHeadingName }
}

/**
 * Parses a Figure/Table caption for an x-placeholder.
 *
 * Matches patterns like "Figure x.x-1: caption" or "Table x.x.x-2: caption".
 * The placeholder is one or more literal 'x' separated by dots.
 *
 * @param {string} text - Caption text after "Figure " or "Table ".
 * @returns {{ placeholder: string, placeholderLevel: number }|null}
 *   null if no x-placeholder found (e.g. starts with a digit).
 */
function parseCaptionPlaceholder(text) {
  const m = text.match(/^(x(?:\.x)*)(-)/)
  if (!m) return null
  const placeholder = m[1]
  return { placeholder, placeholderLevel: placeholder.split('.').length }
}

/**
 * Injects section numbers into heading and caption inline tokens based on file path.
 *
 * Parses x-placeholders in heading text and replaces them with the derived
 * section number. Also replaces x-placeholders in Figure/Table captions
 * with the current section number from the most recent resolved heading.
 *
 * @param {Object[]} tokens - markdown-it token array (or slice).
 * @param {string} filePath - Absolute path to the source file.
 * @param {string} specRootPath - Absolute path to the specification root.
 * @param {Object[]} [errors] - Optional array that receives one entry per detected
 *   numbering problem: `{ code, message, token, locate, locateAfter, fix }`.
 *   `token` is the heading_open token (headings) or the inline token (captions);
 *   `renderToken` is the block token that receives the error attributes in HTML
 *   (heading_open, or the caption's paragraph_open);
 *   `locate` is the text to highlight in the source line (or NUMBERING_LOCATE_HASHES);
 *   `fix` is an optional `{ title, newText }` replacement for the located text.
 *   The E.R.R.O.R marker is inserted into the rendered text regardless.
 * @param {Object[]} [refs] - Optional array that receives one entry per successfully
 *   numbered heading and Figure/Table caption, usable as reference target:
 *   `{ kind: 'heading'|'figure'|'table', file, key, number, title, token, line }`.
 *   `key` identifies the target within its file in placeholder form, as written in
 *   reference links: `x.x.1` (heading), `Figure-x.x.1-2` / `Table-x.x-1` (captions:
 *   placeholder of the enclosing heading + running number). `number` is the resolved
 *   number (`5.3.1`, `5.3.1-2`); `token` is the heading_open / caption paragraph_open.
 */
function injectSectionNumbers(tokens, filePath, specRootPath, errors, refs) {
  const { sectionNumber, sectionHeading } = extractSectionNumber(filePath, specRootPath)
  const derivedHeadingLevel = sectionNumber ? sectionNumber.split('.').length : 0
  let hadDerivedLevel = false
  let currentResolvedSection = null
  let currentResolvedLevel = 0
  let currentPlaceholderSection = null

  const report = (token, code, message, locate, fix, locateAfter) => {
    if (errors) errors.push({ code, message, token, renderToken: token, locate, locateAfter: locateAfter || null, fix: fix || null })
  }
  const xs = (n) => Array(n).fill('x').join('.')

  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i].type === 'heading_open') {
      const styleHeadingLevel = parseInt(tokens[i].tag.slice(1), 10)
      const hashes = '#'.repeat(styleHeadingLevel)
      const inline = tokens[i + 1]
      if (!inline || inline.type !== 'inline') continue

      const firstText = inline.children && inline.children.find(c => c.type === 'text')
      const textContent = firstText ? firstText.content : inline.content || ''
      const trimmed = textContent.trimStart()
      const markError = () => {
        if (firstText) firstText.content = ERROR_MARKER + ' ' + firstText.content
        else inline.content = ERROR_MARKER + ' ' + inline.content
      }

      const parsed = parsePlaceholder(trimmed)

      if (!parsed) {
        if (/^\d/.test(trimmed)) {
          // Auto-generated folder headings have a preceding <!-- AUTO-HEADING --> comment
          const prev = i > 0 ? tokens[i - 1] : null
          if (prev && prev.type === 'html_block' && /<!--\s*AUTO-HEADING\s*-->/.test(prev.content)) continue
          // User-written heading with manual section number → error
          markError()
          const manual = trimmed.match(/^\d+[a-z]*(?:\.\d+[a-z]*)*/)[0]
          const parts = manual.split('.')
          let fix = null
          if (derivedHeadingLevel && parts.length >= derivedHeadingLevel) {
            const suggested = [xs(derivedHeadingLevel), ...parts.slice(derivedHeadingLevel)].join('.')
            fix = { title: `Replace '${manual}' with placeholder '${suggested}'`, newText: suggested }
          }
          const derivedInfo = sectionNumber ? ` (here '${sectionNumber}')` : ''
          report(tokens[i], 'manualSectionNumber',
            `Heading contains a manually written section number '${manual}'. Section numbers are derived from the folder and file names${derivedInfo}; use an x-placeholder${fix ? ` such as '${fix.newText}'` : ''} instead.`,
            manual, fix)
        }
        // No placeholder and no leading number → unnumbered heading, leave as-is
        continue
      }

      const { placeholder, actualSectionNumber, actualHeadingLevel, actualHeadingName } = parsed

      // Placeholder found but no derivedSectionNumber → error
      if (!sectionNumber) {
        markError()
        report(tokens[i], 'noDerivedSectionNumber',
          `Cannot resolve placeholder '${placeholder}': the file path does not provide a section number. The names of the file and its folders below the specification root must start with a number (e.g. '01_Title.md').`,
          actualSectionNumber)
        continue
      }

      let error = false

      const placeholderXCount = placeholder.split('.').length
      if (placeholderXCount !== derivedHeadingLevel) {
        error = true
        const correct = xs(derivedHeadingLevel)
        report(tokens[i], 'placeholderDepth',
          `Placeholder '${placeholder}' has ${placeholderXCount} x-component(s), but the file path derives section number '${sectionNumber}' with ${derivedHeadingLevel} level(s). Use '${correct}'.`,
          placeholder, { title: `Replace '${placeholder}' with '${correct}'`, newText: correct })
      }
      if (styleHeadingLevel !== actualHeadingLevel) {
        error = true
        const correct = '#'.repeat(actualHeadingLevel)
        report(tokens[i], 'headingLevelMismatch',
          `Heading level '${hashes}' (${styleHeadingLevel}) does not match the level of section number '${actualSectionNumber}' (${actualHeadingLevel}).${actualHeadingLevel <= 6 ? ` Use '${correct}'.` : ''}`,
          NUMBERING_LOCATE_HASHES,
          actualHeadingLevel <= 6 ? { title: `Change heading level to '${correct}'`, newText: correct } : null)
      } else if (styleHeadingLevel < derivedHeadingLevel) {
        error = true
        report(tokens[i], 'headingLevelAboveFile',
          `Heading level '${hashes}' (${styleHeadingLevel}) is above the level of this file: its path derives section number '${sectionNumber}', so its headings must use at least '${'#'.repeat(derivedHeadingLevel)}'.`,
          NUMBERING_LOCATE_HASHES)
      }

      if (!error && styleHeadingLevel === derivedHeadingLevel) {
        if (hadDerivedLevel) {
          error = true
          report(tokens[i], 'duplicateFileLevelHeading',
            `Only one heading at the level of this file ('${hashes}', section ${sectionNumber}) is allowed per file, and an earlier one exists. Move this section into a file of its own or use a deeper heading level.`,
            NUMBERING_LOCATE_HASHES)
        } else hadDerivedLevel = true
      }

      if (error) {
        markError()
        continue
      }

      const replaced = actualSectionNumber.replace(placeholder, sectionNumber)
      let newText = trimmed.replace(actualSectionNumber, replaced)

      // Auto-append file-derived heading only when the heading has no name at all
      // (not even in emphasis/bold tokens beyond the first text node)
      if (!actualHeadingName && sectionHeading) {
        const firstTextIdx = inline.children ? inline.children.indexOf(firstText) : -1
        const hasMoreContent = inline.children && inline.children.slice(firstTextIdx + 1).some(c => c.type === 'text' || c.type === 'code_inline' || c.tag === 'em' || c.tag === 'strong' || c.tag === 's')
        if (!hasMoreContent) {
          newText = newText.trimEnd() + ' ' + sectionHeading
        }
      }

      const leadingWs = textContent.substring(0, textContent.length - trimmed.length)
      if (firstText) firstText.content = leadingWs + newText
      else inline.content = leadingWs + newText

      // Track resolved section for caption replacement
      currentResolvedSection = replaced
      currentResolvedLevel = actualHeadingLevel
      currentPlaceholderSection = actualSectionNumber
      if (refs) {
        const title = (extractText(inline).replace(/^\s*\S+\s*/, '') || '').trim()
        refs.push({ kind: 'heading', file: filePath, key: actualSectionNumber, number: replaced, title, token: tokens[i], line: tokens[i].map ? tokens[i].map[0] : null })
      }
      continue
    }

    // Handle Figure/Table captions
    if (tokens[i].type !== 'inline') continue
    const firstText = tokens[i].children && tokens[i].children.find(c => c.type === 'text')
    if (!firstText) continue
    const captionMatch = firstText.content.match(/^(Figure|Table)\s+(.*)/i)
    if (!captionMatch) continue
    const keyword = captionMatch[1]
    const afterKeyword = captionMatch[2]

    const captionParsed = parseCaptionPlaceholder(afterKeyword)
    if (!captionParsed) continue // no placeholder, leave unchanged

    const { placeholder, placeholderLevel } = captionParsed

    if (!currentResolvedSection || placeholderLevel !== currentResolvedLevel) {
      firstText.content = firstText.content.replace(
        new RegExp(`^(${keyword}\\s+)${placeholder.replace(/\./g, '\\.')}`),
        `$1${ERROR_MARKER}`
      )
      const captionToken = tokens[i - 1] && tokens[i - 1].type === 'paragraph_open' ? tokens[i - 1] : tokens[i]
      if (!currentResolvedSection) {
        report(tokens[i], 'captionWithoutSection',
          `Cannot resolve caption placeholder '${placeholder}': no successfully numbered heading precedes this ${keyword.toLowerCase()} caption in the file.`,
          placeholder, null, keyword)
      } else {
        const correct = xs(currentResolvedLevel)
        report(tokens[i], 'captionPlaceholderDepth',
          `Caption placeholder '${placeholder}' has ${placeholderLevel} level(s), but the current section '${currentResolvedSection}' has ${currentResolvedLevel}. Use '${correct}'.`,
          placeholder, { title: `Replace '${placeholder}' with '${correct}'`, newText: correct }, keyword)
      }
      if (errors) errors[errors.length - 1].renderToken = captionToken
    } else {
      firstText.content = firstText.content.replace(placeholder, currentResolvedSection)
      const running = afterKeyword.match(/^x(?:\.x)*-(\d+[a-z]*)/)
      if (refs && running) {
        const kind = keyword.toLowerCase() === 'figure' ? 'figure' : 'table'
        const label = kind === 'figure' ? 'Figure' : 'Table'
        const title = extractText(tokens[i]).replace(/^[^:]*:\s*/, '').trim()
        const target = tokens[i - 1] && tokens[i - 1].type === 'paragraph_open' ? tokens[i - 1] : tokens[i]
        refs.push({
          kind, file: filePath,
          key: `${label}-${currentPlaceholderSection}-${running[1]}`,
          number: `${currentResolvedSection}-${running[1]}`,
          title, token: target, line: tokens[i].map ? tokens[i].map[0] : null,
        })
      }
    }
  }
}

/**
 * Injects section numbers into all heading tokens, handling both single-file
 * and multi-file (FILE comment delimited) content.
 *
 * @param {Object[]} tokens - markdown-it token array.
 * @param {string} specRootPath - Absolute path to the specification root.
 * @param {string|null} [filePath=null] - Source file path (single-file mode).
 * @param {Object[]} [errors] - Optional array receiving numbering errors (see
 *   injectSectionNumbers); each entry additionally gets the `file` it belongs to.
 * @param {Object[]} [refs] - Optional array receiving reference targets (see
 *   injectSectionNumbers).
 */
function injectAllSectionNumbers(tokens, specRootPath, filePath, errors, refs) {
  if (!specRootPath) return
  const run = (toks, file) => {
    const fileErrors = errors ? [] : undefined
    injectSectionNumbers(toks, file, specRootPath, fileErrors, refs)
    if (errors) fileErrors.forEach(e => errors.push({ ...e, file }))
  }
  if (filePath) {
    run(tokens, filePath)
  } else {
    // Multi-file: track current file via FILE comments
    let currentFile = null
    let fileTokenStart = 0
    const segments = []
    for (let i = 0; i < tokens.length; i++) {
      if (tokens[i].type === 'html_block') {
        const m = tokens[i].content.match(/^<!--\s*FILE:\s*(.+?)\s*-->/)
        if (m) {
          if (currentFile) segments.push({ file: currentFile, start: fileTokenStart, end: i })
          currentFile = m[1]
          fileTokenStart = i + 1
        }
      }
    }
    if (currentFile) segments.push({ file: currentFile, start: fileTokenStart, end: tokens.length })
    for (const seg of segments) {
      run(tokens.slice(seg.start, seg.end), seg.file)
    }
  }
}

/**
 * Validates the section numbering of a single markdown file and returns
 * editor-friendly diagnostics (0-based line/column positions in `text`).
 *
 * Runs the same checks as the renderer (which marks the problems with
 * E.R.R.O.R), so preview, export and editor always agree.
 *
 * @param {string} text - Markdown source of the file.
 * @param {string} filePath - Absolute path of the file (determines the derived section number).
 * @param {string} specRootPath - Absolute path to the specification root.
 * @returns {{ line: number, startCol: number, endCol: number, severity: 'error',
 *   code: string, message: string, fix: { title: string, newText: string }|null }[]}
 *   `fix`, if present, replaces the range line:startCol–endCol with `newText`.
 */
function validateSectionNumbers(text, filePath, specRootPath) {
  if (!specRootPath || !filePath) return []
  const MarkdownIt = require('markdown-it')
  const source = normalizeCrlf(text || '')
  const tokens = new MarkdownIt({ html: true }).parse(source, {})
  const errors = []
  injectSectionNumbers(tokens, filePath, specRootPath, errors)
  const lines = source.split('\n')
  return errors.map(e => locateNumberingError(e, lines))
}

/**
 * Converts a numbering error (from injectSectionNumbers) into a positioned
 * diagnostic using the source lines of the file.
 */
function locateNumberingError(e, lines) {
  const line = e.token.map ? e.token.map[0] : 0
  const text = lines[line] || ''
  const hashMatch = text.match(/^(\s{0,3})(#{1,6})(?=\s|$)/)
  let start = -1
  let length = 0
  if (e.locate === NUMBERING_LOCATE_HASHES) {
    if (hashMatch) { start = hashMatch[1].length; length = hashMatch[2].length }
  } else if (e.locate) {
    let from = hashMatch ? hashMatch[0].length : 0
    if (e.locateAfter) {
      const k = text.indexOf(e.locateAfter, from)
      if (k >= 0) from = k + e.locateAfter.length
    }
    start = text.indexOf(e.locate, from)
    length = e.locate.length
  }
  const found = start >= 0
  if (!found) { start = 0; length = text.length }
  return {
    line,
    startCol: start,
    endCol: start + length,
    severity: 'error',
    code: e.code,
    message: e.message,
    // A fix is only safe when the exact text to replace was located
    fix: found ? e.fix : null,
  }
}

/**
 * Finds folders and files that derive the same section number, i.e. siblings
 * in the same folder whose names start with the same number (e.g. `02_A.md`
 * and `02_B/`, or `01a_X.md` and `01a_Y.md`). Heading files (`00_…`) are ignored.
 *
 * @param {string[]} files - Absolute paths of the spec files (e.g. from collectFiles).
 * @param {string} specRootPath - Absolute path to the specification root.
 * @returns {{ sectionNumber: string, entries: { path: string, isFolder: boolean, files: string[] }[] }[]}
 *   One item per conflict; `entries[].files` lists the spec files at or below each entry.
 */
function findSectionNumberConflicts(files, specRootPath) {
  if (!specRootPath) return []
  // key "<parent dir>|<number>" → Map(entry path → { isFolder, files[] })
  const groups = new Map()
  for (const file of files) {
    const rel = path.relative(specRootPath, file)
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) continue
    const segments = rel.split(/[\\/]/)
    let parent = specRootPath
    for (let i = 0; i < segments.length; i++) {
      const isFolder = i < segments.length - 1
      const name = isFolder ? segments[i] : segments[i].replace(/\.[^.]+$/, '')
      const entryPath = path.join(parent, segments[i])
      const parsed = parseSegmentNumber(name)
      if (parsed && !parsed.isZero) {
        const key = `${parent}|${parsed.number}`
        if (!groups.has(key)) groups.set(key, new Map())
        const entries = groups.get(key)
        if (!entries.has(entryPath)) entries.set(entryPath, { isFolder, files: [] })
        entries.get(entryPath).files.push(file)
      }
      parent = entryPath
    }
  }
  const conflicts = []
  for (const [key, entries] of groups) {
    if (entries.size < 2) continue
    const parentDir = key.slice(0, key.lastIndexOf('|'))
    const parentNumber = extractSectionNumber(path.join(parentDir, '_'), specRootPath).sectionNumber
    const own = key.slice(key.lastIndexOf('|') + 1)
    conflicts.push({
      sectionNumber: parentNumber ? `${parentNumber}.${own}` : own,
      entries: [...entries].map(([p, v]) => ({ path: p, isFolder: v.isFolder, files: v.files })),
    })
  }
  return conflicts
}

/**
 * Inserts a softbreak token after the first colon in an inline token's children.
 * Used for Annex headings to place the title on a new line after the colon.
 *
 * @param {Object} inlineToken - A markdown-it inline token.
 */
function insertBreakAfterColon(inlineToken) {
  if (!inlineToken || !inlineToken.children) return
  for (let i = 0; i < inlineToken.children.length; i++) {
    const child = inlineToken.children[i]
    if (child.type === 'text' && child.content.includes(':')) {
      const colonIdx = child.content.indexOf(':')
      const before = child.content.substring(0, colonIdx + 1)
      const after = child.content.substring(colonIdx + 1).replace(/^\s+/, '')
      child.content = before
      const br = { type: 'softbreak', tag: 'br' }
      if (after) {
        inlineToken.children.splice(i + 1, 0, br, { type: 'text', content: after })
      } else {
        inlineToken.children.splice(i + 1, 0, br)
        // Remove leading whitespace from the next text token if any
        if (i + 2 < inlineToken.children.length && inlineToken.children[i + 2].type === 'text') {
          inlineToken.children[i + 2].content = inlineToken.children[i + 2].content.replace(/^\s+/, '')
        }
      }
      return
    }
  }
}

/**
 * Parses a {TableOfContent(N-M)} placeholder and returns the range string.
 *
 * @param {string} text - The paragraph text.
 * @returns {string|null} The range string (e.g. "1-9"), or null if not a TOC placeholder.
 */
function parseTocRange(text) {
  const m = text.trim().match(/^\{TableOfContent\((\d+-\d+)\)\}$/)
  return m ? m[1] : null
}

/**
 * Inserts OMITTED markers into a concatenated markdown string where gaps exist
 * between selected files (i.e. files from the spec root that were not selected).
 *
 * @param {string} content - Concatenated markdown content (from concatenateFiles).
 * @param {string[]} selectedFiles - Sorted array of selected file paths.
 * @param {string[]} allFiles - Sorted array of all file paths in the spec root.
 * @returns {string} Content with OMITTED markers inserted at gap positions.
 */
function insertOmittedMarkers(content, selectedFiles, allFiles) {
  if (!allFiles || allFiles.length === 0 || selectedFiles.length === allFiles.length) return content
  const norm = (f) => f.replace(/\\/g, '/').toLowerCase()
  const selectedNorm = selectedFiles.map(norm)
  const allNorm = allFiles.map(norm)

  const indices = []
  for (let i = 0; i < allNorm.length; i++) {
    if (selectedNorm.includes(allNorm[i])) indices.push(i)
  }
  if (indices.length === 0) return content

  const insertBeforeFiles = []
  if (indices[0] > 0) {
    insertBeforeFiles.push(selectedFiles[0])
  }
  for (let i = 1; i < indices.length; i++) {
    if (indices[i] - indices[i - 1] > 1) {
      insertBeforeFiles.push(selectedFiles[i])
    }
  }
  const appendMarker = indices[indices.length - 1] < allNorm.length - 1

  if (insertBeforeFiles.length === 0 && !appendMarker) return content

  let result = content
  for (let i = insertBeforeFiles.length - 1; i >= 0; i--) {
    const file = insertBeforeFiles[i]
    let fileIdx = result.indexOf('<!-- FILE: ' + file + ' -->')
    if (fileIdx === -1) fileIdx = result.indexOf('<!-- FILE: ' + file.replace(/\\/g, '/') + ' -->')
    if (fileIdx === -1) continue

    const afterFile = result.substring(fileIdx)
    const autoRe = /^<!-- FILE: [^\n]+ -->\n((?:<!-- AUTO-HEADING -->\n#+ [^\n]+\n\n)*)/
    const m = afterFile.match(autoRe)
    const hasAutoHeadings = m && m[1].length > 0

    const fileDir = path.dirname(file).replace(/\\/g, '/').toLowerCase()
    let intraFolderGap = false
    if (hasAutoHeadings) {
      const fileNorm = norm(file)
      const fileAllIdx = allNorm.indexOf(fileNorm)
      if (fileAllIdx > 0) {
        const prevInAll = allFiles[fileAllIdx - 1]
        const prevDir = path.dirname(prevInAll).replace(/\\/g, '/').toLowerCase()
        if (prevDir === fileDir && !selectedNorm.includes(allNorm[fileAllIdx - 1])) {
          intraFolderGap = true
        }
      }
    }

    let interFolderGap = false
    if (hasAutoHeadings) {
      const fileNorm = norm(file)
      const fileAllIdx = allNorm.indexOf(fileNorm)
      for (let j = fileAllIdx - 1; j >= 0; j--) {
        const jDir = path.dirname(allFiles[j]).replace(/\\/g, '/').toLowerCase()
        if (jDir !== fileDir && !selectedNorm.includes(allNorm[j])) {
          interFolderGap = true
          break
        }
        if (jDir !== fileDir) break
      }
    }

    if (hasAutoHeadings && intraFolderGap && interFolderGap) {
      const afterAutoPos = fileIdx + m[0].length
      result = result.substring(0, afterAutoPos) + '<!-- OMITTED -->\n\n' + result.substring(afterAutoPos)
      result = result.substring(0, fileIdx) + '<!-- OMITTED -->\n\n' + result.substring(fileIdx)
    } else if (hasAutoHeadings && intraFolderGap) {
      const afterAutoPos = fileIdx + m[0].length
      result = result.substring(0, afterAutoPos) + '<!-- OMITTED -->\n\n' + result.substring(afterAutoPos)
    } else {
      result = result.substring(0, fileIdx) + '<!-- OMITTED -->\n\n' + result.substring(fileIdx)
    }
  }
  if (appendMarker) {
    result = result + '\n<!-- OMITTED -->\n'
  }
  return result
}

module.exports = {
  PARA,
  DEFAULT_BULLET,
  ERROR_MARKER,
  extractText,
  isJsonTableLink,
  buildJsonTableIndices,
  classifyParagraph,
  collectFiles,
  concatenateFiles,
  formatExportMessage,
  parseSegmentNumber,
  extractSectionNumber,
  parsePlaceholder,
  parseCaptionPlaceholder,
  injectSectionNumbers,
  injectAllSectionNumbers,
  validateSectionNumbers,
  findSectionNumberConflicts,
  insertBreakAfterColon,
  parseTocRange,
  insertOmittedMarkers,
}
