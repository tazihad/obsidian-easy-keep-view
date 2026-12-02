import {
    Component,
    ItemView,
    MarkdownRenderer,
    Menu,
    Notice,
    Plugin,
    TFile,
    WorkspaceLeaf,
    debounce,
    normalizePath,
    setIcon,
    setTooltip,
} from "obsidian";
import {
    DEFAULT_SETTINGS,
    EasyKeepSettingTab,
    EasyKeepViewPluginSettings,
    NOTE_COLOR_LABELS,
    NOTE_COLORS,
    NoteChecklistItem,
    NoteColor,
    NoteEntry,
} from "./settings";

const VIEW_TYPE_EASY_KEEP = "easy-keep-view";
const MASONRY_MIN_WIDTH = 220;
const MASONRY_GAP = 16;

const IMAGE_EXTENSIONS = /\.(png|jpe?g|webp|gif|bmp|svg|avif)$/i;
const TRACKABLE_EXTENSIONS = /\.(md|markdown|png|jpe?g|webp|gif|bmp|svg|avif)$/i;
const CHECKLIST_LINE = /^\s*[-*+]\s+\[([ xX])\]\s+(.+)$/;
const OBSIDIAN_IMAGE_LINE = /^!\[\[[^\]]+\]\]$/;
const MARKDOWN_IMAGE_LINE = /^!\[[^\]]*\]\([^)]+\)$/;

const AUTO_TONES: NoteColor[] = [
    "default",
    "default",
    "default",
    "yellow",
    "blue",
    "green",
    "teal",
    "pink",
    "purple",
    "orange",
    "gray",
];

function isImageFile(path: string): boolean {
    return IMAGE_EXTENSIONS.test(path);
}

function isTrackableFile(path: string): boolean {
    return TRACKABLE_EXTENSIONS.test(path);
}

function parseExcludedFolders(excludedFolders: string): string[] {
    return excludedFolders
        .split(",")
        .map((folder) => folder.trim())
        .filter((folder) => folder.length > 0)
        .map((folder) => folder.replace(/^\/+/, "").replace(/\/+$/, ""));
}

function isPathExcluded(path: string, excludedFolders: string): boolean {
    const folders = parseExcludedFolders(excludedFolders);
    if (folders.length === 0) return false;
    return folders.some((folder) => {
        const prefix = folder.endsWith("/") ? folder : folder + "/";
        return path === folder || path.startsWith(prefix);
    });
}

function isChecklistLine(line: string): boolean {
    return CHECKLIST_LINE.test(line);
}

function stripFrontmatter(content: string): string {
    const match = /^---\r?\n[\s\S]*?\r?\n---\r?\n?/.exec(content);
    return match ? content.slice(match[0].length) : content;
}

function isImageLine(line: string): boolean {
    return OBSIDIAN_IMAGE_LINE.test(line) || MARKDOWN_IMAGE_LINE.test(line);
}

function extractChecklist(lines: string[]): NoteChecklistItem[] {
    const items: NoteChecklistItem[] = [];
    for (const line of lines) {
        const match = CHECKLIST_LINE.exec(line);
        if (!match) continue;
        items.push({
            text: match[2].trim(),
            done: match[1].toLowerCase() === "x",
        });
        if (items.length >= 8) break;
    }
    return items;
}

function cleanExcerptLine(line: string): string {
    return line
        .replace(/^#{1,6}\s+/, "")
        .replace(/^[-*+]\s+/, "")
        .replace(/^(\s*>\s?)+/, "")
        .replace(/^\[![^\]]+\]\s*/, "")
        .replace(/!\[\[[^\]]+\]\]/g, "")
        .replace(/!\[[^\]]*\]\([^)]+\)/g, "")
        .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_match: string, target: string, alias: string | undefined) => alias ?? target)
        .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
        .replace(/<[^>]+>/g, "")
        .trim();
}

function isRuleLine(line: string): boolean {
    return /^([-*_])\1{2,}$/.test(line.replace(/\s+/g, ""));
}

