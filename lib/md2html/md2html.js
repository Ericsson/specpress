const fs = require('fs')
const path = require('path')
const MarkdownIt = require('markdown-it')
const mdImageSize = require('../common/mdImageSize')
const taskLists = require('markdown-it-task-lists')
const emoji = require('markdown-it-emoji')
const texmath = require('markdown-it-texmath')
const katex = require('katex')
const { preprocessLatex } = require('../common/latexHelpers')
const { loadMermaidConfig } = require('../common/mermaidConfig')
const { buildJsonTableIndices, classifyParagraph, extractText, injectAllSectionNumbers, insertBreakAfterColon, parseTocRange, PARA } = require('../common/specProcessor')
const { highlightAsn } = require('./handlers/asnHandler')
const { jsonToHtmlTable } = require('./handlers/jsonTableHandler')
const { renderMermaidFence } = require('./handlers/mermaidHandler')
const { renderMscgenFence } = require('./handlers/mscgenHandler')
const { parseBullet, DEFAULT_BULLET } = require('../common/bullets')
const { useSpecPressMarkdown } = require('../common/markdownExtensions')
const { resolveReferences } = require('../common/references')

/**
 * HTML-specific specification processor.
 *
 * Converts markdown to HTML using markdown-it with custom renderer rules.
 * Paragraph classification (note, editors-note, table-caption, figure-caption)
 * is delegated to the shared classifyParagraph() utility.
 *
 * All VSCode-specific values (CSS, mermaid config, custom renderers, image URI
 * resolution) are injected via the constructor options object.
 */
class Md2Html {
  /**
   * @param {Object} [options={}]
   * @param {string} [options.css=''] - CSS content to embed in HTML documents.
   * @param {string} [options.mermaidConfig='{}'] - Mermaid config JSON string.
   * @param {string|null} [options.mscgenConfig=null] - MSC-Gen config JSON string.
   * @param {Object} [options.customRenderers={}] - Map of token type to renderer function string.
   * @param {string} [options.extraHeadContent=''] - Additional HTML to inject into <head> for preview.
   * @param {string} [options.specRootPath=''] - Absolute path to the specification root for section numbering.
   * @param {object|null} [options.fileResolver=null] - FileResolver instance for file access.
   *   For preview, the resolver's `resolveImageUri` property converts image paths to webview URIs.
   *   When null, the filesystem is used directly and no URI rewriting occurs.
   */
  constructor(options = {}) {
    this.md = null
    this.css = options.css || ''
    this.mermaidConfig = options.mermaidConfig || loadMermaidConfig(null) || '{}'
    this.mscgenConfig = options.mscgenConfig || null
    this.customRenderers = options.customRenderers || {}
    this.extraHeadContent = options.extraHeadContent || ''
    this.specRootPath = options.specRootPath || ''
    this.fileResolver = options.fileResolver || null
  }

