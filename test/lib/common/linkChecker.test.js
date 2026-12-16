const { test, describe } = require('node:test')
const assert = require('assert')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { execFileSync } = require('child_process')
const { checkLinks, extractLinks, formatLinkCheck } = require('../../../lib/common/linkChecker')
const { toJUnit, toMarkdown } = require('../../../lib/cli/check-links')

/** Creates a temporary spec root from a { relPath: content } map. */
function specRoot(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-links-'))
  for (const [rel, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
    fs.writeFileSync(path.join(root, rel), content)
  }
  return root
}

describe('extractLinks', () => {
  test('images (with size), JsonTables, links and <img> tags; external links and anchors ignored', () => {
    const md = [
      '![a](assets/a.png){width=50%}',
      '',
      '[JsonTable](assets/t.json)',
      '',
      'See [other](../02_Other.md#sec), [web](https://example.com), [mail](mailto:x@y.z) and [here](#anchor).',
      '',
      '<img src="assets/b.svg" width="10">',
      '',
      '`![not](code.png)`',
      '',
      '```',
      '![not](fence.png)',
      '```',
    ].join('\n')
    assert.deepStrictEqual(extractLinks(md).map(l => [l.kind, l.target, l.line]), [
      ['image', 'assets/a.png', 0],
      ['jsonTable', 'assets/t.json', 2],
      ['link', '../02_Other.md#sec', 4],
      ['image', 'assets/b.svg', 6],
    ])
  })
})

describe('checkLinks', () => {
  test('reports missing files and invalid JsonTable JSON with file and line', () => {
    const root = specRoot({
      '01_A/01_X.md': '# x A\n\n![ok](assets/ok.png)\n\n![missing](assets/missing.png)\n',
      '01_A/assets/ok.png': 'png',
      '02_B.md': '# x B\n\n[JsonTable](tables/bad.json)\n\n[JsonTable](tables/good.json)\n\n[spec](01_A/01_X.md) [gone](01_A/02_Gone.md)\n',
      'tables/bad.json': '{ not json',
      'tables/good.json': '{"columns":[],"rows":[]}',
    })
    try {
      const r = checkLinks({ specRoot: root })
      assert.strictEqual(r.files, 2)
      assert.strictEqual(r.links, 6)
      assert.deepStrictEqual(r.problems.map(p => [p.relFile, p.line + 1, p.problem, p.target]), [
        ['01_A/01_X.md', 5, 'missing', 'assets/missing.png'],
        ['02_B.md', 3, 'invalidJson', 'tables/bad.json'],
        ['02_B.md', 7, 'missing', '01_A/02_Gone.md'],
      ])
      assert.match(formatLinkCheck(r), /3 problem\(s\)[\s\S]*01_A\/01_X\.md:5:\d+: Image not found: assets\/missing\.png/)
    } finally {
      fs.rmSync(root, { recursive: true, force: true })
    }
  })

  test('URL-encoded paths, fragments and a web address without scheme', () => {
    const root = specRoot({
      'a.md': '![x](my%20image.png)\n\n[s](b.md#part)\n\n[forge](forge.3gpp.org/rep/)\n',
      'my image.png': 'png',
      'b.md': '# b',
    })
    try {
      const r = checkLinks({ specRoot: root })
      assert.strictEqual(r.problems.length, 1)
      assert.match(r.problems[0].message, /forge\.3gpp\.org\/rep\/ \(if this is a web address, add "https:\/\/"\)/)
    } finally {
      fs.rmSync(root, { recursive: true, force: true })
    }
  })

  test('custom readFile/exists (e.g. a git commit) and explicit file list', () => {
    const virtual = { [path.resolve('/v/a.md')]: '![i](i.png)', [path.resolve('/v/i.png')]: 'x' }
    const r = checkLinks({
      files: [path.resolve('/v/a.md')],
      specRoot: path.resolve('/v'),
      readFile: (p) => { if (!(p in virtual)) throw new Error('ENOENT'); return virtual[p] },
      exists: (p) => p in virtual,
    })
    assert.deepStrictEqual([r.files, r.links, r.problems.length], [1, 1, 0])
  })
})

describe('check-links CLI', () => {
  const cli = path.join(__dirname, '../../../lib/cli/check-links.js')

  test('exit code, JUnit and markdown reports', () => {
    const root = specRoot({ 'a.md': '![x](missing.png)\n' })
    const junit = path.join(root, 'out.xml')
    const mdOut = path.join(root, 'out.md')
    try {
      let code = 0
      try { execFileSync(process.execPath, [cli, root, '--junit', junit, '--markdown', mdOut], { stdio: 'pipe' }) } catch (e) { code = e.status }
      assert.strictEqual(code, 1)
      const xml = fs.readFileSync(junit, 'utf8')
      assert.match(xml, /<testcase classname="Linked files" name="a\.md"><failure message="1 problem\(s\) with linked files">line 1: Image not found: missing\.png<\/failure>/)
      assert.match(fs.readFileSync(mdOut, 'utf8'), /1 problem\(s\) with linked files\*\* — the export is incomplete:\n\n- `a\.md` line 1: Image not found: missing\.png/)

      const out = execFileSync(process.execPath, [cli, root, '--warn-only'], { encoding: 'utf8' })
      assert.match(out, /1 problem/)
    } finally {
      fs.rmSync(root, { recursive: true, force: true })
    }
  })

  test('all found: passing JUnit case, no markdown file, exit 0', () => {
    const root = specRoot({ 'a.md': '# ok\n', 'b.md': '[a](a.md)' })
    const mdOut = path.join(root, 'out.md')
    try {
      execFileSync(process.execPath, [cli, root, '--markdown', mdOut], { stdio: 'pipe' })
      assert.ok(!fs.existsSync(mdOut))
      assert.match(toJUnit({ files: 2, links: 1, problems: [] }), /name="All linked files found"\/>/)
    } finally {
      fs.rmSync(root, { recursive: true, force: true })
    }
  })

  test('markdown summary is limited to 20 entries', () => {
    const problems = Array.from({ length: 25 }, (_, i) => ({ relFile: 'a.md', line: i, message: `m${i}` }))
    assert.match(toMarkdown({ problems }), /… and 5 more/)
  })
})
