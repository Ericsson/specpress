const { test, describe } = require('node:test')
const assert = require('assert')
const path = require('path')
const { selectBaselineWindow, headingTitles } = require('../../../lib/common/baselineWindow')

const p = (s) => s.split('/').join(path.sep) // relative paths with the platform separator
const ps = (arr) => arr.map(p)

/** Builds a reader from a { relPath: markdown } map (keys with '/'). */
const reader = (map) => (rel) => map[rel.split(path.sep).join('/')] || ''

describe('headingTitles', () => {
  test('strips hashes, placeholders and numbers; ignores code fences', () => {
    const md = '## x.x Overview\n\n### x.x.1a Inserted  Part\n\n```\n# not a heading\n```\n#### 5.1.2 Manual #'
    assert.deepStrictEqual(headingTitles(md), ['overview', 'inserted part', 'manual'])
  })
})

describe('selectBaselineWindow', () => {
  const baseline = ps(['01_A.md', '02_B.md', '03_C.md', '04_D.md', '05_E.md', '06_F.md', '07_G.md'])

  test('same files → same window plus margin', () => {
    const sel = selectBaselineWindow({ windowFiles: ps(['03_C.md', '04_D.md']), nextFile: p('05_E.md'), baselineFiles: baseline, margin: 1 })
    assert.deepStrictEqual(sel, ps(['02_B.md', '03_C.md', '04_D.md', '05_E.md']))
  })

  test('margin 0 and open end', () => {
    const sel = selectBaselineWindow({ windowFiles: ps(['06_F.md', '07_G.md']), nextFile: null, baselineFiles: baseline, margin: 0 })
    assert.deepStrictEqual(sel, ps(['06_F.md', '07_G.md']))
  })

  test('file split into a folder: the original file is selected', () => {
    const sel = selectBaselineWindow({
      windowFiles: ps(['03_C/00_C.md', '03_C/01_X.md', '03_C/02_Y.md']),
      nextFile: p('04_D.md'),
      baselineFiles: baseline,
      margin: 0,
    })
    assert.deepStrictEqual(sel, ps(['03_C.md']))
  })

  test('files merged back: all original files are selected', () => {
    const base = ps(['01_A.md', '02_B/00_B.md', '02_B/01_X.md', '02_B/02_Y.md', '03_C.md'])
    const sel = selectBaselineWindow({ windowFiles: ps(['02_B.md']), nextFile: p('03_C.md'), baselineFiles: base, margin: 0 })
    // '02_B.md' sorts before '02_B/…', i.e. into the range of '01_A.md', so that file is
    // included as well; its unmatched sections are trimmed by the section-aligned diff.
    assert.deepStrictEqual(sel, ps(['01_A.md', '02_B/00_B.md', '02_B/01_X.md', '02_B/02_Y.md']))
  })

  test('window of new files between two baseline files', () => {
    const sel = selectBaselineWindow({ windowFiles: ps(['03a_New.md']), nextFile: p('04_D.md'), baselineFiles: baseline, margin: 0 })
    // 03_C covers [03_C, 04_D) which contains 03a_New
    assert.deepStrictEqual(sel, ps(['03_C.md']))
  })

  test('crawls outwards to the heading anchors after renumbering', () => {
    // Before the freeze, three new sections were inserted at the front: old 02_B is now 05_B
    const current = { '05_B.md': '# x Bravo\n\nText', '06_C.md': '# x Charlie\n\nText' }
    const base = { '02_B.md': '# x Bravo', '03_C.md': '# x Charlie', '05_E.md': '# x Echo', '06_F.md': '# x Foxtrot' }
    const sel = selectBaselineWindow({
      windowFiles: ps(['05_B.md', '06_C.md']),
      nextFile: p('07_D.md'),
      baselineFiles: baseline,
      readCurrent: reader(current),
      readBaseline: reader(base),
      margin: 0,
    })
    assert.deepStrictEqual(sel, ps(['02_B.md', '03_C.md', '04_D.md', '05_E.md', '06_F.md']))
  })

  test('crawling is bounded by maxCrawl', () => {
    const current = { '07_G.md': '# x Alpha' }
    const base = { '01_A.md': '# x Alpha' }
    const sel = selectBaselineWindow({
      windowFiles: ps(['07_G.md']), nextFile: null, baselineFiles: baseline,
      readCurrent: reader(current), readBaseline: reader(base), margin: 0, maxCrawl: 3,
    })
    assert.deepStrictEqual(sel, ps(['07_G.md']))
  })

  test('empty inputs', () => {
    assert.deepStrictEqual(selectBaselineWindow({ windowFiles: [], baselineFiles: baseline }), [])
    assert.deepStrictEqual(selectBaselineWindow({ windowFiles: ps(['01_A.md']), baselineFiles: [] }), [])
  })
})
