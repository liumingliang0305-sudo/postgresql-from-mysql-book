(() => {
  "use strict";

  const DEFAULT_DOCUMENT = "chapters/00-preface.md";
  const BOOK_TITLE = "从 MySQL 到 PostgreSQL";

  const elements = {
    article: document.querySelector("#article-content"),
    brandLink: document.querySelector("#brand-link"),
    chapterCount: document.querySelector("#chapter-count"),
    main: document.querySelector("#main-content"),
    menuButton: document.querySelector("#menu-button"),
    navigation: document.querySelector("#book-navigation"),
    pageToc: document.querySelector("#page-toc"),
    pageTocAside: document.querySelector("#page-toc-aside"),
    pager: document.querySelector("#chapter-pager"),
    progress: document.querySelector("#reading-progress"),
    scrim: document.querySelector("#sidebar-scrim"),
    searchButton: document.querySelector("#search-button"),
    searchCloseButton: document.querySelector("#search-close-button"),
    searchDialog: document.querySelector("#search-dialog"),
    searchInput: document.querySelector("#search-input"),
    searchResults: document.querySelector("#search-results"),
    searchStatus: document.querySelector("#search-status"),
    sidebar: document.querySelector("#book-sidebar"),
    sidebarCloseButton: document.querySelector("#sidebar-close-button"),
    sidebarToggleButton: document.querySelector("#sidebar-toggle-button"),
    themeButton: document.querySelector("#theme-button"),
    themeColorMeta: document.querySelector("#theme-color-meta"),
  };

  const state = {
    activeChapterId: "",
    chapters: [],
    sections: [],
    readmeMeta: { routes: [], conventions: "" },
    documentCache: new Map(),
    chapterMarkdownCache: new Map(),
    searchIndex: null,
    searchIndexingPromise: null,
    searchMatches: [],
    selectedSearchIndex: -1,
    lastFocusedBeforeSearch: null,
    scrollFrame: null,
  };

  /* --------------------------------------------------------------------------
     Utilities & Slugification
     -------------------------------------------------------------------------- */

  function createSlugger() {
    const counts = new Map();
    return function slugify(text) {
      const base = String(text)
        .toLowerCase()
        .trim()
        .replace(/[`*_~]/g, "")
        .replace(/[\s]+/g, "-")
        .replace(/[：:，,。！？?、；;（）()【】\[\]“”‘’'"《》<>/\\]/g, "")
        .replace(/-+/g, "-")
        .replace(/^-|-$/g, "");

      const count = counts.get(base) || 0;
      counts.set(base, count + 1);
      return count === 0 ? base : `${base}-${count}`;
    };
  }

  let activeSlugger = createSlugger();

  function escapeHtml(value) {
    return String(value)
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#039;");
  }

  async function fetchText(file) {
    if (state.documentCache.has(file)) {
      return state.documentCache.get(file);
    }
    const response = await fetch(file, { cache: "no-cache" });
    if (!response.ok) {
      throw new Error(`无法读取 ${file}`);
    }
    const text = await response.text();
    state.documentCache.set(file, text);
    return text;
  }

  function configureMarked() {
    if (!window.marked) {
      throw new Error("Markdown 渲染器未能加载");
    }

    const renderer = {
      heading({ tokens, depth }) {
        const text = this.parser.parseInline(tokens);
        const plainText = text.replace(/<[^>]*>/g, "");
        const id = activeSlugger(plainText);

        if (depth === 1) {
          return `<h1 id="${escapeHtml(id)}">${text}</h1>`;
        }
        return `<h${depth} id="${escapeHtml(id)}"><a class="heading-anchor" href="#${encodeURI(id)}">${text}</a></h${depth}>`;
      },
    };

    window.marked.use({
      gfm: true,
      breaks: false,
      renderer,
    });
  }

  /* --------------------------------------------------------------------------
     Parse README.md -> Sections, Chapters, Reading Routes, Conventions
     -------------------------------------------------------------------------- */

  function formatChapterLabel(fullTitle) {
    const chapterMatch = fullTitle.match(/^第\s*(\d+)\s*章[：:]\s*(.+)$/);
    if (chapterMatch) {
      return {
        numLabel: chapterMatch[1].padStart(2, "0"),
        shortTitle: chapterMatch[2].trim(),
        isAppendix: false,
      };
    }

    const prefaceMatch = fullTitle.match(/^前言[：:]\s*(.+)$/);
    if (prefaceMatch) {
      return {
        numLabel: "序",
        shortTitle: prefaceMatch[1].trim(),
        isAppendix: false,
      };
    }

    const appendixMatch = fullTitle.match(/^附录\s*([A-Z])[：:]\s*(.+)$/);
    if (appendixMatch) {
      return {
        numLabel: appendixMatch[1],
        shortTitle: appendixMatch[2].trim(),
        isAppendix: true,
      };
    }

    if (fullTitle === "参考资料") {
      return {
        numLabel: "参",
        shortTitle: "参考资料",
        isAppendix: true,
      };
    }

    return {
      numLabel: "·",
      shortTitle: fullTitle,
      isAppendix: false,
    };
  }

  function parseReadme(markdown) {
    const sections = [];
    const appendixChapters = [];
    const routes = [];
    let conventions = "";

    let currentTopHeading = "";
    let currentSection = null;
    const conventionLines = [];

    for (const sourceLine of markdown.split("\n")) {
      const line = sourceLine.trim();

      const h2Match = line.match(/^##\s+(.+)$/);
      if (h2Match) {
        currentTopHeading = h2Match[1].trim();
        currentSection = null;
        continue;
      }

      if (currentTopHeading === "阅读路线") {
        const routeMatch = line.match(/^-\s+([^：:]+)[：:]\s*(.+)$/);
        if (routeMatch) {
          routes.push({
            goal: routeMatch[1].trim(),
            path: routeMatch[2].trim(),
          });
        }
        continue;
      }

      if (currentTopHeading === "示例约定") {
        if (line) conventionLines.push(line);
        continue;
      }

      if (currentTopHeading !== "目录") continue;

      const sectionMatch = line.match(/^###\s+(.+)$/);
      if (sectionMatch) {
        currentSection = {
          title: sectionMatch[1].trim(),
          chapters: [],
        };
        sections.push(currentSection);
        continue;
      }

      const linkMatch = line.match(/^-\s+\[([^\]]+)\]\(([^)#]+\.md)(?:#([^)]*))?\)$/);
      if (!linkMatch || !currentSection) continue;

      const fullTitle = linkMatch[1].trim();
      const file = linkMatch[2];
      const anchor = linkMatch[3] ? decodeURIComponent(linkMatch[3]) : "";
      const { numLabel, shortTitle, isAppendix } = formatChapterLabel(fullTitle);

      const chapter = {
        id: `${file}#${anchor}`,
        title: fullTitle,
        shortTitle,
        numLabel,
        file,
        anchor,
        section: isAppendix ? "附录与参考" : currentSection.title,
      };

      if (isAppendix) {
        appendixChapters.push(chapter);
      } else {
        currentSection.chapters.push(chapter);
      }
    }

    const filteredSections = sections.filter((section) => section.chapters.length > 0);
    if (appendixChapters.length > 0) {
      filteredSections.push({
        title: "附录与参考",
        chapters: appendixChapters,
      });
    }

    conventions = conventionLines.join(" ");
    return {
      sections: filteredSections,
      readmeMeta: { routes, conventions },
    };
  }

  /* --------------------------------------------------------------------------
     Split Multi-Chapter Part Markdown into Clean Individual Chapters
     -------------------------------------------------------------------------- */

  function splitPartIntoChapters(file, rawMarkdown) {
    if (file === DEFAULT_DOCUMENT) {
      return new Map([["", rawMarkdown]]);
    }

    const slugger = createSlugger();
    const lines = rawMarkdown.split("\n");
    const chunks = [];
    let current = null;
    let inFence = false;

    for (const line of lines) {
      if (/^```/.test(line.trim())) {
        inFence = !inFence;
      }

      if (!inFence && /^##\s+/.test(line)) {
        const headingText = line.replace(/^##\s+/, "").trim();
        const anchor = slugger(headingText);
        current = { anchor, lines: [line] };
        chunks.push(current);
        continue;
      }

      if (current) {
        current.lines.push(line);
      }
    }

    const map = new Map();
    for (const chunk of chunks) {
      // Promote heading depths by 1 (## -> #, ### -> ##, #### -> ###) outside code fences
      let fence = false;
      const promoted = chunk.lines
        .map((line) => {
          if (/^```/.test(line.trim())) {
            fence = !fence;
            return line;
          }
          if (!fence && /^#{2,6}\s+/.test(line)) {
            return line.slice(1);
          }
          return line;
        })
        .join("\n")
        .trim();

      map.set(chunk.anchor, promoted);
    }

    return map;
  }

  async function getChapterMarkdown(chapter) {
    if (state.chapterMarkdownCache.has(chapter.id)) {
      return state.chapterMarkdownCache.get(chapter.id);
    }

    const raw = await fetchText(chapter.file);
    const chapterMap = splitPartIntoChapters(chapter.file, raw);

    for (const [anchor, markdown] of chapterMap.entries()) {
      state.chapterMarkdownCache.set(`${chapter.file}#${anchor}`, markdown);
    }

    return (
      chapterMap.get(chapter.anchor) ||
      chapterMap.values().next().value ||
      raw
    );
  }

  /* --------------------------------------------------------------------------
     Lightweight Editorial Syntax Highlighter (SQL & Bash)
     -------------------------------------------------------------------------- */

  const SQL_KEYWORDS = new Set([
    "ADD", "ALL", "ALTER", "ANALYZE", "AND", "AS", "ASC", "AUTOVACUUM",
    "BEGIN", "BETWEEN", "BUFFERS", "BY", "CASCADE", "CASE", "CAST", "CHECK",
    "CLUSTER", "COLLATE", "COLUMN", "COMMIT", "COMMITTED", "CONCURRENTLY",
    "CONFLICT", "CONSTRAINT", "COPY", "CREATE", "CROSS", "CURRENT", "DATABASE",
    "DEFAULT", "DEFERRABLE", "DELETE", "DESC", "DISTINCT", "DO", "DROP",
    "ELSE", "ENABLE", "END", "EXCEPT", "EXCLUDE", "EXECUTE", "EXISTS",
    "EXPLAIN", "EXTENSION", "FALSE", "FETCH", "FILTER", "FIRST", "FOR",
    "FOREIGN", "FORMAT", "FREEZE", "FROM", "FULL", "FUNCTION", "GENERATED",
    "GRANT", "GROUP", "HAVING", "IDENTITY", "IF", "ILIKE", "IN", "INCLUDE",
    "INDEX", "INHERITS", "INNER", "INSERT", "INTERSECT", "INTO", "IS",
    "ISOLATION", "JOIN", "KEY", "LANGUAGE", "LAST", "LATERAL", "LEFT",
    "LEVEL", "LIKE", "LIMIT", "LIST", "LOCK", "LOGIN", "MATERIALIZED",
    "MERGE", "NOLOGIN", "NOT", "NOTHING", "NOWAIT", "NULL", "NULLS", "OF",
    "OFFSET", "ON", "ONLY", "OR", "ORDER", "OUTER", "OVER", "OWNED",
    "PARALLEL", "PARTITION", "PLPGSQL", "POLICY", "PREPARE", "PRIMARY",
    "PRIVILEGES", "PUBLICATION", "RANGE", "READ", "RECURSIVE", "REFERENCES",
    "REFRESH", "REINDEX", "RELEASE", "RENAME", "REPEATABLE", "REPLACE",
    "REPLICA", "RESET", "RESTRICT", "RETURNING", "RETURNS", "REVOKE",
    "RIGHT", "ROLE", "ROLLBACK", "ROW", "ROWS", "SAVEPOINT", "SCHEMA",
    "SECURITY", "SELECT", "SEQUENCE", "SERIALIZABLE", "SESSION", "SET",
    "SETTINGS", "SHARE", "SHOW", "SKIP", "SNAPSHOT", "SQL", "START",
    "STATISTICS", "STORAGE", "SUBSCRIPTION", "SYSTEM", "TABLE", "TABLES",
    "TEMP", "TEMPORARY", "THEN", "TO", "TRANSACTION", "TRIGGER", "TRUE",
    "TRUNCATE", "UNCOMMITTED", "UNION", "UNIQUE", "UNLOGGED", "UPDATE",
    "USAGE", "USING", "VACUUM", "VALIDATE", "VALUES", "VERBOSE", "VIEW",
    "VOLATILE", "WAL", "WHEN", "WHERE", "WINDOW", "WITH", "WORK", "WRITE",
  ]);

  const SQL_TYPES = new Set([
    "BIGINT", "BIGSERIAL", "BOOL", "BOOLEAN", "BYTEA", "CHAR", "CHARACTER",
    "CITEXT", "DATE", "DATETIME", "DECIMAL", "DOUBLE", "ENUM", "FLOAT",
    "INET", "INT", "INT4", "INT4RANGE", "INT8", "INTEGER", "INTERVAL",
    "JSON", "JSONB", "LONGTEXT", "NUMERIC", "REAL", "REGCLASS", "SERIAL",
    "SMALLINT", "TEXT", "TIME", "TIMESTAMP", "TIMESTAMPTZ", "TINYINT",
    "TSVECTOR", "TSTZRANGE", "UNSIGNED", "UUID", "VARCHAR",
  ]);

  function highlightSql(source) {
    const tokenPattern =
      /(--[^\n]*|\/\*[\s\S]*?\*\/)|('(?:''|[^'])*')|(\$\d+\b|\b\d+(?:\.\d+)?\b)|(\b[A-Za-z_][A-Za-z0-9_]*\b)(?=\s*\()|(\b[A-Za-z_][A-Za-z0-9_]*\b)/g;

    let result = "";
    let lastIndex = 0;

    for (const match of source.matchAll(tokenPattern)) {
      const index = match.index ?? 0;
      if (index > lastIndex) {
        result += escapeHtml(source.slice(lastIndex, index));
      }

      const [full, comment, str, num, fnName, ident] = match;
      if (comment) {
        result += `<span class="tok-comment">${escapeHtml(comment)}</span>`;
      } else if (str) {
        result += `<span class="tok-str">${escapeHtml(str)}</span>`;
      } else if (num) {
        result += `<span class="tok-num">${escapeHtml(num)}</span>`;
      } else if (fnName) {
        const upper = fnName.toUpperCase();
        if (SQL_KEYWORDS.has(upper)) {
          result += `<span class="tok-kw">${escapeHtml(fnName)}</span>`;
        } else if (SQL_TYPES.has(upper)) {
          result += `<span class="tok-type">${escapeHtml(fnName)}</span>`;
        } else {
          result += `<span class="tok-fn">${escapeHtml(fnName)}</span>`;
        }
      } else if (ident) {
        const upper = ident.toUpperCase();
        if (SQL_KEYWORDS.has(upper)) {
          result += `<span class="tok-kw">${escapeHtml(ident)}</span>`;
        } else if (SQL_TYPES.has(upper)) {
          result += `<span class="tok-type">${escapeHtml(ident)}</span>`;
        } else {
          result += escapeHtml(ident);
        }
      } else {
        result += escapeHtml(full);
      }

      lastIndex = index + full.length;
    }

    if (lastIndex < source.length) {
      result += escapeHtml(source.slice(lastIndex));
    }
    return result;
  }

  function highlightBash(source) {
    const tokenPattern =
      /(#[^\n]*)|('(?:[^']*)'|"(?:\\.|[^"\\])*")|(\s--?[A-Za-z0-9_-]+)/g;

    let result = "";
    let lastIndex = 0;

    for (const match of source.matchAll(tokenPattern)) {
      const index = match.index ?? 0;
      if (index > lastIndex) {
        result += escapeHtml(source.slice(lastIndex, index));
      }

      const [full, comment, str, flag] = match;
      if (comment) {
        result += `<span class="tok-comment">${escapeHtml(comment)}</span>`;
      } else if (str) {
        result += `<span class="tok-str">${escapeHtml(str)}</span>`;
      } else if (flag) {
        result += `<span class="tok-type">${escapeHtml(flag)}</span>`;
      } else {
        result += escapeHtml(full);
      }

      lastIndex = index + full.length;
    }

    if (lastIndex < source.length) {
      result += escapeHtml(source.slice(lastIndex));
    }
    return result;
  }

  /* --------------------------------------------------------------------------
     Render Sidebar Navigation
     -------------------------------------------------------------------------- */

  function renderNavigation() {
    elements.navigation.replaceChildren();
    const fragment = document.createDocumentFragment();

    for (const section of state.sections) {
      const group = document.createElement("section");
      group.className = "nav-section";

      const heading = document.createElement("h2");
      heading.className = "nav-section__title";
      heading.textContent = section.title;
      group.append(heading);

      const list = document.createElement("ul");
      list.className = "nav-section__list";

      for (const chapter of section.chapters) {
        const item = document.createElement("li");
        const button = document.createElement("button");
        button.type = "button";
        button.className = "nav-link";
        button.dataset.chapterId = chapter.id;

        const num = document.createElement("span");
        num.className = "nav-link__num";
        num.textContent = chapter.numLabel;

        const label = document.createElement("span");
        label.className = "nav-link__label";
        label.textContent = chapter.shortTitle;

        button.append(num, label);
        button.addEventListener("click", () => navigateToChapter(chapter));
        item.append(button);
        list.append(item);
      }

      group.append(list);
      fragment.append(group);
    }

    elements.navigation.append(fragment);

    const numberedCount = state.chapters.filter((ch) =>
      /^第\s*\d+\s*章/.test(ch.title),
    ).length;
    const appendixCount = state.chapters.filter((ch) =>
      /^附录\s*[A-Z]/.test(ch.title),
    ).length;
    elements.chapterCount.textContent = `${numberedCount} 章 · ${appendixCount} 附录`;
  }

  function updateSidebarActive(chapterId, scrollIntoView = false) {
    for (const link of elements.navigation.querySelectorAll(".nav-link")) {
      const active = link.dataset.chapterId === chapterId;
      link.classList.toggle("is-active", active);
      if (active) {
        link.setAttribute("aria-current", "page");
        if (scrollIntoView) {
          link.scrollIntoView({ block: "nearest", inline: "nearest" });
        }
      } else {
        link.removeAttribute("aria-current");
      }
    }
  }

  /* --------------------------------------------------------------------------
     Location Resolution & Navigation
     -------------------------------------------------------------------------- */

  function findChapterByLocation(docParam, anchorParam) {
    const file = state.chapters.some((ch) => ch.file === docParam)
      ? docParam
      : DEFAULT_DOCUMENT;

    if (anchorParam) {
      const exact = state.chapters.find(
        (ch) => ch.file === file && ch.anchor === anchorParam,
      );
      if (exact) return { chapter: exact, subAnchor: "" };
    }

    const firstInFile = state.chapters.find((ch) => ch.file === file);
    return {
      chapter: firstInFile || state.chapters[0],
      subAnchor: anchorParam && firstInFile?.anchor !== anchorParam ? anchorParam : "",
    };
  }

  function currentLocation() {
    const url = new URL(window.location.href);
    const docParam = url.searchParams.get("doc") || DEFAULT_DOCUMENT;
    const rawHash = url.hash.replace(/^#/, "");
    let anchorParam = "";
    try {
      anchorParam = decodeURIComponent(rawHash);
    } catch {
      anchorParam = rawHash;
    }
    return { docParam, anchorParam };
  }

  function buildChapterHref(chapter, subAnchor = "") {
    const url = new URL(window.location.href);
    if (chapter.file === DEFAULT_DOCUMENT && !chapter.anchor && !subAnchor) {
      url.searchParams.delete("doc");
      url.hash = "";
    } else {
      url.searchParams.set("doc", chapter.file);
      url.hash = encodeURI(subAnchor || chapter.anchor || "");
    }
    return `${url.pathname}${url.search}${url.hash}`;
  }

  function updateUrl(chapter, { replace = false, subAnchor = "" } = {}) {
    const href = buildChapterHref(chapter, subAnchor);
    window.history[replace ? "replaceState" : "pushState"](
      { chapterId: chapter.id },
      "",
      href,
    );
  }

  async function navigateToChapter(chapter, options = {}) {
    const {
      replace = false,
      updateHistory = true,
      subAnchor = "",
      scrollSidebar = true,
    } = options;

    if (!chapter) return;

    if (updateHistory) {
      updateUrl(chapter, { replace, subAnchor });
    }

    if (state.activeChapterId !== chapter.id) {
      await renderChapter(chapter, subAnchor);
    } else if (subAnchor) {
      scrollToHeading(subAnchor);
    } else {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }

    updateSidebarActive(chapter.id, scrollSidebar);
    closeMobileSidebar();
  }

  /* --------------------------------------------------------------------------
     Chapter Rendering & Editorial DOM Enhancements
     -------------------------------------------------------------------------- */

  function estimateReadingMinutes(markdown) {
    const plain = markdown
      .replace(/```[\s\S]*?```/g, (block) => block.slice(0, 120))
      .replace(/[#>*`|_\-\[\]()]/g, " ");
    const cjkChars = (plain.match(/[\u4e00-\u9fff]/g) || []).length;
    const latinWords = (plain.match(/[A-Za-z0-9_]+/g) || []).length;
    const equivalentChars = cjkChars + latinWords * 1.8;
    return Math.max(1, Math.round(equivalentChars / 420));
  }

  async function renderChapter(chapter, subAnchor = "") {
    showLoading();
    state.activeChapterId = chapter.id;
    activeSlugger = createSlugger();

    try {
      const markdown = await getChapterMarkdown(chapter);
      const html = window.marked.parse(markdown);
      elements.article.innerHTML = html;

      hardenRenderedContent();
      insertChapterMeta(chapter, markdown);
      enhanceCodeBlocks();
      enhanceTables();
      enhanceChapterOutro();

      if (chapter.file === DEFAULT_DOCUMENT) {
        appendPrefaceGuide();
      }

      buildPageToc();
      renderPager(chapter);

      document.title = `${chapter.title} · ${BOOK_TITLE}`;

      window.requestAnimationFrame(() => {
        if (subAnchor && document.getElementById(subAnchor)) {
          scrollToHeading(subAnchor, "auto");
        } else {
          window.scrollTo({ top: 0, behavior: "auto" });
        }
        updateReadingProgress();
        updateActiveTocLink();
      });
    } catch (error) {
      showError(error instanceof Error ? error.message : "页面加载失败");
    }
  }

  function hardenRenderedContent() {
    elements.article
      .querySelectorAll("script, iframe, object, embed, form")
      .forEach((node) => node.remove());

    for (const node of elements.article.querySelectorAll("*")) {
      for (const attribute of [...node.attributes]) {
        if (attribute.name.toLowerCase().startsWith("on")) {
          node.removeAttribute(attribute.name);
        }
      }
    }

    for (const link of elements.article.querySelectorAll("a[href]")) {
      const href = link.getAttribute("href") || "";
      if (/^javascript:/i.test(href)) {
        link.removeAttribute("href");
        continue;
      }

      if (/^https?:\/\//i.test(href)) {
        link.target = "_blank";
        link.rel = "noreferrer";
      }
    }
  }

  function insertChapterMeta(chapter, markdown) {
    const h1 = elements.article.querySelector("h1");
    if (!h1) return;

    const minutes = estimateReadingMinutes(markdown);
    const meta = document.createElement("p");
    meta.className = "chapter-meta";

    const sectionSpan = document.createElement("span");
    sectionSpan.textContent = chapter.section;

    const sep = document.createElement("span");
    sep.className = "chapter-meta__sep";
    sep.setAttribute("aria-hidden", "true");
    sep.textContent = "·";

    const timeSpan = document.createElement("span");
    timeSpan.textContent = `约 ${minutes} 分钟阅读`;

    meta.append(sectionSpan, sep, timeSpan);
    h1.insertAdjacentElement("afterend", meta);
  }

  function enhanceCodeBlocks() {
    for (const pre of [...elements.article.querySelectorAll("pre")]) {
      const code = pre.querySelector("code");
      if (!code) continue;

      const rawText = code.textContent || "";
      const languageClass = [...code.classList].find((name) =>
        name.startsWith("language-"),
      );
      const lang = languageClass ? languageClass.replace("language-", "").toLowerCase() : "";

      if (lang === "sql") {
        code.innerHTML = highlightSql(rawText);
      } else if (lang === "bash" || lang === "sh" || lang === "shell") {
        code.innerHTML = highlightBash(rawText);
      }

      const wrapper = document.createElement("div");
      wrapper.className = lang === "text" ? "code-block code-block--diagram" : "code-block";

      const header = document.createElement("div");
      header.className = "code-block__header";

      const langLabel = document.createElement("span");
      langLabel.className = "code-block__lang";
      if (lang === "sql") langLabel.textContent = "SQL";
      else if (lang === "bash" || lang === "sh") langLabel.textContent = "Bash";
      else if (lang === "text") langLabel.textContent = "结构示意";
      else langLabel.textContent = lang ? lang.toUpperCase() : "示例";

      const copyButton = document.createElement("button");
      copyButton.type = "button";
      copyButton.className = "copy-code";
      copyButton.textContent = "复制";
      copyButton.setAttribute("aria-label", "复制代码");
      copyButton.addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(rawText);
          copyButton.textContent = "已复制";
          copyButton.classList.add("is-copied");
          window.setTimeout(() => {
            copyButton.textContent = "复制";
            copyButton.classList.remove("is-copied");
          }, 1500);
        } catch {
          copyButton.textContent = "复制失败";
        }
      });

      header.append(langLabel, copyButton);
      pre.parentNode.insertBefore(wrapper, pre);
      wrapper.append(header, pre);
    }
  }

  function enhanceTables() {
    for (const table of [...elements.article.querySelectorAll("table")]) {
      const colCount = table.querySelectorAll("thead th").length;
      if (colCount >= 3) {
        table.classList.add("table--wide");
      }
      const container = document.createElement("div");
      container.className = "table-scroll";
      table.parentNode.insertBefore(container, table);
      container.append(table);
    }
  }

  function enhanceChapterOutro() {
    const paragraphs = [...elements.article.querySelectorAll(":scope > p")];
    let conclusionEl = null;
    let questionEl = null;

    for (const p of paragraphs) {
      const firstChild = p.firstElementChild;
      if (!firstChild || firstChild.tagName !== "STRONG") continue;
      const labelText = firstChild.textContent.trim();
      if (labelText === "本章结论") conclusionEl = p;
      else if (labelText === "思考题") questionEl = p;
    }

    if (!conclusionEl && !questionEl) return;

    const outro = document.createElement("section");
    outro.className = "chapter-outro";
    outro.setAttribute("aria-label", "本章小结");

    const buildNote = (sourceP, labelTitle, modifier) => {
      const note = document.createElement("div");
      note.className = `outro-note outro-note--${modifier}`;

      const label = document.createElement("span");
      label.className = "outro-note__label";
      label.textContent = labelTitle;

      const body = document.createElement("p");
      body.className = "outro-note";

      const clone = sourceP.cloneNode(true);
      if (clone.firstElementChild) clone.firstElementChild.remove();
      if (clone.firstChild && clone.firstChild.nodeType === Node.TEXT_NODE) {
        clone.firstChild.textContent = clone.firstChild.textContent.replace(/^[：:]\s*/, "");
      }
      while (clone.firstChild) {
        body.append(clone.firstChild);
      }

      note.append(label, body);
      return note;
    };

    const anchorNode = conclusionEl || questionEl;
    anchorNode.parentNode.insertBefore(outro, anchorNode);

    if (conclusionEl) {
      outro.append(buildNote(conclusionEl, "本章结论", "conclusion"));
      conclusionEl.remove();
    }
    if (questionEl) {
      outro.append(buildNote(questionEl, "思考题", "question"));
      questionEl.remove();
    }
  }

  function findFirstChapterOfPart(partChineseNum) {
    const prefix = `第${partChineseNum}部分`;
    const section = state.sections.find((sec) => sec.title.startsWith(prefix));
    return section?.chapters[0] || null;
  }

  function findChapterByKeyword(keyword) {
    return state.chapters.find((ch) => ch.title.includes(keyword)) || null;
  }

  function appendChapterLink(container, label, targetChapter) {
    if (!targetChapter) {
      container.append(document.createTextNode(label));
      return;
    }
    const link = document.createElement("a");
    link.href = buildChapterHref(targetChapter);
    link.textContent = label;
    link.addEventListener("click", (event) => {
      event.preventDefault();
      navigateToChapter(targetChapter);
    });
    container.append(link);
  }

  function linkifyRouteText(container, text) {
    const pattern =
      /第([一二三四五六七](?:、[一二三四五六七])*)部分|(执行计划)|(膨胀治理)|(高可用)/g;
    let lastIndex = 0;

    for (const match of text.matchAll(pattern)) {
      const index = match.index ?? 0;
      if (index > lastIndex) {
        container.append(document.createTextNode(text.slice(lastIndex, index)));
      }

      const [full, partList, planKw, bloatKw, haKw] = match;
      if (partList) {
        const parts = partList.split("、");
        if (parts.length === 1) {
          appendChapterLink(container, full, findFirstChapterOfPart(parts[0]));
        } else {
          container.append(document.createTextNode("第"));
          parts.forEach((num, idx) => {
            if (idx > 0) container.append(document.createTextNode("、"));
            appendChapterLink(container, num, findFirstChapterOfPart(num));
          });
          container.append(document.createTextNode("部分"));
        }
      } else if (planKw) {
        appendChapterLink(container, full, findChapterByKeyword("EXPLAIN ANALYZE"));
      } else if (bloatKw) {
        appendChapterLink(container, full, findChapterByKeyword("膨胀"));
      } else if (haKw) {
        appendChapterLink(container, full, findChapterByKeyword("高可用"));
      } else {
        container.append(document.createTextNode(full));
      }

      lastIndex = index + full.length;
    }

    if (lastIndex < text.length) {
      container.append(document.createTextNode(text.slice(lastIndex)));
    }
  }

  function appendPrefaceGuide() {
    const { routes, conventions } = state.readmeMeta;
    if (routes.length === 0 && !conventions) return;

    const guide = document.createElement("section");
    guide.className = "preface-guide";

    if (routes.length > 0) {
      const heading = document.createElement("h2");
      heading.id = activeSlugger("阅读路线");
      heading.innerHTML = `<a class="heading-anchor" href="#${encodeURI(heading.id)}">阅读路线</a>`;
      guide.append(heading);

      const list = document.createElement("ul");
      list.className = "route-list";

      for (const route of routes) {
        const item = document.createElement("li");
        item.className = "route-item";

        const goal = document.createElement("span");
        goal.className = "route-item__goal";
        goal.textContent = route.goal;

        const pathSpan = document.createElement("span");
        pathSpan.className = "route-item__path";
        linkifyRouteText(pathSpan, route.path);

        item.append(goal, pathSpan);
        list.append(item);
      }

      guide.append(list);
    }

    if (conventions) {
      const heading = document.createElement("h2");
      heading.id = activeSlugger("示例约定");
      heading.innerHTML = `<a class="heading-anchor" href="#${encodeURI(heading.id)}">示例约定</a>`;
      guide.append(heading);

      const p = document.createElement("p");
      p.innerHTML = window.marked.parseInline(conventions);
      guide.append(p);
    }

    elements.article.append(guide);
  }

  /* --------------------------------------------------------------------------
     Right TOC & Bottom Chapter Pager
     -------------------------------------------------------------------------- */

  function buildPageToc() {
    elements.pageToc.replaceChildren();
    const headings = [...elements.article.querySelectorAll("h2, h3")];

    if (headings.length === 0) {
      elements.pageTocAside.classList.add("is-empty");
      return;
    }

    elements.pageTocAside.classList.remove("is-empty");
    const fragment = document.createDocumentFragment();

    for (const heading of headings) {
      const link = document.createElement("a");
      link.className = `toc-link toc-link--${heading.tagName.toLowerCase()}`;
      link.href = `#${encodeURI(heading.id)}`;
      link.textContent = heading.textContent.replace(/#$/, "").trim();
      link.dataset.anchor = heading.id;
      link.addEventListener("click", (event) => {
        event.preventDefault();
        scrollToHeading(heading.id, "smooth");
      });
      fragment.append(link);
    }

    elements.pageToc.append(fragment);
  }

  function renderPager(chapter) {
    elements.pager.replaceChildren();
    const index = state.chapters.findIndex((item) => item.id === chapter.id);
    if (index < 0) return;

    const previous = state.chapters[index - 1];
    const next = state.chapters[index + 1];

    if (previous) {
      elements.pager.append(createPagerLink(previous, "上一章", "←", "prev"));
    }
    if (next) {
      elements.pager.append(createPagerLink(next, "下一章", "→", "next"));
    }
  }

  function createPagerLink(chapter, label, arrow, direction) {
    const link = document.createElement("a");
    link.className = `pager-link pager-link--${direction}`;
    link.href = buildChapterHref(chapter);

    const dir = document.createElement("span");
    dir.className = "pager-link__dir";
    dir.textContent = direction === "prev" ? `${arrow} ${label}` : `${label} ${arrow}`;

    const title = document.createElement("span");
    title.className = "pager-link__title";
    title.textContent = chapter.title;

    link.append(dir, title);
    link.addEventListener("click", (event) => {
      event.preventDefault();
      navigateToChapter(chapter);
    });
    return link;
  }

  function scrollToHeading(id, behavior = "smooth") {
    const target = document.getElementById(id);
    if (target) {
      target.scrollIntoView({ block: "start", behavior });
    }
  }

  /* --------------------------------------------------------------------------
     Scroll Progress & Right TOC Scroll-Spy
     -------------------------------------------------------------------------- */

  function updateReadingProgress() {
    const scrollable = document.documentElement.scrollHeight - window.innerHeight;
    const ratio = scrollable > 0 ? Math.min(1, Math.max(0, window.scrollY / scrollable)) : 1;
    elements.progress.style.transform = `scaleX(${ratio})`;
  }

  function updateActiveTocLink() {
    const headings = [...elements.article.querySelectorAll("h2, h3")];
    if (headings.length === 0) return;

    const atBottom =
      window.scrollY > 0 &&
      window.scrollY + window.innerHeight >=
        document.documentElement.scrollHeight - 24;

    let active = headings[0];
    if (atBottom) {
      active = headings[headings.length - 1];
    } else {
      const threshold = 104;
      for (const heading of headings) {
        if (heading.getBoundingClientRect().top <= threshold) {
          active = heading;
        } else {
          break;
        }
      }
    }

    for (const link of elements.pageToc.querySelectorAll(".toc-link")) {
      link.classList.toggle("is-active", link.dataset.anchor === active.id);
    }
  }

  function onScroll() {
    updateReadingProgress();
    updateActiveTocLink();
  }

  /* --------------------------------------------------------------------------
     Full-Book Instant Search
     -------------------------------------------------------------------------- */

  function stripMarkdownForSearch(md) {
    return md
      .replace(/```[\w-]*\n/g, " ")
      .replace(/```/g, " ")
      .replace(/\|---[|\-\s]*/g, " ")
      .replace(/[#>*`|_~]/g, " ")
      .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
      .replace(/\s+/g, " ")
      .trim();
  }

  async function ensureSearchIndex() {
    if (state.searchIndex) return state.searchIndex;
    if (state.searchIndexingPromise) return state.searchIndexingPromise;

    elements.searchStatus.textContent = "正在索引全书 34 章内容...";

    state.searchIndexingPromise = (async () => {
      const uniqueFiles = [...new Set(state.chapters.map((ch) => ch.file))];
      await Promise.all(uniqueFiles.map((file) => fetchText(file)));

      const index = [];
      for (const chapter of state.chapters) {
        const md = await getChapterMarkdown(chapter);
        const plain = stripMarkdownForSearch(md);
        index.push({
          chapter,
          titleLower: chapter.title.toLowerCase(),
          sectionLower: chapter.section.toLowerCase(),
          plain,
          plainLower: plain.toLowerCase(),
        });
      }

      state.searchIndex = index;
      return index;
    })();

    return state.searchIndexingPromise;
  }

  function highlightQueryHtml(text, query) {
    if (!query) return escapeHtml(text);
    const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const regex = new RegExp(`(${escaped})`, "gi");
    return escapeHtml(text).replace(regex, "<mark>$1</mark>");
  }

  function extractSnippet(plain, matchIndex, queryLength) {
    const start = Math.max(0, matchIndex - 32);
    const end = Math.min(plain.length, matchIndex + queryLength + 68);
    const prefix = start > 0 ? "…" : "";
    const suffix = end < plain.length ? "…" : "";
    return `${prefix}${plain.slice(start, end).trim()}${suffix}`;
  }

  async function performSearch(rawQuery) {
    const query = rawQuery.trim();
    const index = await ensureSearchIndex();

    if (!query) {
      state.searchMatches = [];
      state.selectedSearchIndex = -1;
      elements.searchResults.replaceChildren();
      elements.searchStatus.textContent = `输入关键词搜索全书（已索引 ${index.length} 篇）`;
      return;
    }

    const qLower = query.toLowerCase();
    const scored = [];

    for (const entry of index) {
      const titlePos = entry.titleLower.indexOf(qLower);
      const bodyPos = entry.plainLower.indexOf(qLower);
      if (titlePos < 0 && bodyPos < 0) continue;

      let score = 0;
      if (titlePos >= 0) score += 100 - Math.min(titlePos, 50);
      if (bodyPos >= 0) score += 30;

      const snippet =
        bodyPos >= 0
          ? extractSnippet(entry.plain, bodyPos, query.length)
          : entry.plain.slice(0, 96);

      scored.push({ chapter: entry.chapter, score, snippet });
    }

    scored.sort((a, b) => b.score - a.score);
    const topMatches = scored.slice(0, 12);
    state.searchMatches = topMatches;
    state.selectedSearchIndex = topMatches.length > 0 ? 0 : -1;

    elements.searchResults.replaceChildren();

    if (topMatches.length === 0) {
      elements.searchStatus.textContent = `未找到与“${query}”相关的内容`;
      return;
    }

    elements.searchStatus.textContent = `找到 ${scored.length} 篇相关章节${scored.length > topMatches.length ? `，显示前 ${topMatches.length} 篇` : ""}`;

    const fragment = document.createDocumentFragment();
    topMatches.forEach((match, idx) => {
      const li = document.createElement("li");
      li.setAttribute("role", "option");

      const button = document.createElement("button");
      button.type = "button";
      button.className = `search-result-btn${idx === 0 ? " is-selected" : ""}`;
      button.dataset.index = String(idx);

      button.innerHTML = `
        <span class="search-result__meta">${escapeHtml(match.chapter.section)}</span>
        <span class="search-result__title">${highlightQueryHtml(match.chapter.title, query)}</span>
        <span class="search-result__snippet">${highlightQueryHtml(match.snippet, query)}</span>
      `;

      button.addEventListener("click", () => {
        closeSearch();
        navigateToChapter(match.chapter);
      });

      li.append(button);
      fragment.append(li);
    });

    elements.searchResults.append(fragment);
  }

  function updateSearchSelection(nextIndex) {
    if (state.searchMatches.length === 0) return;
    const count = state.searchMatches.length;
    state.selectedSearchIndex = (nextIndex + count) % count;

    const buttons = elements.searchResults.querySelectorAll(".search-result-btn");
    buttons.forEach((btn, idx) => {
      const selected = idx === state.selectedSearchIndex;
      btn.classList.toggle("is-selected", selected);
      if (selected) btn.scrollIntoView({ block: "nearest" });
    });
  }

  function openSearch() {
    state.lastFocusedBeforeSearch = document.activeElement;
    elements.searchDialog.hidden = false;
    document.body.style.overflow = "hidden";
    elements.searchInput.focus();
    elements.searchInput.select();
    performSearch(elements.searchInput.value);
  }

  function closeSearch() {
    if (elements.searchDialog.hidden) return;
    elements.searchDialog.hidden = true;
    document.body.style.overflow = "";
    if (state.lastFocusedBeforeSearch instanceof HTMLElement) {
      state.lastFocusedBeforeSearch.focus();
    }
  }

  /* --------------------------------------------------------------------------
     Theme, Sidebar & Focus Mode Controls
     -------------------------------------------------------------------------- */

  function syncThemeButtonLabel() {
    const isDark = document.documentElement.getAttribute("data-theme") === "dark";
    elements.themeButton.setAttribute(
      "aria-label",
      isDark ? "切换浅色模式" : "切换深色模式",
    );
    if (elements.themeColorMeta) {
      elements.themeColorMeta.setAttribute("content", isDark ? "#13161c" : "#fafafc");
    }
  }

  function toggleTheme() {
    const isDark = document.documentElement.getAttribute("data-theme") === "dark";
    const next = isDark ? "light" : "dark";
    if (next === "dark") {
      document.documentElement.setAttribute("data-theme", "dark");
    } else {
      document.documentElement.removeAttribute("data-theme");
    }
    try {
      window.localStorage.setItem("pgbook-theme", next);
    } catch {
      // Ignore storage errors
    }
    syncThemeButtonLabel();
  }

  function syncDesktopSidebarButton() {
    const collapsed = document.documentElement.classList.contains("sidebar-collapsed");
    elements.sidebarToggleButton.setAttribute("aria-pressed", String(collapsed));
    elements.sidebarToggleButton.setAttribute(
      "aria-label",
      collapsed ? "展开目录栏" : "收起目录栏",
    );
  }

  function toggleDesktopSidebar() {
    const collapsed = document.documentElement.classList.toggle("sidebar-collapsed");
    try {
      window.localStorage.setItem("pgbook-sidebar-collapsed", String(collapsed));
    } catch {
      // Ignore storage errors
    }
    syncDesktopSidebarButton();
  }

  function openMobileSidebar() {
    elements.sidebar.classList.add("is-open");
    elements.scrim.classList.add("is-visible");
    elements.menuButton.setAttribute("aria-expanded", "true");
    document.body.style.overflow = "hidden";
  }

  function closeMobileSidebar() {
    elements.sidebar.classList.remove("is-open");
    elements.scrim.classList.remove("is-visible");
    elements.menuButton.setAttribute("aria-expanded", "false");
    if (elements.searchDialog.hidden) {
      document.body.style.overflow = "";
    }
  }

  /* --------------------------------------------------------------------------
     Loading & Error UI
     -------------------------------------------------------------------------- */

  function showLoading() {
    elements.article.innerHTML = `
      <div class="article-loading" aria-label="正在加载正文">
        <span class="loading-line loading-line--title"></span>
        <span class="loading-line loading-line--meta"></span>
        <span class="loading-line"></span>
        <span class="loading-line"></span>
        <span class="loading-line loading-line--short"></span>
      </div>`;
    elements.pageToc.replaceChildren();
    elements.pager.replaceChildren();
  }

  function showError(message) {
    elements.article.innerHTML = `
      <div class="article-error" role="alert">
        <h1>正文未能加载</h1>
        <p>${escapeHtml(message)}。请确认通过本地或线上 HTTP 服务访问本页面。</p>
      </div>`;
  }

  /* --------------------------------------------------------------------------
     Keyboard Shortcuts & Event Wiring
     -------------------------------------------------------------------------- */

  function isEditableTarget(target) {
    if (!(target instanceof HTMLElement)) return false;
    const tag = target.tagName;
    return (
      tag === "INPUT" ||
      tag === "TEXTAREA" ||
      tag === "SELECT" ||
      target.isContentEditable
    );
  }

  function stepChapter(delta) {
    const index = state.chapters.findIndex((ch) => ch.id === state.activeChapterId);
    if (index < 0) return;
    const target = state.chapters[index + delta];
    if (target) navigateToChapter(target);
  }

  function wireEvents() {
    elements.brandLink.addEventListener("click", (event) => {
      if (state.chapters.length === 0) return;
      event.preventDefault();
      navigateToChapter(state.chapters[0]);
    });

    elements.menuButton.addEventListener("click", () => {
      if (elements.sidebar.classList.contains("is-open")) closeMobileSidebar();
      else openMobileSidebar();
    });
    elements.sidebarCloseButton.addEventListener("click", closeMobileSidebar);
    elements.scrim.addEventListener("click", closeMobileSidebar);

    elements.sidebarToggleButton.addEventListener("click", toggleDesktopSidebar);
    elements.themeButton.addEventListener("click", toggleTheme);

    elements.searchButton.addEventListener("click", openSearch);
    elements.searchCloseButton.addEventListener("click", closeSearch);
    elements.searchDialog.addEventListener("click", (event) => {
      if (event.target === elements.searchDialog) closeSearch();
    });

    elements.searchInput.addEventListener("input", () => {
      performSearch(elements.searchInput.value);
    });

    elements.searchInput.addEventListener("keydown", (event) => {
      if (event.key === "ArrowDown") {
        event.preventDefault();
        updateSearchSelection(state.selectedSearchIndex + 1);
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        updateSearchSelection(state.selectedSearchIndex - 1);
      } else if (event.key === "Enter" && state.selectedSearchIndex >= 0) {
        event.preventDefault();
        const match = state.searchMatches[state.selectedSearchIndex];
        if (match) {
          closeSearch();
          navigateToChapter(match.chapter);
        }
      }
    });

    window.addEventListener("scroll", onScroll, { passive: true });

    window.addEventListener("popstate", async () => {
      const { docParam, anchorParam } = currentLocation();
      const { chapter, subAnchor } = findChapterByLocation(docParam, anchorParam);
      await navigateToChapter(chapter, { updateHistory: false, subAnchor });
    });

    window.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        closeSearch();
        closeMobileSidebar();
        return;
      }

      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        if (elements.searchDialog.hidden) openSearch();
        else closeSearch();
        return;
      }

      if (!elements.searchDialog.hidden || isEditableTarget(event.target)) {
        return;
      }

      if (event.key === "/" && !event.metaKey && !event.ctrlKey && !event.altKey) {
        event.preventDefault();
        openSearch();
        return;
      }

      if (
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey &&
        !window.getSelection()?.toString()
      ) {
        if (event.key === "[" || event.key === "ArrowLeft") {
          stepChapter(-1);
        } else if (event.key === "]" || event.key === "ArrowRight") {
          stepChapter(1);
        }
      }
    });
  }

  /* --------------------------------------------------------------------------
     Initialize Application
     -------------------------------------------------------------------------- */

  async function initialize() {
    syncThemeButtonLabel();
    syncDesktopSidebarButton();
    wireEvents();

    try {
      configureMarked();
      const readme = await fetchText("README.md");
      const parsed = parseReadme(readme);
      state.sections = parsed.sections;
      state.chapters = state.sections.flatMap((section) => section.chapters);
      state.readmeMeta = parsed.readmeMeta;

      renderNavigation();

      const { docParam, anchorParam } = currentLocation();
      const { chapter, subAnchor } = findChapterByLocation(docParam, anchorParam);
      await navigateToChapter(chapter, {
        updateHistory: false,
        subAnchor,
        scrollSidebar: true,
      });
    } catch (error) {
      showError(error instanceof Error ? error.message : "初始化失败");
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initialize, { once: true });
  } else {
    initialize();
  }
})();
