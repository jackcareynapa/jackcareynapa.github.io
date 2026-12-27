# Listening Station

Jack Carey's personal site: a late-1970s silver cassette deck on a walnut desk at dusk. It is a static site with no server and no framework.

The scene is a real-time 3D room (three.js, vendored in `assets/vendor/three`), composed and lit to match the owner's dusk reference. It includes a desk lamp, rain on the window, a mug and five cassettes in their cases. Units are centimetres, and the deck is built at real scale (a cassette is 10.2 × 6.4 cm).

## How it works

1. **Pick a cassette.** Its case slides out of the stack onto the desk and opens. The tape rises out of it and drops into the deck, and the door shuts. On phones and other tall screens the camera stands closer and the deck is turned the other way; the cases lie on the desk in front of it, open where they lie, and close again once their tape is out.
2. **Press Play.** The Play key breathes amber while a tape waits; on touch screens a big Play button also appears.
   - The key latches and the pinch roller engages.
   - The motor comes up to speed, the reels turn and the counter rolls.
   - The tape's music starts, rising from a slow speed.
   - The amber **display** powers on over the room with that tape's content. On a phone, upright or held sideways, it covers the whole screen and can be shrunk to a slim bar.
3. **On the display:**
   - TRK tabs, ◀◀ ▶▶, the arrow keys or a swipe change track. The deck winds, the music warbles and the display searches, then the new track types on.
   - ✕, Escape or Stop stops the tape: the pitch sinks, the reels coast and the display powers down. The tape stays in the deck; Play resumes.
   - Pause holds everything. Eject stops, returns the tape to its case, closes the case and puts it away.

The other keys and knobs are there for the feel of it:
- REC, the BIAS/EQ/NR/LIMITER knobs and the counter reset click, move and sound, but change nothing.
- The record-level knobs set the volume.
- The phones jack turns sound on and off; so does the **Sound** plate at the top left.
- The lamp switches.
- A picture on the display is amber like everything there. Click it and it grows, in its own colours; click again or press Escape and it shrinks. On a phone held sideways it fills the screen.

