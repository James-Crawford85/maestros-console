/**
 * Maestro's Console — the main application.
 * Two tabs: Library (collections, tags, search) and Mixer (channel strips).
 * All playback goes through native Playlist documents, so every connected
 * client hears exactly what the GM plays.
 */

import {
  MODULE_ID, getCollections, getMixer, ensureMixer, createCollection, isAudioFile,
  addTracks, getTags, setTags, allTags, inputToVolume, volumeToInput, nameFromPath,
  applyPreset
} from "./data.js";
import { pickAudioFile, pickFolder, importFolder, importDroppedFiles } from "./importers.js";

const { ApplicationV2, HandlebarsApplicationMixin, DialogV2 } = foundry.applications.api;

export class ConsoleApp extends HandlebarsApplicationMixin(ApplicationV2) {
  static #instance = null;

  #tab = "library";
  #collectionId = "";          // "" = All Tracks
  #search = "";
  #drawerSearch = "";
  #activeTags = new Set();
  #preview = null;             // { key, sound } — local-only playback
  #dragArmed = false;          // suppress row drags that start on inputs/buttons

  static DEFAULT_OPTIONS = {
    id: "maestros-console",
    classes: ["maestros-console"],
    window: {
      title: "MAESTRO.Console",
      icon: "fa-solid fa-sliders",
      resizable: true
    },
    position: { width: 920, height: 640 },
    actions: {
      switchTab: ConsoleApp.#onSwitchTab,
      selectCollection: ConsoleApp.#onSelectCollection,
      newCollection: ConsoleApp.#onNewCollection,
      editCollection: ConsoleApp.#onEditCollection,
      deleteCollection: ConsoleApp.#onDeleteCollection,
      addTrack: ConsoleApp.#onAddTrack,
      importFolder: ConsoleApp.#onImportFolder,
      playTrack: ConsoleApp.#onPlayTrack,
      previewTrack: ConsoleApp.#onPreviewTrack,
      loopTrack: ConsoleApp.#onLoopTrack,
      editTags: ConsoleApp.#onEditTags,
      deleteTrack: ConsoleApp.#onDeleteTrack,
      toggleTag: ConsoleApp.#onToggleTag,
      clearFilters: ConsoleApp.#onClearFilters,
      stopAll: ConsoleApp.#onStopAll,
      addChannel: ConsoleApp.#onAddChannel,
      removeChannel: ConsoleApp.#onRemoveChannel,
      channelToggle: ConsoleApp.#onChannelToggle,
      channelLoop: ConsoleApp.#onChannelLoop,
      channelMute: ConsoleApp.#onChannelMute,
      channelSolo: ConsoleApp.#onChannelSolo,
      savePreset: ConsoleApp.#onSavePreset,
      loadPreset: ConsoleApp.#onLoadPreset,
      deletePreset: ConsoleApp.#onDeletePreset,
      migrateFavorites: ConsoleApp.#onMigrateFavorites
    }
  };

  static PARTS = {
    console: {
      template: `modules/${MODULE_ID}/templates/console.hbs`,
      scrollable: [".mc-collections ul", ".mc-tracks", ".mc-board", ".mc-drawer-list"]
    }
  };

  /* -------------------------------------------- */
  /*  Singleton                                   */
  /* -------------------------------------------- */

  static open() {
    if (!game.user.isGM) return ui.notifications.warn(game.i18n.localize("MAESTRO.GMOnly"));
    ConsoleApp.#instance ??= new ConsoleApp();
    ConsoleApp.#instance.render({ force: true });
    return ConsoleApp.#instance;
  }

  static refresh = foundry.utils.debounce(() => {
    const app = ConsoleApp.#instance;
    if (app?.rendered) app.render();
  }, 100);

  /** Whether a playlist belongs to this module (collection or mixer). */
  static owns(playlist) {
    return !!(playlist?.getFlag(MODULE_ID, "collection") || playlist?.getFlag(MODULE_ID, "mixer"));
  }

  /* -------------------------------------------- */
  /*  Context                                     */
  /* -------------------------------------------- */

