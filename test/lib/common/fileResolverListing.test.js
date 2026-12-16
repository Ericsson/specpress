const { test, describe } = require('node:test')
const assert = require('assert')
const fs = require('fs')
const path = require('path')
const os = require('os')
const { createLocalResolver } = require('../../../lib/common/fileResolver')
const { collectFiles } = require('../../../lib/common/specProcessor')

describe('FileResolver.listSpecFiles', () => {

  test('returns files in document order (same as collectFiles), not folder-by-folder', () => {
    const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-list-'))
    const specRoot = path.join(repo, 'spec')
    try {
      const rels = ['01_A/00_x.md', '01_A/01_B/01_y.md', '01_A/02_z.md', '02_C/01_w.asn', '03_top.md']
      for (const rel of rels) {
        const full = path.join(specRoot, rel)
        fs.mkdirSync(path.dirname(full), { recursive: true })
        fs.writeFileSync(full, '')
      }
      const resolver = createLocalResolver(repo, specRoot)

      const relative = resolver.listSpecFiles(true, true).map(f => f.replace(/\\/g, '/'))
      assert.deepStrictEqual(relative, rels)

      const absolute = resolver.listSpecFiles(true, false)
      assert.deepStrictEqual(absolute, collectFiles([specRoot]))
    } finally {
      fs.rmSync(repo, { recursive: true, force: true })
    }
  })
})
