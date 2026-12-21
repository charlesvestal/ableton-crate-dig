# Crate Dig

An Ableton Live extension for digging up old records to sample. Dig through random records, one at a time, listen, and bring the one you like into your Set as a Session clip or into a Simpler.

Crate Dig has two crates. Pick one with the **Records · Sounds** switch at the top of the dialog. Each **Dig!** picks one of the crate's providers at random, with equal odds, and digs one record from it. If that provider finds nothing for your filters, Crate Dig tries the crate's other providers in random order before it says nothing matched. The card says where the record came from ("via Netlabels"), and so does the status line, with the number of matches: "via Discogs · 14,515 matches".

<img width="2544" height="1742" alt="CleanShot 2026-12-21 at 4 03 43 PM@2x" src="https://github.com/user-attachments/assets/a680a650-0e72-49a4-aa69-67b5ad08f3f9" />


| Crate | Providers | Filters |
|---|---|---|
| **Records** | Archive 78s, Netlabels, Europeana, Discogs + YouTube, Wikimedia Commons; Old-time radio with Genre Radio only | Decade, Genre, Country, Additional terms |
| **Sounds** | Freesound, Archive sound effects, Europeana sounds | Additional terms, Length, Licence |

The providers:

| Provider | What you get |
|---|---|
| **Archive 78s** | 78rpm records digitised by the Great 78 Project on archive.org (187,034) |
| **Netlabels** | Albums and EPs from netlabels on archive.org, under Creative Commons licences (77,500). Each dig picks one track from a release. |
| **Europeana** | Openly licensed recordings in Europeana's Music collection (about 15,000, mostly from Romanian Radio). Speech outside that collection is left out; bird song and other sounds are in Sounds, under Europeana sounds. |
| **Discogs + YouTube** | Discogs masters, played from YouTube uploads linked to them on Discogs. The record's details come from Discogs; the audio is someone's YouTube upload and may not match the exact pressing. The card says "via Discogs · audio from YouTube". Needs `yt-dlp`. |
| **Wikimedia Commons** | Public domain and CC0 audio files in Commons' "Audio files of music" category tree (about 16,000) |
| **Old-time radio** | Radio shows from the 1930s to the 1950s on archive.org (57,502). Each dig picks one episode or part. Only Genre **Radio** digs here, and Genre Radio digs only here, so a half-hour radio drama never lands in a jazz dig. |
| **Freesound** | Creative Commons sounds: field recordings, foley, loops and one-shots |
| **Archive sound effects** | Audio on archive.org tagged as sound effects or field recordings (92,721): mostly Radio Aporee's field recordings, plus sound effects libraries and sound effects 78s. Framework radio's hour-long shows are left out. Each dig picks one file from an item. |
| **Europeana sounds** | Openly licensed nature and everyday sounds on Europeana (13,424): animal sounds from Naturalis Biodiversity Center and the Natural History Museum Berlin, and machine and workplace sounds from Sounds of Changes. Uses the same key as Europeana. |

### How the filters map

The filters are shared by every provider in the crate. Each provider uses its own filter where it has one; otherwise the value becomes a search word.

| Filter | Archive 78s | Netlabels, Old-time radio | Europeana | Discogs + YouTube | Wikimedia Commons |
|---|---|---|---|---|---|
| Decade | year range | year range | year range | year range | the "Audio files of the 1950s" category tree (few files are dated this way, so a decade often leaves Commons with nothing) |
| Genre | the matching Great 78 style tags (Blues, Classical & orchestral and Opera, Folk & world and Country, Jazz, Latin dance tags, Popular & vocal); other genres a word | a word | a word | Discogs genre | the genre's "Audio files of jazz music" category tree, for Classical, Electronic, Folk, Hip Hop, Jazz, Pop and Rock; other genres a word |
| Country | a word | a word | Europeana's country where it has records (Finland, Germany, Hungary, Ireland, Netherlands, Poland, Romania, Spain, Sweden); otherwise a word | Discogs country | a word |
| Additional terms | words | words | words | Discogs' free-text search, which also matches style tags ("ska" finds 14,515 masters, `style=Ska` 9,794) | words |