function normalizeImageTarget(target: string): string {
    let value = target.trim();
    if (value.startsWith("<") && value.endsWith(">")) {
        value = value.slice(1, -1).trim();
    }
    value = value.replace(/^\.\//, "").replace(/^\/+/, "");
    try {
        value = decodeURIComponent(value);
    } catch {
        // Keep the original value when it contains invalid percent-encoding.
    }
    return value;
}

function limitNotes(notes: NoteEntry[], maxNotes: number): NoteEntry[] {
    if (notes.length <= maxNotes) return notes;

    const pinned = notes.filter((note) => note.pinned);
    if (pinned.length >= maxNotes) return pinned;

    const others = notes.filter((note) => !note.pinned).slice(0, maxNotes - pinned.length);
    return [...pinned, ...others];
}

function buildExcerpt(lines: string[]): string {
    const cleaned = lines.map(cleanExcerptLine).filter((line) => line.length > 0);
    if (cleaned.length === 0) return "";

    // CommonMark/Obsidian need a blank line before a table (above its header row)
    // and after it, otherwise the table is treated as plain paragraph text.
    const processed: string[] = [];
    for (const line of cleaned) {
        if (/^\s*\|[\s\-|:]+\|/.test(line) && processed.length > 0 && processed[processed.length - 1] !== "") {
            const headerIndex = processed.length - 1;
            if (headerIndex > 0 && processed[headerIndex - 1] !== "" && !/^\s*\|[\s\-|:]+\|/.test(processed[headerIndex - 1])) {
                processed.splice(headerIndex, 0, "");
            }
        } else if (
            !/^\s*\|[\s\-|:]+\|/.test(line) &&
            processed.length > 0 &&
            /^\s*\|[\s\-|:]+\|/.test(processed[processed.length - 1])
        ) {
            processed.push("");
        }
        processed.push(line);
    }

    const text = processed.join("\n").trim();
    if (processed.length > 20) {
        return processed.slice(0, 20).join("\n") + "\n…";
    }
    return text;
}

function sameChecklist(a?: NoteChecklistItem[], b?: NoteChecklistItem[]): boolean {
    if (!a || !b) return a === b;
    if (a.length !== b.length) return false;
    return a.every((item, index) => item.text === b[index].text && item.done === b[index].done);
}

function toneForPath(path: string): NoteColor {
    let hash = 0;
    for (let index = 0; index < path.length; index++) {
        hash = (hash << 5) - hash + path.charCodeAt(index);
        hash |= 0;
    }
    return AUTO_TONES[Math.abs(hash) % AUTO_TONES.length];
}

class EasyKeepView extends ItemView {
    private plugin: EasyKeepViewPlugin;
    private searchQuery = "";
    private shellReady = false;
    private boardEl: HTMLElement | null = null;
    private resizeObserver: ResizeObserver | null = null;
    private resizeDebounced = debounce(() => this.render(), 100);
    private searchDebounced = debounce(() => this.render(), 120);
    private lastViewWidth = 0;
    private pinnedSectionEl: HTMLElement | null = null;
    private othersSectionEl: HTMLElement | null = null;
    private pinnedListEl: HTMLElement | null = null;
    private othersListEl: HTMLElement | null = null;
    private emptyEl: HTMLElement | null = null;
    private emptyTextEl: HTMLElement | null = null;
    private excerptComponent: Component | null = null;

    constructor(leaf: WorkspaceLeaf, plugin: EasyKeepViewPlugin) {
        super(leaf);
        this.plugin = plugin;
    }

    getViewType(): string {
        return VIEW_TYPE_EASY_KEEP;
    }

    getDisplayText(): string {
        return "Easy Keep view";
    }

    getIcon(): string {
        return "sticky-note";
    }

    async onOpen(): Promise<void> {
        this.buildShell();
        await this.refreshContent();
    }

    async onClose(): Promise<void> {
        this.resizeObserver?.disconnect();
        this.resizeObserver = null;
        this.resizeDebounced.cancel();
        this.searchDebounced.cancel();
        this.excerptComponent?.unload();
        this.excerptComponent = null;
        this.boardEl = null;
        this.lastViewWidth = 0;
        this.searchQuery = "";
        this.shellReady = false;
        this.pinnedSectionEl = null;
        this.othersSectionEl = null;
        this.pinnedListEl = null;
        this.othersListEl = null;
        this.emptyEl = null;
        this.emptyTextEl = null;
    }

    async refreshContent(): Promise<void> {
        await this.plugin.refreshThumbnails();
        this.render();
    }

    refreshLayout(): void {
        this.render();
    }

    scrollToTop(): void {
        const view = this.contentEl.ownerDocument.defaultView;
        view?.requestAnimationFrame(() => {
            this.contentEl.scrollTop = 0;
        });
    }

    private buildShell(): void {
        if (this.shellReady) return;

        const root = this.contentEl;
        root.empty();
        root.addClass("easy-keep-view");

        const appBar = root.createDiv({ cls: "easy-keep-app-bar" });

        const brand = appBar.createDiv({ cls: "easy-keep-brand" });
        const brandIcon = brand.createSpan({ cls: "easy-keep-brand-icon" });
        setIcon(brandIcon, "sticky-note");
        brand.createSpan({ cls: "easy-keep-brand-name", text: "Easy Keep" });

        const search = appBar.createDiv({ cls: "easy-keep-search" });
        const searchIcon = search.createSpan({ cls: "easy-keep-search-icon" });
        setIcon(searchIcon, "search");
        const searchInput = search.createEl("input", {
            cls: "easy-keep-search-input",
            attr: {
                type: "search",
                placeholder: "Search notes",
                "aria-label": "Search notes",
                spellcheck: "false",
            },
        });
        searchInput.addEventListener("input", () => {
            this.searchQuery = searchInput.value.trim().toLowerCase();
            this.searchDebounced();
        });

        const board = root.createDiv({ cls: "easy-keep-board" });
        this.boardEl = board;

        this.pinnedSectionEl = board.createDiv({ cls: "easy-keep-section" });
        const pinnedLabel = this.pinnedSectionEl.createDiv({
            cls: "easy-keep-section-label",
            text: "Pinned",
        });
        pinnedLabel.setAttr("role", "heading");
        pinnedLabel.setAttr("aria-level", "2");
        this.pinnedListEl = this.pinnedSectionEl.createDiv({ cls: "easy-keep-masonry" });

        this.othersSectionEl = board.createDiv({ cls: "easy-keep-section" });
        const othersLabel = this.othersSectionEl.createDiv({
            cls: "easy-keep-section-label",
            text: "Unpinned notes",
        });
        othersLabel.setAttr("role", "heading");
        othersLabel.setAttr("aria-level", "2");
        this.othersListEl = this.othersSectionEl.createDiv({ cls: "easy-keep-masonry" });

        this.emptyEl = board.createDiv({ cls: "easy-keep-empty easy-keep-hidden" });
        const emptyIcon = this.emptyEl.createDiv({ cls: "easy-keep-empty-icon" });
        setIcon(emptyIcon, "sticky-note");
        this.emptyTextEl = this.emptyEl.createEl("p", {
            cls: "easy-keep-empty-text",
            text: "",
        });

        this.shellReady = true;
        this.setupResizeObserver();
    }

    private setupResizeObserver(): void {
        const win = this.contentEl.ownerDocument.defaultView;
        const Observer = win?.ResizeObserver;
        if (!Observer) return;

        const target = this.containerEl;
        this.lastViewWidth = target.clientWidth;
        this.resizeObserver = new Observer(() => {
            const width = target.clientWidth;
            if (Math.abs(width - this.lastViewWidth) < 1) return;
            this.lastViewWidth = width;
            this.resizeDebounced();
        });
        this.resizeObserver.observe(target);
    }

    private render(): void {
        if (
            !this.pinnedSectionEl ||
            !this.othersSectionEl ||
            !this.pinnedListEl ||
            !this.othersListEl ||
            !this.emptyEl ||
            !this.emptyTextEl
        ) {
            return;
        }

        const width =
            this.othersListEl?.clientWidth ||
            this.pinnedListEl?.clientWidth ||
            this.boardEl?.clientWidth ||
            0;
        if (width <= 0) {
            // DOM not laid out yet (e.g. view just became visible). Defer render
            // so the container has a real width before calculating columns.
            const win = this.contentEl.ownerDocument.defaultView;
            win?.requestAnimationFrame(() => this.render());
            return;
        }

        const scrollTop = this.contentEl.scrollTop;
        const query = this.searchQuery;
        const notes = this.plugin.settings.notesDB
            .filter((note) => this.matchesQuery(note, query))
            .sort((a, b) => b.time - a.time);
        const pinnedNotes = notes.filter((note) => note.pinned);
        const otherNotes = notes.filter((note) => !note.pinned);
        const showAddTile = query.length === 0;

        this.resetExcerptComponent();

        this.pinnedSectionEl.toggleClass("easy-keep-hidden", pinnedNotes.length === 0);
        this.othersSectionEl.toggleClass(
            "easy-keep-hidden",
            otherNotes.length === 0 && !showAddTile
        );
        this.emptyEl.toggleClass("easy-keep-hidden", notes.length > 0 || showAddTile);

        const columns = this.getColumnCount();
        const pinnedCards = pinnedNotes.map((note) => this.createCard(note));
        const otherCards = otherNotes.map((note) => this.createCard(note));
        if (showAddTile) {
            otherCards.unshift(this.createAddTile());
        }

        this.renderMasonry(this.pinnedListEl, pinnedCards, columns);
        this.renderMasonry(this.othersListEl, otherCards, columns);

        this.emptyTextEl.setText(
            notes.length > 0
                ? ""
                : query.length > 0
                    ? "No notes match your search."
                    : "No notes yet. Create your first note."
        );

        this.contentEl.scrollTop = scrollTop;
    }

    private resetExcerptComponent(): void {
        this.excerptComponent?.unload();
        this.excerptComponent = new Component();
        this.excerptComponent.load();
    }

    private renderExcerpt(note: NoteEntry, el: HTMLElement): void {
        const component = this.excerptComponent;
        if (!component) {
            el.setText(note.excerpt);
            return;
        }

        void MarkdownRenderer.render(this.app, note.excerpt, el, note.path, component)
            .then(() => {
                for (const link of el.findAll("a, .tag")) {
                    link.setAttr("tabindex", "-1");
                }
            })
            .catch(() => {
                el.setText(note.excerpt);
            });
    }

    private getColumnCount(): number {
        const fixedColumns = this.plugin.settings.columnsPerRow;
        if (fixedColumns && fixedColumns > 0) return fixedColumns;

        const cardWidth = this.plugin.settings.cardWidth || MASONRY_MIN_WIDTH;
        const width =
            this.othersListEl?.clientWidth ||
            this.pinnedListEl?.clientWidth ||
            this.boardEl?.clientWidth ||
            0;
        if (width <= 0) return 1;

        return Math.max(
            1,
            Math.floor((width + MASONRY_GAP) / (cardWidth + MASONRY_GAP))
        );
    }

    private renderMasonry(
        container: HTMLElement,
        items: HTMLElement[],
        columns: number
    ): void {
        container.empty();
        if (items.length === 0) return;

        const columnEls: HTMLElement[] = [];
        for (let index = 0; index < columns; index++) {
            columnEls.push(container.createDiv({ cls: "easy-keep-masonry-column" }));
        }

        items.forEach((item, index) => {
            columnEls[index % columns].appendChild(item);
        });
    }

    private matchesQuery(note: NoteEntry, query: string): boolean {
        if (query.length === 0) return true;
        const parts = [note.title, note.excerpt];
        if (note.checklist) {
            for (const item of note.checklist) parts.push(item.text);
        }
        return parts.join(" ").toLowerCase().includes(query);
    }

    private createCard(note: NoteEntry): HTMLElement {
        const tone = note.color ?? toneForPath(note.path);
        const card = this.contentEl.createDiv({
            cls: `easy-keep-note easy-keep-tone-${tone}`,
        });
        card.setAttr("tabindex", "0");
        card.setAttr("role", "link");
        card.setAttr("aria-label", `Open ${note.title}`);

        card.addEventListener("click", () => {
            void this.plugin.openNoteInNewTab(note.path);
        });
        card.addEventListener("keydown", (event) => {
            if (event.target !== card) return;
            if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                void this.plugin.openNoteInNewTab(note.path);
            }
        });

        if (isImageFile(note.path)) {
            card.addClass("easy-keep-note-image-only");
            this.appendImage(card, note);
            this.appendToolbar(card, note);
            return card;
        }

        const body = card.createDiv({ cls: "easy-keep-note-body" });
        body.createDiv({ cls: "easy-keep-note-title", text: note.title });

        if (note.checklist && note.checklist.length > 0) {
            this.appendChecklist(body, note.checklist);
        } else if (note.excerpt) {
            const excerpt = body.createDiv({ cls: "easy-keep-note-excerpt" });
            this.renderExcerpt(note, excerpt);
        }

        this.appendImage(card, note);
        this.appendToolbar(card, note);
        return card;
    }

    private appendChecklist(parent: HTMLElement, items: NoteChecklistItem[]): void {
        const list = parent.createEl("ul", { cls: "easy-keep-checklist" });
        for (const item of items) {
            const row = list.createEl("li", item.done ? { cls: "is-done" } : {});
            const icon = row.createSpan({ cls: "easy-keep-checklist-icon" });
            setIcon(icon, item.done ? "check-square" : "square");
            row.createSpan({ cls: "easy-keep-checklist-text", text: item.text });
        }
    }

    private appendImage(card: HTMLElement, note: NoteEntry): void {
        const file = this.resolveImageFile(note);
        if (!file) return;

        const image = card.createEl("img", {
            cls: "easy-keep-note-image",
            attr: {
                alt: note.title,
                loading: "lazy",
                draggable: "false",
            },
        });
        image.src = this.app.vault.getResourcePath(file);
        image.addEventListener("error", () => image.remove());
    }

    private resolveImageFile(note: NoteEntry): TFile | null {
        if (!note.imageLink) return null;

        const target = normalizeImageTarget(note.imageLink);
        if (!target) return null;

        const linked = this.app.metadataCache.getFirstLinkpathDest(target, note.path);
        if (linked instanceof TFile && isImageFile(linked.path)) return linked;

        const direct = this.app.vault.getAbstractFileByPath(target);
        if (direct instanceof TFile && isImageFile(direct.path)) return direct;

        const folder = note.path.includes("/")
            ? note.path.slice(0, note.path.lastIndexOf("/"))
            : "";
        const relativePath = normalizePath(folder ? `${folder}/${target}` : target);
        const relative = this.app.vault.getAbstractFileByPath(relativePath);
        if (relative instanceof TFile && isImageFile(relative.path)) return relative;

        return null;
    }

    private appendToolbar(card: HTMLElement, note: NoteEntry): void {
        const toolbar = card.createDiv({ cls: "easy-keep-note-toolbar" });
        toolbar.addEventListener("click", (event) => event.stopPropagation());

        const colorButton = this.createIconButton(toolbar, "palette", "Change note color");
        colorButton.addEventListener("click", (event) => {
            event.stopPropagation();
            this.openColorMenu(note, colorButton);
        });

        const pinLabel = note.pinned ? "Unpin note" : "Pin note";
        const pinButton = this.createIconButton(toolbar, note.pinned ? "pin-off" : "pin", pinLabel);
        pinButton.addEventListener("click", (event) => {
            event.stopPropagation();
            void this.plugin.togglePinned(note);
        });
    }

    private openColorMenu(note: NoteEntry, anchor: HTMLElement): void {
        const current = note.color ?? toneForPath(note.path);
        const menu = new Menu();

        for (const color of NOTE_COLORS) {
            menu.addItem((item) => {
                item.setTitle(NOTE_COLOR_LABELS[color])
                    .setChecked(color === current)
                    .onClick(() => {
                        void this.plugin.setNoteColor(note, color);
                    });
            });
        }

        const rect = anchor.getBoundingClientRect();
        menu.showAtPosition({ x: rect.left, y: rect.bottom }, anchor.doc);

        // Add round color swatches before each color name
        const doc = anchor.doc;
        const menuItemArray = Array.from(doc.querySelectorAll(".menu-item"));
        let index = 0;
        for (const menuItem of menuItemArray) {
            if (index >= NOTE_COLORS.length) break;

            if (!menuItem.querySelector(".easy-keep-color-swatch")) {
                const swatch = doc.createElement("span");
                swatch.className = "easy-keep-color-swatch";
                swatch.dataset.color = NOTE_COLORS[index];
                menuItem.prepend(swatch);
            }
            index += 1;
        }
    }

    private createIconButton(parent: HTMLElement, icon: string, label: string): HTMLButtonElement {
        const button = parent.createEl("button", {
            cls: "easy-keep-icon-button",
            attr: {
                type: "button",
                "aria-label": label,
            },
        });
        setTooltip(button, label);
        const iconEl = button.createSpan({ cls: "easy-keep-icon" });
        setIcon(iconEl, icon);
        return button;
    }

    private createAddTile(): HTMLElement {
        const tile = this.contentEl.createEl("button", {
            cls: "easy-keep-add-note",
            attr: { type: "button" },
        });
        const icon = tile.createSpan({ cls: "easy-keep-add-note-icon" });
        setIcon(icon, "plus");
        tile.createSpan({ cls: "easy-keep-add-note-text", text: "Add new note" });
        tile.addEventListener("click", () => {
            void this.plugin.createNewNote();
        });
        return tile;
    }
}

