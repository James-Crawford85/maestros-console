/**
 * Maestro's Console — module entry point.
 */

import { MODULE_ID, applyPresetByName, getMixer } from "./data.js";
import { ConsoleApp } from "./console-app.js";

Hooks.once("init", () => {
  game.settings.register(MODULE_ID, "presets", {
    scope: "world",
    config: false,
    type: Array,
    default: []
  });
  game.settings.register(MODULE_ID, "masterLevel", {
    scope: "world",
    config: false,
    type: Number,
    default: 1
  });
  game.settings.register(MODULE_ID, "favoritesMigrated", {
    scope: "world",
    config: false,
    type: Boolean,
    default: false
  });
});

Hooks.once("ready", () => {
  const module = game.modules.get(MODULE_ID);
  module.api = {
    open: () => ConsoleApp.open(),
    loadPreset: name => applyPresetByName(name),
    stopMixer: () => getMixer()?.stopAll()
  };
});

/* -------------------------------------------- */
/*  Ways in: scene controls + playlists sidebar */
/* -------------------------------------------- */

Hooks.on("getSceneControlButtons", controls => {
  if (!game.user.isGM) return;
  const tool = {
    name: "maestros-console",
    title: "MAESTRO.OpenConsole",
    icon: "fa-solid fa-sliders",
    order: 99,
    button: true,
    visible: true,
    onChange: () => ConsoleApp.open(),
    onClick: () => ConsoleApp.open()
  };
  // v13+ passes a record of control groups; v12 passed an array.
  const group = Array.isArray(controls)
    ? controls.find(c => c.name === "sounds")
    : controls.sounds;
  if (!group) return;
  if (Array.isArray(group.tools)) group.tools.push(tool);
  else group.tools[tool.name] = tool;
});

function injectSidebarButton(html) {
  if (!game.user.isGM) return;
  const el = html instanceof HTMLElement ? html : html?.[0];
  if (!el || el.querySelector(".maestro-open-btn")) return;
  const header = el.querySelector(".directory-header .header-actions")
    ?? el.querySelector(".directory-header")
    ?? el;
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "maestro-open-btn";
  btn.innerHTML = `<i class="fa-solid fa-sliders"></i> ${game.i18n.localize("MAESTRO.Console")}`;
  btn.addEventListener("click", () => ConsoleApp.open());
  header.prepend(btn);
}

Hooks.on("renderPlaylistDirectory", (_app, html) => injectSidebarButton(html));

/* -------------------------------------------- */
/*  Live refresh                                */
/* -------------------------------------------- */

for (const hook of [
  "createPlaylist", "updatePlaylist", "deletePlaylist",
  "createPlaylistSound", "updatePlaylistSound", "deletePlaylistSound"
]) {
  Hooks.on(hook, doc => {
    const playlist = doc.documentName === "Playlist" ? doc : doc.parent;
    if (ConsoleApp.owns(playlist)) ConsoleApp.refresh();
  });
}
