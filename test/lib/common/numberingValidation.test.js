const { test, describe } = require('node:test')
const assert = require('assert')
const path = require('path')
const { validateSectionNumbers, findSectionNumberConflicts } = require('../../../lib/common/specProcessor')
const { Md2Html } = require('../../../lib/md2html/md2html')

const ROOT = path.resolve('/spec')
const F = (rel) => path.join(ROOT, rel)
const OVERVIEW = F('05_Arch/01_Overview.md')     // derives 5.1
const API = F('05_Arch/03_Interfaces/01_API.md')  // derives 5.3.1

/** Applies a diagnostic's fix to the source text. */
function applyFix(text, d) {
  const lines = text.split('\n')
  const l = lines[d.line]
  lines[d.line] = l.slice(0, d.startCol) + d.fix.newText + l.slice(d.endCol)
  return lines.join('\n')
}

describe('validateSectionNumbers', () => {

  test('valid file → no diagnostics', () => {
    const md = '## x.x Overview\n\n### x.x.1 Details\n\n### x.x.1a Inserted\n\nTable x.x.x-1: T\n\n| A |\n|---|\n| 1 |'
    assert.deepStrictEqual(validateSectionNumbers(md, OVERVIEW, ROOT), [])
  })

  test('no spec root → no diagnostics', () => {
    assert.deepStrictEqual(validateSectionNumbers('## 2.3 Manual', OVERVIEW, ''), [])
  })

  test('heading level does not match placeholder level', () => {
    const md = '### x.x.x API\n\n### x.x.x.1 Wrong'
    const ds = validateSectionNumbers(md, API, ROOT)
    assert.strictEqual(ds.length, 1)
    const d = ds[0]
    assert.strictEqual(d.code, 'headingLevelMismatch')
    assert.strictEqual(d.line, 2)
    assert.strictEqual(d.startCol, 0)
    assert.strictEqual(d.endCol, 3)
    assert.match(d.message, /Heading level '###' \(3\) does not match the level of section number 'x\.x\.x\.1' \(4\)/)
    assert.strictEqual(applyFix(md, d), '### x.x.x API\n\n#### x.x.x.1 Wrong')
  })

  test('placeholder depth does not match the file path', () => {
    const md = '## x.x API'
    const ds = validateSectionNumbers(md, API, ROOT)
    const d = ds.find(x => x.code === 'placeholderDepth')
    assert.ok(d, JSON.stringify(ds))
    assert.match(d.message, /'x\.x' has 2 x-component\(s\), but the file path derives section number '5\.3\.1' with 3 level\(s\)/)
    assert.deepStrictEqual([d.startCol, d.endCol], [3, 6])
    assert.strictEqual(applyFix(md, d), '## x.x.x API')
  })

  test('heading above the file level', () => {
    const ds = validateSectionNumbers('# x Big', OVERVIEW, ROOT)
    assert.deepStrictEqual(ds.map(d => d.code).sort(), ['headingLevelAboveFile', 'placeholderDepth'])
    assert.match(ds.find(d => d.code === 'headingLevelAboveFile').message, /at least '##'/)
  })

  test('manual section number with placeholder suggestion', () => {
    const md = '## x.x Overview\n### 5.1.3 Manual'
    const [d] = validateSectionNumbers(md, OVERVIEW, ROOT)
    assert.strictEqual(d.code, 'manualSectionNumber')
    assert.deepStrictEqual([d.line, d.startCol, d.endCol], [1, 4, 9])
    assert.strictEqual(applyFix(md, d), '## x.x Overview\n### x.x.3 Manual')
  })

  test('second heading at file level', () => {
    const [d] = validateSectionNumbers('## x.x First\n\n## x.x Second', OVERVIEW, ROOT)
    assert.strictEqual(d.code, 'duplicateFileLevelHeading')
    assert.strictEqual(d.line, 2)
    assert.strictEqual(d.fix, null)
  })

  test('file without derivable number', () => {
    const [d] = validateSectionNumbers('## x.x Title', F('annex/notes.md'), ROOT)
    assert.strictEqual(d.code, 'noDerivedSectionNumber')
    assert.deepStrictEqual([d.startCol, d.endCol], [3, 6])
  })

  test('caption placeholder level mismatch with fix', () => {
    const md = '## x.x Overview\n### x.x.1 Details\n\nTable x.x-1: Wrong\n\n| A |\n|---|\n| 1 |'
    const [d] = validateSectionNumbers(md, OVERVIEW, ROOT)
    assert.strictEqual(d.code, 'captionPlaceholderDepth')
    assert.deepStrictEqual([d.line, d.startCol, d.endCol], [3, 6, 9])
    assert.match(d.message, /current section '5\.1\.1' has 3/)
    assert.ok(applyFix(md, d).includes('Table x.x.x-1: Wrong'))
  })

  test('caption before any heading', () => {
    const [d] = validateSectionNumbers('Figure x.x-1: Early', OVERVIEW, ROOT)
    assert.strictEqual(d.code, 'captionWithoutSection')
    assert.deepStrictEqual([d.line, d.startCol, d.endCol], [0, 7, 10])
  })

  test('CRLF input gives the same positions', () => {
    const ds = validateSectionNumbers('### x.x.x API\r\n\r\n### x.x.x.1 Wrong', API, ROOT)
    assert.strictEqual(ds[0].line, 2)
  })
})