  /**
   * Initializes the markdown-it parser with plugins and HTML-specific renderer rules.
   */
  initMarkdown() {
    this.md = new MarkdownIt({ html: true, linkify: true, typographer: true, breaks: true })
    useSpecPressMarkdown(this.md)
    this.md.use(mdImageSize)
    this.md.use(taskLists, { enabled: true })
    this.md.use(emoji)
    const katexEngine = {
      renderToString: (latex, opts) => katex.renderToString(preprocessLatex(latex, opts && opts.displayMode), opts)
    }
    this.md.use(texmath, { engine: katexEngine, delimiters: 'dollars' })

    const defaultHtmlBlock = this.md.renderer.rules.html_block || function(tokens, idx, options, env, self) {
      return tokens[idx].content
    }
    this.md.renderer.rules.html_block = (tokens, idx, options, env, self) => {
      const m = tokens[idx].content.match(/^<!--\s*FILE:\s*(.+?)\s*-->/)
      if (m) env._baseDir = path.dirname(m[1])
      if (/^<!--\s*OMITTED\s*-->/.test(tokens[idx].content)) {
        return '<div style="text-align:center;margin:1em 0;padding:0.5em;background:#ffffcc;border:1px solid #cccc00;font-weight:bold">=== unmodified sections omitted ===</div>'
      }
      return defaultHtmlBlock(tokens, idx, options, env, self)
    }

    const defaultFence = this.md.renderer.rules.fence
    this.md.renderer.rules.fence = (tokens, idx, options, env, self) => {
      const token = tokens[idx]
      const attrs = self.renderAttrs(token)
      if (token.info === 'mermaid') {
        return renderMermaidFence(token, attrs, env)
      }
      if (token.info === 'mscgen') {
        return renderMscgenFence(token, attrs, env)
      }
      if (token.info === 'asn') {
        const highlighted = highlightAsn(token.content)
        if ((env._forPreview || env._annotateSourceLines) && token.attrGet && token.attrGet('data-source-line') !== null) {
          const baseLine = parseInt(token.attrGet('data-source-line'))
          const sourceFile = token.attrGet('data-source-file')
          const fileAttr = sourceFile ? ` data-source-file="${sourceFile}"` : ''
          const lines = highlighted.split('\n')
          // +1 to skip the opening ```asn line
          const inner = lines.map((line, i) =>
            `<span data-source-line="${baseLine + 1 + i}"${fileAttr}>${line}</span>`
          ).join('\n')
          return `<pre class="asn"><code>${inner}</code></pre>`
        }
        return `<pre class="asn"${attrs}><code>${highlighted}</code></pre>`
      }
      if (token.info === 'jsonTable') {
        try {
          const data = JSON.parse(token.content)
          return jsonToHtmlTable(data, (s) => this.md.render(s))
        } catch (e) {
          return `<pre${attrs}><code>${token.content}</code></pre>`
        }
      }
      return defaultFence(tokens, idx, options, env, self)
    }

    // Paragraph classification — delegates to shared classifyParagraph()
    const classToStyle = {
      [PARA.NOTE]: 'note',
      [PARA.EDITORS_NOTE]: 'editors-note',
      [PARA.EXAMPLE]: 'example',
      [PARA.TABLE_CAPTION]: 'table-caption',
      [PARA.FIGURE_CAPTION]: 'figure-caption',
    }

    const defaultParagraph = this.md.renderer.rules.paragraph_open || function(tokens, idx, options, env, self) {
      return self.renderToken(tokens, idx, options)
    }

    this.md.renderer.rules.paragraph_open = (tokens, idx, options, env, self) => {
      const kind = classifyParagraph(tokens, idx, env._jsonTableIndices || new Set())
      const cssClass = classToStyle[kind]
      if (cssClass) {
        if (!tokens[idx].attrs) tokens[idx].attrs = []
        tokens[idx].attrs.push(['class', cssClass])
      }
      const numberingErrors = tokens[idx].meta && tokens[idx].meta.numberingErrors
      if (numberingErrors) {
        tokens[idx].attrSet('data-numbering-error', '')
        tokens[idx].attrSet('title', numberingErrors.join('\n'))
      }
      // Anchor of a numbered Figure/Table caption (cross reference target)
      const refAnchor = tokens[idx].meta && tokens[idx].meta.refAnchor
      if (refAnchor) tokens[idx].attrSet('id', refAnchor)
      return defaultParagraph(tokens, idx, options, env, self)
    }

    this.md.renderer.rules.list_item_open = (tokens, idx, options, env, self) => {
      const token = tokens[idx]

      let isUnordered = false
      for (let i = idx - 1; i >= 0; i--) {
        if (tokens[i].type === 'bullet_list_open') { isUnordered = true; break }
        else if (tokens[i].type === 'ordered_list_open') { break }
      }

      if (isUnordered) {
        let inlineToken = null
        for (let i = idx + 1; i < tokens.length && tokens[i].nesting >= 0; i++) {
          if (tokens[i].type === 'inline') { inlineToken = tokens[i]; break }
        }

        if (inlineToken && inlineToken.children && inlineToken.children.length > 0) {
          const firstChild = inlineToken.children[0]
          let bullet = DEFAULT_BULLET
          if (firstChild.type === 'text') {
            const parsed = parseBullet(firstChild.content)
            bullet = parsed.bullet
            firstChild.content = parsed.rest
          }
          if (!token.attrs) token.attrs = []
          token.attrs.push(['data-bullet', bullet])
          token.attrs.push(['style', `list-style-type: "${bullet} "`])
        }
      }

      return self.renderToken(tokens, idx, options)
    }

    const noteRe = /^(\*\*)?NOTE(\*\*)?( \d+)?:/
    this.md.renderer.rules.td_open = (tokens, idx, options, env, self) => {
      const inline = tokens[idx + 1]
      if (inline && inline.type === 'inline') {
        const text = extractText(inline)
        if (noteRe.test(text)) {
          if (!tokens[idx].attrs) tokens[idx].attrs = []
          tokens[idx].attrs.push(['class', 'table-note'])
        }
      }
      return self.renderToken(tokens, idx, options)
    }

    const defaultLinkOpen = this.md.renderer.rules.link_open || function(tokens, idx, options, env, self) {
      return self.renderToken(tokens, idx, options)
    }
    const defaultLinkClose = this.md.renderer.rules.link_close || function(tokens, idx, options, env, self) {
      return self.renderToken(tokens, idx, options)
    }

    this.md.renderer.rules.link_open = (tokens, idx, options, env, self) => {
      const href = tokens[idx].attrGet('href')
      if (href && href.endsWith('.json') && tokens[idx + 1] && tokens[idx + 1].type === 'text' && tokens[idx + 1].content === 'JsonTable') {
        try {
          const filePath = env._baseDir ? path.resolve(env._baseDir, href) : href
          // Read through the render's FileResolver so that a baseline render (diff)
          // uses the JSON file of the baseline version, not the local one
          const content = env._fileResolver && env._fileResolver.readFile
            ? String(env._fileResolver.readFile(filePath, 'utf8'))
            : fs.readFileSync(filePath, 'utf8')
          const data = JSON.parse(content)
          env._skipLinkTokens = 2
          return jsonToHtmlTable(data, (s) => this.md.render(s))
        } catch (e) {
          // fall through to default rendering
        }
      }
      return defaultLinkOpen(tokens, idx, options, env, self)
    }

    this.md.renderer.rules.text = ((originalText) => (tokens, idx, options, env, self) => {
      if (env._skipLinkTokens > 0) {
        env._skipLinkTokens--
        return ''
      }
      return originalText ? originalText(tokens, idx, options, env, self) : tokens[idx].content
    })(this.md.renderer.rules.text)

    this.md.renderer.rules.link_close = (tokens, idx, options, env, self) => {
      if (env._skipLinkTokens > 0) {
        env._skipLinkTokens--
        return ''
      }
      return defaultLinkClose(tokens, idx, options, env, self)
    }

    Object.entries(this.customRenderers).forEach(([type, fn]) => {
      const original = this.md.renderer.rules[type]
      this.md.renderer.rules[type] = (tokens, idx, options, env, self) => {
        try {
          return eval(`(${fn})`)(tokens, idx, options, env, self, original)
        } catch (e) {
          return original ? original(tokens, idx, options, env, self) : self.renderToken(tokens, idx, options)
        }
      }
    })

    // Image URI resolution at token level — resolves relative paths using
    // env._baseDir and the resolveImageUri callback (for webview preview).
    // When _resolveUris is false (export mode), paths are left as-is for
    // the export pipeline to handle (copy to media/, rewrite to relative).
    const defaultImage = this.md.renderer.rules.image || function(tokens, idx, options, env, self) {
      return self.renderToken(tokens, idx, options)
    }
    this.md.renderer.rules.image = (tokens, idx, options, env, self) => {
      const resolveImageUri = env._fileResolver && env._fileResolver.resolveImageUri
      if (env._resolveUris && resolveImageUri) {
        const token = tokens[idx]
        const src = token.attrGet('src')
        if (src && !src.startsWith('http://') && !src.startsWith('https://') && !src.startsWith('data:')) {
          const imgDir = env._baseDir || ''
          const imagePath = path.isAbsolute(src) ? src : path.join(imgDir, src)
          if (this._fileExists(imagePath, env._fileResolver)) {
            token.attrSet('src', resolveImageUri(imagePath))
          }
        }
      }
      return defaultImage(tokens, idx, options, env, self)
    }
  }

