# Maestro's Console

A modern soundboard and mixer for GMs in Foundry VTT (v13/v14). Organize music into
collections, tag and search tracks, import whole folders in one click, and blend music
and sound effects on a live mixer board — **heard by every connected player**, because
all playback runs through Foundry's native playlist audio system.

## Opening the console

- Click the **sliders icon** in the Ambient Sound scene controls, or
- Click the **Maestro's Console** button at the top of the Playlists sidebar.

GM only: players never see the console, they just hear what you play.

## Library

The Library tab is your music shelf:

- **Collections** (left) group your tracks — give each a name and accent color.
- **▶ Play** broadcasts a track to everyone; press again to stop. Multiple tracks can
  play at once.
- **Headphones** previews a track *only on your machine* — cue things silently.
- **Loop**, per-track **volume** (synced live to players with a smooth fade), **tags**,
  and remove buttons sit on each row.
- **Search** and click **tag chips** to filter; tags are free-form ("combat, creepy,
  tavern") and editable per track.

### Getting music in

1. **Import Folder** — pick any folder in your user data; every audio file becomes a
   track and each subfolder becomes its own collection. This is the one-click
   replacement for the old `Sounds2Json.ps1` workflow.
2. **Drag & drop from your computer** — drop audio files straight onto a collection's
   track list; they upload into `Data/soundboard-library/` automatically.
3. **Add Track** — pick a single file with the file browser.
4. Drag sounds in from Foundry's own Playlists sidebar, too.

Within the library, **drag tracks** to reorder them, drop them on another collection to
move them, or drop them on a mixer channel to load it.

## Mixer

The Mixer tab is a channel-strip board for layering a soundscape (rain + tavern chatter
+ a music bed, each under its own fader):

- The **track drawer** on the left lists your whole library (searchable) — drag a
  track from it onto a strip to load that channel, or onto the dashed strip to add
  a new one. Dropping audio files from your computer works too, and opens a small
  dialog asking which collection to file them under.
- Each strip has a **vertical fader** (players hear changes with a ~½s smoothing fade),
  **M**ute, **S**olo, **loop**, a **fade duration** for start/stop, and its own
  play/stop button.
- The **Master strip** has its own fader that scales every channel at once — players
  hear it too — plus **Stop All**, which fades everything out, library and board alike.

### Scenes

**Save Scene** snapshots the whole board (channels, volumes, loops, what was playing).
Recalling a scene rebuilds the board and restarts the channels that were live, using
each channel's fade-in. Perfect for "Tavern", "Ambush!", "Dungeon" one-click swaps.

If the old *Simple Soundboard* module's favorites exist in this world, a one-time
**Import old Soundboard favorites** button appears here and converts them into scenes.

## Data storage

Collections and the mixer board are ordinary **Playlists** (in a "Maestro's Console"
folder), so everything remains visible and playable from Foundry's stock Playlists tab
even with this module disabled. Audio files live in `Data/soundboard-library/` — never
inside a module folder, so module updates can't touch them. Uploading via drag & drop
requires the *Use File Browser* and *Upload New Files* core permissions (GMs have both).

## License

MIT.
