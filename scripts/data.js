/**
 * Maestro's Console — data layer.
 *
 * Collections are native Playlist documents flagged `maestros-console.collection`,
 * kept in a dedicated folder and set to PLAYLIST_MODES.DISABLED so each track is
 * triggered individually (soundboard behavior, simultaneous playback allowed).
 * The mixer is one special Playlist flagged `maestros-console.mixer` whose sounds
 * are the mixer channels. Because everything is ordinary Playlist data, playback
 * state syncs to every connected client through Foundry's own audio system.
 */

export const MODULE_ID = "maestros-console";
export const LIBRARY_DIR = "soundboard-library";

export const AUDIO_EXTENSIONS = new Set([
  "mp3", "ogg", "oga", "opus", "wav", "flac", "webm", "m4a", "aac"
]);

const docClass = name => (foundry.utils?.getDocumentClass ?? globalThis.getDocumentClass)(name);

export function isAudioFile(path) {
  const ext = path.split("?")[0].split(".").pop()?.toLowerCase();
  return AUDIO_EXTENSIONS.has(ext);
}

/** A filesystem-safe folder name derived from a collection name. */
export function slugify(name) {
  return name.replace(/[^\p{L}\p{N} _-]/gu, "").trim().replace(/\s+/g, "-").toLowerCase() || "collection";
}

/** Human-friendly track name from a file path (mirrors AudioHelper.getDefaultSoundName). */
export function nameFromPath(path) {
  const base = decodeURIComponent(path.split("/").pop() ?? "");
  return base.replace(/\.[^.]+$/, "").replace(/[-_.]+/g, " ").trim() || base;
}

/* -------------------------------------------- */
/*  Folder & playlists                          */
/* -------------------------------------------- */

export async function ensureFolder() {
  const name = game.i18n.localize("MAESTRO.FolderName");
  let folder = game.folders.find(f => (f.type === "Playlist") && (f.name === name));
  folder ??= await docClass("Folder").create({ name, type: "Playlist", color: "#3a2f4d" });
  return folder;
}

/** All collection playlists, mixer excluded, in sort order. */
export function getCollections() {
  return game.playlists
    .filter(p => p.getFlag(MODULE_ID, "collection"))
    .sort((a, b) => (a.sort - b.sort) || a.name.localeCompare(b.name));
}

export function getMixer() {
  return game.playlists.find(p => p.getFlag(MODULE_ID, "mixer"));
}

export async function createCollection(name, { color = "", icon = "" } = {}) {
  const folder = await ensureFolder();
  return docClass("Playlist").create({
    name,
    mode: CONST.PLAYLIST_MODES.DISABLED,
    channel: "music",
    folder: folder.id,
    flags: { [MODULE_ID]: { collection: true, color, icon } }
  });
}

export async function ensureMixer() {
  let mixer = getMixer();
  if (mixer) return mixer;
  const folder = await ensureFolder();
  mixer = await docClass("Playlist").create({
    name: game.i18n.localize("MAESTRO.MixerPlaylist"),
    mode: CONST.PLAYLIST_MODES.DISABLED,
    channel: "music",
    folder: folder.id,
    flags: { [MODULE_ID]: { mixer: true } }
  });
  return mixer;
}

/* -------------------------------------------- */
/*  Tracks                                      */
/* -------------------------------------------- */

/**
 * Add one or more tracks to a playlist.
 * @param {Playlist} playlist
 * @param {Array<{path: string, name?: string, repeat?: boolean, volume?: number,
 *                channel?: string, tags?: string[]}>} tracks
 */
export async function addTracks(playlist, tracks) {
  const existing = new Set(playlist.sounds.map(s => s.path));
  const data = tracks
    .filter(t => !existing.has(t.path))
    .map(t => ({
      name: t.name || nameFromPath(t.path),
      path: t.path,
      repeat: t.repeat ?? false,
      volume: t.volume ?? 0.8,
      channel: t.channel ?? "",
      flags: { [MODULE_ID]: { tags: t.tags ?? [], ...(t.base != null ? { base: t.base } : {}) } }
    }));
  if (!data.length) return [];
  return playlist.createEmbeddedDocuments("PlaylistSound", data);
}

export function getTags(sound) {
  return sound.getFlag(MODULE_ID, "tags") ?? [];
}

export async function setTags(sound, tags) {
  const clean = [...new Set(tags.map(t => t.trim().toLowerCase()).filter(Boolean))];
  return sound.setFlag(MODULE_ID, "tags", clean);
}

/** Every tag in use across all collections, alphabetized. */
export function allTags() {
  const tags = new Set();
  for (const playlist of getCollections()) {
    for (const sound of playlist.sounds) for (const t of getTags(sound)) tags.add(t);
  }
  return [...tags].sort();
}

/* -------------------------------------------- */
/*  Mixer presets ("scenes")                    */
/* -------------------------------------------- */

export function getPresets() {
  return game.settings.get(MODULE_ID, "presets") ?? [];
}

/**
 * Rebuild the mixer board from a saved preset and start its live channels.
 * Also exposed as `game.modules.get("maestros-console").api.loadPreset(name)`
 * so other modules (e.g. Storyboard) can recall a mixer scene.
 */
export async function applyPreset(preset) {
  const mixer = await ensureMixer();
  // Replace the board: old channels fade out via their own fade settings
  if (mixer.sounds.size) await mixer.stopAll();
  const ids = mixer.sounds.map(s => s.id);
  if (ids.length) await mixer.deleteEmbeddedDocuments("PlaylistSound", ids);
  const master = inputToVolume(game.settings.get(MODULE_ID, "masterLevel") ?? 1);
  const created = await mixer.createEmbeddedDocuments("PlaylistSound", preset.channels.map((c, i) => ({
    name: c.name,
    path: c.path,
    volume: (c.base ?? c.volume) * master,
    repeat: c.repeat,
    fade: c.fade,
    sort: (i + 1) * 100000,
    playing: false,
    flags: { [MODULE_ID]: { base: c.base ?? c.volume } }
  })));
  // Start the channels that were live when the scene was saved (fade-in applies)
  const toPlay = created.filter((_s, i) => preset.channels[i].playing).map(s => ({ _id: s.id, playing: true }));
  if (toPlay.length) await mixer.update({ playing: true, sounds: toPlay });
}

export async function applyPresetByName(name) {
  const preset = getPresets().find(p => p.name === name);
  if (preset) await applyPreset(preset);
  return !!preset;
}

/* -------------------------------------------- */
/*  Volume curve                                */
/* -------------------------------------------- */

const AudioHelperClass = () => foundry.audio?.AudioHelper ?? globalThis.AudioHelper;

/** Slider position (0-1) → perceived-linear volume. */
export function inputToVolume(x) {
  return AudioHelperClass()?.inputToVolume?.(x) ?? Number(x);
}

/** Volume → slider position (0-1). */
export function volumeToInput(v) {
  return AudioHelperClass()?.volumeToInput?.(v) ?? Number(v);
}