  /**
   * Renders markdown content to body HTML.
   *
   * Pipeline (aligned with md2docx.js):
   *   parse → preprocess tokens → assign heading IDs → resolve placeholders
   *   → annotate for preview → render → post-process HTML
   *
   * @param {string} content - Markdown source text.
   * @param {boolean} forPreview - If true, removes FILE comment markers from output.
   * @param {string|null} [baseDir=null] - Base directory for resolving relative image paths.
   * @param {string|null} [filePath=null] - Source file path for section numbering (single-file mode).
   * @param {string|null} [specRootPath=null] - Override spec root for this render (null = use constructor value).
   * @param {object|null} [frontPageData=null] - Front page JSON data (renders standard 3GPP front page).
   * @param {object|null} [crCoverPageData=null] - CR cover page JSON data (takes precedence over frontPageData).
   * @param {boolean} [resolveUris] - Override URI resolution independently of forPreview.
   *   When omitted, URI resolution follows forPreview (true = resolve, false = leave as-is).
   *   Resolution only occurs when the effective fileResolver has a resolveImageUri function.
   * @param {object|null} [fileResolver] - Override file resolver for this render only.
   *   When omitted, uses the handler's own fileResolver.
   * @param {boolean} [annotateSourceLines] - If true, adds data-source-line/data-source-file
   *   attributes for scroll sync. Defaults to forPreview when omitted.
   * @param {object} [renderOptions={}] - Further options.
   * @param {boolean} [renderOptions.markSections=false] - Insert a section marker comment
   *   (see sectionDiff.SECTION_MARKER) before each top-level heading and FILE boundary,
   *   used by the section-aligned diff.
   * @returns {string} Rendered HTML body content.
   */
  renderBody(content, forPreview, baseDir = null, filePath = null, specRootPath = null, frontPageData = null, crCoverPageData = null, resolveUris, fileResolver, annotateSourceLines, renderOptions = {}) {
    if (!this.md) this.initMarkdown()

    const effectiveSpecRoot = specRootPath !== null ? specRootPath : this.specRootPath
    const effectiveFileResolver = fileResolver !== undefined ? fileResolver : this.fileResolver
    const doResolveUris = (resolveUris !== undefined ? resolveUris : forPreview) && !!(effectiveFileResolver && effectiveFileResolver.resolveImageUri)

    const env = {
      _baseDir: baseDir,
      _mscgenConfig: this.mscgenConfig,
      _mermaidConfig: this.mermaidConfig,
      _specRootPath: effectiveSpecRoot,
      _resolveUris: doResolveUris,
      _fileResolver: effectiveFileResolver
    }

    // 1. Parse
    const tokens = this.md.parse(content, env)

    // 2. Pre-process tokens (section numbers, annex headings, JsonTable indices)
    this._preprocessTokens(tokens, env, effectiveSpecRoot, filePath)

    // 3. Assign heading IDs (needed for TOC generation)
    const headings = this._assignHeadingIds(tokens)

    // 4. Resolve placeholders (TOC, CR history)
    this._resolvePlaceholders(tokens, env, headings, effectiveSpecRoot)

    // 5. Annotate tokens for preview (data-source-line, data-source-file)
    const doAnnotate = annotateSourceLines !== undefined ? annotateSourceLines : forPreview
    if (doAnnotate) {
      this._annotateForPreview(tokens, env)
    }

    // 5b. Section markers for the section-aligned diff
    if (renderOptions && renderOptions.markSections) {
      this._insertSectionMarkers(tokens)
    }

    // 6. Render tokens to HTML
    let htmlBody = this.md.renderer.render(tokens, this.md.options, env)

    // 7. Post-process HTML (cover pages, URI resolution, cleanup)
    htmlBody = this._postProcessHtml(htmlBody, env, { forPreview, resolveUris: doResolveUris, frontPageData, crCoverPageData })

    return htmlBody
  }

