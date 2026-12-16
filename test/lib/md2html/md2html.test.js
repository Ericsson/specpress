const { test, describe } = require('node:test')
const assert = require('assert')
const { Md2Html } = require('../../../lib/md2html/md2html')

// --- constructor ---

describe('constructor', () => {

  test('uses defaults when no options provided', () => {
    const p = new Md2Html()
    assert.strictEqual(p.css, '')
    assert.ok(typeof p.mermaidConfig === 'string' && p.mermaidConfig.length > 0, 'mermaidConfig should be loaded from default')
    assert.deepStrictEqual(p.customRenderers, {})
    assert.strictEqual(p.fileResolver, null)
    assert.strictEqual(p.extraHeadContent, '')
    assert.strictEqual(p.md, null)
  })

  test('accepts all options', () => {
    const resolve = (p) => p
    const fileResolver = { resolveImageUri: resolve }
    const p = new Md2Html({
      css: 'body{}',
      mermaidConfig: '{"theme":"dark"}',
      customRenderers: { fence: '() => "x"' },
      fileResolver,
      extraHeadContent: '<script></script>'
    })
    assert.strictEqual(p.css, 'body{}')
    assert.strictEqual(p.mermaidConfig, '{"theme":"dark"}')
    assert.strictEqual(p.fileResolver, fileResolver)
    assert.strictEqual(p.extraHeadContent, '<script></script>')
  })

  // --- initMarkdown ---

})
describe('initMarkdown', () => {

  test('initializes md instance', () => {
    const p = new Md2Html()
    assert.strictEqual(p.md, null)
    p.initMarkdown()
    assert.ok(p.md !== null)
  })

  test('lazy init via renderBody', () => {
    const p = new Md2Html()
    p.renderBody('hello', false)
    assert.ok(p.md !== null)
  })

})
describe('renderBody', () => {

  test('renders basic markdown', () => {
    const p = new Md2Html()
    const result = p.renderBody('**bold**', false)
    assert.ok(result.includes('<strong>bold</strong>'))
  })

  test('renders headings', () => {
    const p = new Md2Html()
    const result = p.renderBody('# Title', false)
    assert.ok(result.includes('>Title</h1>'))
  })

  test('adds data-source-line when forPreview is true', () => {
    const p = new Md2Html()
    const result = p.renderBody('# Title\n\nParagraph', true)
    assert.ok(result.includes('data-source-line'))
  })

  test('omits data-source-line when forPreview is false', () => {
    const p = new Md2Html()
    const result = p.renderBody('# Title\n\nParagraph', false)
    assert.ok(!result.includes('data-source-line'))
  })

  test('renders mermaid fenced block', () => {
    const p = new Md2Html()
    const result = p.renderBody('```mermaid\ngraph TD\n```', false)
    // In export mode: rendered as inline SVG if browser available, else raw source
    assert.ok(result.includes('<div class="mermaid-figure">') || result.includes('<pre class="mermaid">'))
  })

  test('renders asn fenced block with highlighting', () => {
    const p = new Md2Html()
    const result = p.renderBody('```asn\nDEFINITIONS\n```', false)
    assert.ok(result.includes('<pre class="asn">'))
    assert.ok(result.includes('asn-keyword'))
  })

  test('renders task lists', () => {
    const p = new Md2Html()
    const result = p.renderBody('- [ ] unchecked\n- [x] checked', false)
    assert.ok(result.includes('type="checkbox"'))
  })

  test('renders emoji', () => {
    const p = new Md2Html()
    const result = p.renderBody(':smile:', false)
    assert.ok(result.includes('\u{1F604}'))
  })

  // --- paragraph classes ---

})
describe('paragraph classes', () => {

  test('adds note class for NOTE: paragraph', () => {
    const p = new Md2Html()
    const result = p.renderBody('NOTE: important info', false)
    assert.ok(result.includes('class="note"'))
  })

  test('adds note class for **NOTE**: paragraph', () => {
    const p = new Md2Html()
    const result = p.renderBody('**NOTE**: important info', false)
    assert.ok(result.includes('class="note"'))
  })

  test('adds editors-note class', () => {
    const p = new Md2Html()
    const result = p.renderBody("Editor's Note: something", false)
    assert.ok(result.includes('class="editors-note"'))
  })

  test('adds editors-note class for bold variant', () => {
    const p = new Md2Html()
    const result = p.renderBody("**Editor's Note**: something", false)
    assert.ok(result.includes('class="editors-note"'))
  })

  test('adds table-caption class before table', () => {
    const p = new Md2Html()
    const result = p.renderBody('Table 1: My table\n\n| A | B |\n|---|---|\n| 1 | 2 |', false)
    assert.ok(result.includes('class="table-caption"'))
  })

  test('does not add table-caption when no table follows', () => {
    const p = new Md2Html()
    const result = p.renderBody('Table 1: No table here\n\nJust text', false)
    assert.ok(!result.includes('class="table-caption"'))
  })

  test('adds figure-caption class after fence', () => {
    const p = new Md2Html()
    const result = p.renderBody('```mermaid\ngraph TD\n```\n\nFigure 1: My diagram', false)
    assert.ok(result.includes('class="figure-caption"'))
  })

  // --- bullet list styles ---

})
describe('bullet list styles', () => {

  test('extracts bullet symbol from unordered list', () => {
    const p = new Md2Html()
    const result = p.renderBody('- 1> First item', false)
    assert.ok(result.includes('data-bullet="1&gt;"'))
    assert.ok(result.includes('list-style-type'))
  })

  test('does not modify ordered list items', () => {
    const p = new Md2Html()
    const result = p.renderBody('1. First item', false)
    assert.ok(!result.includes('data-bullet'))
  })

  // --- custom renderers ---

})
describe('custom renderers', () => {

  test('applies custom renderer', () => {
    const p = new Md2Html({
      customRenderers: {
        heading_open: '(tokens, idx) => "<h1 class=\\"custom\\">"'
      }
    })
    const result = p.renderBody('# Hello', false)
    assert.ok(result.includes('class="custom"'))
  })

  test('falls back on custom renderer error', () => {
    const p = new Md2Html({
      customRenderers: {
        heading_open: 'this is not valid javascript'
      }
    })
    const result = p.renderBody('# Hello', false)
    assert.ok(result.includes('<h1'))
    assert.ok(result.includes('>Hello</h1>'))
  })

  // --- wrapHtml ---

})
describe('wrapHtml', () => {

  test('produces complete HTML document', () => {
    const p = new Md2Html({ css: 'body{color:red}' })
    const result = p.wrapHtml('<p>hello</p>')
    assert.ok(result.startsWith('<!DOCTYPE html>'))
    assert.ok(result.includes('<body><p>hello</p></body>'))
    assert.ok(result.includes('body{color:red}'))
  })

  test('includes KaTeX CSS', () => {
    const p = new Md2Html()
    const result = p.wrapHtml('<p>test</p>')
    assert.ok(result.includes('.katex'))
  })

  test('includes extra head content', () => {
    const p = new Md2Html()
    const result = p.wrapHtml('<p>test</p>', '<script>alert(1)</script>')
    assert.ok(result.includes('<script>alert(1)</script>'))
  })

  // --- renderMarkdown ---

})
describe('renderMarkdown', () => {

  test('returns complete HTML with data-source-line', () => {
    const p = new Md2Html()
    const result = p.renderMarkdown('# Hello')
    assert.ok(result.startsWith('<!DOCTYPE html>'))
    assert.ok(result.includes('data-source-line'))
    assert.ok(result.includes('<h1'))
  })

  test('includes extraHeadContent', () => {
    const p = new Md2Html({ extraHeadContent: '<!-- sync -->' })
    const result = p.renderMarkdown('hello')
    assert.ok(result.includes('<!-- sync -->'))
  })

  // --- renderMarkdownForExport ---

})
describe('renderMarkdownForExport', () => {

  test('returns complete HTML without data-source-line', () => {
    const p = new Md2Html()
    const result = p.renderMarkdownForExport('# Hello')
    assert.ok(result.startsWith('<!DOCTYPE html>'))
    assert.ok(!result.includes('data-source-line'))
    assert.ok(result.includes('<h1'))
  })

  test('does not include extraHeadContent', () => {
    const p = new Md2Html({ extraHeadContent: '<!-- sync -->' })
    const result = p.renderMarkdownForExport('hello')
    assert.ok(!result.includes('<!-- sync -->'))
  })

  test('embeds CSS in export', () => {
    const p = new Md2Html({ css: '.test{margin:0}' })
    const result = p.renderMarkdownForExport('hello')
    assert.ok(result.includes('.test{margin:0}'))
  })

  // --- image resolution ---

})
describe('image resolution', () => {

  test('does not resolve images when no resolveImageUri', () => {
    const p = new Md2Html()
    const result = p.renderBody('![alt](img.png)', true, '/some/dir')
    assert.ok(result.includes('src="img.png"'))
  })

  test('does not resolve images when file does not exist', () => {
    const p = new Md2Html({ fileResolver: { resolveImageUri: () => 'resolved', exists: () => false } })
    const result = p.renderBody('![alt](img.png)', false, '/some/dir')
    assert.ok(result.includes('src="img.png"'))
  })

  test('skips http URLs', () => {
    const p = new Md2Html({ fileResolver: { resolveImageUri: () => 'resolved', exists: () => true } })
    const result = p.renderBody('![alt](http://example.com/img.png)', true, '/some/dir')
    assert.ok(result.includes('src="http://example.com/img.png"'))
  })

  test('skips https URLs', () => {
    const p = new Md2Html({ fileResolver: { resolveImageUri: () => 'resolved', exists: () => true } })
    const result = p.renderBody('![alt](https://example.com/img.png)', true, '/some/dir')
    assert.ok(result.includes('src="https://example.com/img.png"'))
  })

  test('skips data URIs', () => {
    const p = new Md2Html({ fileResolver: { resolveImageUri: () => 'resolved', exists: () => true } })
    const result = p.renderBody('![alt](data:image/png;base64,abc)', true, '/some/dir')
    assert.ok(result.includes('src="data:image/png;base64,abc"'))
  })

  // ── Italic/bold text interactions ─────────────────────────────

})
describe('italic/bold text interactions', () => {

  test('NOTE with italic content gets note class', () => {
    const p = new Md2Html({})
    const result = p.renderBody('NOTE: *italic* content\n', false)
    assert.ok(result.includes('class="note"'))
  })

  test('**NOTE**: bold keyword gets note class', () => {
    const p = new Md2Html({})
    const result = p.renderBody('**NOTE**: bold note\n', false)
    assert.ok(result.includes('class="note"'))
  })

  test('*Editor*\'s Note gets editors-note class', () => {
    const p = new Md2Html({})
    const result = p.renderBody("*Editor*\u2019s Note: fix this\n", false)
    assert.ok(result.includes('class="editors-note"'))
  })

  test('EXAMPLE with italic content gets example class', () => {
    const p = new Md2Html({})
    const result = p.renderBody('EXAMPLE: *italic* example\n', false)
    assert.ok(result.includes('class="example"'))
  })

  test('NOTE inside table cell with italic gets table-note class', () => {
    const p = new Md2Html({})
    const result = p.renderBody('| A |\n|---|\n| NOTE: *italic* cell |\n', false)
    assert.ok(result.includes('class="table-note"'))
  })

})
describe('front page and CR cover page inclusion', () => {

  test('renderBody with frontPageData includes standard front page', () => {
    const p = new Md2Html()
    const fpData = { SPEC_NUMBER: '38.999', VERSION: '1.0.0', DATE: '2025-01-01', TITLE: 'Test Spec' }
    const result = p.renderBody('Hello\n', false, null, null, null, fpData)
    assert.ok(result.includes('38.999'), 'should include standard front page')
  })

  test('renderBody with crCoverPageData includes CR cover page (not front page)', () => {
    const p = new Md2Html()
    const fpData = { SPEC_NUMBER: '38.999', VERSION: '1.0.0' }
    const crData = {
      'TDoc Number': 'R2-001', Specification: '38.331', 'Current version': '1.0.0',
      CR: 1, rev: 1, Affected: {}, Title: 'Test', 'Source to WG': ['Ericsson'],
      'Source to TSG': [], 'Work item code': [], Category: 'B',
      'Reason for change': '', 'Summary of change': '', 'Consequences if not approved': '',
      'Clauses affected': [], 'Other specs affected': {}, 'Other comments': ''
    }
    const result = p.renderBody('Hello\n', false, null, null, null, fpData, crData)
    assert.ok(result.includes('CHANGE REQUEST'), 'should include CR cover page')
    assert.ok(!result.includes('38.999'), 'should NOT include standard front page')
  })

  test('renderBody with null frontPageData and crCoverPageData does not include any cover page', () => {
    const p = new Md2Html()
    const crData = {
      'TDoc Number': 'R2-001', Specification: '38.331', 'Current version': '1.0.0',
      CR: 1, rev: 1, Affected: {}, Title: 'Test', 'Source to WG': ['Ericsson'],
      'Source to TSG': [], 'Work item code': [], Category: 'B',
      'Reason for change': '', 'Summary of change': '', 'Consequences if not approved': '',
      'Clauses affected': [], 'Other specs affected': {}, 'Other comments': ''
    }
    // Pass crData but no frontPageData — CR cover page is included
    const result = p.renderBody('Hello\n', false, null, null, null, null, crData)
    assert.ok(result.includes('CHANGE REQUEST'), 'should include CR cover page when passed')
  })

  test('renderBody with no frontPageData and no crCoverPageData includes no cover page', () => {
    const p = new Md2Html()
    const result = p.renderBody('Hello\n', false, null, null, null, null, null)
    assert.ok(!result.includes('CHANGE REQUEST'), 'no CR cover page')
    assert.ok(!result.includes('front-page'), 'no front page')
  })

})

