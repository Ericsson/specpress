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
