#!/usr/bin/env node
/**
 * CLI: checks that all files linked from the markdown files of a specification
 * exist (images, linked JsonTable files, other relative links), without exporting.
 *
 * Usage:
 *   node lib/cli/check-links.js <specRoot or paths...>
 *     [--spec-root <dir>]      Root for relative paths in the report (default: first path)
 *     [--junit <file>]         Write a JUnit XML report (GitLab shows it in the MR "Tests" tab)
 *     [--markdown <file>]      Write a markdown summary (e.g. for an MR comment); only
 *                              written when problems were found
 *     [--warn-only]            Exit with 0 even if problems were found
 *
 * Exit codes: 0 = all linked files found (or --warn-only), 1 = problems found,
 * 2 = usage error.
 */
const fs = require('fs')
const path = require('path')
const { checkLinks, formatLinkCheck } = require('../common/linkChecker')

function parseArgs(argv) {
  const args = argv.slice(2)
  const opts = { inputPaths: [], warnOnly: false }
  for (let i = 0; i < args.length; i++) {
    const a = args[i]
    if (a === '--spec-root') opts.specRoot = args[++i]
    else if (a === '--junit') opts.junit = args[++i]
    else if (a === '--markdown') opts.markdown = args[++i]
    else if (a === '--warn-only') opts.warnOnly = true
    else if (a.startsWith('--')) { console.error(`Unknown option: ${a}`); process.exit(2) }
    else opts.inputPaths.push(a)
  }
  return opts
}

const xmlEscape = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** One test case per markdown file with problems, or one passing case. */
function toJUnit(result) {
  const byFile = new Map()
  for (const p of result.problems) {
    if (!byFile.has(p.relFile)) byFile.set(p.relFile, [])
    byFile.get(p.relFile).push(p)
  }
  const cases = byFile.size
    ? [...byFile].map(([file, problems]) => {
        const text = problems.map(p => `line ${p.line + 1}: ${p.message}`).join('\n')
        return `<testcase classname="Linked files" name="${xmlEscape(file)}"><failure message="${xmlEscape(`${problems.length} problem(s) with linked files`)}">${xmlEscape(text)}</failure></testcase>`
      })
    : ['<testcase classname="Linked files" name="All linked files found"/>']
  return '<?xml version="1.0" encoding="UTF-8"?>\n' +
    `<testsuites><testsuite name="Linked files" tests="${cases.length}" failures="${byFile.size}">\n` +
    cases.join('\n') + '\n</testsuite></testsuites>\n'
}

function toMarkdown(result) {
  const max = 20
  const lines = result.problems.slice(0, max).map(p => `- \`${p.relFile}\` line ${p.line + 1}: ${p.message}`)
  if (result.problems.length > max) lines.push(`- … and ${result.problems.length - max} more`)
  return `⚠️ **${result.problems.length} problem(s) with linked files** — the export is incomplete:\n\n${lines.join('\n')}\n`
}

function run() {
  const opts = parseArgs(process.argv)
  if (!opts.inputPaths.length) {
    console.error('Usage: node lib/cli/check-links.js <specRoot or paths...> [--spec-root <dir>] [--junit <file>] [--markdown <file>] [--warn-only]')
    process.exit(2)
  }
  const inputPaths = opts.inputPaths.map(p => path.resolve(p))
  for (const p of inputPaths) {
    if (!fs.existsSync(p)) { console.error(`Not found: ${p}`); process.exit(2) }
  }
  const specRoot = path.resolve(opts.specRoot || inputPaths[0])

  const result = checkLinks({ inputPaths, specRoot })
  console.log(formatLinkCheck(result))

  if (opts.junit) fs.writeFileSync(opts.junit, toJUnit(result))
  if (opts.markdown && result.problems.length) fs.writeFileSync(opts.markdown, toMarkdown(result))

  process.exit(result.problems.length && !opts.warnOnly ? 1 : 0)
}

module.exports = { parseArgs, toJUnit, toMarkdown }
if (require.main === module) run()
