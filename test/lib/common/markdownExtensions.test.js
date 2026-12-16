const { test, describe } = require('node:test')
const assert = require('assert')
const fs = require('fs')
const os = require('os')
const path = require('path')
const JSZip = require('jszip')
const { Md2Html } = require('../../../lib/md2html/md2html')
const { Md2Docx } = require('../../../lib/md2docx/md2docx')
const { straightenQuotes } = require('../../../lib/common/markdownExtensions')

const CURLY = /[\u201C\u201D\u201E\u201F\u2018\u2019\u201A\u201B]/

const html = (md) => new Md2Html({}).renderBody(md, false)

async function docxXml(md) {
  const out = path.join(os.tmpdir(), `sp-mdext-${Date.now()}-${Math.random().toString(36).slice(2)}.docx`)
  try {
    await new Md2Docx({ updateFields: false }).convert(md, out, os.tmpdir())
    return (await JSZip.loadAsync(fs.readFileSync(out))).file('word/document.xml').async('string')
  } finally {
    if (fs.existsSync(out)) fs.unlinkSync(out)
  }
}

describe('superscript and subscript', () => {

  test('HTML: ^sup^ and ~sub~, strikethrough unaffected', () => {
    const out = html('H~2~O, 10^-3^ and ~~old~~ text')
    assert.ok(out.includes('H<sub>2</sub>O'), out)
    assert.ok(out.includes('10<sup>-3</sup>'), out)
    assert.ok(out.includes('<s>old</s>'), out)
  })

  test('HTML: no sup/sub inside inline code and math', () => {
    const out = html('`a^b^` and $x^2^$')
    assert.ok(out.includes('<code>a^b^</code>'), out)
    assert.ok(!/<sup>2<\/sup>/.test(out), 'math is rendered by KaTeX, not as <sup>')
  })

  test('HTML: sup/sub in headings and JsonTable cells', () => {
    assert.ok(html('## Power in dBm/m^2^').includes('m<sup>2</sup>'))
    const table = '```jsonTable\n{"columns":[{"key":"a","name":"x~i~"}],"rows":[{"a":"10^3^"}]}\n```'
    const out = html(table)
    assert.ok(out.includes('x<sub>i</sub>') && out.includes('10<sup>3</sup>'), out)
  })

  test('DOCX: superscript, subscript and strikethrough runs', async () => {
    const xml = await docxXml('H~2~O, 10^-3^ and ~~old~~ text')
    assert.ok(/<w:vertAlign w:val="subscript"\/>[\s\S]*?<w:t[^>]*>2<\/w:t>/.test(xml), 'subscript run')
    assert.ok(/<w:vertAlign w:val="superscript"\/>[\s\S]*?<w:t[^>]*>-3<\/w:t>/.test(xml), 'superscript run')
    assert.ok(/<w:strike\/>[\s\S]*?<w:t[^>]*>old<\/w:t>/.test(xml), 'strikethrough run')
  })

  test('DOCX: inline math with ^ and ~ stays an equation', async () => {
    const xml = await docxXml('Value $x^2 + y_1$ here')
    assert.ok(xml.includes('<m:oMath'), 'OMML equation present')
    assert.ok(!/<w:vertAlign w:val="superscript"\/>/.test(xml), 'no superscript run from the LaTeX')
  })
})

