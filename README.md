# தமிழ் அறிவுத் திருவிழா — Class 2 multiplayer exam practice

A complete, single-project classroom quiz game. The teacher opens the host page on a TV/projector; children join on phones, individually or as teams. It uses Node.js, Express, Socket.IO and plain HTML/CSS/JavaScript. No build step or external database is needed. Room and score data stay in server memory and reset when the server restarts.

## Requirements and start

- Node.js 18 or newer
- npm

From this project folder:

```sh
npm install
npm start
```

Open <http://localhost:3000>. You can use `node server.js` as well. The server uses `process.env.PORT` when provided, otherwise port 3000.

## How to play

1. On the classroom computer, choose **Host a game**.
2. Upload `sample-tamil-exam.xml`, select individual or team play, and turn the timer on or off. Teacher-paced mode turns the timer off.
3. Create a game. Show the room code or QR code on the TV.
4. Children scan the QR code or open `/play.html`, enter the room code and their name, then wait.
5. Press **Start**. Use **Reveal**, **Pause/Resume**, **Skip**, and **Next** as needed. Questions reveal automatically when the timer ends or all connected players have answered.
6. Scores are flat marks per correct response (no speed bonus). Match questions give one mark per correct pair. The final screen lists overall and section-wise scores.

In team mode, each team uses one phone and joins with its team name. Rejoining a room with the same name restores that player's/team's score and current answer lock. All session data is in memory; keep the server process running throughout the game.

## Images and audio

Optional media paths in XML are relative to the project’s static files. For example, `<image>images/sky.png</image>` is served from `public/images/sky.png`. The host also has an optional ZIP uploader for images and audio; archive paths are extracted under `media/` and served at `/media/`. For a ZIP entry `pictures/sky.png`, use `<image>media/pictures/sky.png</image>`. Audio uses the same path rules and can be replayed by the host. Supported archive file types are common image formats (PNG, JPEG, GIF, WebP, SVG) and audio formats (MP3, WAV, OGG, M4A, AAC).

## Writing an XML exam

Use UTF-8 XML with one `<exam>` root. There are four expected section types: `meaning`, `match`, `fill`, and `answer`. The displayed section name is the Tamil `name` attribute. Every question needs `<text>`. Points and time default to 1 and 30 seconds; specify them with `points` and `time` attributes. Multiple-choice options use IDs A–D and scored multiple-choice questions need 2–4 options plus an `<answer>` whose value matches an option ID. A match question needs at least two `<pair left="…" right="…"/>` elements. The optional `<wordbox>`, `<passage>`, `<image>`, `<audio>`, and `<modelAnswer>` elements provide supporting content. Use `scored="false"` for oral/notebook questions; the host reveals those manually and they award no points.

Example structure:

```xml
<?xml version="1.0" encoding="UTF-8"?>
<exam title="இரண்டாம் வகுப்பு தமிழ் - பருவம் 1">
  <section name="பொருள் தருக" type="meaning">
    <question points="1" time="30">
      <text>வானம் என்பதன் பொருள் என்ன?</text>
      <option id="A">ஆகாயம்</option>
      <option id="B">பூமி</option>
      <answer>A</answer>
    </question>
  </section>
  <section name="பொருத்துக" type="match">
    <question points="4" time="60">
      <text>பொருத்துக</text>
      <pair left="பசு" right="பால்"/>
      <pair left="கோழி" right="முட்டை"/>
    </question>
  </section>
</exam>
```

The host upload checks XML syntax and reports missing question text, unsupported section types, invalid/missing multiple-choice answers, and match questions with too few pairs before creating a room. XML uploads are limited to 5 MB; media ZIP uploads to 25 MB.

## Play over the internet

The host and phones need to reach the same server. For a temporary public URL, run the app and then expose port 3000 with either:

- **ngrok:** install ngrok, authenticate it once using its official instructions, then run `ngrok http 3000`. Share the HTTPS forwarding URL.
- **Cloudflare Tunnel:** install `cloudflared`, then run `cloudflared tunnel --url http://localhost:3000`. Share the generated HTTPS URL.

Open the public host URL on the classroom computer; its QR code uses that same origin. Use a trusted network and share the session URL only with participants.

## Deploy on Render

Create a new **Web Service** connected to this repository, then set:

- **Build Command:** `npm install`
- **Start Command:** `node server.js`

Render provides `PORT`; the server listens on it and binds to `0.0.0.0`. Open the deployed service URL and use the QR code shown on the host screen. Uploaded media and in-memory rooms are ephemeral on many hosted instances; re-upload media after a restart, and do not expect active rooms/scores to persist across restarts. Use one running instance because rooms are intentionally held in process memory.

## Project files

- `server.js` — Express endpoints, XML validation, QR generation, rooms, Socket.IO events and scoring.
- `sample-tamil-exam.xml` — Tamil sample with four sections, 5 meaning questions, 2 four-pair match sets, 5 fill questions and a passage with 3 questions (one unscored).
- `public/index.html` — host/join landing page.
- `public/host.html`, `public/host.js` — TV display and teacher controls.
- `public/play.html`, `public/play.js` — phone join and answer screens.
- `public/app.css` — shared responsive styles.