  /**
   * Pre-processes tokens: builds JsonTable indices, injects section numbers,
   * and applies annex heading line breaks.
   * (Analogous to md2docx's beforeWalk pre-scan phase.)
   */
  _preprocessTokens(tokens, env, specRoot, filePath) {
    env._jsonTableIndices = buildJsonTableIndices(tokens)
    this._markListInterruptions(tokens)
    const numberingErrors = []
    const referenceTargets = []
    injectAllSectionNumbers(tokens, specRoot, filePath, numberingErrors, referenceTargets)

    // Cross references [x](file.md#x.x.1): anchors for targets, links + resolved texts
    const resolver = env._fileResolver && env._fileResolver.readFile ? env._fileResolver : null
    resolveReferences(tokens, {
      specRoot,
      filePath,
      renderedRefs: referenceTargets,
      readFile: resolver ? (p) => resolver.readFile(p, 'utf8') : undefined,
    })

    // Mark headings/captions with numbering errors so the E.R.R.O.R marker gets a
    // red style and a tooltip explaining the problem (see 3gpp.css).
    const messagesByToken = new Map()
    for (const e of numberingErrors) {
      if (!messagesByToken.has(e.renderToken)) messagesByToken.set(e.renderToken, [])
      messagesByToken.get(e.renderToken).push(e.message)
    }
    for (const [token, messages] of messagesByToken) {
      if (token.type === 'paragraph_open') {
        // Added by the paragraph_open rule after the classification class
        token.meta = Object.assign({}, token.meta, { numberingErrors: messages })
        continue
      }
      if (!token.attrs) token.attrs = []
      token.attrs.push(['data-numbering-error', ''])
      token.attrs.push(['title', messages.join('\n')])
    }

    // Insert line break after colon in Annex headings
    for (let i = 0; i < tokens.length; i++) {
      if (tokens[i].type === 'heading_open' && tokens[i].tag === 'h1') {
        const inline = tokens[i + 1]
        if (inline && inline.type === 'inline' && /^Annex\b/i.test(extractText(inline))) {
          insertBreakAfterColon(inline)
        }
      }
    }
  }