export default class EasyKeepViewPlugin extends Plugin {
    settings: EasyKeepViewPluginSettings;
    private refreshDebounced = debounce(() => {
        this.refreshOpenViewLayout();
    }, 300);

    async onload(): Promise<void> {
        await this.loadSettings();

        this.register(() => this.refreshDebounced.cancel());
        this.registerView(VIEW_TYPE_EASY_KEEP, (leaf) => new EasyKeepView(leaf, this));

        this.app.workspace.onLayoutReady(() => {
            void this.initialize();
        });

        this.addRibbonIcon("sticky-note", "Easy Keep view", () => {
            void this.activateEasyKeepView();
        });

        this.addCommand({
            id: "open-board",
            name: "Open board",
            callback: () => {
                void this.activateEasyKeepView();
            },
        });

        this.addCommand({
            id: "create-note",
            name: "Create new note",
            callback: () => {
                void this.createNewNote();
            },
        });

        this.registerEvent(
            this.app.workspace.on("file-open", (file) => {
                if (!file) return;
                void this.handleFileOpen(file);
            })
        );

        this.registerEvent(
            this.app.vault.on("delete", (file) => {
                if (!(file instanceof TFile)) return;
                void this.handleDelete(file.path);
            })
        );

        this.registerEvent(
            this.app.vault.on("rename", (file, oldPath) => {
                if (!(file instanceof TFile)) return;
                void this.handleRename(file, oldPath);
            })
        );

        this.registerEvent(
            this.app.vault.on("modify", (file) => {
                if (!(file instanceof TFile)) return;
                void this.handleModify(file);
            })
        );

        this.addSettingTab(new EasyKeepSettingTab(this.app, this));
    }