describe('straight quotation marks', () => {

  test('straightenQuotes replaces all curly variants', () => {
    assert.strictEqual(straightenQuotes('\u201Ca\u201D \u201Eb\u201F \u2018c\u2019 \u201Ad\u201B it\u2019s'), '"a" "b" \'c\' \'d\' it\'s')
  })

  test('HTML: curly quotes in the source become straight; typographer no longer curls straight ones', () => {
    const out = html('\u201CQuoted\u201D, \u2018single\u2019 and "straight" and \'plain\'')
    assert.ok(!CURLY.test(out), out)
    assert.ok(out.includes('&quot;Quoted&quot;') || out.includes('"Quoted"'), out)
  })

  test('HTML: quotes in inline code and code blocks are kept as written', () => {
    const out = html('`\u201Ccode\u201D`\n\n```\n\u2018block\u2019\n```')
    assert.ok(out.includes('\u201Ccode\u201D') && out.includes('\u2018block\u2019'), out)
  })

  test('HTML: Editor\u2019s Note with a curly apostrophe is still classified', () => {
    const out = html('Editor\u2019s Note: to be completed.')
    assert.ok(out.includes('class="editors-note"') && out.includes("Editor's Note"), out)
  })

  test('DOCX: curly quotes become straight', async () => {
    const xml = await docxXml('\u201CQuoted\u201D and it\u2019s **\u2018bold\u2019**')
    const text = xml.replace(/<[^>]+>/g, '')
    assert.ok(!CURLY.test(text), text)
    assert.ok(text.includes('"Quoted"') || text.includes('&quot;Quoted&quot;'), text)
  })
})

describe('paragraphs at column 0 between nested bullets', () => {
  const { indentListInterruptions } = require('../../../lib/common/markdownExtensions')
  const LIST = [
    '- 1> for each stored version of a SIB:',
    '',
    '  - 2> if the areaScope is associated:',
    '',
    '    - 3> else if the first PLMN-Identity ...:',
    '',
    'NOTE: This is a note in the middle of a table.',
    '',
    '      - 4> consider the stored SIB as valid for the cell;',
    '',
    'Editor\'s Note: This is an editor\'s note.',
    '',
    '  - 2> if the areaScope is not present:',
  ].join('\n')

  test('the paragraph gets the indentation of the following bullet; line count unchanged', () => {
    const out = indentListInterruptions(LIST).split('\n')
    assert.strictEqual(out.length, LIST.split('\n').length)
    assert.strictEqual(out[6], '      NOTE: This is a note in the middle of a table.')
    assert.strictEqual(out[10], '  Editor\'s Note: This is an editor\'s note.')
  })

  test('HTML: no code block; 4> stays nested under 3>, 2> under 1>; notes at body level', () => {
    const out = html(LIST)
    assert.ok(!out.includes('<pre'), out)
    assert.match(out, /<li data-bullet="3&gt;"[\s\S]*?<p data-list-depth="3" class="note">NOTE: This is a note[\s\S]*?<li data-bullet="4&gt;"/)
    assert.match(out, /<p data-list-depth="1" class="editors-note">Editor's Note[\s\S]*?<ul>\s*<li data-bullet="2&gt;"/)
  })

  test('DOCX: the 4> bullet is a B4 paragraph, not a code block; NOTE uses NO', async () => {
    const xml = await docxXml(LIST)
    assert.ok(!xml.includes('w:val="PL"'), 'no PL (code) paragraphs')
    assert.match(xml, /<w:pStyle w:val="B4"\/>[\s\S]*?consider the stored SIB/)
    assert.match(xml, /<w:pStyle w:val="NO"\/>[\s\S]*?This is a note in the middle/)
    assert.match(xml, /<w:pStyle w:val="B2"\/>[\s\S]*?if the areaScope is not present/)
  })

  test('unchanged: a list that restarts at level 1, indented code blocks, fenced code', () => {
    const restart = '- 1> a\n\nNOTE: x\n\n- 1> b'
    assert.strictEqual(indentListInterruptions(restart), restart)
    const code = '- 1> a\n\nText:\n\n    some code\n'
    assert.strictEqual(indentListInterruptions(code), code)
    const fenced = '- 1> a\n\n```\nNOTE: x\n```\n\n  - 2> b'
    assert.strictEqual(indentListInterruptions(fenced), fenced)
    const noList = 'Paragraph\n\nNOTE: x\n\n  - 2> b'
    assert.strictEqual(indentListInterruptions(noList), noList)
  })
})
