const { test, describe } = require('node:test')
const assert = require('assert')
const fs = require('fs')
const os = require('os')
const path = require('path')
const JSZip = require('jszip')
const { Md2Html } = require('../../../lib/md2html/md2html')
const { Md2Docx } = require('../../../lib/md2docx/md2docx')
const { concatenateFiles } = require('../../../lib/common/specProcessor')
const { checkLinks } = require('../../../lib/common/linkChecker')
const {
  parseReferenceFragment, referenceAnchor, collectFileReferences, collectReferenceTargets, buildReferenceLink,
} = require('../../../lib/common/references')

const FILES = {
  '04 Blocks/01 Paragraphs.md': [
    '## x.x Paragraphs',
    '',
    'See clause [x](03%20Diagrams.md#x.x.1), [x](03%20Diagrams.md#Figure-x.x.1-2), [the table](#Table-x.x-1) and [x](<03 Diagrams.md#Figure x.x.1-1>).',
    '',
    'Table x.x-1: Own table',
    '',
    '| A |',
    '|---|',
    '| 1 |',
    '',
    'Broken: [x](#x.x.9) and [x](03%20Diagrams.md#Table-x.x.1-1); normal [link](03%20Diagrams.md) and [anchor](#intro).',
  ].join('\n'),
  '04 Blocks/03 Diagrams.md': [
    '## x.x Diagrams',
    '',
    '### x.x.1 Mermaid',
    '',
    '![a](a.png)',
    '',
    'Figure x.x.x-1: First',
    '',
    '![b](b.png)',
    '',
    'Figure x.x.x-2: Second',
    '',
    '### x.x.2 Other',
    '',
    '![c](c.png)',
    '',
    'Figure x.x.x-1: Third (same caption placeholder, other section)',
  ].join('\n'),
}

function makeSpec() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-refs-'))
  for (const [rel, text] of Object.entries(FILES)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
    fs.writeFileSync(path.join(root, rel), text)
  }
  const files = Object.keys(FILES).sort().map(r => path.join(root, r))
  return { root, files, content: concatenateFiles(files, undefined, root) }
}

describe('reference syntax', () => {
  test('parseReferenceFragment', () => {
    assert.deepStrictEqual(parseReferenceFragment('x.x.1'), { kind: 'heading', key: 'x.x.1' })
    assert.deepStrictEqual(parseReferenceFragment('x.x.1a.2'), { kind: 'heading', key: 'x.x.1a.2' })
    assert.deepStrictEqual(parseReferenceFragment('Figure-x.x.1-2'), { kind: 'figure', key: 'Figure-x.x.1-2' })
    assert.deepStrictEqual(parseReferenceFragment('table%20x.x-1a'), { kind: 'table', key: 'Table-x.x-1a' })
    assert.strictEqual(parseReferenceFragment('intro'), null)
    assert.strictEqual(parseReferenceFragment('5.3.1'), null)
  })

  test('anchors are valid HTML ids and DOCX bookmark names', () => {
    assert.strictEqual(referenceAnchor('heading', '5.3.1a'), 'sec_5_3_1a')
    assert.strictEqual(referenceAnchor('figure', '5.3.1-2'), 'fig_5_3_1_2')
    assert.strictEqual(referenceAnchor('table', '5.1-1'), 'tab_5_1_1')
  })

  test('targets of a file: caption keys use the enclosing heading, so they are unique', () => {
    const { root, files } = makeSpec()
    try {
      const refs = collectFileReferences(fs.readFileSync(files[1], 'utf8'), files[1], root)
      assert.deepStrictEqual(refs.map(r => [r.kind, r.key, r.number, r.title, r.line]), [
        ['heading', 'x.x', '4.3', 'Diagrams', 0],
        ['heading', 'x.x.1', '4.3.1', 'Mermaid', 2],
        ['figure', 'Figure-x.x.1-1', '4.3.1-1', 'First', 6],
        ['figure', 'Figure-x.x.1-2', '4.3.1-2', 'Second', 10],
        ['heading', 'x.x.2', '4.3.2', 'Other', 12],
        ['figure', 'Figure-x.x.2-1', '4.3.2-1', 'Third (same caption placeholder, other section)', 16],
      ])
      assert.strictEqual(collectReferenceTargets(root).length, 8)
    } finally {
      fs.rmSync(root, { recursive: true, force: true })
    }
  })

  test('buildReferenceLink: relative, URL-encoded path; same file without path', () => {
    const a = path.resolve('/spec/04 Blocks/01 Paragraphs.md')
    const b = path.resolve('/spec/05 Other/02 Some file.md')
    assert.strictEqual(buildReferenceLink({ file: b, key: 'Figure-x.x.1-2' }, a), '[x](../05%20Other/02%20Some%20file.md#Figure-x.x.1-2)')
    assert.strictEqual(buildReferenceLink({ file: a, key: 'x.x.1' }, a), '[x](#x.x.1)')
  })
})