    private async initialize(): Promise<void> {
        await this.cleanDatabase();
        await this.autoloadNotes();
        this.refreshOpenViewLayout();

        if (this.settings.openAsHomepage) {
            await this.activateEasyKeepView();
        }
    }

    private async handleFileOpen(file: TFile): Promise<void> {
        if (!isTrackableFile(file.path)) return;
        await this.addToDatabase(file);
        this.refreshDebounced();
    }

    private async handleModify(file: TFile): Promise<void> {
        if (!isTrackableFile(file.path)) return;
        await this.addToDatabase(file);
        this.refreshDebounced();
    }

    private async handleDelete(path: string): Promise<void> {
        await this.removeFromDatabase(path);
        this.refreshDebounced();
    }

    private async handleRename(file: TFile, oldPath: string): Promise<void> {
        let changed = false;

        const entry = this.settings.notesDB.find((note) => note.path === oldPath);
        if (entry) {
            entry.path = file.path;
            entry.title = file.basename;
            changed = true;
        }

        if (isImageFile(file.path)) {
            for (const note of this.settings.notesDB) {
                if (note.imageLink === oldPath) {
                    note.imageLink = file.path;
                    changed = true;
                }
            }
        }

        if (changed) {
            await this.saveSettings();
            this.refreshDebounced();
        }
    }