// --- paragraphs interrupting a bullet list ---

describe('paragraphs between nested bullets', () => {
  const render = (md) => new Md2Html().renderBody(md, false)

  test('NOTE indented to keep the following 2> bullets nested is marked for body-level display', () => {
    const md = [
      '- 1> for each stored version of a SIB:',
      '',
      '  - 2> first condition',
      '',
      '  NOTE: This is a note in the middle of a table.',
      '',
      '  - 2> second condition',
    ].join('\n')
    const html = render(md)
    assert.match(html, /<p data-list-depth="1" class="note">NOTE: This is a note in the middle of a table\.<\/p>/)
    // The bullet texts themselves are not marked
    assert.ok(!/data-list-depth="\d"[^>]*>for each/.test(html))
    assert.ok(!/data-list-depth="\d"[^>]*>first condition/.test(html))
  })

  test('depth counts the enclosing bullet levels; Editor\'s Notes and plain paragraphs too', () => {
    const md = [
      '- 1> a',
      '',
      '  - 2> b',
      '',
      '    Editor\'s Note: FFS.',
      '',
      '    - 3> c',
      '',
      '    Plain text.',
    ].join('\n')
    const html = render(md)
    assert.match(html, /<p data-list-depth="2" class="editors-note">Editor's Note: FFS\.<\/p>/)
    assert.match(html, /<p data-list-depth="2">Plain text\.<\/p>/)
  })

  test('without a blank line the NOTE is a continuation line of the bullet (Markdown rules), not marked', () => {
    const html = render('- 1> a\n  - 2> b\n  NOTE: x\n  - 2> c')
    assert.ok(!html.includes('data-list-depth'))
  })

  test('paragraphs in ordered lists and outside lists are not marked', () => {
    assert.ok(!render('1. a\n\n   NOTE: x\n').includes('data-list-depth'))
    assert.ok(!render('NOTE: x\n\n- 1> a\n').includes('data-list-depth'))
  })

  test('3gpp.css cancels one list level per depth', () => {
    const css = require('fs').readFileSync(require.resolve('../../../lib/css/3gpp.css'), 'utf8')
    assert.match(css, /p\[data-list-depth="1"\] \{ margin-left: calc\(-1 \* var\(--sp-list-level-indent\)\); \}/)
    assert.match(css, /--sp-list-level-indent: 1\.5em/)
  })
})