describe('references in HTML', () => {
  test('links point to anchors of the targets; "x" becomes the resolved number', () => {
    const { root, content } = makeSpec()
    try {
      const html = new Md2Html({ specRootPath: root }).renderBody(content, false)
      assert.match(html, /<a href="#sec_4_3_1"[^>]*>4\.3\.1<\/a>/)
      assert.match(html, /<a href="#fig_4_3_1_2"[^>]*>Figure 4\.3\.1-2<\/a>/)
      assert.match(html, /<a href="#tab_4_1_1"[^>]*>the table<\/a>/, 'own link text is kept')
      assert.match(html, /<a href="#fig_4_3_1_1"[^>]*>Figure 4\.3\.1-1<\/a>/, 'angle-bracket destination with space')
      assert.match(html, /<h3 id="sec_4_3_1"/)
      assert.match(html, /<p [^>]*id="fig_4_3_1_2"/)
      assert.match(html, /<p [^>]*id="tab_4_1_1"/)
      assert.match(html, /<a href="#x\.x\.9" class="broken-ref" title="Reference target not found: #x\.x\.9">E\.R\.R\.O\.R x\.x\.9<\/a>/)
      assert.match(html, /class="broken-ref"[^>]*>E\.R\.R\.O\.R Table-x\.x\.1-1<\/a>/)
      assert.match(html, /<a href="03%20Diagrams\.md">link<\/a>/, 'normal links unchanged')
      assert.match(html, /<a href="#intro">anchor<\/a>/)
    } finally {
      fs.rmSync(root, { recursive: true, force: true })
    }
  })

  test('single-file render (preview window): targets in other files are read from disk', () => {
    const { root, files } = makeSpec()
    try {
      const html = new Md2Html({ specRootPath: root }).renderBody(fs.readFileSync(files[0], 'utf8'), false, null, files[0])
      assert.match(html, /<a href="#fig_4_3_1_2" data-ref-file="[^"]*03 Diagrams\.md" data-ref-line="10">Figure 4\.3\.1-2<\/a>/)
    } finally {
      fs.rmSync(root, { recursive: true, force: true })
    }
  })
})

describe('references in DOCX', () => {
  test('bookmarks on numbered headings/captions and internal hyperlinks', async () => {
    const { root, files, content } = makeSpec()
    const out = path.join(os.tmpdir(), `sp-refs-${Date.now()}.docx`)
    try {
      await new Md2Docx({ specRootPath: root, updateFields: false }).convert(content, out, path.dirname(files[0]))
      const xml = await (await JSZip.loadAsync(fs.readFileSync(out))).file('word/document.xml').async('string')
      const bookmarks = [...xml.matchAll(/<w:bookmarkStart [^>]*w:name="([^"]+)"/g)].map(m => m[1])
      for (const b of ['sec_4_1', 'tab_4_1_1', 'sec_4_3_1', 'fig_4_3_1_1', 'fig_4_3_1_2', 'fig_4_3_2_1']) assert.ok(bookmarks.includes(b), b)
      const links = [...xml.matchAll(/<w:hyperlink [^>]*w:anchor="([^"]+)"[^>]*>([\s\S]*?)<\/w:hyperlink>/g)].map(m => [m[1], m[2].replace(/<[^>]+>/g, '')])
      assert.deepStrictEqual(links, [['sec_4_3_1', '4.3.1'], ['fig_4_3_1_2', 'Figure 4.3.1-2'], ['tab_4_1_1', 'the table'], ['fig_4_3_1_1', 'Figure 4.3.1-1'], ['intro', 'anchor']])
      assert.ok(xml.replace(/<[^>]+>/g, '').includes('E.R.R.O.R x.x.9'), 'unresolved reference visible')
    } finally {
      if (fs.existsSync(out)) fs.unlinkSync(out)
      fs.rmSync(root, { recursive: true, force: true })
    }
  })
})

describe('references in the link check', () => {
  test('unresolved targets and references with a space are reported', () => {
    const { root } = makeSpec()
    try {
      fs.appendFileSync(path.join(root, '04 Blocks/01 Paragraphs.md'), '\n\nBad: [x](03%20Diagrams.md#Figure x.x.x-1).\n')
      const r = checkLinks({ specRoot: root })
      const refProblems = r.problems.filter(p => p.problem !== 'missing') // (the fixture's images do not exist)
      assert.deepStrictEqual(refProblems.map(p => p.problem), ['missingReference', 'missingReference', 'invalidReference'])
      assert.match(refProblems[0].message, /Heading 'x\.x\.9' in this file/)
      assert.match(refProblems[1].message, /Table caption 'Table-x\.x\.1-1' in 03 Diagrams\.md/)
      assert.match(refProblems[2].message, /contains a space/)
    } finally {
      fs.rmSync(root, { recursive: true, force: true })
    }
  })
})