Other details:
- **Look:** the key legends are printed on the key faces. The engraving is printed into the faceplate's own textures, so the metal lights it.
- **Metal:** brushed and polished parts reflect the room (the window, the lamp's glow, the lit desk), so they change with the lamp, with each tape's light and with the lightning. The room is simple enough to be worked out inside the metal's own shader (`ROOM_GLSL` in `deck3d.js`); there is no environment map to prepare.
- **Cassettes:** the five are classic shells, each with a printed label and its title written by hand:
  - About: smoked translucent, Type I.
  - Projects: black chrome, Type II.
  - Experience: metal, Type IV.
  - Coursework: bottle green, Type III, with a ruled-paper label. Its insert is a composition book.
  - Contact: white ferric with rainbow stripes.
  - Each case carries a matching printed insert; inside the lid it lists the tracks.
- **Hover:** whatever you can use glows warm under the pointer or keyboard focus.
- **Light per tape:** About is golden lamplight, Projects is blue hour, Experience is clear daylight, Coursework is a rainy afternoon and Contact is rose dusk.
- **Lens:** nothing on the desk is blurred. There is bloom, a colour grade, a trace of lateral colour in the far corners, a vignette and grain. Only the rain-covered window is soft, refracting the dusk view (`assets/scene/backdrop.webp`) through live drops. Lightning, now and then, lights the clouds from inside.
- **Lo-fi preview:** add `?look=lofi` to any URL for a low-resolution, outlined, dithered look. It is a preview, not the default.

**Status: live** at https://jackcareynapa.github.io since 2026-11-24, refreshed 2026-12-26; every section was approved by the owner for launch.

## Sound

Nothing plays until the visitor's first click or key press. Sound is on by default and is remembered as `jc-station:sound3`.

- **Music** (`assets/music.js`): each tape has its own short lo-fi piece, composed in code.
  - About: warm Rhodes at 76 bpm.
  - Projects: cooler plucks at 82 bpm.
  - Experience: brighter and brushed at 88 bpm.
  - Coursework: plucks with a whistle on top, at 84 bpm.
  - Contact: slow, with rimshots, at 70 bpm.
  - How it's made: a piece is rendered once with an `OfflineAudioContext` when its tape goes into the deck: 16 bars, a seamless loop, with tape saturation, wow and flutter and hiss. Playback is a looping buffer, so spin-up, fast-wind warble and tape-stop are its playback rate.
  - The meters on the deck and the display's level bars read the real signal.
- **Foley** (`assets/audio/foley.m4a` + `foley.json`, about 250 KB): a sprite of real recordings, all CC0 (credits in `assets/audio/CREDITS.md`).
  - Covers: keys, the play latch, the stop, the door, the case, the lift, the insert, knob ticks, the switch, the motor bed and the fast-wind whir.
  - A calibration click at 0.1 s keeps cues aligned whatever the decoder does.
  - Each hit varies a little in pitch and level.
  - Anything missing falls back to a synthesized stand-in in `app.js`.
- **Rain and the room's own music:** a quiet rain bed with a few drips, plus a slow ambient piece that plays with it whenever no tape is running (`ambient` in `music.js`). The piece is a 62 s loop: pads drifting through F maj9, A m11, D m9 and B♭ maj7♯11, a low drone and a few felt-piano notes, about 12 dB under the tapes. It fades out as a tape engages and returns a moment after Stop. The meters never move for it, and the rain steps back while a tape plays.
- **Rebuilding the foley sprite:** `tools/make_foley.py`; the steps are in `assets/audio/CREDITS.md`.

## Build

```bash
python3 tools/build.py
```

The build reads `content/*.json` and writes:

| Output | Purpose |
|---|---|
| `assets/content.js` | All content for the app (generated; do not edit) |
| `index.html` | The room: five tapes in their cases, the deck empty |
| `<tape>/<chapter>/index.html` | One page per chapter. Each has its own title, description, canonical URL, social tags and a `<noscript>` copy of the chapter |
| `<tape>/index.html` | That tape playing, track 1 |
| `text/index.html` | The whole site as one plain, accessible document (also the résumé's "conventional view") |
| `404.html` | Unknown paths fall back to the station |

Every page names its scripts and its stylesheet with a stamp (`app.js?v=…`) that changes with the file. Browsers keep files for ten minutes, and without it a new page could run on an old script. So run the build after changing anything in `assets/` too, not only after changing content.

The build validates the content as it runs: unique slugs, known block types, links that must be https or mailto, a description for every page, and for every picture a file and a text that says what is in it.

## Edit content

Each tape is one JSON file: `about.json`, `projects.json`, `resume.json`, `coursework.json`, `contact.json`. A tape holds chapters (its tracks), each chapter holds pages, and each page holds blocks. The `_description` of a tape or chapter is what search engines and shared links show for its page: 50 to 160 characters, and no two alike. All of a chapter's pages show together on the display, one after another. Block types:

`kicker` `h` `p` `note` `credit` `placeholder` `list` `steps` `lies` `meta` `diagram` `plate` `actions` `entries` `courses` `log` `email` `links`

- **A picture** is `{ "t": "plate", "src": "assets/shots/….webp", "alt": "…" }`. The build reads its size from the file. Add `"pixels": true` to keep pixel art crisp, and `"light": true` if the picture is mostly white: it is then shown light on dark, the way a terminal would show it.
- **A course** in a `courses` list needs a `code`, `name`, `where`, `text` and `url`.

Links and the email address live in `site.json`. A chapter's `short` name is used on the TRK tabs and inside the case lid.

## URLs

| URL | State |
|---|---|
| `/` | No tape in the deck |
| `/?tape=projects` | That tape in the deck, stopped |
| `/projects/wikinaut/` | That tape playing at that track, the display open |

A deep link opens the display at once. The music waits for the visitor's first click or key press, as browsers require. Changes of tape, track and transport push history entries, so Back and Forward retrace them.

## Files

| File | Role |
|---|---|
| `assets/deck3d.js` | The 3D room: modelling, materials, lighting, rain and lens shaders, picking, the case/cassette flights and the spring animations. It exposes `window.STATION_VIEW` |
| `assets/app.js` | State (`S`), the interruptible mechanism (`M`), routing, the transport (cue, stop, pause, track search), the display, the foley engine, and a hidden keyboard layer that mirrors the working controls (focus outlines the real 3D part) |
| `assets/music.js` | The tapes' music |
| `assets/audio/` | The foley sprite, its offsets and its credits |
| `assets/shots/` | Pictures of the projects, taken from their public versions. The credits track names Mapbox, OpenStreetMap and Wikipedia, whose material is in them |
| `assets/station.css` | The stage, the keyboard layer, and the display |
| `assets/vendor/three/` | three.js 0.170.0 (MIT) and the addons it uses: bloom, output and shader passes, rounded boxes, and the desk mirror (`Reflector`) |
| `assets/scene/backdrop.webp` | The view through the window, made from the reference by `tools/make_backdrop.py` |
| `tools/shell.html` | Page template used by the build |
| `tools/make_foley.py` | Builds the foley sprite from the source recordings |

**Performance:**
- **Getting ready:** a still picture of the room covers it while the GPU is handed its work one piece at a time: each program, each painted surface, then each kind of material drawn once on its own. The page keeps answering between pieces. That last step is for Safari, which only finishes building a material the first time it is drawn.
- **Resolution:** a pixel budget (about 2.3 MP on a desktop) with 4× smoothing, worked out again when the window changes size. A phone times a few frames before the room is revealed and starts as sharp as it can hold.
- **The governor** compares the median frame time with the screen's own refresh rate, and counts only frames in which something moves.
  - It needs two slow seconds in a row before it lowers the resolution, and raises it at most twice.
  - Before lowering it, it times one frame on its own. If that is quick, pixels aren't the problem (a phone in Low Power Mode is simply held to 30 frames a second) and the picture stays sharp. If fewer pixels didn't make it faster after all, it puts them back.
  - It only resizes while nothing is moving, because a resize reallocates every render target.
- **Turning a phone** changes the layout of the desk. Whatever is moving arrives at once first, because it was on its way to a place in the old layout.
- **At rest**, and behind the display, the room is drawn about 30 times a second, enough for the rain. It isn't drawn at all off-screen, in a hidden tab or behind a full-screen display.
- **Animation timing:** the springs that drive the keys and knobs run in fixed 1/240 s steps, so they stay steady through a slow frame. Tweens advance by real time, so a hitch never stretches an animation.
- **Shadows and reflection:** both refresh every frame while something moves. At rest, shadows stop and the desk reflection refreshes every other frame.
- **Standing still:** with the system's Reduce Motion setting on, or on a device too weak for the full room, the rain, the dust and the film grain stand still too, there is no lightning, and a new picture is only drawn when something has changed. So anything that eases must end exactly where it should and set `lively` until then; otherwise its last bit only shows up with the next picture, a second later.
- **Music:** each piece is built a bar at a time as it renders, so it never blocks the page. Rendering starts when a case is picked, and the other tapes render in idle time after the first one plays. Playback costs nothing, because it is a buffer.

**Without 3D** (no WebGL 2, or a start that fails), the page shows a still of the room with the five tapes as plain buttons. Picking one plays it straight onto the display. If the graphics connection drops later, the still covers the room until it returns; after ten seconds without it, the plain buttons take over.

**The stills** are `assets/still-wide.jpg` (4:3), `assets/still-tall.jpg` (for phones) and `assets/og.jpg` (for shared links). They are screenshots of the finished room, so take new ones whenever its look changes.

## Deploy

GitHub Pages serves the repository root of `main` (`.nojekyll` turns off Jekyll). To publish a change: edit, run `python3 tools/build.py`, commit the generated files with the sources, and push `main`. The build checks that `Jack_Carey_Resume.pdf` is at the root; replace that file to update the résumé.

Any static host works the same way. The `base` field in `site.json` sets the URL prefix (`/` by default). Editorial notes in the content files (keys starting with `_`, such as `_review`) are dropped from the published bundle.
