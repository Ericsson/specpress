const { test, describe } = require('node:test')
const assert = require('assert')
const path = require('path')
const { suggestHeadings, componentBetween, compareComponents } = require('../../../lib/common/headingSuggestions')

const ROOT = path.resolve('/spec')
const OVERVIEW = path.join(ROOT, '05_Arch/01_Overview.md') // derives 5.1 (level 2)

/** Suggestions for a file whose lines are given; `cursor` marks the line being typed. */
function suggest(lines, file = OVERVIEW) {
  const lineIndex = lines.indexOf('<cursor>')
  const text = lines.map(l => l === '<cursor>' ? '#' : l).join('\n')
  return suggestHeadings(text, lineIndex, file, ROOT)
}
const inserts = (s) => s.map(x => x.insertText)

describe('componentBetween', () => {
  test('plain next number when free', () => {
    assert.strictEqual(componentBetween('1', null), '2')
    assert.strictEqual(componentBetween('1', '3'), '2')
    assert.strictEqual(componentBetween('1a', null), '2')
  })
  test('letter suffix when the next number exists', () => {
    assert.strictEqual(componentBetween('1', '2'), '1a')
    assert.strictEqual(componentBetween('1a', '2'), '1b')
    assert.strictEqual(componentBetween('1a', '1b'), '1aa')
    assert.strictEqual(componentBetween('1z', '2'), '1za')
  })
  test('null when nothing fits', () => {
    assert.strictEqual(componentBetween('1', '1a'), null)
  })
  test('document order', () => {
    const sorted = ['2', '1b', '1', '1aa', '1a', '10'].sort(compareComponents)
    assert.deepStrictEqual(sorted, ['1', '1a', '1aa', '1b', '2', '10'])
  })
})

describe('suggestHeadings', () => {

  test('empty file → file heading, plain and with file-derived name', () => {
    const s = suggest(['<cursor>'])
    assert.deepStrictEqual(inserts(s), ['## x.x ', '## x.x Overview'])
    assert.strictEqual(s[0].kind, 'fileHeading')
    assert.strictEqual(s[0].sectionNumber, '5.1')
  })

  test('file heading level follows the path depth', () => {
    const s = suggest(['<cursor>'], path.join(ROOT, '05_Arch/03_If/01_API.md'))
    assert.strictEqual(s[0].insertText, '### x.x.x ')
  })

  test('after the file heading → first sub-section', () => {
    const s = suggest(['## x.x Overview', '', 'Text', '', '<cursor>'])
    assert.deepStrictEqual(inserts(s), ['### x.x.1 '])
    assert.strictEqual(s[0].kind, 'child')
  })

  test('after a sub-section → next sibling first, then child, then higher-level sibling', () => {
    const s = suggest(['## x.x Overview', '### x.x.1 A', '#### x.x.1.1 Deep', '<cursor>'])
    assert.deepStrictEqual(inserts(s), ['#### x.x.1.2 ', '##### x.x.1.1.1 ', '### x.x.2 '])
    assert.deepStrictEqual(s.map(x => x.sectionNumber), ['5.1.1.2', '5.1.1.1.1', '5.1.2'])
  })

  test('inserting between existing siblings uses a letter suffix', () => {
    const s = suggest(['## x.x Overview', '### x.x.1 A', '<cursor>', '### x.x.2 B'])
    assert.strictEqual(s[0].insertText, '### x.x.1a ')
    assert.match(s[0].description, /inserted between 5\.1\.1 and 5\.1\.2/)
  })

  test('next letter after an existing suffix, double letter when needed', () => {
    assert.strictEqual(suggest(['## x.x O', '### x.x.1a A', '<cursor>', '### x.x.2 B'])[0].insertText, '### x.x.1b ')
    assert.strictEqual(suggest(['## x.x O', '### x.x.1a A', '<cursor>', '### x.x.1b B'])[0].insertText, '### x.x.1aa ')
  })

  test('deeper sibling below the cursor does not block the higher-level sibling', () => {
    // cursor inside 5.1.1 (after its child 5.1.1.1); 5.1.2 follows
    const s = suggest(['## x.x O', '### x.x.1 A', '#### x.x.1.1 D', '<cursor>', '### x.x.2 B'])
    assert.deepStrictEqual(inserts(s), ['#### x.x.1.2 ', '##### x.x.1.1.1 ', '### x.x.1a '])
  })

  test('no child suggestion when the heading already has a first child below', () => {
    const s = suggest(['## x.x O', '<cursor>', '### x.x.1 A'])
    assert.deepStrictEqual(inserts(s), [])
  })

  test('no suggestions inside a code block', () => {
    assert.deepStrictEqual(suggest(['## x.x O', '```', '<cursor>', '```']), [])
  })

  test('no suggestions above the file heading or without a derived number', () => {
    assert.deepStrictEqual(suggest(['<cursor>', '## x.x O']), [])
    assert.deepStrictEqual(suggest(['<cursor>'], path.join(ROOT, 'annex/notes.md')), [])
  })

  test('levels beyond 6 are not suggested', () => {
    const file = path.join(ROOT, '01_A/01_B/01_C/01_D.md') // level 4
    const s = suggest(['#### x.x.x.x D', '##### x.x.x.x.1 E', '###### x.x.x.x.1.1 F', '<cursor>'], file)
    assert.deepStrictEqual(inserts(s), ['###### x.x.x.x.1.2 ', '##### x.x.x.x.2 '])
  })
})

