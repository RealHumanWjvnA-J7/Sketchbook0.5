# Sketchbook 0.5

Third-person sandbox on three.js + cannon.js. This fork adds menus, accounts, lobbies, chat, voice, races, and a flat monochrome UI.

Repo: `https://github.com/RealHumanNameJvn-A-J7/Sketchbook0.5.git`

## Run

```bash
npm install
npm run dev
```

Build:

```bash
npm run build
```

Production files land in `build/`. `tools/run-webpack.js` handles webpack 4 + Node 17+ OpenSSL.

`index.html` loads `build/assets/world.glb`.

## Play online from the web

Static build. No download.

- Live site: https://realhumanwjvna-j7.github.io/Sketchbook0.5/
- GitHub Pages workflow: `.github/workflows/pages.yml`
- Firebase Hosting config: `firebase.json`
- Setup: `docs/HOSTING.md`

Firebase web config is bundled in `src/ts/net/firebaseConfig.ts`. Players do not need to paste anything. Deploy the rules and authorize the hosting domain.

## Main menu

Starts when the world finishes loading.

- **Play**
  - Play Singleplayer
  - Play Multiplayer → 10 lobbies (`Lobby1`–`Lobby10`) with live player counts
- **Settings** — current game settings, chat, voice, UI transparency
- **Account Settings** — User Name, Password, Sign in / Log in / Log out
- **Admin** — only when `/admins/<uid>/admin` is `true` in Realtime Database

`H` hides menus + controls. `Shift + H` opens the main menu again. Frames/HUD stay visible.

## Collision

Player ↔ vehicle collision is on by default. Turn it off in **Settings → Player / Vehicle Collisions** (also in the main Settings menu). World/ramp collision stays on either way.

Cars use a 14-vertex convex hull plus rounded corner spheres instead of the flat chassis boxes. Helicopters and airplanes keep their original collision shapes.

## Firebase

Project: `multiplayer-626a6`

Fill `src/ts/net/firebaseConfig.ts` with the web config from Firebase console. The console URL does not expose API keys, so I cannot fill them from here.

Rules are in:

- `firestore.rules`
- `database.rules.json`
- `firebase.json`

Full setup is in `docs/FIREBASE_RULES.md`.

Short version:

- Email/Password auth on.
- Signed-in users read profiles + presence.
- Users write only their own data.
- Lobby membership is per uid.
- Chat writes must carry your uid.
- Voice signaling is per uid.
- Kick/ban and admin flag are admins only.
- Add your uid to Realtime Database: `admins/<uid>/admin = true`. That is the admin gate. The name `RealHumanName` alone does not unlock it.

Username sign-in maps to `<lowercase-name>@sketchbook.local`. Type a full email if you want real email login.

## Multiplayer limits

- Scenarios restricted to:
  - Loop Ramp
  - Mega Ramp
  - Free Roam (Default)
  - Free Roam (Aviation)
- 3 spawned vehicles per player. `B` or **Spawn → Spawn car** still works, then stops at 3.
- Lobbies are backed by Firebase Realtime Database presence.
- Text chat: Global + Proximity.
- Voice: WebRTC mesh with Firebase signaling. Proximity/Full mode in Settings. Microphone permission required.

## UI

Black / white / greyscale only. No shadows, bevels, gradients, or rounded corners.

**UI Transparency**: 0% default (opaque), up to 75%.

Race HUD starts at 50% transparent and drops to 25% opacity at the 75% setting.

Frame counter replaced vendored `Stats`: FPS, frame time, optional memory, greyscale graph.

## Controls

| Key | Action |
| --- | --- |
| `W A S D` | Move / steer |
| `Shift` | Sprint |
| `Space` | Jump / handbrake |
| `F` / `G` | Enter vehicle |
| `F` | Exit vehicle |
| `V` | Car camera |
| `T` | Reset flipped car upright |
| `B` | Car spawner |
| `Shift + C` | Free camera |
| `Shift + R` | Restart scenario / race |
| `H` | Hide menus + controls |
| `Shift + H` | Main menu |

No scroll-to-change-time. Time Scale is in Settings.

## Shadows

The shadow optimization/stabilization experiments were reverted. Shadow rendering is back to normal per-frame rendering.

Still available under **Settings → Shadows**:

- master toggle
- map size
- bias
- normal bias
- radius
- distance
- light intensity

`Shadow_Distance` still refreshes CSM uniforms/frustums correctly.

## Races

Race scenarios have checkpoint markers, laps, positions, standings, current/best lap times, and saved best laps.

## Credits

Original Sketchbook by [swift502](https://github.com/swift502). Contributors: aleqsunder, barhatsor, danshuri.
