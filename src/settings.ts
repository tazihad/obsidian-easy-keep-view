import { App, Notice, PluginSettingTab, Setting } from "obsidian";
import type { SettingDefinitionItem } from "obsidian";
import type EasyKeepViewPlugin from "./main";

export type NoteColor =
    | "default"
    | "red"
    | "orange"
    | "yellow"
    | "green"
    | "teal"
    | "blue"
    | "darkblue"
    | "purple"
    | "pink"
    | "brown"
    | "gray";

export interface NoteChecklistItem {
    text: string;
    done: boolean;
}

export interface NoteEntry {
    path: string;
    title: string;
    excerpt: string;
    time: number;
    imageLink?: string;
    pinned?: boolean;
    color?: NoteColor;
    checklist?: NoteChecklistItem[];
}

export interface EasyKeepViewPluginSettings {
    notesDB: NoteEntry[];
    openAsHomepage: boolean;
    cardWidth: number;
    columnsPerRow: number;
    excludedFolders: string;
    maxNotes: number;
}

export const NOTE_COLORS: NoteColor[] = [
    "default",
    "yellow",
    "blue",
    "green",
    "teal",
    "pink",
    "purple",
    "orange",
    "red",
    "darkblue",
    "brown",
    "gray",
];

export const NOTE_COLOR_LABELS: Record<NoteColor, string> = {
    default: "Default",
    red: "Red",
    orange: "Orange",
    yellow: "Yellow",
    green: "Green",
    teal: "Teal",
    blue: "Blue",
    darkblue: "Dark blue",
    purple: "Purple",
    pink: "Pink",
    brown: "Brown",
    gray: "Gray",
};

export const DEFAULT_SETTINGS: EasyKeepViewPluginSettings = {
    notesDB: [],
    openAsHomepage: false,
    cardWidth: 220,
    columnsPerRow: 0,
    excludedFolders: "",
    maxNotes: 100,
};

export class EasyKeepSettingTab extends PluginSettingTab {
    plugin: EasyKeepViewPlugin;

    constructor(app: App, plugin: EasyKeepViewPlugin) {
        super(app, plugin);
        this.plugin = plugin;
    }

    getSettingDefinitions(): SettingDefinitionItem[] {
        return [
            {
                name: "Open on startup",
                desc: "Open the board when Obsidian starts.",
                control: {
                    type: "toggle",
                    key: "openAsHomepage",
                    defaultValue: false,
                },
            },
            {
                name: "Card width",
                desc: "Width of each note card in pixels (default 220).",
                control: {
                    type: "number",
                    key: "cardWidth",
                    defaultValue: 220,
                    min: 120,
                    max: 500,
                    step: 10,
                },
            },
            {
                name: "Columns per row",
                desc: "Fixed number of columns per row (0 = automatic width-based).",
                control: {
                    type: "number",
                    key: "columnsPerRow",
                    defaultValue: 0,
                    min: 0,
                    max: 12,
                    step: 1,
                },
            },
            {
                name: "Excluded folders",
                desc: "Comma-separated folder paths to exclude (e.g. Images,Attachments/PDFs).",
                control: {
                    type: "text",
                    key: "excludedFolders",
                    defaultValue: "",
                },
            },
            {
                name: "Max notes",
                desc: "Maximum number of notes to track in the board (default 100).",
                control: {
                    type: "number",
                    key: "maxNotes",
                    defaultValue: 100,
                    min: 10,
                    max: 1000,
                    step: 10,
                },
            },
        ];
    }

    display(): void {
        const { containerEl } = this;
        containerEl.empty();

        new Setting(containerEl)
            .setName("Open on startup")
            .setDesc("Open the board when Obsidian starts.")
            .addToggle((toggle) => {
                toggle.setValue(this.plugin.settings.openAsHomepage);
                toggle.onChange(async (value) => {
                    this.plugin.settings.openAsHomepage = value;
                    await this.plugin.saveSettings();
                    new Notice("Restart Obsidian to apply this setting.");
                });
            });

        new Setting(containerEl)
            .setName("Card width")
            .setDesc("Width of each note card in pixels.")
            .addSlider((input) => {
                input.setValue(this.plugin.settings.cardWidth);
                input.setLimits(120, 500, 10);
                input.onChange(async (value) => {
                    this.plugin.settings.cardWidth = value;
                    await this.plugin.saveSettings();
                    this.plugin.refreshOpenViewLayout();
                });
                const parent = input.sliderEl.parentElement;
                if (parent) {
                    parent.createSpan({
                        cls: "easy-keep-setting-default",
                        text: "Default: 220",
                    });
                }
            });

        new Setting(containerEl)
            .setName("Columns per row")
            .setDesc("Fixed number of columns across the board (0 for automatic based on width).")
            .addSlider((input) => {
                input.setValue(this.plugin.settings.columnsPerRow);
                input.setLimits(0, 12, 1);
                input.onChange(async (value) => {
                    this.plugin.settings.columnsPerRow = value;
                    await this.plugin.saveSettings();
                    this.plugin.refreshOpenViewLayout();
                });
                const parent = input.sliderEl.parentElement;
                if (parent) {
                    parent.createSpan({
                        cls: "easy-keep-setting-default",
                        text: "Default: 0",
                    });
                }
            });

        new Setting(containerEl)
            .setName("Excluded folders")
            .setDesc("Comma-separated folder paths to exclude (e.g. Images,Attachments/PDFs).")
            .addText((input) => {
                input.setValue(this.plugin.settings.excludedFolders);
                input.setPlaceholder("Images, Attachments/PDFs");
                input.onChange(async (value) => {
                    this.plugin.settings.excludedFolders = value;
                    await this.plugin.saveSettings();
                    this.plugin.refreshOpenViewLayout();
                });
            });

        new Setting(containerEl)
            .setName("Max notes")
            .setDesc("Maximum number of notes to track in the board (default 100).")
            .addSlider((input) => {
                input.setValue(this.plugin.settings.maxNotes);
                input.setLimits(10, 1000, 10);
                input.onChange(async (value) => {
                    this.plugin.settings.maxNotes = value;
                    await this.plugin.saveSettings();
                    this.plugin.refreshOpenViewLayout();
                });
                const parent = input.sliderEl.parentElement;
                if (parent) {
                    parent.createSpan({
                        cls: "easy-keep-setting-default",
                        text: "Default: 100",
                    });
                }
            });
    }
}
