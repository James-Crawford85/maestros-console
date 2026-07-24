/**
 * Maestro's Console — import flows.
 * Everything funnels into addTracks(); no manifest files, no external scripts.
 */

import { MODULE_ID, LIBRARY_DIR, isAudioFile, slugify, nameFromPath, addTracks, createCollection, getCollections } from "./data.js";

function filePickerClass() {
  return foundry.applications?.apps?.FilePicker?.implementation ?? globalThis.FilePicker;
}

/** Pick a single audio file from user data and return its path (or null if cancelled). */
export function pickAudioFile(current = LIBRARY_DIR) {
  const FP = filePickerClass();
  return new Promise(resolve => {
    const fp = new FP({
      type: "audio",
      current,
      callback: path => resolve(path)
    });
    fp.render(true);
    // If the picker is closed without a selection, resolve null so callers can bail.
    const close = fp.close.bind(fp);
    fp.close = async (...args) => { resolve(null); return close(...args); };
  });
}

/** Pick a directory in user data and return its path (or null if cancelled). */
export function pickFolder(current = "") {
  const FP = filePickerClass();
  return new Promise(resolve => {
    const fp = new FP({
      type: "folder",
      current,
      title: game.i18n.localize("MAESTRO.ImportFolderPick"),
      callback: path => resolve(path)
    });
    fp.render(true);
    const close = fp.close.bind(fp);
    fp.close = async (...args) => { resolve(null); return close(...args); };
  });
}

/* -------------------------------------------- */
/*  Bulk folder import                          */
/* -------------------------------------------- */

/**
 * Recursively scan a user-data directory and import every audio file.
 * Files directly in the root go into one collection named after the folder;
 * each subfolder (at any depth) becomes its own collection.
 * @returns {Promise<{tracks: number, collections: number}>}
 */
export async function importFolder(root, progress = () => {}) {
  const FP = filePickerClass();
  const plans = [];

  async function scan(dir) {
    progress(game.i18n.format("MAESTRO.ImportScanning", { dir: decodeURIComponent(dir) }));
    const result = await FP.browse("data", dir);
    const files = result.files.filter(isAudioFile);
    if (files.length) plans.push({ dir, files });
    for (const sub of result.dirs) await scan(sub);
  }
  await scan(root);

  const existingNames = new Set(getCollections().map(c => c.name));
  let tracks = 0;
  let collections = 0;
  for (const plan of plans) {
    const rawName = decodeURIComponent(plan.dir.split("/").filter(Boolean).pop() ?? "Imported");
    let collection = getCollections().find(c => c.name === rawName);
    if (!collection) {
      collection = await createCollection(rawName);
      collections++;
      existingNames.add(rawName);
    }
    const added = await addTracks(collection, plan.files.map(path => ({ path })));
    tracks += added.length;
  }
  return { tracks, collections };
}

/* -------------------------------------------- */
/*  OS file drop → upload                       */
/* -------------------------------------------- */

async function ensureDirectory(dir) {
  const FP = filePickerClass();
  const parts = dir.split("/").filter(Boolean);
  let current = "";
  for (const part of parts) {
    current = current ? `${current}/${part}` : part;
    try {
      await FP.createDirectory("data", current);
    } catch (err) {
      // EEXIST is expected on every call after the first import.
      if (!String(err).includes("EEXIST") && !String(err.message ?? "").includes("EEXIST")) {
        const exists = await FP.browse("data", current).then(() => true).catch(() => false);
        if (!exists) throw err;
      }
    }
  }
  return current;
}

/**
 * Upload audio Files dropped from the OS into the library directory and add
 * them to the given collection.
 * @param {File[]} files
 * @param {Playlist} collection
 * @returns {Promise<PlaylistSound[]>} the tracks that were added
 */
export async function importDroppedFiles(files, collection) {
  const FP = filePickerClass();
  const audio = files.filter(f => isAudioFile(f.name));
  if (!audio.length) return [];

  const dir = await ensureDirectory(`${LIBRARY_DIR}/${slugify(collection.name)}`);
  const paths = [];
  for (const file of audio) {
    const response = await FP.upload("data", dir, file, {}, { notify: false });
    if (response?.path) paths.push(response.path);
  }
  return addTracks(collection, paths.map(path => ({ path, name: nameFromPath(path) })));
}