    async activateEasyKeepView(): Promise<void> {
        const existingLeaves = this.app.workspace.getLeavesOfType(VIEW_TYPE_EASY_KEEP);
        const existingLeaf = existingLeaves.find((leaf) => leaf.view instanceof EasyKeepView);

        if (existingLeaf) {
            await this.app.workspace.revealLeaf(existingLeaf);
            if (existingLeaf.view instanceof EasyKeepView) {
                await existingLeaf.view.refreshContent();
                existingLeaf.view.scrollToTop();
            }
            return;
        }

        const leaf = this.app.workspace.getLeaf("tab");
        await leaf.setViewState({ type: VIEW_TYPE_EASY_KEEP, active: true });
        await this.app.workspace.revealLeaf(leaf);

        if (leaf.view instanceof EasyKeepView) {
            await leaf.view.refreshContent();
            leaf.view.scrollToTop();
        }
    }

    refreshOpenViewLayout(): void {
        for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_EASY_KEEP)) {
            if (leaf.view instanceof EasyKeepView) {
                leaf.view.refreshLayout();
            }
        }
    }

    async refreshThumbnails(): Promise<void> {
        let changed = false;
        const removed = new Set<string>();

        for (const note of [...this.settings.notesDB]) {
            const file = this.app.vault.getAbstractFileByPath(note.path);
            if (!(file instanceof TFile)) {
                removed.add(note.path);
                changed = true;
                continue;
            }

            if (isPathExcluded(note.path, this.settings.excludedFolders)) {
                removed.add(note.path);
                changed = true;
                continue;
            }

            try {
                const updated = await this.readNote(file, note);
                if (note.title !== updated.title) {
                    note.title = updated.title;
                    changed = true;
                }
                if (note.excerpt !== updated.excerpt) {
                    note.excerpt = updated.excerpt;
                    changed = true;
                }
                if (note.imageLink !== updated.imageLink) {
                    note.imageLink = updated.imageLink;
                    changed = true;
                }
                if (!sameChecklist(note.checklist, updated.checklist)) {
                    note.checklist = updated.checklist;
                    changed = true;
                }
            } catch {
                removed.add(note.path);
                changed = true;
            }
        }

        if (removed.size > 0) {
            this.settings.notesDB = this.settings.notesDB.filter(
                (note) => !removed.has(note.path)
            );
        }

        if (changed) {
            await this.saveSettings();
        }
    }

    async addToDatabase(file: TFile): Promise<void> {
        if (!isTrackableFile(file.path)) return;
        if (isPathExcluded(file.path, this.settings.excludedFolders)) return;

        const existing = this.settings.notesDB.find((note) => note.path === file.path);
        let entry: NoteEntry;
        try {
            entry = await this.readNote(file, existing);
        } catch {
            return;
        }
        entry.time = Date.now();

        this.settings.notesDB = limitNotes([
            entry,
            ...this.settings.notesDB.filter((note) => note.path !== file.path),
        ], this.settings.maxNotes);

        await this.saveSettings();
    }

    async removeFromDatabase(filePath: string): Promise<void> {
        const nextEntries = this.settings.notesDB.filter((note) => note.path !== filePath);
        if (nextEntries.length !== this.settings.notesDB.length) {
            this.settings.notesDB = nextEntries;
            await this.saveSettings();
        }
    }

    async cleanDatabase(): Promise<void> {
        let changed = false;

        this.settings.notesDB = this.settings.notesDB.filter((note) => {
            const file = this.app.vault.getAbstractFileByPath(note.path);
            if (!(file instanceof TFile)) {
                changed = true;
                return false;
            }

            if (isPathExcluded(note.path, this.settings.excludedFolders)) {
                changed = true;
                return false;
            }

            if (isImageFile(note.path)) {
                if (note.excerpt !== "" || note.imageLink !== note.path || note.checklist) {
                    note.excerpt = "";
                    note.imageLink = note.path;
                    note.checklist = undefined;
                    changed = true;
                }
            }

            return true;
        });

        if (changed) {
            await this.saveSettings();
        }
    }

    async autoloadNotes(): Promise<void> {
        if (this.settings.notesDB.length > 0) return;

        const files = this.app.vault.getFiles().filter(
            (file): file is TFile => file instanceof TFile && isTrackableFile(file.path)
        );

        files.sort((a, b) => b.stat.mtime - a.stat.mtime);

        const limit = this.settings.maxNotes;
        for (const file of files.slice(0, limit)) {
            await this.addToDatabase(file);
        }
    }

    private async readNote(file: TFile, existing?: NoteEntry): Promise<NoteEntry> {
        const entry: NoteEntry = {
            path: file.path,
            title: file.basename,
            excerpt: "",
            time: existing?.time ?? Date.now(),
            pinned: existing?.pinned,
            color: existing?.color,
        };

        if (isImageFile(file.path)) {
            entry.imageLink = file.path;
            return entry;
        }

        const content = stripFrontmatter(await this.app.vault.cachedRead(file));
        const lines = content
            .split(/\r?\n/)
            .map((line) => line.trim())
            .filter((line) => line.length > 0);

        const checklist = extractChecklist(lines);
        if (checklist.length > 0) {
            entry.checklist = checklist;
        }

        const imageMatch =
            content.match(/!\[\[([^\]]+)\]\]/) ?? content.match(/!\[[^\]]*\]\(([^)]+)\)/);
        if (imageMatch) {
            const imageTarget = normalizeImageTarget(
                imageMatch[1].split("|")[0].split("#")[0]
            );
            if (imageTarget) {
                entry.imageLink = imageTarget;
            }
        }

        const textLines = lines.filter(
            (line) => !isChecklistLine(line) && !isImageLine(line) && !isRuleLine(line)
        );
        const firstContentIndex = textLines.findIndex(
            (line) => cleanExcerptLine(line).length > 0
        );
        if (
            firstContentIndex !== -1 &&
            cleanExcerptLine(textLines[firstContentIndex]).toLowerCase() ===
                entry.title.toLowerCase()
        ) {
            textLines.splice(firstContentIndex, 1);
        }
        if (textLines.length > 0) {
            entry.excerpt = buildExcerpt(textLines);
        }

        return entry;
    }

    async setNoteColor(note: NoteEntry, color: NoteColor): Promise<void> {
        if (note.color === color) return;
        note.color = color;
        await this.saveSettings();
        this.refreshOpenViewLayout();
    }

    async togglePinned(note: NoteEntry): Promise<void> {
        note.pinned = !note.pinned;
        await this.saveSettings();
        this.refreshOpenViewLayout();
    }

    async openNoteInNewTab(filePath: string): Promise<void> {
        const file = this.app.vault.getAbstractFileByPath(filePath);
        if (!(file instanceof TFile)) {
            new Notice(`File not found: ${filePath}`);
            return;
        }

        let existingLeaf: WorkspaceLeaf | null = null;
        this.app.workspace.iterateAllLeaves((leaf) => {
            if (leaf.view.getState()?.file === filePath) {
                existingLeaf = leaf;
            }
        });

        if (existingLeaf) {
            this.app.workspace.setActiveLeaf(existingLeaf, { focus: true });
            return;
        }

        try {
            const leaf = this.app.workspace.getLeaf("tab");
            await leaf.openFile(file);
            this.app.workspace.setActiveLeaf(leaf, { focus: true });
        } catch {
            new Notice(`Cannot open ${file.name}: unsupported format or error.`);
        }
    }

    async loadSettings(): Promise<void> {
        const data = (await this.loadData()) as Partial<EasyKeepViewPluginSettings> | null;
        this.settings = Object.assign({}, DEFAULT_SETTINGS, data);
        this.settings.notesDB = Array.isArray(data?.notesDB) ? data.notesDB : [];
    }

    async saveSettings(): Promise<void> {
        await this.saveData(this.settings);
    }

    private generateUniqueUntitledName(): string {
        const baseName = "Untitled";
        let candidate = baseName;
        let counter = 1;

        while (this.app.vault.getAbstractFileByPath(normalizePath(`${candidate}.md`))) {
            candidate = `${baseName} ${counter}`;
            counter++;
        }

        return candidate;
    }

    async createNewNote(): Promise<void> {
        const title = this.generateUniqueUntitledName();
        const filePath = normalizePath(`${title}.md`);

        try {
            const file = await this.app.vault.create(filePath, "");
            await this.addToDatabase(file);
            await this.openNoteInNewTab(filePath);
        } catch {
            new Notice(`Could not create ${filePath}.`);
        }
    }
}
