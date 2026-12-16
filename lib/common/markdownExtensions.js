/**
 * Markdown syntax extensions shared by all SpecPress renderers (HTML preview/export,
 * DOCX export, JsonTable cells) so that they all understand the same input:
 *
 * - Superscript `^text^` and subscript `~text~` (markdown-it-sup / markdown-it-sub,
 *   pandoc syntax: no unescaped spaces inside, e.g. `10^-3^`, `H~2~O`, `x^a\ b^`).
 *   Strikethrough `~~text~~` keeps working.
 * - Straight quotation marks: 3GPP specifications only use the basic `"` and `'`.
 *   Curly (typographic) quotes in text are replaced by their straight counterparts,
 *   and so are the curly quotes that markdown-it's typographer would produce.
 *   Code spans and code blocks (including ASN.1) are left untouched.
 */
const markdownItSup = require('markdown-it-sup')
const markdownItSub = require('markdown-it-sub')

/** Curly/typographic quotation marks and their straight replacements. */
const CURLY_QUOTES = {
  '\u201C': '"', // “ left double
  '\u201D': '"', // ” right double
  '\u201E': '"', // „ double low-9
  '\u201F': '"', // ‟ double high-reversed-9
  '\u2018': "'", // ‘ left single
  '\u2019': "'", // ’ right single / apostrophe
  '\u201A': "'", // ‚ single low-9
  '\u201B': "'", // ‛ single high-reversed-9
}
const CURLY_QUOTES_RE = /[\u201C\u201D\u201E\u201F\u2018\u2019\u201A\u201B]/g

/**
 * Replaces curly quotation marks by straight ones.
 * @param {string} text
 * @returns {string}
 */
function straightenQuotes(text) {
  return text.replace(CURLY_QUOTES_RE, (c) => CURLY_QUOTES[c])
}

/** markdown-it plugin: straight quotes in all text tokens (after the typographer). */
function straightQuotesPlugin(md) {
  md.core.ruler.push('specpress_straight_quotes', (state) => {
    for (const token of state.tokens) {
      if (token.type !== 'inline' || !token.children) continue
      for (const child of token.children) {
        if (child.type === 'text') child.content = straightenQuotes(child.content)
      }
    }
  })
}

/**
 * markdown-it plugin: keeps inline math `$...$` as one plain text token so that
 * other inline rules (sup/sub, emphasis, typographer) do not touch the LaTeX. Used by
 * the DOCX converter, which recognises math in text afterwards; the HTML renderer
 * uses markdown-it-texmath instead.
 */
function inlineMathAsTextPlugin(md) {
  md.inline.ruler.before('escape', 'specpress_inline_math_text', (state, silent) => {
    const src = state.src
    const pos = state.pos
    if (src.charCodeAt(pos) !== 0x24 /* $ */ || src.charCodeAt(pos + 1) === 0x24) return false
    const end = src.indexOf('$', pos + 1)
    if (end <= pos + 1) return false
    if (!silent) state.push('text', '', 0).content = src.slice(pos, end + 1)
    state.pos = end + 1
    return true
  })
}

/**
 * Applies the SpecPress markdown extensions to a markdown-it instance.
 * @param {import('markdown-it')} md
 * @param {object} [opts]
 * @param {boolean} [opts.inlineMathAsText=false] - Protect `$...$` as plain text
 *   (for renderers without a math plugin, i.e. DOCX).
 * @returns {import('markdown-it')} the same instance
 */
function useSpecPressMarkdown(md, opts = {}) {
  if (opts.inlineMathAsText) md.use(inlineMathAsTextPlugin)
  md.use(markdownItSup)
  md.use(markdownItSub)
  md.use(straightQuotesPlugin)
  return md
}

module.exports = { useSpecPressMarkdown, straightenQuotes, CURLY_QUOTES_RE }
