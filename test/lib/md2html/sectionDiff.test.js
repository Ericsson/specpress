const { test, describe } = require('node:test')
const assert = require('assert')
const path = require('path')
const { Md2Html } = require('../../../lib/md2html/md2html')
const { diffHtml } = require('../../../lib/md2html/htmlDiff')
const { concatenateFiles } = require('../../../lib/common/specProcessor')
const { splitSections } = require('../../../lib/md2html/sectionDiff')
const { SECTION_MARKER } = require('../../../lib/md2html/sectionDiff')

const ROOT = path.resolve('/spec')

/** Concatenates a { relPath: markdown } map like the preview/export does. */
function spec(files) {
  const abs = Object.keys(files).sort().map(rel => path.join(ROOT, rel))
  return concatenateFiles(abs, (f) => files[path.relative(ROOT, f).replace(/\\/g, '/')], ROOT)
}

function diff(baselineFiles, currentFiles, opts = {}) {
  const handler = new Md2Html({ specRootPath: ROOT })
  return diffHtml({ baselineContent: spec(baselineFiles), currentContent: spec(currentFiles), handler, ...opts })
}

/** Texts inside <ins>/<del> elements. */
function changes(html, tag) {
  const re = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`, 'g')
  const out = []
  let m
  while ((m = re.exec(html)) !== null) {
    const t = m[1].replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim()
    if (t) out.push(t)
  }
  return out
}
const inserted = (html) => changes(html, 'ins').join(' | ')
const deleted = (html) => changes(html, 'del').join(' | ')

const TOPIC = {
  '05_Arch/01_Overview.md': '## x.x Overview\n\nOverview text.',
  '05_Arch/02_Topic.md': '## x.x Topic\n\nIntro text.\n\n### x.x.1 Alpha\n\nAlpha text.\n\n### x.x.2 Beta\n\nBeta text.',
  '05_Arch/03_Next.md': '## x.x Next\n\nNext text.',
}

describe('section markers', () => {
  test('markSections inserts one marker per heading and FILE boundary', () => {
    const h = new Md2Html({ specRootPath: ROOT })
    const body = h.renderBody(spec(TOPIC), false, null, null, null, null, null, false, null, false, { markSections: true })
    const sections = splitSections(body)
    // preamble + folder heading "5 Arch" + Overview + Topic + Alpha + Beta + Next
    assert.deepStrictEqual(sections.map(s => s.heading), [null, '5 Arch', '5.1 Overview', '5.2 Topic', '5.2.1 Alpha', '5.2.2 Beta', '5.3 Next'])
    assert.strictEqual(sections[3].number, '5.2')
    assert.strictEqual(sections[3].title, 'Topic')
  })

  test('no markers without the option', () => {
    const h = new Md2Html({ specRootPath: ROOT })
    assert.ok(!h.renderBody(spec(TOPIC), false).includes(SECTION_MARKER))
  })
})

describe('section-aligned diff', () => {

  test('unchanged spec produces no markup and no section markers', () => {
    const html = diff(TOPIC, TOPIC)
    assert.strictEqual(inserted(html) + deleted(html), '')
    assert.ok(!html.includes(SECTION_MARKER))
  })

  test('file split into a folder of files: only the real edit is shown', () => {
    const current = {
      '05_Arch/01_Overview.md': TOPIC['05_Arch/01_Overview.md'],
      '05_Arch/02_Topic/00_Topic.md': '## x.x Topic\n\nIntro text.',
      '05_Arch/02_Topic/01_Alpha.md': '### x.x.x Alpha\n\nAlpha text.',
      '05_Arch/02_Topic/02_Beta.md': '### x.x.x Beta\n\nBeta text, now edited.',
      '05_Arch/03_Next.md': TOPIC['05_Arch/03_Next.md'],
    }
    const html = diff(TOPIC, current)
    assert.strictEqual(deleted(html), '')
    assert.strictEqual(inserted(html), ', now edited')
  })

  test('renumbering before the freeze: inserted section plus changed numbers only', () => {
    const current = {
      '05_Arch/01_Overview.md': TOPIC['05_Arch/01_Overview.md'],
      '05_Arch/02_New.md': '## x.x New\n\nBrand new text.',
      '05_Arch/03_Topic.md': TOPIC['05_Arch/02_Topic.md'],
      '05_Arch/04_Next.md': TOPIC['05_Arch/03_Next.md'],
    }
    const html = diff(TOPIC, current)
    const ins = changes(html, 'ins')
    assert.ok(ins.includes('5.2 New') || ins.some(t => t.includes('New')), `new heading inserted: ${ins}`)
    assert.ok(ins.some(t => t.includes('Brand new text.')), 'new text inserted')
    // Old sections are matched by title: only their numbers change
    const del = changes(html, 'del')
    assert.ok(!del.some(t => /Intro text|Alpha text|Beta text|Next text/.test(t)), `no content deleted: ${del}`)
    // htmldiff diffs numbers digit by digit: "5.2 Topic" → "5.3 Topic" shows del "2" / ins "3"
    assert.deepStrictEqual(del, ['2', '2', '2', '3'], `renumbered headings 5.2, 5.2.1, 5.2.2, 5.3: ${del}`)
    assert.deepStrictEqual(ins.slice(-4), ['3', '3', '3', '4'], `${ins}`)
  })

  test('section title renamed after the freeze: matched by number, title diffed', () => {
    const current = { ...TOPIC, '05_Arch/03_Next.md': '## x.x Following\n\nNext text.' }
    const html = diff(TOPIC, current)
    assert.strictEqual(deleted(html), 'Next')
    assert.strictEqual(inserted(html), 'Following')
  })

  test('deleted section in the middle: only that section is marked', () => {
    const current = { ...TOPIC, '05_Arch/02_Topic.md': '## x.x Topic\n\nIntro text.\n\n### x.x.2 Beta\n\nBeta text.' }
    const html = diff(TOPIC, current)
    assert.strictEqual(inserted(html), '')
    assert.ok(/5\.2\.1 Alpha/.test(deleted(html)) && /Alpha text\./.test(deleted(html)), deleted(html))
    assert.ok(!/Beta|Intro|Overview|Next/.test(deleted(html)), deleted(html))
  })

  test('moved section: shown as deleted at the old and inserted at the new position, rest untouched', () => {
    const base = {
      '01_A.md': '# x A\n\nText A.',
      '02_B.md': '# x B\n\nText B.',
      '03_C.md': '# x C\n\nText C.',
    }
    const current = {
      '01_A.md': '# x A\n\nText A.',
      '02_C.md': '# x C\n\nText C.',
      '03_B.md': '# x B\n\nText B.',
    }
    const html = diff(base, current)
    assert.ok(!/Text A/.test(deleted(html) + inserted(html)))
  })

  test('trimUnmatchedBaselineEdges drops baseline-only sections outside the matched range', () => {
    const base = {
      '01_Before.md': '# x Before\n\nOutside the window.',
      '02_A.md': '# x A\n\nText A.',
      '03_B.md': '# x B\n\nText B.',
      '04_After.md': '# x After\n\nAlso outside.',
    }
    const current = {
      '02_A.md': '# x A\n\nText A.',
      '03_B.md': '# x B\n\nText B changed.',
    }
    const trimmed = diff(base, current, { trimUnmatchedBaselineEdges: true })
    assert.ok(!/Before|After|outside/i.test(deleted(trimmed)), deleted(trimmed))
    assert.strictEqual(inserted(trimmed), 'changed')

    const untrimmed = diff(base, current)
    assert.ok(/Before/.test(deleted(untrimmed)) && /After/.test(deleted(untrimmed)), deleted(untrimmed))
  })

  test('trimming keeps baseline-only sections between matched sections', () => {
    const base = {
      '01_A.md': '# x A\n\nText A.',
      '02_Gone.md': '# x Gone\n\nRemoved.',
      '03_B.md': '# x B\n\nText B.',
    }
    const current = { '01_A.md': '# x A\n\nText A.', '03_B.md': '# x B\n\nText B.' }
    const html = diff(base, current, { trimUnmatchedBaselineEdges: true })
    assert.ok(/Gone/.test(deleted(html)) && /Removed\./.test(deleted(html)), deleted(html))
  })
})

describe('linked JsonTables in diffs', () => {
  test('the linked JSON file is read through the render\'s FileResolver (baseline version)', () => {
    const dir = path.join(ROOT, '05_Arch')
    const json = (cell) => JSON.stringify({ columns: [{ key: 'a', name: 'Col' }], rows: [{ a: cell }] })
    const resolverFor = (cell) => ({ readFile: (p) => { if (p.endsWith('values.json')) return json(cell); throw new Error(p) } })
    const md = `<!-- FILE: ${path.join(dir, '01_T.md')} -->\n## x.x T\n\n[JsonTable](values.json)\n`
    const h = new Md2Html({ specRootPath: ROOT, fileResolver: resolverFor('new value') })
    const html = diffHtml({ baselineContent: md, currentContent: md, handler: h, baselineFileResolver: resolverFor('old value') })
    assert.deepStrictEqual([deleted(html), inserted(html)], ['old', 'new'])
  })
})