  #sortedSounds(playlist) {
    return [...playlist.sounds].sort((a, b) => (a.sort - b.sort) || a.name.localeCompare(b.name));
  }

  #currentCollection() {
    return this.#collectionId ? game.playlists.get(this.#collectionId) : null;
  }

  async _prepareContext(_options) {
    const collections = getCollections();
    if (this.#collectionId && !collections.some(c => c.id === this.#collectionId)) this.#collectionId = "";
    const current = this.#currentCollection();
    const mixer = getMixer();

    // Collections sidebar
    const collectionCtx = collections.map(c => ({
      id: c.id,
      name: c.name,
      color: c.getFlag(MODULE_ID, "color") || "#8a7ab8",
      count: c.sounds.size,
      active: c.id === this.#collectionId,
      playing: c.sounds.some(s => s.playing)
    }));

    // Track rows (selected collection, or all)
    const sources = current ? [current] : collections;
    const tracks = [];
    for (const playlist of sources) {
      for (const sound of this.#sortedSounds(playlist)) {
        const tags = getTags(sound);
        if (this.#activeTags.size && ![...this.#activeTags].every(t => tags.includes(t))) continue;
        tracks.push({
          id: sound.id,
          playlistId: playlist.id,
          name: sound.name,
          collection: current ? "" : playlist.name,
          playing: sound.playing,
          repeat: sound.repeat,
          volumeInput: volumeToInput(sound.volume).toFixed(2),
          tags,
          previewing: this.#preview?.key === `${playlist.id}.${sound.id}`,
          searchText: `${sound.name} ${tags.join(" ")}`.toLowerCase()
        });
      }
    }

    // Tag filter bar
    const tags = allTags().map(name => ({ name, active: this.#activeTags.has(name) }));

    // Mixer channels — faders show the channel's own level; the master scales it
    const masterInput = game.settings.get(MODULE_ID, "masterLevel") ?? 1;
    const channels = mixer ? this.#sortedSounds(mixer).map(s => {
      const muted = s.getFlag(MODULE_ID, "premute") != null && !s.getFlag(MODULE_ID, "solo");
      const base = this.#channelBase(s);
      return {
        id: s.id,
        name: s.name,
        playing: s.playing,
        repeat: s.repeat,
        muted,
        solo: !!s.getFlag(MODULE_ID, "solo"),
        volumeInput: volumeToInput(base).toFixed(2),
        volumePct: Math.round(volumeToInput(base) * 100),
        fade: s.fade ?? 1000
      };
    }) : [];

    // Track drawer shown beside the board
    const drawerTracks = [];
    for (const playlist of collections) {
      for (const sound of this.#sortedSounds(playlist)) {
        drawerTracks.push({
          id: sound.id,
          playlistId: playlist.id,
          name: sound.name,
          collection: playlist.name,
          searchText: `${sound.name} ${getTags(sound).join(" ")} ${playlist.name}`.toLowerCase()
        });
      }
    }

    const presets = (game.settings.get(MODULE_ID, "presets") ?? [])
      .map((p, index) => ({ name: p.name, index }));

    const playingCount = [...collections, mixer].filter(Boolean)
      .reduce((n, p) => n + p.sounds.filter(s => s.playing).length, 0);

    return {
      isLibrary: this.#tab === "library",
      isMixer: this.#tab === "mixer",
      collections: collectionCtx,
      allActive: !this.#collectionId,
      allCount: collections.reduce((n, c) => n + c.sounds.size, 0),
      currentCollection: current ? { id: current.id, name: current.name } : null,
      tracks,
      tags,
      filtersActive: this.#activeTags.size > 0,
      search: this.#search,
      emptyLabel: game.i18n.localize(collections.length ? "MAESTRO.EmptyCollection" : "MAESTRO.EmptyLibrary"),
      channels,
      drawerTracks,
      drawerSearch: this.#drawerSearch,
      masterInput: masterInput.toFixed(2),
      masterPct: Math.round(masterInput * 100),
      presets,
      hasPresets: presets.length > 0,
      playingCount,
      anyPlaying: playingCount > 0,
      showMigrate: this.#legacyFavorites().length > 0 && !game.settings.get(MODULE_ID, "favoritesMigrated")
    };
  }

  /* -------------------------------------------- */
  /*  Rendering & listeners                       */
  /* -------------------------------------------- */

  _onRender(context, options) {
    super._onRender?.(context, options);
    const root = this.element;

    // Live search filters (no re-render while typing)
    const search = root.querySelector(".mc-search");
    search?.addEventListener("input", () => {
      this.#search = search.value;
      this.#applySearch();
    });
    const drawerSearch = root.querySelector(".mc-drawer-search");
    drawerSearch?.addEventListener("input", () => {
      this.#drawerSearch = drawerSearch.value;
      this.#applySearch();
    });
    this.#applySearch();

    // Master fader
    const master = root.querySelector(".mc-master-fader");
    master?.addEventListener("change", ev => this.#commitMaster(Number(ev.currentTarget.value)));

    // Volume sliders commit on release; document sync fades everyone smoothly
    for (const slider of root.querySelectorAll(".mc-vol, .mc-fader")) {
      slider.addEventListener("change", ev => this.#onVolumeCommit(ev.currentTarget));
      slider.addEventListener("input", ev => {
        const strip = ev.currentTarget.closest(".mc-strip");
        const label = strip?.querySelector(".mc-strip-vol");
        if (label) label.textContent = `${Math.round(ev.currentTarget.value * 100)}%`;
      });
    }

    // Channel fade duration
    for (const input of root.querySelectorAll(".mc-fade-ms")) {
      input.addEventListener("change", ev => {
        const sound = this.#soundFor(ev.currentTarget);
        const fade = Math.max(0, parseInt(ev.currentTarget.value) || 0);
        sound?.update({ fade });
      });
    }

    this.#bindDragDrop(root);
  }

  #applySearch() {
    const needle = this.#search.trim().toLowerCase();
    for (const row of this.element.querySelectorAll(".mc-tracks .mc-track")) {
      row.classList.toggle("hidden", !!needle && !row.dataset.search.includes(needle));
    }
    const drawerNeedle = this.#drawerSearch.trim().toLowerCase();
    for (const row of this.element.querySelectorAll(".mc-drawer-list .mc-drow")) {
      row.classList.toggle("hidden", !!drawerNeedle && !row.dataset.search.includes(drawerNeedle));
    }
  }

  async close(options) {
    this.#stopPreview();
    return super.close(options);
  }

  /* -------------------------------------------- */
  /*  Drag & drop                                 */
  /* -------------------------------------------- */

  #bindDragDrop(root) {
    // Row drags — armed only when the press began on the row itself
    for (const list of root.querySelectorAll(".mc-tracks, .mc-drawer-list")) {
      list.addEventListener("pointerdown", ev => {
        this.#dragArmed = !ev.target.closest("input, button, a");
      });
    }
    for (const row of root.querySelectorAll("[data-drag-track]")) {
      row.addEventListener("dragstart", ev => {
        if (!this.#dragArmed) return ev.preventDefault();
        const sound = this.#soundFor(row);
        if (!sound) return ev.preventDefault();
        ev.dataTransfer.setData("text/plain", JSON.stringify({ type: "PlaylistSound", uuid: sound.uuid }));
        ev.dataTransfer.effectAllowed = "copyMove";
      });
    }

    // Generic drop targets
    for (const zone of root.querySelectorAll("[data-drop]")) {
      zone.addEventListener("dragover", ev => {
        ev.preventDefault();
        ev.stopPropagation();
        zone.classList.add("drop-hover");
      });
      zone.addEventListener("dragleave", () => zone.classList.remove("drop-hover"));
      zone.addEventListener("drop", ev => {
        ev.preventDefault();
        ev.stopPropagation();
        zone.classList.remove("drop-hover");
        this.#onDrop(zone.dataset.drop, zone, ev);
      });
    }
  }

  async #onDrop(kind, zone, event) {
    // Files dropped straight from the OS
    const files = [...(event.dataTransfer?.files ?? [])];
    if (files.length) return this.#onFileDrop(files, kind, zone);

    let data;
    try { data = JSON.parse(event.dataTransfer.getData("text/plain")); } catch { return; }
    if (data?.type !== "PlaylistSound" || !data.uuid) return;
    const source = await fromUuid(data.uuid);
    if (!source) return;

    switch (kind) {
      case "collection": {
        const target = game.playlists.get(zone.dataset.collectionId);
        if (!target || target.id === source.parent?.id) return;
        await addTracks(target, [this.#trackDataFrom(source)]);
        // Moving inside the module deletes the original; dragging in from a
        // native playlist copies instead.
        if (ConsoleApp.owns(source.parent)) await source.delete();
        break;
      }
      case "track": {
        // Reorder within the same playlist
        const target = this.#soundFor(zone);
        if (!target || target.parent !== source.parent || target.id === source.id) return;
        const siblings = source.parent.sounds.filter(s => s.id !== source.id);
        const updates = foundry.utils.performIntegerSort(source, { target, siblings });
        await source.parent.updateEmbeddedDocuments(
          "PlaylistSound",
          updates.map(u => ({ _id: u.target.id, ...u.update }))
        );
        break;
      }
      case "channel": {
        // Replace the strip's loaded track
        const channel = this.#soundFor(zone);
        if (!channel) return;
        await this.#loadChannel(channel, source);
        break;
      }
      case "newChannel": {
        const mixer = await ensureMixer();
        await addTracks(mixer, [{
          ...this.#trackDataFrom(source),
          repeat: true,
          volume: source.volume * this.#masterVolume(),
          base: source.volume
        }]);
        break;
      }
      case "tracklist": {
        // Copy into the currently viewed collection
        const target = this.#currentCollection();
        if (!target || target.id === source.parent?.id) return;
        await addTracks(target, [this.#trackDataFrom(source)]);
        if (ConsoleApp.owns(source.parent)) await source.delete();
        break;
      }
    }
  }

  #trackDataFrom(sound) {
    return {
      path: sound.path,
      name: sound.name,
      volume: sound.volume,
      repeat: sound.repeat,
      channel: sound.channel ?? "",
      tags: getTags(sound)
    };
  }

  async #onFileDrop(files, kind, zone) {
    const audio = files.filter(f => isAudioFile(f.name));
    if (!audio.length) return;

    // Library view with a collection open imports straight into it;
    // everywhere else (All Tracks, the mixer) asks where to file the music.
    let collection = (this.#tab === "library") ? this.#currentCollection() : null;
    collection ??= await this.#askImportCollection();
    if (!collection) return;

    ui.notifications.info(game.i18n.format("MAESTRO.UploadingFiles", { count: audio.length }));
    let created;
    try {
      created = await importDroppedFiles(audio, collection);
      ui.notifications.info(game.i18n.format("MAESTRO.UploadDone", { count: created.length, name: collection.name }));
    } catch (err) {
      console.error(`${MODULE_ID} | upload failed`, err);
      return ui.notifications.error(game.i18n.localize("MAESTRO.UploadFailed"));
    }

    // Dropped on the board — put the imported music on it as well
    if (!created.length) return;
    if (kind === "channel") {
      const channel = this.#soundFor(zone);
      if (channel) await this.#loadChannel(channel, created[0]);
    } else if (kind === "newChannel") {
      const mixer = await ensureMixer();
      await addTracks(mixer, created.map(s => ({
        ...this.#trackDataFrom(s),
        repeat: true,
        volume: s.volume * this.#masterVolume(),
        base: s.volume
      })));
    }
  }

  /** Ask which collection dropped files belong to (offering to create one). */
  async #askImportCollection() {
    const collections = getCollections();
    const options = [
      `<option value="">${game.i18n.localize("MAESTRO.ImportToNewOption")}</option>`,
      ...collections.map(c => `<option value="${c.id}">${foundry.utils.escapeHTML(c.name)}</option>`)
    ].join("");
    const result = await DialogV2.prompt({
      window: { title: game.i18n.localize("MAESTRO.ImportTo") },
      content: `
        <div class="form-group">
          <label>${game.i18n.localize("MAESTRO.ImportToExisting")}</label>
          <select name="collection">${options}</select>
        </div>
        <div class="form-group">
          <label>${game.i18n.localize("MAESTRO.ImportToNewName")}</label>
          <input type="text" name="newName" placeholder="${game.i18n.localize("MAESTRO.Imported")}">
        </div>`,
      ok: {
        label: game.i18n.localize("MAESTRO.Save"),
        callback: (_event, button) => ({
          id: button.form.elements.collection.value,
          newName: button.form.elements.newName.value.trim()
        })
      },
      rejectClose: false
    });
    if (!result) return null;
    if (result.id) return game.playlists.get(result.id) ?? null;
    return createCollection(result.newName || game.i18n.localize("MAESTRO.Imported"));
  }

  /** Load a track (PlaylistSound or plain data) into an existing channel strip. */
  async #loadChannel(channel, source) {
    await channel.update({
      name: source.name,
      path: source.path,
      playing: false,
      volume: source.volume * this.#masterVolume(),
      [`flags.${MODULE_ID}.base`]: source.volume,
      [`flags.${MODULE_ID}.-=premute`]: null,
      [`flags.${MODULE_ID}.-=solo`]: null
    });
  }

  /* -------------------------------------------- */
  /*  Helpers                                     */
  /* -------------------------------------------- */

  #soundFor(el) {
    const row = el.closest("[data-sound-id]");
    if (!row) return null;
    const playlist = row.dataset.playlistId ? game.playlists.get(row.dataset.playlistId) : getMixer();
    return playlist?.sounds.get(row.dataset.soundId) ?? null;
  }

  async #onVolumeCommit(slider) {
    const sound = this.#soundFor(slider);
    if (!sound) return;
    const value = inputToVolume(Number(slider.value));
    if (slider.classList.contains("mc-fader")) {
      // Mixer fader sets the channel's own level; the master scales the result.
      const update = { [`flags.${MODULE_ID}.base`]: value };
      if (sound.getFlag(MODULE_ID, "premute") != null) update[`flags.${MODULE_ID}.premute`] = value * this.#masterVolume();
      else update.volume = value * this.#masterVolume();
      await sound.update(update);
    } else {
      await sound.update({ volume: value });
    }
  }

  /** A mixer channel's own level, independent of master and mute state. */
  #channelBase(sound) {
    return sound.getFlag(MODULE_ID, "base")
      ?? sound.getFlag(MODULE_ID, "premute")
      ?? sound.volume;
  }

  #masterVolume() {
    return inputToVolume(game.settings.get(MODULE_ID, "masterLevel") ?? 1);
  }

  async #commitMaster(input) {
    await game.settings.set(MODULE_ID, "masterLevel", input);
    const mixer = getMixer();
    if (!mixer?.sounds.size) return this.render();
    const master = inputToVolume(input);
    const updates = mixer.sounds.map(s => {
      const base = this.#channelBase(s);
      const u = { _id: s.id, [`flags.${MODULE_ID}.base`]: base };
      if (s.getFlag(MODULE_ID, "premute") != null) u[`flags.${MODULE_ID}.premute`] = base * master;
      else u.volume = base * master;
      return u;
    });
    await mixer.updateEmbeddedDocuments("PlaylistSound", updates);
  }

  #stopPreview() {
    if (!this.#preview) return;
    try { this.#preview.sound.stop(); } catch (err) { /* already ended */ }
    this.#preview = null;
  }

  #legacyFavorites() {
    try {
      const setting = game.settings.storage.get("world")?.find?.(s => s.key === "foundry-soundboard.favorites");
      let value = setting?.value;
      if (typeof value === "string") value = JSON.parse(value);
      return Array.isArray(value) ? value : [];
    } catch (err) {
      return [];
    }
  }

  /* -------------------------------------------- */
  /*  Actions — navigation & collections          */
  /* -------------------------------------------- */

  static #onSwitchTab(_event, target) {
    this.#tab = target.dataset.tab;
    this.render();
  }

  static #onSelectCollection(_event, target) {
    this.#collectionId = target.dataset.collectionId ?? "";
    this.render();
  }

  static async #onNewCollection() {
    const result = await ConsoleApp.#collectionDialog(game.i18n.localize("MAESTRO.NewCollection"));
    if (!result?.name) return;
    const collection = await createCollection(result.name, { color: result.color });
    this.#collectionId = collection.id;
    this.render();
  }

  static async #onEditCollection(event, target) {
    event.stopPropagation();
    const collection = game.playlists.get(target.closest("[data-collection-id]").dataset.collectionId);
    if (!collection) return;
    const result = await ConsoleApp.#collectionDialog(
      game.i18n.localize("MAESTRO.RenameCollection"),
      { name: collection.name, color: collection.getFlag(MODULE_ID, "color") || "#8a7ab8" }
    );
    if (!result?.name) return;
    await collection.update({ name: result.name, [`flags.${MODULE_ID}.color`]: result.color });
  }

  static async #onDeleteCollection(event, target) {
    event.stopPropagation();
    const collection = game.playlists.get(target.closest("[data-collection-id]").dataset.collectionId);
    if (!collection) return;
    const ok = await DialogV2.confirm({
      window: { title: game.i18n.localize("MAESTRO.DeleteCollection") },
      content: `<p>${game.i18n.format("MAESTRO.DeleteCollectionConfirm", { name: collection.name })}</p>`
    });
    if (ok) await collection.delete();
  }

  static async #collectionDialog(title, { name = "", color = "#8a7ab8" } = {}) {
    return DialogV2.prompt({
      window: { title },
      content: `
        <div class="form-group">
          <label>${game.i18n.localize("MAESTRO.NewCollectionName")}</label>
          <input type="text" name="name" value="${foundry.utils.escapeHTML(name)}" autofocus>
        </div>
        <div class="form-group">
          <label>${game.i18n.localize("MAESTRO.CollectionColor")}</label>
          <input type="color" name="color" value="${color}">
        </div>`,
      ok: {
        label: game.i18n.localize("MAESTRO.Save"),
        callback: (_event, button) => ({
          name: button.form.elements.name.value.trim(),
          color: button.form.elements.color.value
        })
      },
      rejectClose: false
    });
  }

  /* -------------------------------------------- */
  /*  Actions — tracks                            */
  /* -------------------------------------------- */

  static async #onAddTrack() {
    const collection = this.#currentCollection();
    if (!collection) return;
    const path = await pickAudioFile();
    if (!path) return;
    await addTracks(collection, [{ path }]);
  }

  static async #onImportFolder() {
    const dir = await pickFolder();
    if (dir == null) return;
    // Refuse the Data root: recursing into systems/, worlds/, and every module
    // would import thousands of stray audio files.
    if (!dir.replace(/\/+$/, "")) {
      return ui.notifications.warn(game.i18n.localize("MAESTRO.ImportRootRefused"));
    }
    const note = ui.notifications.info(game.i18n.format("MAESTRO.ImportScanning", { dir: dir || "/" }), { permanent: true });
    try {
      const { tracks, collections } = await importFolder(dir);
      ui.notifications.remove?.(note);
      if (!tracks) ui.notifications.warn(game.i18n.localize("MAESTRO.ImportNothing"));
      else ui.notifications.info(game.i18n.format("MAESTRO.ImportedTracks", { count: tracks, collections }));
    } catch (err) {
      ui.notifications.remove?.(note);
      console.error(`${MODULE_ID} | folder import failed`, err);
      ui.notifications.error(game.i18n.localize("MAESTRO.UploadFailed"));
    }
  }

  static async #onPlayTrack(_event, target) {
    const sound = this.#soundFor(target);
    if (!sound) return;
    if (sound.playing) await sound.parent.stopSound(sound);
    else await sound.parent.playSound(sound);
  }

  static async #onPreviewTrack(_event, target) {
    const sound = this.#soundFor(target);
    if (!sound) return;
    const key = `${sound.parent.id}.${sound.id}`;
    if (this.#preview?.key === key) {
      this.#stopPreview();
      return this.render();
    }
    this.#stopPreview();
    const playing = await game.audio.play(sound.path, { volume: sound.volume });
    this.#preview = { key, sound: playing };
    playing.addEventListener?.("stop", () => {
      if (this.#preview?.sound === playing) { this.#preview = null; ConsoleApp.refresh(); }
    });
    playing.addEventListener?.("end", () => {
      if (this.#preview?.sound === playing) { this.#preview = null; ConsoleApp.refresh(); }
    });
    this.render();
  }

  static async #onLoopTrack(_event, target) {
    const sound = this.#soundFor(target);
    if (sound) await sound.update({ repeat: !sound.repeat });
  }

  static async #onEditTags(_event, target) {
    const sound = this.#soundFor(target);
    if (!sound) return;
    const tags = await DialogV2.prompt({
      window: { title: `${game.i18n.localize("MAESTRO.EditTags")} — ${sound.name}` },
      content: `
        <div class="form-group">
          <label>${game.i18n.localize("MAESTRO.Tags")}</label>
          <input type="text" name="tags" value="${foundry.utils.escapeHTML(getTags(sound).join(", "))}"
                 placeholder="${game.i18n.localize("MAESTRO.TagsPlaceholder")}" autofocus>
          <p class="hint">${game.i18n.localize("MAESTRO.TagsHint")}</p>
        </div>`,
      ok: {
        label: game.i18n.localize("MAESTRO.Save"),
        callback: (_event, button) => button.form.elements.tags.value
      },
      rejectClose: false
    });
    if (tags == null) return;
    await setTags(sound, tags.split(","));
  }

  static async #onDeleteTrack(_event, target) {
    const sound = this.#soundFor(target);
    if (!sound) return;
    const ok = await DialogV2.confirm({
      window: { title: game.i18n.localize("MAESTRO.DeleteTrack") },
      content: `<p>${game.i18n.format("MAESTRO.DeleteTrackConfirm", { name: sound.name })}</p>`
    });
    if (ok) await sound.delete();
  }

  static #onToggleTag(_event, target) {
    const tag = target.dataset.tag;
    if (this.#activeTags.has(tag)) this.#activeTags.delete(tag);
    else this.#activeTags.add(tag);
    this.render();
  }

  static #onClearFilters() {
    this.#activeTags.clear();
    this.#search = "";
    this.render();
  }

  static async #onStopAll() {
    this.#stopPreview();
    const playlists = [...getCollections(), getMixer()].filter(Boolean);
    for (const playlist of playlists) {
      if (playlist.playing || playlist.sounds.some(s => s.playing)) await playlist.stopAll();
    }
  }

  /* -------------------------------------------- */
  /*  Actions — mixer                             */
  /* -------------------------------------------- */

  static async #onAddChannel() {
    const path = await pickAudioFile();
    if (!path) return;
    const mixer = await ensureMixer();
    await addTracks(mixer, [{ path, repeat: true, volume: 0.8 * this.#masterVolume(), base: 0.8 }]);
  }

  static async #onRemoveChannel(_event, target) {
    const sound = this.#soundFor(target);
    if (sound) await sound.delete();
  }

  static async #onChannelToggle(_event, target) {
    const sound = this.#soundFor(target);
    if (!sound) return;
    if (sound.playing) await sound.parent.stopSound(sound);
    else await sound.parent.playSound(sound);
  }

  static async #onChannelLoop(_event, target) {
    const sound = this.#soundFor(target);
    if (sound) await sound.update({ repeat: !sound.repeat });
  }

  static async #onChannelMute(_event, target) {
    const sound = this.#soundFor(target);
    if (!sound) return;
    const premute = sound.getFlag(MODULE_ID, "premute");
    if (premute != null) {
      await sound.update({ volume: premute, [`flags.${MODULE_ID}.-=premute`]: null });
    } else {
      await sound.update({ volume: 0, [`flags.${MODULE_ID}.premute`]: sound.volume });
    }
  }

  static async #onChannelSolo(_event, target) {
    const sound = this.#soundFor(target);
    const mixer = getMixer();
    if (!sound || !mixer) return;
    const enabling = !sound.getFlag(MODULE_ID, "solo");
    const updates = [];
    for (const s of mixer.sounds) {
      const premute = s.getFlag(MODULE_ID, "premute");
      if (enabling && s.id === sound.id) {
        const u = { _id: s.id, [`flags.${MODULE_ID}.solo`]: true };
        if (premute != null) { u.volume = premute; u[`flags.${MODULE_ID}.-=premute`] = null; }
        updates.push(u);
      } else if (enabling) {
        const u = { _id: s.id, [`flags.${MODULE_ID}.-=solo`]: null };
        if (premute == null) { u.volume = 0; u[`flags.${MODULE_ID}.premute`] = s.volume; }
        updates.push(u);
      } else {
        // Disabling solo restores everyone
        const u = { _id: s.id, [`flags.${MODULE_ID}.-=solo`]: null };
        if (premute != null) { u.volume = premute; u[`flags.${MODULE_ID}.-=premute`] = null; }
        updates.push(u);
      }
    }
    await mixer.updateEmbeddedDocuments("PlaylistSound", updates);
  }

  /* -------------------------------------------- */
  /*  Actions — presets ("scenes")                */
  /* -------------------------------------------- */

  static async #onSavePreset() {
    const mixer = getMixer();
    if (!mixer?.sounds.size) return ui.notifications.warn(game.i18n.localize("MAESTRO.EmptyMixer"));
    const name = await DialogV2.prompt({
      window: { title: game.i18n.localize("MAESTRO.SavePreset") },
      content: `
        <div class="form-group">
          <label>${game.i18n.localize("MAESTRO.SavePresetName")}</label>
          <input type="text" name="name" autofocus>
        </div>`,
      ok: {
        label: game.i18n.localize("MAESTRO.Save"),
        callback: (_event, button) => button.form.elements.name.value.trim()
      },
      rejectClose: false
    });
    if (!name) return;
    const channels = this.#sortedSounds(mixer).map(s => ({
      name: s.name,
      path: s.path,
      volume: s.volume,
      base: this.#channelBase(s),
      repeat: s.repeat,
      fade: s.fade ?? 1000,
      playing: s.playing
    }));
    const presets = [...game.settings.get(MODULE_ID, "presets")];
    const existing = presets.findIndex(p => p.name === name);
    if (existing >= 0) presets[existing] = { name, channels };
    else presets.push({ name, channels });
    await game.settings.set(MODULE_ID, "presets", presets);
    ui.notifications.info(game.i18n.format("MAESTRO.PresetSaved", { name }));
    this.render();
  }

  static async #onLoadPreset(_event, target) {
    const preset = game.settings.get(MODULE_ID, "presets")[Number(target.dataset.index)];
    if (!preset) return;
    await applyPreset(preset);
  }

  static async #onDeletePreset(event, target) {
    event.stopPropagation();
    const index = Number(target.dataset.index);
    const presets = [...game.settings.get(MODULE_ID, "presets")];
    const preset = presets[index];
    if (!preset) return;
    const ok = await DialogV2.confirm({
      window: { title: game.i18n.localize("MAESTRO.DeletePreset") },
      content: `<p>${game.i18n.format("MAESTRO.DeletePresetConfirm", { name: preset.name })}</p>`
    });
    if (!ok) return;
    presets.splice(index, 1);
    await game.settings.set(MODULE_ID, "presets", presets);
    this.render();
  }

  /* -------------------------------------------- */
  /*  Legacy favorites migration                  */
  /* -------------------------------------------- */

  static async #onMigrateFavorites() {
    const favorites = this.#legacyFavorites();
    if (!favorites.length) return;
    const presets = [...game.settings.get(MODULE_ID, "presets")];
    for (const fav of favorites) {
      const channels = (fav.tracks ?? []).map(t => ({
        name: nameFromPath(t.path ?? ""),
        // The old module resolved paths against its own sounds folder; after
        // migration those files live in the library directory instead.
        path: `soundboard-library/${(t.path ?? "").split("/").map(encodeURIComponent).join("/")}`,
        volume: Math.clamp ? Math.clamp(t.volume ?? 0.8, 0, 1) : Math.min(1, Math.max(0, t.volume ?? 0.8)),
        repeat: !!t.loop,
        fade: 1500,
        playing: false
      }));
      if (channels.length) presets.push({ name: fav.name || "Imported favorite", channels });
    }
    await game.settings.set(MODULE_ID, "presets", presets);
    await game.settings.set(MODULE_ID, "favoritesMigrated", true);
    ui.notifications.info(game.i18n.format("MAESTRO.MigrateFavoritesDone", { count: favorites.length }));
    this.render();
  }
}