  /**
   * Marks paragraphs inside bullet list items that are not the bullet's own text,
   * e.g. a NOTE, Editor's Note or plain paragraph between nested bullets:
   *
   *     - 1> for each stored version of a SIB:
   *       - 2> ...
   *       NOTE: ...        ← indented only to keep the following 2> bullets nested
   *       - 2> ...
   *
   * Like in the DOCX export (where only the first paragraph of a list item gets a
   * B1…B9 style), such paragraphs are shown at body level: they get
   * data-list-depth="N" (number of enclosing bullet list items), which 3gpp.css uses
   * to cancel the list indentation.
   */
  _markListInterruptions(tokens) {
    const stack = []
    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i]
      if (t.nesting === 1 && t.type !== 'paragraph_open') stack.push(t.type)
      else if (t.nesting === -1 && t.type !== 'paragraph_close') stack.pop()
      if (t.type !== 'paragraph_open' || i === 0 || tokens[i - 1].type === 'list_item_open') continue
      // Directly inside a list item, and all enclosing containers are bullet lists
      if (stack[stack.length - 1] !== 'list_item_open') continue
      if (!stack.every(type => type === 'bullet_list_open' || type === 'list_item_open')) continue
      const depth = stack.filter(type => type === 'list_item_open').length
      if (!t.attrs) t.attrs = []
      t.attrs.push(['data-list-depth', String(depth)])
    }
  }

  /**
   * Assigns unique IDs to heading tokens for anchor links and TOC.
   * Returns the collected headings array.
   */
  _assignHeadingIds(tokens) {
    const headings = []
    const usedIds = new Set()
    for (let i = 0; i < tokens.length; i++) {
      if (tokens[i].type === 'heading_open') {
        const level = parseInt(tokens[i].tag.slice(1), 10)
        const inline = tokens[i + 1]
        const text = inline ? extractText(inline) : ''
        // Numbered headings already carry their reference anchor (sec_5_3_1)
        const existing = tokens[i].attrGet ? tokens[i].attrGet('id') : null
        if (existing) {
          usedIds.add(existing)
          headings.push({ level, text, id: existing })
          continue
        }
        let id = text.toLowerCase().replace(/[^\w]+/g, '-').replace(/^-|-$/g, '') || `heading-${i}`
        while (usedIds.has(id)) id += '-1'
        usedIds.add(id)
        if (!tokens[i].attrs) tokens[i].attrs = []
        tokens[i].attrs.push(['id', id])
        headings.push({ level, text, id })
      }
    }
    return headings
  }

  /**
   * Resolves special placeholders in paragraph tokens:
   * - {TableOfContent(N-M)} → HTML TOC nav
   * - {ChangeHistory} → CR history table
   * (Analogous to md2docx's exportToc/exportCRHistory dispatch.)
   */
  _resolvePlaceholders(tokens, env, headings, specRoot) {
    for (let i = 0; i < tokens.length; i++) {
      if (tokens[i].type !== 'paragraph_open') continue
      const inline = tokens[i + 1]
      if (!inline || inline.type !== 'inline') continue
      const kind = classifyParagraph(tokens, i, env._jsonTableIndices || new Set())

      if (kind === PARA.TOC) {
        const range = parseTocRange(extractText(inline))
        if (!range) continue
        const [minLevel, maxLevel] = range.split('-').map(Number)
        const tocEntries = headings.filter(h => h.level >= minLevel && h.level <= maxLevel)
        const tocHtml = '<nav class="toc">' + tocEntries.map(h =>
          `<p class="toc-h${h.level}"><a href="#${h.id}">${h.text}</a></p>`
        ).join('\n') + '</nav>'
        tokens[i] = { type: 'html_block', tag: '', content: tocHtml + '\n', nesting: 0, block: true }
        tokens[i + 1] = { type: 'html_block', tag: '', content: '', nesting: 0, block: true, hidden: true }
        if (tokens[i + 2] && tokens[i + 2].type === 'paragraph_close') {
          tokens[i + 2] = { type: 'html_block', tag: '', content: '', nesting: 0, block: true, hidden: true }
        }
      } else if (kind === PARA.CR_HISTORY) {
        let historyHtml = ''
        if (specRoot) {
          const { renderCRHistoryTableHTML } = require('../md2docx/crHistoryRenderer')
          historyHtml = renderCRHistoryTableHTML(specRoot)
        }
        tokens[i] = { type: 'html_block', tag: '', content: historyHtml, nesting: 0, block: true }
        tokens[i + 1] = { type: 'html_block', tag: '', content: '', nesting: 0, block: true, hidden: true }
        if (tokens[i + 2] && tokens[i + 2].type === 'paragraph_close') {
          tokens[i + 2] = { type: 'html_block', tag: '', content: '', nesting: 0, block: true, hidden: true }
        }
        // Mark preceding paragraph as table caption if it qualifies
        let prevIdx = i - 1
        while (prevIdx >= 0 && tokens[prevIdx].type === 'paragraph_close') prevIdx--
        if (prevIdx >= 1 && tokens[prevIdx].type === 'inline' && tokens[prevIdx - 1].type === 'paragraph_open') {
          const prevText = extractText(tokens[prevIdx])
          if (/^(\*\*)?Table/i.test(prevText)) {
            if (!tokens[prevIdx - 1].attrs) tokens[prevIdx - 1].attrs = []
            tokens[prevIdx - 1].attrs.push(['class', 'table-caption'])
          }
        }
      }
    }
  }

  /**
   * Inserts section marker html_block tokens before each top-level heading and each
   * FILE comment. A FILE comment directly followed by (auto-)headings forms a single
   * boundary, so the marker lands before the FILE comment.
   */
  _insertSectionMarkers(tokens) {
    const { SECTION_MARKER } = require('./sectionDiff')
    const marker = () => ({ type: 'html_block', tag: '', content: SECTION_MARKER, nesting: 0, level: 0, block: true, map: null })
    const isComment = (t, re) => t.type === 'html_block' && re.test(t.content)
    const FILE_RE = /^<!--\s*FILE:/
    const AUTO_RE = /^<!--\s*AUTO-HEADING\s*-->/
    const OMITTED_RE = /^<!--\s*OMITTED\s*-->/
    const out = []
    let atBoundary = false
    for (const t of tokens) {
      const isFile = t.level === 0 && isComment(t, FILE_RE)
      const isAuto = t.level === 0 && isComment(t, AUTO_RE)
      const isOmitted = t.level === 0 && isComment(t, OMITTED_RE)
      const isHeading = t.type === 'heading_open' && t.level === 0
      // A FILE comment or OMITTED marker always starts a section; an AUTO-HEADING
      // comment or heading does so unless it directly follows the FILE/AUTO-HEADING
      // comment of its section. OMITTED markers form sections of their own.
      if (isFile || isOmitted || ((isAuto || isHeading) && !atBoundary)) out.push(marker())
      out.push(t)
      atBoundary = isFile || isAuto
    }
    tokens.splice(0, tokens.length, ...out)
  }

  /**
   * Annotates tokens with data-source-line and data-source-file attributes
   * for scroll sync in the VS Code preview.
   */
  _annotateForPreview(tokens, env) {
    env._forPreview = true
    env._annotateSourceLines = true
    let currentFile = null
    let fileStartLine = 0
    tokens.forEach(token => {
      if (token.type === 'html_block') {
        const m = token.content.match(/^<!--\s*FILE:\s*(.+?)\s*-->/)
        if (m) {
          currentFile = m[1]
          fileStartLine = token.map ? token.map[1] : 0
        }
      }
      if (token.map && (token.type.endsWith('_open') || token.type === 'fence' || token.type === 'hr')) {
        if (!token.attrs) token.attrs = []
        token.attrs.push(['data-source-line', token.map[0] - fileStartLine])
        if (currentFile) token.attrs.push(['data-source-file', currentFile])
      }
    })
  }

  /**
   * Post-processes rendered HTML: injects cover pages, resolves image URIs
   * for preview, and removes FILE comment markers.
   */
  _postProcessHtml(htmlBody, env, { forPreview, resolveUris, frontPageData, crCoverPageData }) {
    // Cover page injection: CR cover page takes precedence over standard front page.
    if (crCoverPageData) {
      const { renderCRCoverPageHTML } = require('./crCoverPageRenderer')
      htmlBody = renderCRCoverPageHTML(crCoverPageData) + htmlBody
    } else if (frontPageData) {
      const { buildFrontPageHtml } = require('./frontPage')
      htmlBody = buildFrontPageHtml(frontPageData) + htmlBody
    }

    // Remove FILE comments from preview output
    if (forPreview) {
      htmlBody = htmlBody.replace(/<!-- FILE: [^>]+ -->/g, '')
    }

    // Resolve image paths through fileResolver.resolveImageUri for preview
    if (resolveUris) {
      const resolveImageUri = env._fileResolver && env._fileResolver.resolveImageUri
      if (resolveImageUri) {
        htmlBody = htmlBody.replace(/<img([^>]*?)src="([^"]+)"([^>]*?)>/g, (match, before, src, after) => {
          if (/^(https?:|data:|vscode-)/.test(src)) return match
          let absPath = null
          if (path.isAbsolute(src)) {
            absPath = src
          } else {
            const specRoot = env._specRootPath || this.specRootPath
            if (specRoot) {
              absPath = path.join(path.dirname(specRoot), src)
            } else if (env._baseDir) {
              absPath = path.join(env._baseDir, src)
            }
          }
          if (absPath && this._fileExists(absPath, env._fileResolver)) {
            return `<img${before}src="${resolveImageUri(absPath)}"${after}>`
          }
          return match
        })
      }
    }

    return htmlBody
  }

  /**
   * Wraps body content in a complete HTML document with CSS, mermaid, and KaTeX.
   *
   * @param {string} htmlBody - Rendered HTML body content.
   * @param {string} [extraHeadContent=''] - Additional content for the <head>.
   * @returns {string} Complete HTML document string.
   */
  wrapHtml(htmlBody, extraHeadContent = '') {
    if (!this._katexCss) {
      this._katexCss = fs.readFileSync(require.resolve('katex/dist/katex.min.css'), 'utf8')
    }

    return `<!DOCTYPE html>
<html><head><meta charset="UTF-8">
<style>${this._katexCss}
${this.css}</style>
${extraHeadContent}
</head><body>${htmlBody}</body></html>`
  }

  /**
   * Renders markdown content to HTML for the webview preview panel.
   *
   * @param {string} content - Markdown source text.
   * @param {string|null} [baseDir=null] - Base directory for resolving relative image paths.
   * @param {string|null} [filePath=null] - Source file path for section numbering.
   * @param {string|null} [specRootPath=null] - Override spec root for this render.
   * @param {object|null} [frontPageData=null] - Front page JSON data.
   * @param {object|null} [crCoverPageData=null] - CR cover page JSON data.
   * @returns {string} Complete HTML document string with embedded scripts.
   */
  renderMarkdown(content, baseDir = null, filePath = null, specRootPath = null, frontPageData = null, crCoverPageData = null) {
    const htmlBody = this.renderBody(content, true, baseDir, filePath, specRootPath, frontPageData, crCoverPageData)
    return this.wrapHtml(htmlBody, this.extraHeadContent)
  }

  /**
   * Renders markdown content to a standalone HTML document for export.
   *
   * @param {string} content - Markdown source text.
   * @param {string|null} [specRootPath=null] - Override spec root for this render.
   * @param {object|null} [frontPageData=null] - Front page JSON data.
   * @param {object|null} [crCoverPageData=null] - CR cover page JSON data.
   * @returns {string} Complete HTML document string.
   */
  renderMarkdownForExport(content, specRootPath = null, frontPageData = null, crCoverPageData = null) {
    const htmlBody = this.renderBody(content, false, null, null, specRootPath, frontPageData, crCoverPageData)
    return this.wrapHtml(htmlBody)
  }

  /**
   * Checks if a file exists, using the given resolver if provided, else
   * the handler's own fileResolver, else the filesystem directly.
   * @param {string} absPath
   * @param {object|null} [resolver]
   * @returns {boolean}
   */
  _fileExists(absPath, resolver) {
    const r = resolver !== undefined ? resolver : this.fileResolver
    if (r) {
      if (typeof r.exists === 'function') return r.exists(absPath)
      try { const c = r(absPath); return c !== null && c !== undefined } catch (e) { return false }
    }
    return fs.existsSync(absPath)
  }

  /**
   * Exports a directory of markdown/ASN.1 files to a standalone HTML file.
   *
   * @param {string} inputDir - Absolute path to the source directory.
   * @param {string} outputDir - Absolute path to the output directory.
   * @param {object} [options]
   * @param {object|null} [options.frontPageData]
   * @param {object|null} [options.crCoverPageData]
   * @returns {{ fileCount: number, imageCount: number, message: string }}
   */
  exportHtmlFromDirectory(inputDir, outputDir, options = {}) {
    const { exportHtml } = require('./exportHtml')
    return exportHtml({
      inputPaths: [path.resolve(inputDir)],
      outputPath: path.join(path.resolve(outputDir), 'index.html'),
      specRoot: this.specRootPath || path.resolve(inputDir),
      css: this.css,
      mermaidConfig: this.mermaidConfig,
      mscgenConfig: this.mscgenConfig,
      frontPageData: options.frontPageData || null,
      crCoverPageData: options.crCoverPageData || null,
    })
  }
}

module.exports = { Md2Html }