describe('suggestCaptions', () => {
  const { suggestCaptions } = require('../../../lib/common/headingSuggestions')

  /** Caption suggestions; `<cursor>` marks the caption line being typed. */
  function captions(lines, file = OVERVIEW) {
    const lineIndex = lines.indexOf('<cursor>')
    const text = lines.map(l => l === '<cursor>' ? 'Figure' : l).join('\n')
    return suggestCaptions(text, lineIndex, file, ROOT)
  }
  const byKeyword = (s) => Object.fromEntries(s.map(x => [x.keyword, x.insertText]))

  test('first captions below the file heading', () => {
    const s = captions(['## x.x Overview', '', '<cursor>'])
    assert.deepStrictEqual(byKeyword(s), { Figure: 'Figure x.x-1: ', Table: 'Table x.x-1: ' })
    assert.strictEqual(s[0].captionNumber, '5.1-1')
  })

  test('placeholder follows the level of the nearest heading', () => {
    const s = captions(['## x.x Overview', '### x.x.1 A', '#### x.x.1.2 B', '', '<cursor>'])
    assert.strictEqual(byKeyword(s).Figure, 'Figure x.x.x.x-1: ')
    assert.strictEqual(s[0].captionNumber, '5.1.1.2-1')
  })

  test('running number continues per caption type within the section', () => {
    const s = captions([
      '## x.x Overview',
      '![](a.png)', '', 'Figure x.x-1: A', '',
      'Table x.x-1: T1', '', '| A |', '|---|', '| 1 |', '',
      'Table x.x-2: T2', '', '| A |', '|---|', '| 1 |', '',
      '<cursor>'
    ])
    assert.deepStrictEqual(byKeyword(s), { Figure: 'Figure x.x-2: ', Table: 'Table x.x-3: ' })
  })

  test('numbering restarts in a new section', () => {
    const s = captions(['## x.x Overview', '', 'Figure x.x-1: A', '', '### x.x.1 Sub', '', '<cursor>'])
    assert.strictEqual(byKeyword(s).Figure, 'Figure x.x.x-1: ')
  })

  test('letter suffix when inserting between existing captions', () => {
    const s = captions(['## x.x O', '', 'Figure x.x-1: A', '', '<cursor>', '', 'Figure x.x-2: B'])
    assert.strictEqual(byKeyword(s).Figure, 'Figure x.x-1a: ')
    assert.match(s.find(x => x.keyword === 'Figure').description, /inserted between figures 5\.1-1 and 5\.1-2/)
  })

  test('captions of the next section are ignored', () => {
    const s = captions(['## x.x O', '<cursor>', '', '### x.x.1 Sub', '', 'Figure x.x.x-1: A'])
    assert.strictEqual(byKeyword(s).Figure, 'Figure x.x-1: ')
  })

  test('captions with literal numbers count as well', () => {
    const s = captions(['## x.x O', '', 'Table 5.1-1: Old', '', '<cursor>'])
    assert.strictEqual(byKeyword(s).Table, 'Table x.x-2: ')
  })

  test('no suggestion before the first numbered heading or in code', () => {
    assert.deepStrictEqual(captions(['<cursor>', '## x.x O']), [])
    assert.deepStrictEqual(captions(['## x.x O', '```', '<cursor>', '```']), [])
  })
})
