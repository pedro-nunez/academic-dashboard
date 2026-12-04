const { MarkdownRenderChild, Menu, Modal, Notice, Platform, Plugin, TFile, setIcon } = require("obsidian");

// The Tasks queries in Dashboard.md call categoryFor() and groupKey(). The
// plugin moves existing task lines and handles the dashboard’s add buttons.
const SOURCE = "Tasks.md";
const BOARD = '.callout[data-callout="academic-board"]';
// Earlier categories win if an old task has more than one timing tag.
const CATEGORIES = [
    { id: "now",           label: "Now",           tag: "#when/now" },
    { id: "soon",          label: "Soon",          tag: "#when/soon" },
    { id: "later",         label: "Later",         tag: "#when/later" },
    { id: "uncategorized", label: "Uncategorized", tag: "" }
];
const SECTION = CATEGORIES.map(category => sectionSelector(category.id)).join(", ");
const HANDLE = ".academic-task-grip";
const TARGET = "academic-task-drop-target";
const MARKER = "AD1|";

function headingKind(text) {
    switch (text.trim().toLowerCase()) {
        case "tasks": return "task";
        case "reading list": return "paper";
        default: return null;
    }
}

function sectionSelector(id) {
    return '.callout[data-callout="academic-' + id + '"]';
}

function isTimingTag(tag) {
    const lowercase = tag.toLowerCase();
    return CATEGORIES.some(category => category.tag !== "" && category.tag === lowercase);
}

function createDragPreview(touch) {
    const doc = touch.handle.ownerDocument;
    const row = touch.handle.closest("li");
    const preview = doc.createElement("div");
    preview.className = "academic-task-drag-preview";
    preview.setAttribute("aria-hidden", "true");
    // innerText respects the dashboard's hidden tags and preserves link labels.
    // A task containing only timing tags still needs a visible drag preview.
    preview.textContent = row.querySelector(".tasks-list-text")?.innerText.trim() || "Task";
    const colors = doc.defaultView.getComputedStyle(touch.handle);
    for (const name of ["--academic-ink", "--academic-wash"]) {
        preview.style.setProperty(name, colors.getPropertyValue(name));
    }
    doc.body.append(preview);
    return preview;
}

function positionDragPreview(preview, x, y) {
    const view = preview.ownerDocument.documentElement;
    const margin = 8;
    const gap = 18;
    const above = y - preview.offsetHeight - gap;
    // Put the preview below the finger when there is too little space above it.
    const top = above >= margin ? above : y + gap;
    const left = Math.max(margin, Math.min(x - gap, view.clientWidth - preview.offsetWidth - margin));
    const clampedTop = Math.max(margin, Math.min(top, view.clientHeight - preview.offsetHeight - margin));
    preview.style.transform = "translate3d(" + left + "px, " + clampedTop + "px, 0)";
}

// The Tasks plugin sorts group names. Put priority, due date and source line
// first so dividing the native query into one-task groups preserves that order.
function headingKey(task, file, source = SOURCE) {
    if (!file || task.file.path !== source) return "";
    const due = task.due.moment;
    let date = "c"; // No due date sorts after dated tasks.
    if (due) {
        date = due.isValid() ? "b" + due.format("YYYY-MM-DD") : "a";
    }
    const line = String(task.lineNumber).padStart(10, "0");
    const snapshot = {
        path: source,
        line: task.lineNumber,
        text: task.originalMarkdown.replace(/\r$/, ""),
        tags: task.tags.filter(isTimingTag).map(tag => tag.toLowerCase()),
        mtime: file.stat.mtime,
        size: file.stat.size
    };
    const encodedSnapshot = encodeURIComponent(JSON.stringify(snapshot));
    return "`" + MARKER + [task.priorityNumber, date, line, encodedSnapshot].join("|") + "`";
}

function readHeading(heading) {
    const value = heading.querySelector("code")?.textContent ?? "";
    if (!value.startsWith(MARKER)) return null;
    const pieces = value.split("|");
    if (pieces.length !== 5) return null;
    try {
        const ref = JSON.parse(decodeURIComponent(pieces[4]));
        const validLine = Number.isSafeInteger(ref.line) && ref.line >= 0;
        if (validLine && typeof ref.path === "string" && ref.path && typeof ref.text === "string" && Array.isArray(ref.tags)) {
            return ref;
        }
    } catch {
        // A heading can be incomplete while Tasks is rendering it.
    }
    return null;
}

function sourceTagRanges(cache, ref) {
    // Use Obsidian's parsed tag positions. Similar text in a code span or a
    // wiki-link heading must survive a move, even when it spells "#when/now".
    const task = cache?.listItems?.find(item =>
        item.task !== undefined && item.position.start.line === ref.line);
    if (!task) throw new Error("The tasks index is refreshing. Try the drag again.");
    const ranges = [];
    for (const entry of cache.tags ?? []) {
        const {start, end} = entry.position;
        if (start.line === ref.line && isTimingTag(entry.tag)) {
            ranges.push({ start: start.col, end: end.col, tag: entry.tag.toLowerCase() });
        }
    }
    ranges.sort((a, b) => a.start - b.start);
    const indexedTags = new Set(ranges.map(range => range.tag));
    const expectedTags = new Set(ref.tags);
    const positionsMatch = ranges.every(range => ref.text.slice(range.start, range.end).toLowerCase() === range.tag);
    const tagsMatch = indexedTags.size === expectedTags.size && ref.tags.every(tag => indexedTags.has(tag));
    if (!positionsMatch || !tagsMatch) {
        throw new Error("The timing tags could not be verified. Check the task in its source note.");
    }
    return ranges;
}

