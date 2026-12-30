# Kaze (風) — Japanese MV Lyrics

A local-first web app for learning Japanese through YouTube and YouTube Music videos. Paste a link (or click **Try a random song**) to play the video alongside real-time synced lyrics, furigana, and instant word lookups.

**[Try Kaze Live ↗](https://byronfedele.github.io/kaze/)**

## Features

- **YouTube & YouTube Music Playback:** Paste any standard watch, `youtu.be`, embed, or YouTube Music link to load the video in an embedded player.
- **Try a Random Song:** Jump straight into a curated demo playlist from the empty player without needing to paste a URL first.
- **Auto-Synced Lyrics + Manual Fallback:** Automatically fetches timestamped lyrics from [LRCLIB](https://lrclib.net/), with **Find lyrics** to re-search and **Upload lyrics** / paste plain text when a song isn't available.
- **Lyric Timing Controls:** Fine-tune sync right inside the Lyrics pane with **Earlier**, **0.0s Reset**, and **Later** controls.
- **Real-Time Furigana & Tokenization:** Parses Japanese lyrics client-side with `kuromoji.js` and displays toggleable furigana readings above kanji.
- **Line Replay & Seeking:** Click any timestamp to jump straight to that line, or toggle **Replay line** to loop tricky lines.
- **Instant Word Lookup (Auto-Pause):** Hover or click any word to pause playback and inspect its reading and definition, with a direct link to open it on [Jisho.org](https://jisho.org/).
- **Recent 10 Tracks:** Scrollable `localStorage`-backed history card beneath the video player with thumbnails, relative timestamps, single-item remove (`×`), and **Clear** (hidden when empty).
- **Spacebar Play/Pause:** Toggle playback with `Space` whenever focus isn't inside an input, button, or dropdown.
- **Credits & Support Footer:** Collapsible footer crediting upstream open-source tools first, with optional support links.

## Running Locally

Kaze uses vanilla HTML, CSS, and JavaScript (`index.html`, `styles.css`, `app.js`) with no build step or Node/npm required.

Because browsers restrict `file://` access for YouTube embeds and local dictionary files, serve the folder over HTTP:

```bash
python3 server.py
```

Then open `http://localhost:8000` in your browser.

> **Dictionary Fallback Note:** Common words resolve locally from `data/jmdict-common.json`. When running via `server.py`, words missing from the local bundle fall back to `/api/jisho?keyword=...`. On static hosting (e.g., GitHub Pages) or offline, use the **Open on jisho.org ↗** link directly inside the popover.

## Credits & Attribution

Kaze is built on top of generous open-source tools and community resources—please consider supporting them first:

- **[LRCLIB](https://lrclib.net/)** — Open-source synced lyrics database
- **[JMdict / EDRDG](https://www.edrdg.org/wiki/index.php/JMdict-EDICT_Dictionary_Project)** — Japanese-English dictionary data
- **[kuromoji.js](https://github.com/takuyaa/kuromoji.js)** — Client-side Japanese morphological analyzer
- **[Jisho.org](https://jisho.org/)** — Deep kanji and vocabulary reference

Built by **バイロン** · [Support Kaze (Ko-fi) ↗](https://ko-fi.com/kofisupporter49538)

## License

Licensed for personal and noncommercial use under the [PolyForm Noncommercial License 1.0.0](https://polyformproject.org/licenses/noncommercial/1.0.0) (see [LICENSE](LICENSE)).

For commercial licensing or permission, please contact the author via [GitHub](https://github.com/byronfedele/kaze).

