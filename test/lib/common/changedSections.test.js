const { test, describe } = require('node:test')
const assert = require('assert')
const path = require('path')
const { omitUnchangedSections } = require('../../../lib/common/changedSections')
const { concatenateFiles, collectFiles } = require('../../../lib/common/specProcessor')
const { Md2Html } = require('../../../lib/md2html/md2html')

const ROOT = path.resolve('/spec')

/** Concatenates a { relPath: markdown } map like the exports do. */
function spec(files) {
  const abs = Object.keys(files).sort().map(rel => path.join(ROOT, rel))
  return concatenateFiles(abs, (f) => files[path.relative(ROOT, f).replace(/\\/g, '/')], ROOT)
}

/** Resolved headings and omitted markers of a reduced version, in order. */
function outline(md) {
  const html = new Md2Html({ specRootPath: ROOT }).renderBody(md, false)
  const out = []
  const re = /<h\d[^>]*>([\s\S]*?)<\/h\d>|unmodified sections omitted/g
  let m
  while ((m = re.exec(html)) !== null) out.push(m[1] ? m[1].replace(/<[^>]*>/g, '') : '[omitted]')
  return out
}

const BASE = {
  '01_Scope.md': '# x Scope\n\nScope text.\n',
  '05_Arch/01_One.md': '## x.x One\n\nOne intro.\n\n### x.x.1 A\n\nText A.\n\n### x.x.2 B\n\nText B.\n',
  '05_Arch/02_Two.md': '## x.x Two\n\n### x.x.1 C\n\nText C.\n\n### x.x.2 D\n\nText D.\n',
  '06_Proc.md': '# x Proc\n\nProc text.\n',
}