describe('numbering errors in HTML', () => {

  test('heading with error gets data-numbering-error and the message as title', () => {
    const h = new Md2Html({ specRootPath: ROOT })
    const html = h.renderBody('### x.x.x.1 Wrong', false, null, API)
    assert.match(html, /<h3 data-numbering-error="" title="Heading level &#39;###&#39; \(3\)|<h3 data-numbering-error="" title="Heading level '###' \(3\)/)
    assert.ok(html.includes('E.R.R.O.R'), 'marker stays visible')
  })

  test('caption error is attached to its paragraph', () => {
    const h = new Md2Html({ specRootPath: ROOT })
    const html = h.renderBody('Figure x.x-1: Early\n', false, null, OVERVIEW)
    assert.match(html, /<p data-numbering-error="" title="Cannot resolve caption placeholder/)
  })

  test('valid headings carry no error attribute', () => {
    const h = new Md2Html({ specRootPath: ROOT })
    const html = h.renderBody('## x.x Overview', false, null, OVERVIEW)
    assert.ok(!html.includes('data-numbering-error'))
  })
})

describe('findSectionNumberConflicts', () => {

  test('no conflicts in a clean tree (00 files and suffixes are fine)', () => {
    const files = ['01_A/00_H.md', '01_A/01_X.md', '01_A/01a_Y.md', '02_B.md'].map(F)
    assert.deepStrictEqual(findSectionNumberConflicts(files, ROOT), [])
  })

  test('two files with the same number in one folder', () => {
    const files = ['05_Arch/01_Overview.md', '05_Arch/01_Other.md', '05_Arch/02_Next.md'].map(F)
    const [c] = findSectionNumberConflicts(files, ROOT)
    assert.strictEqual(c.sectionNumber, '5.1')
    assert.deepStrictEqual(c.entries.map(e => path.basename(e.path)).sort(), ['01_Other.md', '01_Overview.md'])
  })

  test('file left next to the folder it was split into', () => {
    const files = ['05_Arch/02_Topic.md', '05_Arch/02_Topic/00_H.md', '05_Arch/02_Topic/01_Sub.md'].map(F)
    const [c] = findSectionNumberConflicts(files, ROOT)
    assert.strictEqual(c.sectionNumber, '5.2')
    const folder = c.entries.find(e => e.isFolder)
    assert.strictEqual(folder.files.length, 2)
    assert.ok(c.entries.some(e => !e.isFolder && e.path === F('05_Arch/02_Topic.md')))
  })

  test('same suffixed number twice', () => {
    const files = ['01a_X.md', '01a_Y.md', '01b_Z.md'].map(F)
    const [c] = findSectionNumberConflicts(files, ROOT)
    assert.strictEqual(c.sectionNumber, '1a')
  })
})
