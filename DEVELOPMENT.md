# Developing Crate Dig

## Setup

You need the Ableton Extensions SDK tarballs (`ableton-extensions-sdk-*.tgz` and `ableton-extensions-cli-*.tgz`) from Ableton's beta program, copied into `vendor/`. They are not included here. Then:

    npm install
    npm test          # unit tests (Vitest)
    npm start         # build and run in Live (Settings > Extensions > Developer Mode on)
    npm run package   # build the .ablx

`EXTENSION_HOST_PATH` in `.env` must point to Live's `ExtensionHostNodeModule.node`, for example `/Applications/Ableton Live 13 Beta.app/Contents/Helpers/ExtensionHost/ExtensionHostNodeModule.node`.

## Testing

- `CRATE_DIG_DEBUG=1 npm start` logs each step. Tokens and keys are never logged.
- `npx tsx scripts/preview-page.ts` serves the dialog page in a browser outside Live. `--check-only` runs a headless check in Chrome and exits; `--screenshots <prefix>` sets where its screenshots go; `CRATE_DIG_CHECK=crate` runs only the My Crate, History strip and digging toast checks.
- The headless check reads keys from `CRATE_DIG_TOKEN` (Discogs), `CRATE_DIG_EUROPEANA_KEY` and `CRATE_DIG_FREESOUND_KEY` if set. Europeana's public demo key `api2demo` works for testing.
- Installed extensions log to `~/Library/Preferences/Ableton/Live <version>/ExtensionHost.txt` on macOS (on Windows, probably `%APPDATA%\Ableton\Live <version>\Preferences\ExtensionHost.txt`; not checked).

## How it works

### The dialog

The dialog is an HTML page served from a local server (`src/server.ts`), because YouTube's player refuses to play in a page loaded from a `data:` URL. The page calls the source APIs directly (they all allow cross-origin requests) and sends its result back when it closes: the action, the record, settings, History, Saved and Used. Pages in a dialog can't open links or send anything to the extension while open, so links copy to the clipboard instead.

### Crates and providers

Each **Dig!** picks one of the crate's providers that are on and set up, at random with equal odds, and digs one record from it. If that provider finds nothing, fails or takes more than 15 seconds over a request, the others are tried in random order. Changing the mode or a filter while a dig runs starts it over. Only when none finds anything does the dialog say so, with how many providers were searched ("Searched 4 of 5 providers") and what to try next. A provider with a network or server error is named ("Wikimedia Commons didn't answer"), and one that refused its key says so; one that answered without a playable record counts as answered. When no provider could be reached at all, the dialog says the internet can't be reached. While you listen, the page digs the next record for the same filters, and caches each provider's match count. While a dig runs, Dig! reads Stop: a press, Space or Escape aborts the dig's requests and drops any result that arrives late.

Error messages for HTTP and network failures, in the page and the extension, come from `src/errors.ts`.

| Provider | Crate | Source |
|---|---|---|
| Archive 78s | Records | archive.org Great 78 Project (`georgeblood`) |
| Netlabels | Records | archive.org `netlabels`; a random track from the release |
| Old-time radio | Records, Genre Radio only | archive.org `oldtimeradio`; a random episode |
| Europeana | Records | Europeana's Music collection (`theme=music`), open licences, MP3 |
| Discogs + YouTube | Records | Discogs masters; audio from a YouTube video linked on Discogs, downloaded with `yt-dlp` |
| Wikimedia Commons | Records | Public domain and CC0 files in "Audio files of music" |
| Freesound | Sounds | Freesound search |
| Archive sound effects | Sounds | archive.org items tagged sound effects, sfx or field recording (mostly Radio Aporee), without Framework radio |
| Europeana sounds | Sounds | Naturalis, Natural History Museum Berlin and Sounds of Changes |

Europeana leaves out providers that block downloads (the national libraries of France, Latvia and Finland). Wikimedia Commons leaves out MIDI, Lingua Libre pronunciations and files of 100 KB or less, and checks each file's licence again before showing it.

### How the filters map

Filters are shared by the crate's providers. Each provider uses its own filter where it has one; otherwise the value becomes a search word.

| Filter | Archive 78s | Netlabels, Old-time radio | Europeana | Discogs | Wikimedia Commons |
|---|---|---|---|---|---|
| Decade | year range | year range | year range | year range | "Audio files of the 1950s" category tree |
| Genre | Great 78 style tags where they match; otherwise a word | a word | a word | Discogs genre | genre category tree for Classical, Electronic, Folk, Hip Hop, Jazz, Pop, Rock; otherwise a word |
| Country | a word | a word | Europeana country where it has one; otherwise a word | Discogs country | a word |
| Additional terms | words | words | words | free-text search, which also matches style tags | words |

In Sounds, Additional terms are words for every provider. Length uses Freesound's duration filter; Archive sound effects honours only Up to 2 min and Up to 10 min, and Europeana sounds sits out of any Length. "Public domain & CC0 only" uses Freesound's CC0 filter and archive.org's `licenseurl`; Europeana sounds sits out.

