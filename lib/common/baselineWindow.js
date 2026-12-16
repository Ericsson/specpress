/**
 * Selects the baseline (git version) files that correspond to a window of current
 * files, e.g. the sliding context window of the VS Code live preview.
 *
 * Files are compared by their position in document order, which is the sorted order
 * of their paths relative to the specification root (see collectFiles). Each baseline
 * file covers the range from its own path up to the next baseline file's path; it is
 * selected when that range overlaps the range covered by the current window (from its
 * first file up to the first current file after the window). This keeps working when
 * files were renamed, added, removed, or split into a folder of files, because the
 * split files sort into the range of the original file.
 *
 * Because renumbering before the freeze can shift content across the window edges,
 * the selection then "crawls" outwards: it extends the baseline window until it
 * contains the first heading of the window's first file and the last heading of its
 * last file (bounded by maxCrawl), plus a safety margin. Baseline sections outside the
 * window that end up unmatched are removed again by the section-aligned diff
 * (diffHtml({ trimUnmatchedBaselineEdges: true })).
 */

/** Heading titles of a markdown text, without `#`s, x-placeholders and section numbers. */
function headingTitles(markdown) {
  const titles = []
  let inFence = false
  for (const line of (markdown || '').split(/\r?\n/)) {
    if (/^\s{0,3}(```|~~~)/.test(line)) { inFence = !inFence; continue }
    if (inFence) continue
    const m = line.match(/^\s{0,3}#{1,6}\s+(.*?)\s*#*\s*$/)
    if (!m) continue
    const title = m[1]
      .replace(/^(?:x(?:\.x)*|\d+[a-z]*)(?:\.\d+[a-z]*)*\s*/, '')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase()
    if (title) titles.push(title)
  }
  return titles
}

/**
 * @param {object} opts
 * @param {string[]} opts.windowFiles - Current files of the window, relative to the spec root, in document order.
 * @param {string|null} [opts.nextFile=null] - First current file after the window (relative), or null at the end.
 * @param {string[]} opts.baselineFiles - All baseline files (relative), in document order.
 * @param {(rel: string) => string} [opts.readCurrent] - Returns the markdown of a current file (for heading anchors).
 * @param {(rel: string) => string} [opts.readBaseline] - Returns the markdown of a baseline file (for heading anchors).
 * @param {number} [opts.margin=1] - Extra baseline files added on each side.
 * @param {number} [opts.maxCrawl=10] - Maximum number of files to crawl outwards to find a heading anchor.
 * @returns {string[]} Selected baseline files (relative), in document order.
 */
function selectBaselineWindow(opts) {
  const { windowFiles, nextFile = null, baselineFiles, readCurrent, readBaseline, margin = 1, maxCrawl = 10 } = opts
  if (!windowFiles || !windowFiles.length || !baselineFiles || !baselineFiles.length) return []

  const start = windowFiles[0]
  const end = nextFile // exclusive; null = open-ended

  // Range overlap: baseline file i covers [b[i], b[i+1])
  let first = -1, last = -1
  for (let i = 0; i < baselineFiles.length; i++) {
    const from = baselineFiles[i]
    const to = i + 1 < baselineFiles.length ? baselineFiles[i + 1] : null
    const startsBeforeEnd = end === null || from < end
    const endsAfterStart = to === null || to > start
    if (startsBeforeEnd && endsAfterStart) {
      if (first < 0) first = i
      last = i
    }
  }
  if (first < 0) {
    // Window lies entirely between two baseline files: start from the insertion point
    first = baselineFiles.findIndex(f => f >= start)
    if (first < 0) first = baselineFiles.length
    last = first - 1
  }

  const safeRead = (fn, rel) => { try { return fn ? fn(rel) : '' } catch (e) { return '' } }
  const titlesOfBaseline = (i) => headingTitles(safeRead(readBaseline, baselineFiles[i]))

  // Crawl backwards until the baseline contains the first heading of the window
  const firstTitle = headingTitles(safeRead(readCurrent, windowFiles[0]))[0]
  if (firstTitle) {
    const inWindow = (i) => i >= first && i <= last && titlesOfBaseline(i).includes(firstTitle)
    let found = false
    for (let i = first; i <= last && !found; i++) found = inWindow(i)
    for (let i = first - 1; !found && i >= 0 && i >= first - maxCrawl; i--) {
      if (titlesOfBaseline(i).includes(firstTitle)) { first = i; found = true }
    }
  }

  // Crawl forwards until the baseline contains the last heading of the window
  const lastTitles = headingTitles(safeRead(readCurrent, windowFiles[windowFiles.length - 1]))
  const lastTitle = lastTitles[lastTitles.length - 1]
  if (lastTitle) {
    let found = false
    for (let i = Math.max(first, 0); i <= last && !found; i++) found = titlesOfBaseline(i).includes(lastTitle)
    for (let i = last + 1; !found && i < baselineFiles.length && i <= last + maxCrawl; i++) {
      if (titlesOfBaseline(i).includes(lastTitle)) { last = i; found = true }
    }
  }

  first = Math.max(0, first - margin)
  last = Math.min(baselineFiles.length - 1, last + margin)
  return baselineFiles.slice(first, last + 1)
}

module.exports = { selectBaselineWindow, headingTitles }
