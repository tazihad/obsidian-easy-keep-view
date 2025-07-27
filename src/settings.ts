// src/settings.ts

import { type App, Notice, PluginSettingTab, Setting } from "obsidian";
import type EasyKeepViewPlugin from "./main";

export interface NoteEntry {
	path: string;
	title: string;
	fullContent: string;
	time: number;
	imageLink?: string;
}

export interface EasyKeepViewPluginSettings {
	mySetting: string;
	notesDB: NoteEntry[];
	openAsHomepage: boolean;
	showFullContent: boolean;
	contentLimit: number;
}

export const DEFAULT_SETTINGS: EasyKeepViewPluginSettings = {
	mySetting: "default",
	notesDB: [],
	openAsHomepage: false,
	showFullContent: true,
	contentLimit: 300,
};

export class EasySettingTab extends PluginSettingTab {
	plugin: EasyKeepViewPlugin;

	constructor(app: App, plugin: EasyKeepViewPlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	display(): void {
		const { containerEl } = this;
		containerEl.empty();

		new Setting(containerEl)
			.setName("Use easy keep view as home page")
			.setDesc("Automatically open easy keep view when obsidian starts")
			.addToggle((toggle) => {
				toggle.setValue(this.plugin.settings.openAsHomepage);
				toggle.onChange(async (value) => {
					this.plugin.settings.openAsHomepage = value;
					await this.plugin.saveSettings();
					new Notice("Restart obsidian to apply the homepage setting.");
				});
			});

		new Setting(containerEl)
			.setName("Show full content instead of excerpts")
			.setDesc(
				"Display the full content of notes instead in cards of short excerpts",
			)
			.addToggle((toggle) => {
				toggle.setValue(this.plugin.settings.showFullContent);
				toggle.onChange(async (value) => {
					this.plugin.settings.showFullContent = value;
					await this.plugin.saveSettings();
					this.plugin.refreshEasyKeepViewIfOpen();
					// new Notice("Restart obsidian to apply the full content setting.");
				});
			});

		new Setting(containerEl)
			.setName("Content character limit")
			.setDesc(
				"Maximum number of characters to display in note cards, (0 = no limit)",
			)
			.addText((text) => {
				text.setValue(this.plugin.settings.contentLimit.toString());
				text.onChange(async (value) => {
					const numValue = parseInt(value, 10) || 0;
					this.plugin.settings.contentLimit = Math.max(0, numValue);
					await this.plugin.saveSettings();
					this.plugin.refreshEasyKeepViewIfOpen();
					// new Notice("Content character limit updated.");
				});
			});
	}
}