describe('omitUnchangedSections', () => {

  test('3 changed sub-sections in 2 files: only those are kept, separated by omitted markers', () => {
    const current = {
      ...BASE,
      '05_Arch/01_One.md': '## x.x One\n\nOne intro.\n\n### x.x.1 A\n\nText A changed.\n\n### x.x.2 B\n\nText B changed.\n',
      '05_Arch/02_Two.md': '## x.x Two\n\n### x.x.1 C\n\nText C.\n\n### x.x.2 D\n\nText D changed.\n',
    }
    const { contents, keptSections } = omitUnchangedSections([spec(BASE), spec(current)], { specRoot: ROOT })
    assert.strictEqual(keptSections, 3)
    const expected = ['[omitted]', '5.1.1 A', '5.1.2 B', '[omitted]', '5.2.2 D', '[omitted]']
    assert.deepStrictEqual(outline(contents[0]), expected)
    assert.deepStrictEqual(outline(contents[1]), expected)
    assert.ok(contents[1].includes('Text B changed.') && contents[0].includes('Text B.'))
    assert.ok(!contents[1].includes('Text C.'), 'unchanged sub-section omitted')
  })

  test('added and deleted sections are kept with their position', () => {
    const current = {
      ...BASE,
      '05_Arch/01_One.md': '## x.x One\n\nOne intro.\n\n### x.x.1 A\n\nText A.\n\n### x.x.1a New\n\nNew text.\n\n### x.x.2 B\n\nText B.\n',
      '05_Arch/02_Two.md': '## x.x Two\n\n### x.x.2 D\n\nText D.\n',
    }
    const { contents } = omitUnchangedSections([spec(BASE), spec(current)], { specRoot: ROOT })
    // Each change stays at its own position: the new 5.1.1a after 5.1.1, the deleted
    // 5.2.1 in file 02_Two; separators of the other version's sections run together
    assert.deepStrictEqual(outline(contents[0]), ['[omitted]', '5.2.1 C', '[omitted]'])
    assert.deepStrictEqual(outline(contents[1]), ['[omitted]', '5.1.1a New', '[omitted]'])
    assert.ok(contents[1].includes('New text.'))
    assert.ok(contents[0].includes('Text C.'))
  })

  test('more than two versions: a section changed between any two versions is kept in all', () => {
    const v2 = { ...BASE, '06_Proc.md': '# x Proc\n\nProc text v2.\n' }
    const v3 = { ...v2, '01_Scope.md': '# x Scope\n\nScope text v3.\n' }
    const { contents } = omitUnchangedSections([spec(BASE), spec(v2), spec(v3)], { specRoot: ROOT })
    for (const c of contents) assert.deepStrictEqual(outline(c), ['1 Scope', '[omitted]', '6 Proc'])
  })

  test('section numbers stay derived from the original file paths', () => {
    const current = { ...BASE, '05_Arch/02_Two.md': BASE['05_Arch/02_Two.md'].replace('Text C.', 'Text C!') }
    const { contents } = omitUnchangedSections([spec(BASE), spec(current)], { specRoot: ROOT })
    assert.deepStrictEqual(outline(contents[1]), ['[omitted]', '5.2.1 C', '[omitted]'])
  })

  test('no changes at all: only a single omitted marker', () => {
    const { contents, keptSections } = omitUnchangedSections([spec(BASE), spec(BASE)], { specRoot: ROOT })
    assert.strictEqual(keptSections, 0)
    assert.deepStrictEqual(outline(contents[0]), ['[omitted]'])
  })

  test('renumbered sections (same source text, new derived number) are kept as changed', () => {
    // A new 5.2 shifts "Two" from 5.2 to 5.3; its markdown is unchanged
    const current = {
      '01_Scope.md': BASE['01_Scope.md'],
      '05_Arch/01_One.md': BASE['05_Arch/01_One.md'],
      '05_Arch/02_New.md': '## x.x New\n\nNew text.\n',
      '05_Arch/03_Two.md': BASE['05_Arch/02_Two.md'],
      '06_Proc.md': BASE['06_Proc.md'],
    }
    const { contents } = omitUnchangedSections([spec(BASE), spec(current)], { specRoot: ROOT })
    assert.deepStrictEqual(outline(contents[0]), ['[omitted]', '5.2 Two', '5.2.1 C', '5.2.2 D', '[omitted]'])
    assert.deepStrictEqual(outline(contents[1]), ['[omitted]', '5.2 New', '5.3 Two', '5.3.1 C', '5.3.2 D', '[omitted]'])
  })

  test('heading title changed: kept in both versions and matched by its number', () => {
    const current = { ...BASE, '05_Arch/01_One.md': BASE['05_Arch/01_One.md'].replace('### x.x.2 B', '### x.x.2 Bravo') }
    const { contents } = omitUnchangedSections([spec(BASE), spec(current)], { specRoot: ROOT })
    assert.deepStrictEqual(outline(contents[0]), ['[omitted]', '5.1.2 B', '[omitted]'])
    assert.deepStrictEqual(outline(contents[1]), ['[omitted]', '5.1.2 Bravo', '[omitted]'])
  })

  test('existing omitted markers of a partial selection are merged, not duplicated', () => {
    const { insertOmittedMarkers } = require('../../../lib/common/specProcessor')
    const selected = ['05_Arch/01_One.md', '05_Arch/02_Two.md']
    const files = (map) => Object.fromEntries(selected.map(k => [k, map[k]]))
    const all = Object.keys(BASE).sort().map(r => path.join(ROOT, r))
    const sel = selected.map(r => path.join(ROOT, r))
    const current = { ...BASE, '05_Arch/02_Two.md': BASE['05_Arch/02_Two.md'].replace('Text D.', 'Text D!') }
    const withMarkers = (map) => insertOmittedMarkers(spec(files(map)), sel, all)
    const { contents } = omitUnchangedSections([withMarkers(BASE), withMarkers(current)], { specRoot: ROOT })
    assert.deepStrictEqual(outline(contents[1]), ['[omitted]', '5.2.2 D', '[omitted]'])
  })
})