function retag(text, target, ranges) {
    const category = CATEGORIES.find(entry => entry.id === target);
    if (!category) throw new Error("Unknown dashboard category.");
    const tag = category.tag;
    if (!ranges.length) {
        if (!tag) return text;
        // A block ID belongs at the very end. Two trailing spaces can be a
        // Markdown hard break. Keep both exactly as the author wrote them.
        const end = text.match(/(?:[ \t]+\^[A-Za-z0-9-]+)?[ \t]*$/).index;
        return text.slice(0, end) + " " + tag + text.slice(end);
    }
    // Work right to left so that removing a tag leaves earlier offsets valid.
    // Keep the space immediately after the checkbox when the task becomes empty.
    const checkbox = text.match(/\[[^\]\r\n]\][ \t]?/u);
    const firstBody = checkbox ? checkbox.index + checkbox[0].length : 0;
    for (let i = ranges.length - 1; i >= 0; i--) {
        let { start, end } = ranges[i];
        const replacement = i === 0 ? tag : "";
        if (!replacement) {
            if (start > firstBody && text[start - 1] === " ") {
                start--;
            } else if (start === firstBody && text[end] === " " && /\S/.test(text.slice(end))) {
                end++;
            }
        }
        text = text.slice(0, start) + replacement + text.slice(end);
    }
    return text;
}

function updatedFile(content, file, cache, ref, target) {
    // A sync or another editor may have changed the file since the row was
    // drawn. Stop instead of guessing which of two identical tasks to edit.
    const lines = content.split("\n");
    const raw = lines[ref.line];
    if (file.path !== ref.path || file.stat.mtime !== ref.mtime || file.stat.size !== ref.size ||
        raw === undefined || raw.replace(/\r$/, "") !== ref.text) {
        throw new Error("The source note changed since this task was shown. Try again after the dashboard refreshes.");
    }
    const ranges = sourceTagRanges(cache, ref);
    lines[ref.line] = retag(ref.text, target, ranges) + (raw.endsWith("\r") ? "\r" : "");
    return lines.join("\n");
}

// Reading view renders ordinary heading elements. In Live Preview the editor
// owns those lines, so attach a widget without changing their Markdown.
function addHeadingEditor(plugin) {
    const { Decoration, ViewPlugin, WidgetType } = require("@codemirror/view");
    const { editorInfoField, editorLivePreviewField } = require("obsidian");
    const metadata = plugin.app.metadataCache;

    class HeadingButton extends WidgetType {
        constructor(kind, path) {
            super();
            this.kind = kind;
            this.path = path;
        }

        eq(other) {
            return this.kind === other.kind && this.path === other.path;
        }

        toDOM(view) {
            const parent = view.dom.ownerDocument.createElement("span");
            const button = plugin.createAddButton(parent, this.kind, this.path);
            button.classList.add("academic-heading-button");
            return button;
        }
    }

    function buttonsFor(view) {
        const { state, viewport } = view;
        const file = state.field(editorInfoField, false)?.file;
        if (!state.field(editorLivePreviewField, false) || !file || !plugin.isDashboard(file.path)) {
            return Decoration.none;
        }
        const buttons = [];
        for (const heading of metadata.getFileCache(file)?.headings ?? []) {
            const kind = headingKind(heading.heading);
            if (heading.level !== 2 || !kind) continue;
            const number = heading.position.start.line + 1;
            if (number > state.doc.lines) continue;
            const line = state.doc.line(number);
            if (line.to < viewport.from || line.to > viewport.to) continue;
            // While Obsidian reindexes an edit, only decorate a heading whose
            // latest source text still agrees with the indexed heading.
            const match = /^ {0,3}##[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$/.exec(line.text);
            if (!match || headingKind(match[1]) !== kind) continue;
            const widget = new HeadingButton(kind, file.path);
            buttons.push(Decoration.widget({ widget, side: 1 }).range(line.to));
        }
        return Decoration.set(buttons, true);
    }

    return ViewPlugin.fromClass(class {
        constructor(view) {
            this.decorations = buttonsFor(view);
            this.destroyed = false;
            // The cache can become available after the editor's last update.
            this.changed = metadata.on("changed", file => {
                if (file !== view.state.field(editorInfoField, false)?.file) return;
                queueMicrotask(() => { if (!this.destroyed) view.dispatch({}); });
            });
        }

        update(change) {
            this.decorations = buttonsFor(change.view);
        }

        destroy() {
            this.destroyed = true;
            metadata.offref(this.changed);
        }
    }, { decorations: instance => instance.decorations });
}