Commons uses categories rather than words because a word matches too much there: thousands of Swedish folk recordings carry their archive's name, "Centre for Swedish Folk Music and Jazz Research".

### Freesound login

Freesound login is OAuth2 with PKCE as a public client (no client secret). The dialog can't show Freesound's login page or open a browser, so the user copies the login link, approves Crate Dig in their browser, and pastes back the code Freesound shows on its `permission_granted` page. Tokens are refreshed when they're about to expire. Logged in, Crate Dig downloads the original file; with only an API key, it uses the MP3 preview.

### Downloading and placing

`src/download.ts` downloads each record into a new folder of its own (`crate-dig/rec-XXXXXX` in the extension's temp folder), so two records with the same name ("Unknown Artist - Untitled") never share a file; yt-dlp also gets `--force-overwrites`. Files are streamed to disk, and a download that receives nothing for 30 seconds stops. With `ffmpeg`, recordings under 10 minutes become WAV (Live loads WAV about twice as fast), and every file is tagged with its title, artist, year, label, source page and licence. Tagging never blocks an import. Opus and WebM are always converted, because Live can't open them. A source of more than 16 bits (a 24-bit FLAC, say) becomes a 24-bit WAV, or 32-bit float for a float source; ffmpeg's description of the file gives the sample format, as it gives the duration.

The record's folder is deleted after `importIntoProject` has copied the file into the project, and after an error or Cancel, with whatever is in it (the original of a converted file, a yt-dlp `.part` file). Deleting never fails an import.

**Cancel** in the "Getting…" progress dialog fires its `AbortSignal`, which goes to every download `fetch` (with the stall time limit), to yt-dlp and ffmpeg (`execFile` stops them), and is checked between steps. On Cancel nothing is placed and no error shows. A Freesound login refresh before the download isn't cancelled, since Freesound may already have swapped the tokens; it has a 15-second limit instead, and the new tokens are saved. After a failed or cancelled **Use This**, the record goes first in History, so the dialog shows it again next time.

`src/place.ts` imports the file with `importIntoProject`, then places it. Sounds their source tags as loops (`loop`, `drum-loop` and so on) come in warped and looping; length alone doesn't count, since most short sounds are one-shots. A placement takes two or three Undo steps, because a transaction can't span the async steps of creating a track and then changing it.

In an unsaved Set, `importIntoProject` copies into Live's temporary project. When Live copies rather than moves those files on the first save, a Simpler can stay pointed at the temporary copy, so Crate Dig shows a reminder the first time it loads into a Simpler or pad in an unsaved Set.

### Used and This project

Each **Use This** adds an entry to Used after placing: the record, where it went, and the project folder from the imported file's path. The SDK can't read the Set's name or path, so when the dialog opens `src/project.ts` looks through the Set's clips, Simplers and Drum Rack pads for a file in a project's `Samples/Imported`, `Recorded`, `Processed` or `Collected` folder. It stops at the first match, or after 500 objects or 0.3 seconds.

### Saved state

`state.json` in the extension's storage folder holds the settings, History, Saved and Used. A file that can't be read or isn't valid is renamed to `state.json.bad-<time>` before anything can save over it, and Crate Dig starts with defaults. When the dialog closes while it is refreshing the Freesound login, it waits up to 3 seconds for the new tokens, so they are saved.

### Fonts

The dialog uses Inter and DM Serif Display, Latin subsets only, from Fontsource (SIL Open Font License 1.1; the licences are in `src/page/fonts/`). `scripts/page-html.ts` inlines them into the page, with their licences in a comment, so the dialog loads no fonts from the network.

### Settings from earlier versions

Settings saved by versions with a source menu load into the crates: the old source picks the crate and its filters fill the shared ones. NASA is no longer a provider; NASA records drop out of History.

## Code layout

| File | Does |
|---|---|
| `src/extension.ts` | Menu items and the dig flow |
| `src/page/` | The dialog page, bundled into one HTML string by `build.ts` |
| `src/sources/` | Queries, responses and filter lists for each source |
| `src/sources/combined.ts` | The Records and Sounds crates and how filters map onto each provider |
| `src/shuffle.ts` | One dig from one provider, and one from a crate (`digCombined`) |
| `src/protocol.ts` | Parsing the dialog's result |
| `src/state.ts` | Saving settings, History, Saved and Used |
| `src/server.ts` | The local server the dialog page is loaded from |
| `src/ytdlp.ts` | Finding and running `yt-dlp` and `ffmpeg` on macOS and Windows |
| `src/download.ts` | Downloading a record into its own folder, converting and tagging it, and removing the folder |
| `src/errors.ts` | Error messages for HTTP and network failures |
| `src/metadata.ts` | The tags that say where a file came from |
| `src/place.ts` | Importing into the project and placing the clip or sample |
| `src/project.ts` | Working out the open Set's project folder |
| `src/dialog.ts` | The message dialog for errors |