describe('exportHtml with omitUnchangedSections', () => {
  const fs = require('fs')
  const os = require('os')
  const { execFileSync } = require('child_process')
  const { exportHtml } = require('../../../lib/md2html/exportHtml')
  const git = (cwd, args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()

  test('HTML diff of the whole spec root contains only the changed sub-sections', () => {
    const repoRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-only-changed-'))
    const out = path.join(repoRoot, 'out.html')
    try {
      git(repoRoot, ['init', '-q', '-b', 'main'])
      git(repoRoot, ['config', 'user.email', 't@t.com'])
      git(repoRoot, ['config', 'user.name', 't'])
      git(repoRoot, ['config', 'commit.gpgsign', 'false'])
      git(repoRoot, ['config', 'core.autocrlf', 'false'])
      const specRoot = path.join(repoRoot, 'spec')
      const write = (files) => {
        for (const [rel, text] of Object.entries(files)) {
          fs.mkdirSync(path.dirname(path.join(specRoot, rel)), { recursive: true })
          fs.writeFileSync(path.join(specRoot, rel), text)
        }
      }
      write(BASE)
      git(repoRoot, ['add', '.'])
      git(repoRoot, ['commit', '-q', '-m', 'base'])
      write({ '05_Arch/02_Two.md': BASE['05_Arch/02_Two.md'].replace('Text D.', 'Text D changed.') })

      const result = exportHtml({
        inputPaths: [specRoot], outputPath: out, specRoot, repoRoot,
        baseCommit: 'HEAD', compareCommit: 'local', omitUnchangedSections: true,
      })
      const html = fs.readFileSync(out, 'utf8')
      assert.strictEqual(result.keptSections, 1)
      assert.ok(html.includes('5.2.2 D') && /<ins[^>]*>[^<]*changed/.test(html), 'changed section with its change')
      assert.ok(!html.includes('Text C.') && !html.includes('Scope text.'), 'unchanged sections omitted')
      assert.strictEqual((html.match(/unmodified sections omitted/g) || []).length, 2, 'separator before and after')
      // The separators exist identically in both versions, so they are not marked as changes
      assert.ok(!/<(ins|del)\b[^>]*>\s*(<div[^>]*>\s*)?=== unmodified/.test(html), 'separator not wrapped in ins/del')
      assert.ok(!/<div[^>]*>\s*<(ins|del)\b[^>]*>=== unmodified/.test(html), 'separator text not marked')
    } finally {
      fs.rmSync(repoRoot, { recursive: true, force: true })
    }
  })
})

describe('DOCX of reduced versions', () => {
  test('Md2Docx renders the kept sections with derived numbers and the separators', async () => {
    const fs = require('fs')
    const os = require('os')
    const JSZip = require('jszip')
    const { Md2Docx } = require('../../../lib/md2docx/md2docx')
    const current = { ...BASE, '05_Arch/02_Two.md': BASE['05_Arch/02_Two.md'].replace('Text D.', 'Text D changed.') }
    const { contents } = omitUnchangedSections([spec(BASE), spec(current)], { specRoot: ROOT })
    const docxPath = path.join(os.tmpdir(), `sp-only-changed-${Date.now()}.docx`)
    try {
      await new Md2Docx({ specRootPath: ROOT, updateFields: false }).convert(contents[1], docxPath, ROOT)
      const xml = await (await JSZip.loadAsync(fs.readFileSync(docxPath))).file('word/document.xml').async('string')
      const text = xml.replace(/<[^>]+>/g, '')
      assert.ok(text.includes('5.2.2') && text.includes('Text D changed.'), 'kept section with derived number')
      assert.ok(!text.includes('Text C.') && !text.includes('Scope text.'), 'unchanged sections omitted')
      assert.strictEqual((text.match(/unmodified sections omitted/g) || []).length, 2)
      assert.ok(!text.includes('E.R.R.O.R'))
    } finally {
      if (fs.existsSync(docxPath)) fs.unlinkSync(docxPath)
    }
  })
})