Genre words: Folk/World/Country searches for "folk", Funk/Soul for "soul", Stage & Screen for "soundtrack"; the others for their own name. Commons uses categories where it can because a word matches too much there: thousands of Swedish folk recordings carry their archive's name, "Centre for Swedish Folk Music and Jazz Research", so "jazz" would find them all. Countries searched as words use their full name ("United States", "United Kingdom").

In Sounds, Additional terms are search words for every provider.

| Filter | Freesound | Archive sound effects | Europeana sounds |
|---|---|---|---|
| Length | Freesound's duration filter | Up to 2 min and Up to 10 min pick only files that short (an item's length is only known after picking it, so a dig may try up to six items); it sits out of Up to 5 s and Up to 30 s, which few of its files are | sits out of any Length: Europeana gives no length |
| Public domain & CC0 only | Freesound's CC0 filter | items whose licence is CC0 or the Public Domain Mark (27,470) | sits out: none of its items are (it would use Europeana's rights filter) |

### Provider switches

**Settings** has a **Providers** section, with a **Records** list and a **Sounds** list and a switch for each provider, all on to start with. A provider that needs a key shows its key field under its switch, and its setup steps until it has what it needs. A provider that is on but not set up is skipped, and the first dig in each crate says so in the status line, for example "Discogs is off: add a token in Settings." If no provider in the crate is on and set up, the dialog shows the setup steps instead of a record.

The Discogs + YouTube provider searches Discogs masters: one entry per album, however many pressings it has. Its country is where the record was first released, not where a later pressing was made, so "Brazil" finds Brazilian records rather than US records pressed in Brazil. Records with no master on Discogs (often singles) aren't included.

Wikimedia Commons leaves out MIDI files, Lingua Libre's single-word pronunciations and files of 100 KB or less, and keeps to public domain and CC0: it uses each file's structured data (copyright status public domain, or licence CC0) and checks the licence name again before showing a file. Some Commons files (Opus, some Ogg) may not play in the dialog; it then says "Can't preview this file here; Use This still works."

## Requirements

Ableton Live Suite with Extensions support: Live 12.4.5 Suite beta or later, or the Live 13 beta. macOS or Windows. Tested on the Live 13 beta on macOS; Windows is not tested yet.

Installed extensions only load with **Developer Mode** off (Settings › Extensions).

What each provider needs:

| Provider | Crate | Account or key | yt-dlp | ffmpeg |
|---|---|---|---|---|
| Archive 78s, Netlabels, Old-time radio (archive.org) | Records | none | not needed | optional |
| Europeana | Records | free API key | not needed | optional |
| Discogs + YouTube | Records | free Discogs token | **required** | optional |
| Wikimedia Commons | Records | none | not needed | optional; needed for Opus and WebM files |
| Freesound | Sounds | free API key | not needed | optional |
| Archive sound effects (archive.org) | Sounds | none | not needed | optional |
| Europeana sounds | Sounds | free API key (the Europeana one) | not needed | optional |

