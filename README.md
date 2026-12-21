# Crate Dig

An Ableton Live extension for digging up records and sounds to sample.

Right-click in Live, press **Dig!**, and Crate Dig pulls a random record from online archives. Listen, dig again, and when you hear something you like, bring it into your Set as a clip, into a Simpler or onto a Drum Rack pad.

There are two crates:

- **Records:** old 78s, Creative Commons netlabel releases, European archive recordings, public domain music from Wikimedia Commons, and (with Discogs) records of every era played from YouTube.
- **Sounds:** field recordings, sound effects, loops and one-shots from Freesound, archive.org and Europeana.

Filter by decade, genre, country or your own search words, and Crate Dig digs across all the sources at once.

<img width="2544" height="1742" alt="Crate Dig" src="https://github.com/user-attachments/assets/a680a650-0e72-49a4-aa69-67b5ad08f3f9" />

## Getting started

### 1. Check you can run it

You need Ableton Live Suite with Extensions support: Live 12.4.5 Suite beta or later, or the Live 13 beta, on macOS or Windows.

### 2. Install

1. Download `Crate-Dig-<version>.ablx` from [Releases](../../releases).
2. In Live, open **Settings > Extensions** and drag the file into the window.

To update later, remove the old version in **Settings > Extensions** first, then install the new one.

### 3. Dig

1. Right-click an empty clip slot in Session View and choose **Crate Dig…**.
2. Click **Dig!**. A record starts playing.
3. Click **Dig!** again until you hear something you like, then click **Use This**.

That works straight away. For more sources, see [Optional setup](#optional-setup).

## Where records go

| Right-click on | Item | The record goes |
|---|---|---|
| An empty clip slot | Crate Dig… | Into that slot. On a MIDI track with a Simpler, into the Simpler. On any other MIDI track, onto a new audio track next to it. |
| An audio track header | Crate Dig onto This Track… | Into the track's first empty clip slot |
| A MIDI track header | Crate Dig into Simpler… | Into the track's Simpler (one is added if there isn't one) |
| A time selection in the Arrangement | Crate Dig at This Time… | A clip at the start of the selection. If it would overlap a clip, it goes on a new track instead, so nothing is overwritten. |
| A Simpler | Crate Dig into This Simpler… | Into that Simpler |
| A Drum Rack | Crate Dig onto a New Pad… | Onto the next free pad, in a new Simpler |

Sounds tagged as loops come in warped and looping, so they play in time. Everything else, one-shots included, comes in as it is.

## Using the dialog

- **Records / Sounds** at the top picks the crate. Set the filters and click **Dig!**.
- While a dig runs, **Dig!** reads **Stop**. Click it, or press Space or Escape, to stop the dig.
- **Play**, **restart**, the player bar and the volume slider let you listen. **Back** goes to the previous record, and the **History** strip lists what you've heard.
- **Use This** brings the record into Live. **Cancel** in the progress window stops the download.
- The **bookmark** in the corner of a record saves it for later. Click it again to remove it; **Undo** puts it back.
- **My Crate** (next to the gear) has two lists:
  - **Saved:** records you bookmarked, each with an optional note such as "breaks at 1:15".
  - **Used:** every record you brought into Live, with where it went and when. Turn on **This project** to see only what you used in the open project; **Clear this project** then clears only those.
- Click a record's link to copy it. The dialog can't open your browser, so paste the link there.

**Keys:** Space digs, P plays or pauses, R restarts, S saves, M opens My Crate, Enter uses the record, Escape closes.

## Optional setup

Archive.org and Wikimedia Commons work without any setup. These add more:

| To add | You need |
|---|---|
| **Freesound** (Sounds) | A free Freesound account. In Crate Dig's **Settings**, click **Log in with Freesound** and follow the steps. Logged in, you get the original files instead of MP3 previews. |
| **Europeana** (Records and Sounds) | A free API key from [pro.europeana.eu/pages/get-api](https://pro.europeana.eu/pages/get-api). Paste it into **Settings**. |
| **Discogs** (Records, every era) | A free Discogs token from [discogs.com/settings/developers](https://www.discogs.com/settings/developers), pasted into **Settings**, and **yt-dlp** installed (see below). |
| **WAV files and source tags** | **ffmpeg** installed (see below). Records then come in as WAV, which Live loads about twice as fast, with their source and licence written into the file. |

**Installing yt-dlp and ffmpeg**

- **macOS:** install [Homebrew](https://brew.sh/), then in Terminal run `brew install yt-dlp ffmpeg deno`.
- **Windows:** in a terminal, run `winget install yt-dlp.yt-dlp Gyan.FFmpeg DenoLand.Deno`, then restart Live.

Then reopen Crate Dig. **Settings** shows whether it found them.

You can switch any source off in **Settings > Providers**.

## Good to know

- **Rights:** make sure you have the rights to a recording before you release music that uses it. Each record shows its licence where the source gives one. Discogs records are other people's YouTube uploads, and most need clearing. The Great 78 Project's records are for "research, teaching, and private study". Netlabel releases are often marked NC (no commercial use) or ND (no derivatives).
- **Where did this sample come from?** Check **Used** in My Crate. With ffmpeg installed, the source is also written into the file's tags.
- **Nothing matches?** The open archives have few recordings from after the 1950s, because of copyright. Try different filters, or enable additional sources in **Settings**.
- Discogs data is provided by Discogs. Crate Dig is not affiliated with Discogs, YouTube, archive.org, Europeana, Wikimedia or Freesound.

## Contributing

See [DEVELOPMENT.md](DEVELOPMENT.md) for building, testing, how the sources and filters work, and the code layout.

## License

MIT. See [LICENSE](LICENSE).

## AI Disclaimer

Crate Dig was made with assistance from Claude Code. It is built with love and tested by a real human. 