const RESEARCH_FOLDER = "Research";

// Use the same spelling for the folder, note and link label. Check the name
// before writing because the vault may sync across several operating systems.
function projectIdentity(input) {
    const title = input.trim().normalize("NFC");
    if (!title || /[\p{Cc}\p{Zl}\p{Zp}<>:"*?\\/|#^\[\]]|%%/u.test(title)) {
        throw new Error('Enter a single project name. Spaces are fine. Avoid line breaks and these characters: / \\ : * ? " < > | # ^ [ ] or %%.');
    }
    if (title.startsWith(".") || title.endsWith(".") || /^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]) *(?:\.|$)/i.test(title)) {
        throw new Error("Choose a folder name without a leading or trailing dot or a reserved device name.");
    }
    const folder = RESEARCH_FOLDER + "/" + title;
    return {title, folder, path: folder + "/" + title + ".md"};
}

function projectDashboardMarkdown(title, dashboardLink) {
    return [
        "---", "project_color: gray", "---", "",
        "# " + title, "", dashboardLink, "",
        "## Overview", "", "## Next steps", "", "## Notes", ""
    ].join("\n");
}

// Locate the actual callout in the current text on every write. Its quote
// depth tells us where it ends. An example in fenced code is not a callout.
function addProjectLink(content, project, resolveLink) {
    let listDepth = 0;
    let prefix = "";
    let insertAt = -1;
    let alreadyLinked = false;
    let fence = null;
    let commentEnd = null;
    let inFrontmatter = /^\uFEFF?---[ \t]*\r?\n/.test(content);
    for (const match of content.matchAll(/^([^\n]*)(\n|$)/gm)) {
        const raw = match[1].replace(/\r$/, "");
        if (inFrontmatter) {
            if (match.index > 0 && /^(---|\.\.\.)[ \t]*$/.test(raw)) inFrontmatter = false;
            continue;
        }
        const [, quotes, body] = /^((?: {0,3}>[ \t]?)*)([\s\S]*)$/u.exec(raw);
        const depth = quotes.split(">").length - 1;
        if (depth < listDepth) listDepth = 0;
        if (fence && depth < fence.depth) fence = null;
        if (listDepth && body.trim()) insertAt = match.index + raw.length;

        const fenceLine = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(body);
        if (fence) {
            if (depth === fence.depth && fenceLine && fenceLine[1].startsWith(fence.mark) && !fenceLine[2].trim()) {
                fence = null;
            }
            continue;
        }
        if (commentEnd) {
            if (body.includes(commentEnd)) commentEnd = null;
            continue;
        }
        const comment = /^\s*(%%|<!--)/.exec(body);
        if (comment) {
            const end = comment[1] === "%%" ? "%%" : "-->";
            if (!body.slice(comment[0].length).includes(end)) commentEnd = end;
            continue;
        }
        if (fenceLine) {
            fence = {depth, mark: fenceLine[1]};
            continue;
        }
        if (depth && /^\[!academic-projects\](?:[+-])?(?:\s.*)?$/i.test(body)) {
            if (prefix) throw new Error("Keep a single academic-projects list in this dashboard before adding a project.");
            listDepth = depth;
            prefix = quotes.trimEnd() + " ";
            insertAt = match.index + raw.length;
            continue;
        }
        if (listDepth && depth === listDepth && /^\s*[-*+]\s+/.test(body)) {
            for (const link of body.matchAll(/!?\[\[([^\]|#]+)(?:\|[^\]]*)?\]\]/g)) {
                if (link[0].startsWith("!")) continue; // An embed is not a project link.
                if (link[1] === project.path || link[1] + ".md" === project.path || resolveLink(link[1]) === project.path) {
                    alreadyLinked = true;
                }
            }
        }
    }
    if (!prefix) throw new Error("Add the academic-projects list to this dashboard before creating a project.");
    if (alreadyLinked) return content;
    const newline = content.includes("\r\n") ? "\r\n" : "\n";
    // Keep the extension when the name itself contains a dot, so a title
    // such as "Survey.md" links explicitly to its note "Survey.md.md".
    const target = project.title.includes(".") ? project.path : project.path.slice(0, -3);
    const bullet = prefix + "- [[" + target + "|" + project.title + "]]";
    return content.slice(0, insertAt) + newline + bullet + content.slice(insertAt);
}

// Another add dialog can create the same folder while this one is waiting.
async function ensureProjectFolder(vault, path) {
    let folder = vault.getAbstractFileByPath(path);
    if (!folder) {
        try {
            folder = await vault.createFolder(path);
        } catch (error) {
            folder = vault.getAbstractFileByPath(path);
            if (!folder) throw error;
        }
    }
    if (folder instanceof TFile) throw new Error("A file already occupies the folder path " + path + ".");
}

async function createDashboardProject(app, dashboardPath, title) {
    const {vault, metadataCache, fileManager} = app;
    const dashboard = vault.getAbstractFileByPath(dashboardPath);
    if (!(dashboard instanceof TFile)) throw new Error("The dashboard note could not be found.");
    const project = projectIdentity(title);
    if (project.path === dashboard.path) throw new Error("Choose a project name different from this dashboard.");
    const resolveLink = target => metadataCache.getFirstLinkpathDest(target, dashboardPath)?.path;
    const linkProject = content => addProjectLink(content, project, resolveLink);

    // Check the list before creating anything. Then apply the same check in
    // the atomic update below in case another pane or device edited the note.
    const content = await vault.cachedRead(dashboard);
    linkProject(content);

    // Older dashboards can still point to a root-level, hyphenated project.
    // A repeat submission should keep that linked note and its contents.
    const oldName = project.title.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "");
    if (oldName) {
        const oldPath = oldName + "/" + oldName + ".md";
        const oldNote = vault.getAbstractFileByPath(oldPath);
        if (oldNote instanceof TFile && addProjectLink(content, {title: project.title, path: oldPath}, resolveLink) === content) {
            return oldNote;
        }
    }

    await ensureProjectFolder(vault, RESEARCH_FOLDER);
    await ensureProjectFolder(vault, project.folder);
    let note = vault.getAbstractFileByPath(project.path);
    if (!note) {
        const backlink = fileManager.generateMarkdownLink(dashboard, project.path);
        try {
            note = await vault.create(project.path, projectDashboardMarkdown(project.title, backlink));
        } catch (error) {
            note = vault.getAbstractFileByPath(project.path);
            if (!note) throw error;
        }
    }
    if (!(note instanceof TFile)) throw new Error("A folder already occupies the project note path.");

    // A retry can finish linking an existing note. Never overwrite its text
    // or color, even when two submissions choose the same project name.
    await vault.process(dashboard, linkProject);
    return note;
}

// The links themselves stay native, so follow-link, hover preview, and opening
// a project in another pane work exactly as they do for an ordinary wikilink.
const PROJECT_LIST = '.callout[data-callout="academic-projects"]';
const PROJECT_COLORS = ["gray", "red", "orange", "yellow", "green", "blue", "purple"];

function registerProjectChips(plugin) {
    const {app} = plugin;
    const lists = new Map();

    function showColors(button, file) {
        plugin.menu?.hide();
        const menu = new Menu();
        plugin.menu = menu;
        const current = button.parentElement.dataset.projectColor;
        for (const color of PROJECT_COLORS) {
            menu.addItem(item => {
                item.setTitle(color[0].toUpperCase() + color.slice(1));
                item.setChecked(color === current);
                item.onClick(async () => {
                    try {
                        if (app.vault.getAbstractFileByPath(file.path) !== file) {
                            throw new Error("The project note has moved or been deleted. Reopen its color menu.");
                        }
                        await app.fileManager.processFrontMatter(file, properties => {
                            properties.project_color = color;
                        });
                        // Refresh other open dashboards immediately, even before
                        // the metadata cache announces the saved change.
                        for (const list of lists.values()) list.refresh(file, color);
                    } catch (error) {
                        new Notice(error?.message || "Could not save the project color.");
                    }
                });
            });
        }
        menu.onHide(() => { if (plugin.menu === menu) plugin.menu = null; });
        const {left, bottom} = button.getBoundingClientRect();
        menu.showAtPosition({x: left, y: bottom}, button.ownerDocument);
    }

    function attach(panel, context) {
        if (lists.has(panel)) return;
        const metadata = app.metadataCache;
        function target(link) {
            const path = link.dataset.href.split("#", 1)[0];
            return path ? metadata.getFirstLinkpathDest(path, context.sourcePath) : null;
        }
        function refresh(changedFile, savedColor) {
            // Decorate one project link per top-level bullet. Links in nested
            // lists or embedded notes may point to other research material.
            const items = panel.querySelectorAll(
                ":scope > .callout-content > ul > li, :scope > .callout-content > .el-ul > ul > li"
            );
            for (const item of items) {
                const link = item.querySelector("a.internal-link[data-href]");
                if (!link || link.closest("li") !== item || link.closest(".callout") !== panel) continue;
                const file = target(link);
                if (changedFile && file !== changedFile) continue;
                let chip = link.parentElement;
                if (!chip.classList.contains("academic-project-chip")) {
                    chip = link.ownerDocument.createElement("span");
                    chip.className = "academic-project-chip";
                    link.before(chip);
                    const button = chip.createEl("button", {
                        cls: "academic-project-color", attr: {type: "button", "aria-haspopup": "menu"}
                    });
                    chip.append(link);
                    button.onclick = event => {
                        event.stopPropagation();
                        const project = target(link);
                        if (project?.extension === "md") showColors(button, project);
                    };
                }
                const stored = savedColor ?? (file && metadata.getFileCache(file)?.frontmatter?.project_color);
                const normalized = typeof stored === "string" ? stored.trim().toLowerCase() : "";
                const color = PROJECT_COLORS.includes(normalized) ? normalized : "gray";
                chip.dataset.projectColor = color;
                const button = chip.querySelector(".academic-project-color");
                button.disabled = file?.extension !== "md";
                button.title = "Change color for " + link.textContent.trim() + " (currently " + color + ")";
                button.setAttribute("aria-label", button.title);
            }
        }

        const child = new MarkdownRenderChild(panel);
        lists.set(panel, {refresh, child});
        // Keep both manual Properties edits and Obsidian's in-place list
        // rerenders in sync. The subscriptions belong to this rendered panel.
        child.registerEvent(metadata.on("changed", file => refresh(file)));
        child.registerEvent(metadata.on("resolved", () => refresh()));
        const observer = new panel.ownerDocument.defaultView.MutationObserver(() => refresh());
        observer.observe(panel, {childList: true, subtree: true, attributes: true, attributeFilter: ["data-href"]});
        child.register(() => {
            observer.disconnect();
            lists.delete(panel);
            for (const chip of panel.querySelectorAll(".academic-project-chip")) {
                if (chip.closest(PROJECT_LIST) !== panel) continue;
                const link = chip.querySelector("a.internal-link");
                if (link) chip.replaceWith(link);
            }
        });
        context.addChild(child);
        refresh();
    }

    plugin.registerMarkdownPostProcessor((element, context) => {
        const owner = element.closest(PROJECT_LIST);
        const embedding = element.closest(".internal-embed");
        if (owner && !(embedding && owner.contains(embedding))) attach(owner, context);
        for (const panel of element.querySelectorAll(PROJECT_LIST)) {
            const embed = panel.closest(".internal-embed");
            if (!embed || !element.contains(embed)) attach(panel, context);
        }
    });
    // The host may keep a Markdown section mounted while the plugin is disabled.
    return () => { for (const list of lists.values()) list.child.unload(); };
}

module.exports = class AcademicDashboard extends Plugin {
    // Public entry points used by the four Tasks queries in Dashboard.md.
    categoryFor(task) {
        const tags = task.tags.map(tag => tag.toLowerCase());
        for (const category of CATEGORIES) {
            if (category.tag && tags.includes(category.tag)) return category.id;
        }
        return "uncategorized";
    }

    groupKey(task, source = SOURCE) {
        if (typeof source !== "string" || task.file.path !== source) return "";
        return headingKey(task, this.app.vault.getAbstractFileByPath(source), source);
    }

    isDashboard(path, frontmatter) {
        const properties = frontmatter ?? this.app.metadataCache.getCache(path)?.frontmatter;
        const classes = properties?.cssclasses;
        if (typeof classes === "string") return classes.split(/[\s,]+/).includes("academic-dashboard");
        return Array.isArray(classes) && classes.includes("academic-dashboard");
    }

    // Use the owning note's path so each button still writes to the right
    // source when two dashboards are open side by side.
    createAddButton(parent, kind, dashboardPath) {
        const label = "Add " + kind;
        const button = parent.createEl("button", {
            cls: "academic-add-button", text: "+",
            attr: {type: "button", title: label, "aria-label": label, "data-entry-kind": kind}
        });
        button.onclick = event => {
            event.stopPropagation();
            this.openEntryForm(kind, dashboardPath);
        };
        return button;
    }

    // Reading view renders notes one section at a time. Leave the Markdown
    // headings intact so their links and the Outline continue to work.
    decorateHeadings(element, context) {
        if (!this.isDashboard(context.sourcePath, context.frontmatter)) return;
        const headings = element.matches("h2") ? [element] : element.querySelectorAll("h2");
        for (const heading of headings) {
            // Panels declare their own optional action, independent of the title.
            if (heading.closest('.callout[data-callout="academic-panel"]')) continue;
            if (heading.querySelector(".academic-heading-button")) continue;
            const embed = heading.closest(".internal-embed");
            if (embed && element.contains(embed)) continue;
            const title = heading.getAttribute("data-heading") ?? heading.textContent;
            const kind = headingKind(title);
            if (!kind) continue;
            const button = this.createAddButton(heading, kind, context.sourcePath);
            button.classList.add("academic-heading-button");
            if (!heading.hasAttribute("aria-label")) heading.setAttribute("aria-label", title);
        }
    }

    renderAddButton(source, element, context, inPanel = false) {
        const kind = source.trim();
        if (!["task", "paper", "project"].includes(kind)) {
            element.setText("Choose task, paper, or project for this add button.");
            return;
        }
        if (inPanel) {
            // The panel grid places this control in the same row as its heading.
            // Use an explicit block so it works even when rendered offscreen.
            element.classList.add("academic-panel-action");
            const button = this.createAddButton(element, kind, context.sourcePath);
            button.classList.add("academic-panel-add-button");
            return;
        }
        // Earlier dashboard notes put a button block inside each panel.
        // Keep standalone blocks usable when there is no corresponding heading.
        const path = context.sourcePath;
        const metadata = this.app.metadataCache;
        const dashboard = this.isDashboard(path, context.frontmatter);
        const render = cache => {
            const hasHeading = cache?.headings?.some(h => h.level === 2 && headingKind(h.heading) === kind);
            element.hidden = dashboard && (!cache || !!hasHeading);
            if (!element.hidden && !element.querySelector(".academic-add-button")) {
                this.createAddButton(element, kind, path);
            }
        };
        const cache = metadata.getCache(path);
        render(cache);

        // A newly opened vault can render a block before its headings are indexed.
        // Recheck when Obsidian indexes the note, for as long as this block is open.
        if (dashboard && !cache?.headings) {
            const child = new MarkdownRenderChild(element);
            child.registerEvent(metadata.on("changed", (file, _text, updatedCache) => {
                if (file.path === path) render(updatedCache);
            }));
            context.addChild(child);
        }
    }

    openEntryForm(kind, dashboardPath) {
        if (this.entryModal) return;
        const modal = new Modal(this.app);
        this.entryModal = modal;
        modal.setTitle("Add " + kind);
        const form = modal.contentEl.createEl("form", {cls: "academic-entry-form"});
        const fieldNames = {task: "Task description", paper: "Paper title", project: "Project name"};
        const input = form.createEl("input", {
            type: "text",
            attr: {required: "", autocomplete: "off", "aria-label": fieldNames[kind]}
        });
        const errorMessage = form.createEl("div", {attr: {role: "alert"}});
        const actions = form.createDiv({cls: "modal-button-container"});
        const cancel = actions.createEl("button", {text: "Cancel", attr: {type: "button"}});
        const add = actions.createEl("button", {text: "Add", cls: "mod-cta", attr: {type: "submit"}});
        cancel.onclick = () => modal.close();
        add.disabled = true;
        input.oninput = () => { add.disabled = !input.value.trim(); };
        form.onsubmit = async event => {
            event.preventDefault();
            if (add.disabled || !input.value.trim()) return;
            // Disable editing while the write is pending, including a second
            // press of Enter. A failed write leaves the title available to retry.
            input.disabled = true;
            add.disabled = true;
            cancel.disabled = true;
            errorMessage.textContent = "";
            try {
                await this.addEntry(kind, dashboardPath, input.value);
                modal.close();
            } catch (error) {
                const message = error?.message || "Could not save this entry.";
                if (this.entryModal !== modal) {
                    new Notice(message);
                    return;
                }
                errorMessage.textContent = message;
                input.disabled = false;
                add.disabled = false;
                cancel.disabled = false;
                input.focus();
            }
        };
        modal.onClose = () => {
            if (this.entryModal === modal) this.entryModal = null;
        };
        modal.open();
        input.focus();
    }

    async addEntry(kind, dashboardPath, title) {
        if (kind === "project") {
            await createDashboardProject(this.app, dashboardPath, title);
            return;
        }
        title = title.trim();
        if (!title || /[\r\n]/.test(title)) throw new Error("Enter a title on one line.");
        const {vault, metadataCache} = this.app;
        let path = "Papers.md";
        if (kind === "task") {
            const frontmatter = metadataCache.getCache(dashboardPath)?.frontmatter;
            path = frontmatter?.task_source ?? SOURCE;
        }
        if (typeof path !== "string" || !path.toLowerCase().endsWith(".md")) {
            throw new Error("Set task_source to the vault path of a Markdown note.");
        }

        // Tasks' optional global filter is a literal substring. Put it before
        // the title so links, dates, and trailing block IDs keep their positions.
        const tasks = this.app.plugins?.plugins?.["obsidian-tasks-plugin"];
        const settings = await tasks?.loadData?.();
        const filter = settings?.globalFilter;
        if (typeof filter === "string" && filter && !title.includes(filter)) title = filter + " " + title;
        const line = "- [ ] " + title;
        let file = vault.getAbstractFileByPath(path);
        if (!file) {
            try {
                await vault.create(path, line + "\n");
                return;
            } catch (error) {
                // Another open dashboard may have created the same note first.
                file = vault.getAbstractFileByPath(path);
                if (!file) throw error;
            }
        }
        if (!(file instanceof TFile)) throw new Error("Expected a Markdown note at " + path + ".");
        await vault.process(file, content => {
            const newline = content.includes("\r\n") ? "\r\n" : "\n";
            const separator = content && !content.endsWith("\n") ? newline : "";
            return content + separator + line + newline;
        });
    }

    onload() {
        this.active = true;
        this.documents = new Map();
        this.references = new WeakMap();
        this.stopProjectChips = registerProjectChips(this);
        this.registerMarkdownPostProcessor((element, context) => this.decorateHeadings(element, context));
        this.registerEditorExtension(addHeadingEditor(this));
        this.registerMarkdownCodeBlockProcessor("academic-add", (source, element, context) => {
            this.renderAddButton(source, element, context);
        });
        this.registerMarkdownCodeBlockProcessor("academic-panel-add", (source, element, context) => {
            this.renderAddButton(source, element, context, true);
        });
        this.app.workspace.onLayoutReady(() => {
            if (!this.active) return;
            this.watch(document);
            for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
                this.watch(leaf.view.containerEl.ownerDocument);
            }
        });
        this.registerEvent(this.app.workspace.on("window-open", (_, win) => this.watch(win.document)));
        this.registerEvent(this.app.workspace.on("window-close", (_, win) => this.unwatch(win.document)));
    }

    watch(doc) {
        if (this.documents.has(doc) || !doc.body) return;
        const win = doc.defaultView;
        const listeners = new win.AbortController();
        const capture = {capture: true, signal: listeners.signal};
        let frame = null;
        // Tasks rebuilds lists when a source file changes. Add grips to the new
        // rows once per animation frame, including in separate Obsidian windows.
        const observer = new win.MutationObserver(records => {
            if (frame !== null) return;
            const boardChanged = records.some(change => {
                if (change.target.closest?.(BOARD)) return true;
                return Array.from(change.addedNodes).some(node => node.matches?.(BOARD) || node.querySelector?.(BOARD));
            });
            if (!boardChanged) return;
            frame = win.requestAnimationFrame(() => {
                frame = null;
                this.decorate(doc);
            });
        });
        observer.observe(doc.body, {subtree: true, childList: true, characterData: true});
        this.documents.set(doc, () => {
            observer.disconnect();
            if (frame !== null) win.cancelAnimationFrame(frame);
            listeners.abort();
            for (const button of doc.querySelectorAll("h2 > .academic-heading-button")) button.remove();
            for (const handle of doc.querySelectorAll(BOARD + " " + HANDLE)) {
                handle.remove();
            }
        });
        doc.addEventListener("dragstart", event => this.start(event), capture);
        doc.addEventListener("dragover", event => this.over(event), capture);
        doc.addEventListener("dragleave", event => {
            const next = event.relatedTarget;
            if (this.target && !(next?.nodeType && this.target.contains(next))) this.highlight(null);
        }, capture);
        doc.addEventListener("drop", event => this.drop(event), capture);
        doc.addEventListener("dragend", () => this.reset(), capture);
        doc.addEventListener("click", event => this.chooseDestination(event), capture);
        if (Platform?.isMobile) {
            const cancelInDocument = () => {
                if (this.touch?.handle.ownerDocument === doc) this.cancelTouch();
            };
            win.addEventListener("pagehide", cancelInDocument, capture);
            doc.addEventListener("visibilitychange", () => {
                if (doc.hidden) cancelInDocument();
            }, capture);
            doc.addEventListener("pointerdown", event => this.touchStart(event), capture);
            doc.addEventListener("pointermove", event => this.touchMove(event), capture);
            doc.addEventListener("pointerup", event => this.touchEnd(event), capture);
            const cancelPointer = event => {
                if (event.pointerId === this.touch?.id) this.cancelTouch();
            };
            doc.addEventListener("pointercancel", cancelPointer, capture);
            doc.addEventListener("lostpointercapture", cancelPointer, capture);
            doc.addEventListener("contextmenu", event => {
                if (event.target.closest?.(HANDLE)) event.preventDefault();
            }, capture);
        }
        this.decorate(doc);
    }

    unwatch(doc) {
        if (this.touch?.handle.ownerDocument === doc) this.cancelTouch();
        const stopWatching = this.documents.get(doc);
        if (stopWatching) stopWatching();
        this.documents.delete(doc);
        this.reset();
    }

    onunload() {
        this.active = false;
        this.stopProjectChips?.();
        this.entryModal?.close();
        this.menu?.hide();
        for (const doc of this.documents.keys()) this.unwatch(doc);
    }

    decorate(doc) {
        if (this.touch?.handle.ownerDocument === doc && !this.touch.handle.isConnected) this.cancelTouch();
        for (const block of doc.querySelectorAll(BOARD + " .block-language-tasks")) {
            if (!block.closest(SECTION)) continue;
            // Each native list has one task. The preceding group header contains
            // that task's source snapshot, even when several tasks look alike.
            let ref = null;
            for (const node of block.querySelectorAll(".tasks-group-heading, li.plugin-tasks-list-item")) {
                if (node.classList.contains("tasks-group-heading")) {
                    ref = readHeading(node);
                    continue;
                }
                let handle = node.querySelector(":scope > " + HANDLE);
                if (!ref) {
                    handle?.remove();
                    continue;
                }
                if (!handle) {
                    handle = doc.createElement("button");
                    handle.type = "button";
                    handle.className = "academic-task-grip";
                    handle.draggable = !Platform?.isMobile;
                    handle.classList.toggle("academic-touch-grip", !!Platform?.isMobile);
                    handle.title = "Move task to another category";
                    handle.setAttribute("aria-label", handle.title);
                    handle.setAttribute("aria-haspopup", "menu");
                    setIcon(handle, "grip-vertical");
                    const text = node.querySelector(":scope > .tasks-list-text");
                    node.insertBefore(handle, text);
                }
                this.references.set(handle, ref);
                ref = null;
            }
        }
    }

    chooseDestination(event) {
        const handle = event.target.closest?.(HANDLE);
        const ref = handle && this.references.get(handle);
        if (!ref) return;
        event.preventDefault();
        event.stopPropagation();
        if (this.suppressClick === handle && event.detail !== 0) {
            this.suppressClick = null;
            return;
        }
        const board = handle.closest(BOARD);
        const current = handle.closest(SECTION);
        this.menu?.hide();
        const menu = new Menu();
        this.menu = menu;
        for (const category of CATEGORIES) {
            const destination = board.querySelector(sectionSelector(category.id));
            if (!destination) continue;
            const selected = destination === current;
            menu.addItem(item => {
                item.setTitle("Move to " + category.label);
                item.setChecked(selected);
                item.setDisabled(selected);
                item.onClick(() => this.moveToSection(ref, destination));
            });
        }
        menu.onHide(() => {
            if (this.menu === menu) this.menu = null;
        });
        const {left, bottom} = handle.getBoundingClientRect();
        menu.showAtPosition({x: left, y: bottom}, handle.ownerDocument);
    }

    // On touchscreens a short tap opens the menu. A movement of ten pixels
    // starts a drag. Only the grip captures the pointer, so task text scrolls.
    touchStart(event) {
        this.suppressClick = null;
        if (!event.isPrimary) {
            this.cancelTouch();
            return;
        }
        const handle = event.target.closest?.(HANDLE);
        const ref = handle && this.references.get(handle);
        if (!ref || event.button !== 0) return;
        this.cancelTouch();
        this.touch = {
            id: event.pointerId,
            x: event.clientX,
            y: event.clientY,
            handle,
            ref,
            board: handle.closest(BOARD),
            preview: null
        };
        handle.setPointerCapture(event.pointerId);
    }

    touchMove(event) {
        const touch = this.touch;
        if (!touch || event.pointerId !== touch.id) return;
        if (!touch.preview) {
            if (Math.hypot(event.clientX - touch.x, event.clientY - touch.y) < 10) return;
            touch.preview = createDragPreview(touch);
        }
        positionDragPreview(touch.preview, event.clientX, event.clientY);
        const hit = touch.handle.ownerDocument.elementFromPoint(event.clientX, event.clientY);
        this.highlight(hit?.closest(BOARD) === touch.board ? hit.closest(SECTION) : null);
    }

    touchEnd(event) {
        const touch = this.touch;
        if (!touch || event.pointerId !== touch.id) return;
        this.touchMove(event);
        const section = touch.preview && this.target;
        this.cancelTouch();
        if (section) void this.moveToSection(touch.ref, section);
    }

    cancelTouch() {
        const touch = this.touch;
        if (!touch) return;
        this.touch = null;
        if (touch.preview) {
            touch.preview.remove();
            this.suppressClick = touch.handle;
        }
        if (touch.handle.hasPointerCapture(touch.id)) touch.handle.releasePointerCapture(touch.id);
        this.highlight(null);
    }

    // Desktop uses the browser's native drag image and drop events. Both mouse
    // and touch use the same section lookup and the same guarded file update.
    start(event) {
        const handle = event.target.closest?.(HANDLE);
        const ref = handle && this.references.get(handle);
        if (!ref || !event.dataTransfer) return;
        this.reset();
        this.drag = {ref, board: handle.closest(BOARD)};
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData("application/x-academic-dashboard-task", "move");
        event.dataTransfer.setDragImage(handle.closest("li"), 20, 10);
        event.stopPropagation();
    }

    section(event) {
        if (!this.drag || event.target.closest?.(BOARD) !== this.drag.board) return null;
        return event.target.closest(SECTION);
    }

    highlight(section) {
        if (section === this.target) return;
        this.target?.classList.remove(TARGET);
        this.target = section;
        this.target?.classList.add(TARGET);
    }

    over(event) {
        const section = this.section(event);
        this.highlight(section);
        if (!section) return;
        event.preventDefault();
        event.stopPropagation();
        event.dataTransfer.dropEffect = "move";
    }

    async drop(event) {
        const section = this.section(event);
        if (!section) return;
        event.preventDefault();
        event.stopPropagation();
        const {ref} = this.drag;
        this.reset();
        await this.moveToSection(ref, section);
    }

    moveToSection(ref, section) {
        const category = section.dataset.callout.slice("academic-".length);
        const board = section.closest(BOARD);
        if (!board) return;
        // Existing three-section notes use Later as the catch-all until their
        // queries are upgraded. Dropping there should still clear timing tags.
        if (category === "later" && !board.querySelector(sectionSelector("uncategorized"))) {
            return this.moveTask(ref, "uncategorized");
        }
        return this.moveTask(ref, category);
    }

    async moveTask(ref, target) {
        if (!this.active) return;
        try {
            const file = this.app.vault.getAbstractFileByPath(ref.path);
            if (!(file instanceof TFile)) throw new Error("The task source note could not be found.");
            await this.app.vault.process(file, content => {
                const cache = this.app.metadataCache.getFileCache(file);
                return updatedFile(content, file, cache, ref, target);
            });
        } catch (error) {
            new Notice(error instanceof Error ? error.message : "The task could not be moved.");
        }
    }

    reset() {
        this.highlight(null);
        this.drag = null;
    }
};