- **yt-dlp** downloads the audio of Discogs records from YouTube. The other providers download their audio files directly.
- **ffmpeg** writes the record's source and licence into the imported file's tags ([Source details in the file](#source-details-in-the-file)), and is for **Save as WAV** (on by default in Settings): records come in as WAV, which Live loads about twice as fast. Recordings of 10 minutes or more stay MP3, M4A, Ogg or FLAC, to keep projects smaller. Without ffmpeg, everything comes in as it was downloaded; Live opens MP3, M4A, WAV, FLAC and Ogg Vorbis. Live can't open Opus or WebM files, so Crate Dig always converts those Wikimedia Commons files with ffmpeg (even with Save as WAV off), and asks you to install ffmpeg if it isn't there.
- All providers need an internet connection. How to get the keys and install the tools: [Setup](#setup).

## Install

Download `Crate-Dig-<version>.ablx` from [Releases](../../releases) and open it in Live (or drag it onto Live).

To update, remove the old version in **Settings > Extensions** first, then install the new one.

## Setup

The archive.org providers and Wikimedia Commons need nothing, so Records and Sounds (through Archive sound effects) work without any setup. The other providers need a free key, pasted into Crate Dig's **Settings** (the gear at the top right), under the provider's switch. Until a provider has what it needs, **Settings** shows these steps under it, and the crate digs from its other providers. Sounds has only Freesound for now, so it shows these steps instead of a record until Freesound has a key. Links in the dialog show their address; click one to copy it, then paste it into your browser.

**Discogs token**

1. Sign in or create a free account at [discogs.com](https://www.discogs.com/).
2. Open [Settings → Developers](https://www.discogs.com/settings/developers).
3. Click "Generate new token".
4. Copy it and paste it into Crate Dig's Settings.

**Europeana API key**

1. Go to [pro.europeana.eu/pages/get-api](https://pro.europeana.eu/pages/get-api).
2. Fill in the short form; the key is emailed to you right away.
3. Paste the key into Crate Dig's Settings.

**Freesound API key**

1. Sign in or create a free account at [freesound.org](https://freesound.org/).
2. Go to [freesound.org/apiv2/apply](https://freesound.org/apiv2/apply).
3. Create an API credential (any name and description).
4. Copy the "Client secret/Api key" and paste it into Crate Dig's Settings.

**yt-dlp** (Discogs only, to download the audio from YouTube)

On macOS:

1. Install it with [Homebrew](https://brew.sh/), in Terminal: `brew install yt-dlp` (and `brew install deno ffmpeg` for best results).
2. Close and reopen Crate Dig.

Crate Dig looks for `yt-dlp` in `/opt/homebrew/bin`, `/usr/local/bin` and your `PATH`.

On Windows:

1. Install it with [winget](https://learn.microsoft.com/windows/package-manager/winget/), in a terminal (PowerShell or Windows Terminal): `winget install yt-dlp.yt-dlp` (and `winget install Gyan.FFmpeg` and `winget install DenoLand.Deno` for best results).
2. Restart Live. A program installed while Live is open isn't on Live's `PATH` until Live restarts.

Crate Dig looks for `yt-dlp.exe` in winget's folder (`%LOCALAPPDATA%\Microsoft\WinGet\Links`), Scoop's (`%USERPROFILE%\scoop\shims`), Chocolatey's (`%ProgramData%\chocolatey\bin`) and your `PATH`.

If yours is somewhere else, set its path in **Settings**, which also shows whether it was found.

Keys are saved with Crate Dig's settings on your computer.

## Use

Right-click in Live and open the extension's submenu:

| Right-click on | Item | The record goes |
|---|---|---|
| A Session clip slot | Crate Dig… | On an audio track: into that slot if it's empty. On a MIDI track with a Simpler: into that Simpler. Otherwise (a slot that holds a clip, or a MIDI track without a Simpler): onto a new audio track, added after this track, in the same scene. |
| An audio track header | Crate Dig onto This Track… | Into the track's first empty Session slot. If every slot holds a clip, a scene is added at the end. |
| A MIDI track header | Crate Dig into Simpler… | Into the track's first Simpler. If the track has none, a Simpler is added at the end of its devices. |
| An Arrangement time selection | Crate Dig at This Time… | An Arrangement clip at the start of the selection, on the selected audio track. If the clip would overlap a clip already there, or the track is a MIDI track, it goes on a new audio track added after it. Existing clips are never overwritten. |
| A Simpler | Crate Dig into This Simpler… | Into that Simpler. |
| A Drum Rack | Crate Dig onto a New Pad… | Onto a new pad with a Simpler, on the first free note from C1 up. Good for one-shots from Freesound. Right-clicking a Drum Rack doesn't tell an extension which pad you clicked, so it can't fill a pad you choose, and the pad's Simpler starts in Classic mode (extensions can't switch it to One-Shot). Drum Sampler can't be loaded by extensions yet. |

In the dialog, pick **Records** or **Sounds** at the top, set the filters, and click **Dig!**. While a dig runs, a toast at the bottom says which provider it is searching ("Digging in Archive 78s…"), and when one finds nothing and it tries the next ("Nothing in Discogs, trying Europeana…"); after 4 seconds on archive.org it adds "archive.org can be slow". If nothing matches, the toast says so for a few seconds, and so does the status line. **Dig!** is greyed out while it digs. While you listen, Crate Dig digs up the next record for the same filters in the background, so the next **Dig!** usually shows it at once. Records from archive.org, Europeana, Freesound and Wikimedia Commons play in the player bar (click or drag along it to seek); Discogs records play in a YouTube player, and **Use This** downloads the audio with `yt-dlp`. Every source has a play/pause button and a restart button. A new record starts playing on its own; turn off **Auto-play previews** in **Settings** to have it wait until you press play. **Back** returns to the previous record, and the **History** strip under the record lists the records you heard; click one to hear it again. Click **Use This** to bring the record into the Set. Crate Dig remembers the crate, filters, source switches, keys, the auto-play setting, History, Saved and Used for next time. Click the record's address to copy the link to its page on its source. Keys: Space digs, P plays or pauses, R restarts the record, S saves it (or removes it from Saved), M opens My Crate, Enter digs when you're typing in Additional terms and otherwise uses the record, Escape closes Settings or My Crate, or cancels.

### History and My Crate

The **History** strip under the record lists the records you heard, newest first; it scrolls sideways, and its scroll bar sits under it. Saved records show a bookmark there. Click one to hear it again. **Clear** asks first: click it, then click **Clear?** to forget History (Saved and Used stay). History keeps the last 50 records.

**My Crate**, next to the gear at the top (or press **M**), opens Saved and Used in place of the dig view. The button shows how many records are saved. My Crate has two tabs, **Saved** and **Used** (press **1** or **2**), each a list of records with their counts on the tabs. Each row shows a small cover (the label photo or drawn record, the YouTube thumbnail, or the waveform), the artist and title, and under them the year, provider and licence. On the right: the bookmark (save or remove), a copy button for the record's link, ▶ to preview it, and × to remove it from that list. In Used, × removes just that one use; the same record used elsewhere stays.

- **▶** plays the record's preview in the list, one at a time; click it again to pause. A Discogs record plays on YouTube, so its ▶ opens it in the dig view instead.
- **Click a row** (or select it with the arrow keys and press **Enter**) to open the record in the dig view, where **Use This** works. **Back**, which then says **My Crate**, returns to the list on the same tab and at the same place. **Space** previews the selected row.
- The **filter** box above the list matches the tab's records (see below), and **Copy list** copies the records the list shows as text, one per line.
- **Done** or **Escape** returns to digging. While My Crate is open, the Records · Sounds switch is off. Settings and My Crate don't show at the same time.

### Saved

Click the **bookmark** in the top-right corner of the record (or press **S**) to save it; it fills in. Saved records show a bookmark in History and in My Crate. A saved record can carry a short note, such as "breaks" or "snare at 1:15": type it in the **Add note** field next to the record's link, or click **Add note** (or the note) on its row in My Crate (up to 140 characters; it is saved when you press Enter or click elsewhere, and Escape puts it back). In Saved, the filter matches artist, title, label and note, and **Copy list** copies: `Artist – Title (Year) · via Provider · Licence · Note · Link`.

History's **Clear** doesn't touch Saved or Used. Saved holds up to 2,000 records. If a saved record's audio or video is gone (it fails to load), the card says "Not available any more" and **Use This** is off; its row shows muted with that label. It stays in Saved until you remove it. (Saved was called My Crate in earlier versions; saved records carry over.)

### Used

Each time **Use This** brings a record into the Set, Crate Dig adds it to **Used** in My Crate, after the record is placed (a download or placement that fails adds nothing). Each row shows the artist and title, then the year, provider and licence, the project, where the record went and when: "1931 · via Archive 78s · My Song Project · Simpler on 2-Drums · 21 Dec 11:58". Where it went reads like "Clip in 1-Audio, scene 3", "New track 4, scene 3", "Simpler on 2-Drums", "Pad D1 in Drum Rack on 3-Kit" or "Arrangement 2-Audio at bar 5". A record used twice shows twice.

The project is the name of the project folder the sample was copied into (`My Song Project` for `…/My Song Project/Samples/Imported/`), not the Set file's name: extensions can't read the Set's name. A Set that hasn't been saved yet shows "Unsaved Set".

In Used, the filter matches artist, title, label, provider, project and where it went. **This project**, next to the filter, shows only the records used in the project open in Live; Crate Dig remembers whether it is on. **Copy list** copies the used records shown, one per line: `Artist – Title (Year) · via Provider · Licence · Date and time · Project · Where it went · Link`. Used's **Clear** asks first: click it, then click **Clear?** to forget every record in Used. Used holds the last 500 records.

**This project** means the project folder, not the Set file: two Sets saved in the same project folder share their Used records. Extensions can't read the Set's name or path, so when the dialog opens Crate Dig works the project folder out from the files the Set uses. It looks through the tracks' Session clips, Arrangement clips, Simplers and Drum Rack pads, and takes the first file that sits in a project's `Samples/Imported`, `Recorded`, `Processed` or `Collected` folder; the folder that holds `Samples` is the project. Each record placed with **Use This** keeps the path of the project folder it was imported into. A Set that hasn't been saved yet uses Live's temporary project, so it matches what it imported this session. The search stops at the first match, or after 500 objects or 0.3 seconds. Until the Set uses a sample from its project folder (a new Set with only MIDI or samples from the User Library), the project isn't known and **This project** is off. Records used before this version have no project path, so they only show with **This project** off.

### Source details in the file

With `ffmpeg` installed, Crate Dig writes where a record came from into the tags of every file it imports, WAV, MP3, M4A, Ogg or FLAC:

| Tag | Holds |
|---|---|
| Title, Artist | the record's title and artist |
| Date | the year |
| Album | the label, or the provider (such as Netlabels) when there is no label |
| Comment | the record's page, "via" the provider and, for Discogs, the YouTube link |
| Copyright | the licence name and its address, when the provider gives one |

WAV files keep these in a RIFF INFO chunk, written in the same ffmpeg run that makes the WAV. Files that stay as they were downloaded are tagged by copying them without re-encoding. If tagging fails, the file comes in untagged; tagging never stops an import. Without `ffmpeg`, files come in untagged.

Live doesn't show these tags, but a tag editor or `ffprobe` does, and they travel with the file in your project's Samples folder. Extensions can't put the source on the clip itself: they can set a clip's name, but not its annotation (info text) or anything else that Live shows.

Settings saved by earlier versions (with a source menu) load into the new crates: the old source picks the crate and its filters fill the shared ones. NASA is no longer a provider; NASA records drop out of the history.

## Notes

- If nothing happens when you choose a Crate Dig menu item, click into Live first, then right-click again. On macOS, Live doesn't run extension menu items when you right-click its window while another app is in front.

- Make sure you have the rights to use a recording before you release music that uses it. Some music on YouTube is royalty-free or licensed for reuse; most records are not, and samples from them need clearing. Downloading from YouTube is done by `yt-dlp`, which you install and run under YouTube's terms. The Great 78 Project says its collection "has been made available for use in research, teaching, and private study only", and rights in a recording may still exist: check each item's rights on its archive.org page before you release music that uses it.
- In an unsaved Set, a sample Crate Dig loads into a Simpler or Drum Rack pad sits in Live's temporary project. When you first save, Live usually moves it into your project. Sometimes it copies it instead and asks whether to delete the temporary files; in that case the Simpler can stay pointed at the temporary copy, and saying yes leaves it empty. Choose No, then use File > Collect All and Save, which copies the sample into the project and updates the Simpler. If a Simpler has already lost its sample, use File > Manage Files, then Manage Set > Locate, and search the project folder: that keeps your slices, and loading the sample again loses them. Crate Dig shows a reminder the first time this applies to a Set.
- Discogs records: data provided by Discogs, through its API. Crate Dig is not affiliated with Discogs, YouTube, archive.org, Europeana, Wikimedia or Freesound.
- Netlabels releases carry Creative Commons licences, shown under the title; many are NC (no commercial use) or ND (no derivatives), so check before you sample one.
- Old-time radio shows on archive.org carry no clear licence; many are still under copyright. Check before you release music that uses one.
- Wikimedia Commons files are public domain or CC0 (the licence is shown under the artist), though a recording's performance or composition may have rights of its own where you live.
- Europeana and Freesound items carry licences, shown under the artist. CC BY and CC BY-SA need credit to the author when you release something that uses them. Some Freesound sounds are CC BY-NC (no commercial use); pick **Public domain & CC0 only** in the Licence filter to avoid them. Check each item's licence on its page before releasing.
- Search results come from archive.org, Europeana, Discogs, Freesound and Wikimedia Commons.
- Clips are named "Artist - Title (Year, Label)", and so is a new audio track made for one. A Simpler keeps its name.
- Recordings under 30 seconds, and sounds marked as loops, come in as clips with warping and looping on; Live's warping finds their tempo. Longer recordings come in unwarped and not looping. Telling the length needs `ffmpeg`; without it, only sounds marked as loops are warped. Simpler and Drum Rack pads load samples as before.
- Live adds a new audio track after the selected track, which is normally the one you right-clicked.
- Placing a record takes two or three steps of Undo (new track, clip, name). Extensions can't yet group these into one.
- Records come in whole, often three minutes or more. Live analyses each new sample, so a Simpler can take a few seconds to settle after loading one.
- With `ffmpeg` installed (`brew install ffmpeg` on macOS, `winget install Gyan.FFmpeg` on Windows), records under 10 minutes are saved as WAV files. Live loads a WAV about twice as fast as an MP3 or M4A, because it doesn't have to decode it first (measured: 4 s instead of 8 s for a 5-minute record). WAV files are larger, about 10 MB per minute, and Live copies them into your project's Samples folder, so recordings of 10 minutes or more (some old-time radio shows and Europeana programmes run half an hour) stay MP3 or M4A to keep projects smaller. Without `ffmpeg`, or with **Save as WAV** turned off in Settings, records come in as MP3 or M4A.

## Develop

You need the Ableton Extensions SDK tarballs (`ableton-extensions-sdk-*.tgz` and `ableton-extensions-cli-*.tgz`) from Ableton's beta program, copied into `vendor/`. They are not included here. Then:

    npm install
    npm test          # unit tests (Vitest)
    npm start         # build and run in Live (Settings > Extensions > Developer Mode on)
    npm run package   # build the .ablx

`EXTENSION_HOST_PATH` in `.env` must point to Live's `ExtensionHostNodeModule.node`, for example `/Applications/Ableton Live 13 Beta.app/Contents/Helpers/ExtensionHost/ExtensionHostNodeModule.node`.

`CRATE_DIG_DEBUG=1 npm start` logs each step (tokens and keys are never logged).

`npx tsx scripts/preview-page.ts` serves the dialog page in a browser outside Live; `--check-only` runs a headless check in Chrome and exits (`--screenshots <prefix>` sets where its screenshots go). It reads keys from `CRATE_DIG_TOKEN`, `CRATE_DIG_EUROPEANA_KEY` and `CRATE_DIG_FREESOUND_KEY` if set (Europeana's public demo key `api2demo` works for testing). `CRATE_DIG_CHECK=crate` runs only its checks of My Crate, the History strip and the digging toast. Installed extensions log to `~/Library/Preferences/Ableton/Live <version>/ExtensionHost.txt` on macOS (on Windows, probably `%APPDATA%\Ableton\Live <version>\Preferences\ExtensionHost.txt`; not checked).

Code layout:

| File | Does |
|---|---|
| `src/extension.ts` | Menu items and the dig flow |
| `src/page/` | The dialog page, bundled into one HTML string by `build.ts` |
| `src/sources/` | archive.org, Europeana, Discogs, Freesound and Wikimedia Commons queries, responses and filter lists |
| `src/sources/combined.ts` | The Records and Sounds crates: their sources, shared filter lists, and how the filters map onto each source |
| `src/shuffle.ts` | One dig from one source, and one from a crate (`digCombined`) |
| `src/protocol.ts` | Parsing the dialog's result |
| `src/state.ts` | Saving settings, History, Saved and Used |
| `src/server.ts` | The local server the dialog page is loaded from (YouTube's player needs a real web address) |
| `src/ytdlp.ts` | Finding and running `yt-dlp` and `ffmpeg` on macOS and Windows |
| `src/download.ts` | Downloading a record to the temp folder, and tagging it |
| `src/metadata.ts` | The tags that say where a file came from |
| `src/place.ts` | Importing into the project and placing the clip or sample |
| `src/project.ts` | Working out the open Set's project folder, for This project in Used |
| `src/dialog.ts` | The message dialog for errors |

## License

MIT. See [LICENSE](LICENSE).
