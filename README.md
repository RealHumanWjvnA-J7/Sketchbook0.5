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

`index.html` loads `build/assets/world.glb`. Original scene geometry, physics, scenario spawns, checkpoints, navigation, scale, object size, scenario list, out-of-bounds limits, and render-distance limits are restored / unchanged.

## Play online from the web

Static build. No download.

- Live site: https://realhumanname.web.app/projects/Sketchbook0.5/
- Hub: https://realhumanname.web.app/
- GitHub Pages mirror: https://realhumanwjvna-j7.github.io/Sketchbook0.5/
- GitHub Pages workflow: `.github/workflows/pages.yml`
- Firebase Hosting config: `firebase.json`
- Setup: `docs/HOSTING.md`

Firebase web config is bundled. Players only type a User Name. No passwords, no auth setup, no authorized domains. Deploy the Realtime Database rules.

## Main menu

Opens when the world finishes loading, as a column on the left with the world visible beside it (redrawn a few times a second while the menu is open).

- **Play** (solo; becomes **Resume** once you're playing)
- **Play online**: 10 lobbies (`Lobby1` to `Lobby10`, shown as "Lobby 1"...) with live player counts. Online, this is replaced by **Players** and **Leave Lobby N**.
- **Maps**: every map grouped as Explore / Stunts / Races with a one-line note (`src/ts/ui/MapInfo.ts`). Races are greyed out while online.
- **Settings**: tabs for Graphics, Controls, Online and Advanced. Every row shows its value; switches say On/Off.
- **Your name**: the name other players see.
- **Admin**: appears for User Name `RealHumanName` (client-side only in guest mode)

`Esc` opens the menu in game, goes back one screen, and closes it from the main screen (with pointer lock on, the first `Esc` only releases the mouse). `Shift + H` also opens it. `H` hides the side panels, notifications and key hints; HUD and chat stay.

## Scenarios

Singleplayer scenarios from `world.glb`:

- Oval race
- Tunnel race
- Figure 8 race
- Loop Ramp
- Mega Ramp
- Free Roam (default)
- Free Roam (aviation)
- **Harbor island** — island free roam with ring road, jumps, half-pipe, lookout, lighthouse, pier, and bridge
- **Island race** — race around the Harbor island ring road

## Physics accuracy

Frame deltas are finite + clamped; Cannon accumulators, vectors, quaternions, rendered poses, and wheel poses are checked before reuse. Quaternions are normalized; trigonometric inputs are clamped; zero-length directions fall back safely. Angle helpers normalize inputs instead of returning `NaN`. Non-finite body state is recovered without creating fake collisions. Steering uses horizontal drift, absolute speed, safe denominators, and corrected speed clamps. Braking applies to all wheels. Bodies submerged below sea level recover promptly (including null-spawn-point vehicles) instead of sinking until far below the map. Box + trimesh scene collision use transformed world geometry, scene scaling, and (for Cannon trimeshes) 32-bit indices. Spring simulators reject invalid time steps + catch-up explosions and sanitize invalid numeric inputs.

## Collision

Player ↔ vehicle collision is on by default. Turn it off in **Settings → Advanced → Characters bump into vehicles**. World/ramp collision stays on either way.

Cars use a 14-vertex convex hull plus rounded corner spheres instead of the flat chassis boxes. Trucks use the supplied per-bed, per-cab, per-wall, per-front, per-tailgate boxes plus rounded sphere collision. Vans, coupes, hatchbacks, and off-road vehicles use the collision supplied in their GLB. Helicopters and airplanes keep their original collision shapes.

The coupe is the fastest car-based vehicle: 40% more engine force and 30% higher top speed than a normal car.

## Firebase

Project: `multiplayer-626a6`

Guest mode. No passwords. No Firebase Auth. No Firestore.

Rules:

- `database.rules.json` — paste in Realtime Database → Rules
- `firestore.rules` — locked to deny all; unused
- `firebase.json`
- Full setup: `docs/FIREBASE_RULES.md`

Rules allow:

- presence, lobby seats, player + vehicle positions per uid
- chat with uid + username
- voice signaling per uid
- 3 vehicle spawns per uid
- moderation/bans only with `by: "RealHumanName"`

Admin in guest mode is name-gated in the client only. It is not secure.

## Multiplayer limits

Remote sync is client-side + render-local. Collision proxies and poses are synchronized, but physics is not server-authoritative. See `docs/SERVER_AUTHORITATIVE_MULTIPLAYER.md`.

- Scenarios restricted to:
  - Loop Ramp
  - Mega Ramp
  - Free Roam (Default)
  - Free Roam (Aviation)
  - Harbor Island
  - Wildwood
- 3 spawned vehicles per player. `B` or **Sandbox → Spawn a vehicle** (car, truck, van, coupe, hatchback, off-road) works, then stops at 3.
- Lobbies are backed by Firebase Realtime Database presence.
- Remote players use the real `boxman.glb` model, synced position/rotation, current animations, in-vehicle state and a name tag; poses are interpolated from 20 Hz snapshots (see *Multiplayer model* below).
- Main menu → **Players**: who is in the lobby, how far away, on foot or driving, and **Go to** (teleport next to them).
- Vehicle pose sync; remote cars, trucks, vans, coupes, hatchbacks, off-road vehicles, planes, helicopters render with real models + synced wheels.
- All car-based vehicles can be claimed/entered. Empty shared cars retain the ownership-transfer flow for a driver; **multiseat** remote claims reserve individual free seats in place. One driver can share a car with any available passengers; claims are per seat rather than per vehicle, no occupied seat is overwritten, no duplicate is created, and seats are released on exit / disconnect. Only the driver receives vehicle controls.
- Remote collision proxies follow synced poses and use **Player / Vehicle Collisions**. Kinematic proxies stay awake with fresh AABBs/interpolated poses and explicit Characters/Vehicles shape filters, so collisions keep working after the remote body moves.
- Text chat (Everyone / Nearby tabs), bottom left, only while in a lobby. `Enter` starts typing, `Enter` sends and returns to the game, `Esc` leaves the box, `T` hides it.
- Voice: WebRTC mesh with Firebase signaling. Proximity/Full mode in Settings. **Push-to-talk** + in-game toggle. Microphone permission required.

## UI

Black / white / greyscale only. No shadows, bevels, gradients, or rounded corners.

- Type: **Overpass** (from US road-sign lettering) for everything, **Alfa Slab One** only for the Sketchbook wordmark. Sentence case, no tracked capitals, no monospace.
- Colours are CSS variables in `src/css/modules/base.css`: `--ink` #000, `--paper` #fff, `--concrete` #a6a6a6 (secondary text), `--kerb` #4d4d4d (lines), `--tarmac` #1f1f1f (hover fill).
- Selection is a white bar (main menu) or a white left edge (lists); keys and controller buttons are drawn as `kbd` keycaps.
- In game: notifications top left, race HUD top centre, **Sandbox** panel top right (folded to its header until opened; remembers its state), key hints for the current vehicle/character bottom right (from `World.updateControls`; **Settings → Graphics → Key hints** turns them off), chat bottom left when online.
- **See-through panels** (Settings → Graphics): 0% default (opaque), up to 75%. The race HUD starts at 25% transparent.
- Frame counter replaced vendored `Stats`: FPS, frame time, optional memory, greyscale graph.

## Player texture

`build/assets/texture.png` replaces the shared `boxman.glb` base-color texture for local, AI, and remote players. The original UVs, materials, skeleton, and animations are preserved; material tint is normalized to white, `flipY` is `false`, and `texture.png` is loaded with sRGB encoding.

## Controllers

**Xbox Series X/S, Xbox One, Xbox 360 and other XInput pads** work out of the box. So do **Xbox-style pads in HID / Android / DirectInput mode**, such as the **GameSir K1 FLUX** and many 8BitDo, GameSir and PowerA pads. Browsers report those with a non-standard button order (LB = 6, RB = 7, triggers = 8/9), the right stick on a different axis, and the D-pad as a single "hat" axis; `GamepadLayout.ts` detects and maps all of this, including the Windows/macOS and Linux axis orders. Connect before or after launching. Hot-plug and disconnect release held actions, and keyboard + mouse keep working alongside the pad.

**Settings → Controls → Controller setup / test** shows every button, stick and trigger live. If anything is wrong, **Set up controller** asks you to press each control in turn. The recorded layout is saved for that controller (in `localStorage`) and wins over the automatic one; **Reset to automatic layout** removes it. Settings also has Controller Enabled, Deadzone, Sensitivity, Camera Sensitivity (6× default) and Invert Y.

### Gameplay

| Controller | On foot | In car | In plane / helicopter |
| --- | --- | --- | --- |
| Left stick | Move | Analog steer | Pitch + roll |
| Right stick | Camera | Camera | Camera |
| **RT** | — | **Throttle** | Throttle / ascend |
| **LT** | — | **Brake / reverse** (like `S`) | Brake / descend |
| **A** | Jump | Jump | — (helicopter: descend) |
| **B** | Enter as **passenger** | **Handbrake** (like `Space`) | Brake / descend |
| **Y** | Jump | Jump | — |
| **X** | Push-to-talk | Push-to-talk | Push-to-talk |
| **RB** | **Enter** (driver seat first) | **Exit** (a tap is enough: the car brakes to a stop, then you get out) | Exit |
| **LB** | Open / close menu | Open / close menu | Open / close menu |
| LS click | Sprint | Switch seat | Wheel brake (plane) |
| RS click | — | First-person toggle | First-person toggle |
| D-pad up | Car spawner | Car spawner | Car spawner |
| D-pad left | Chat | Chat | Chat |
| D-pad right / down | — | — | Yaw right / left |
| View | — | Reset flipped car | Switch seat |
| Menu / Guide | Main menu | Main menu | Main menu |

### Menu

D-pad or left stick moves between buttons; **A** activates; **B** goes back; **Y** opens Settings; **LB**, **Menu** or **Guide** closes; **View** goes to the main menu. Left/right adjust sliders and select boxes.

## Controls

| Key | Action |
| --- | --- |
| `W A S D` | Move / steer |
| `Shift` | Sprint |
| `Space` | Jump / handbrake |
| `F` / `G` | Enter the best free **driver** / **passenger** seat. Seats are scored by the real walking distance around cars and walls (not straight-line distance); the character walks around obstacles to the door and replans if something moves. You can let go of the movement keys once it starts walking, or keep W held. Pressing a direction key fresh (during the walk or while the door opens) cancels. |
| `F` | Exit vehicle (a tap is enough; a rolling car brakes to a stop first; throttle cancels) |
| `V` | Car camera / first-person toggle |
| `R` | Reset flipped vehicle upright |
| `T` | Show / hide chat (online) |
| `Enter` | Type in chat (online) |
| `Esc` | Menu: open, back one screen, close |
| `B` | Car / truck / van / coupe / hatchback / off-road spawner |
| `Shift + C` | Free camera |
| `Shift + R` | Restart scenario / race |
| `H` | Hide side panels and key hints |
| `Shift + H` | Main menu |

No scroll-to-change-time. Sun height and direction, the day/night cycle and game speed are in **Sandbox → Time of day**.

**Object + shadow LOD are per-client and centered on the local player**, not on a shared camera or another client's location. LOD uses transformed geometry bounding spheres + hysteresis, restores original visibility/shadows when disabled or back in range, and continues when game time scale is zero. In a menu scene with no player, camera LOD is a fallback.

## Shadows

Shadow rendering is normal per-frame rendering. Map size goes up to **8192** with an **12288 "extreme"** option; the app clamps to the GPU's maximum texture size if the hardware cannot support it.

Still available under **Settings → Shadows**:

- master toggle
- map size (512 → 12288)
- bias
- normal bias
- radius
- distance
- light intensity

`Light Leak Fix` is **OFF / MEDIUM / HIGH**. It clamps bias-driven contact light bleeding without negative bias or frustum clipping: OFF uses raw sliders, MEDIUM caps normal bias/radius, HIGH removes normal bias and keeps a small positive bias. It is applied on top of the manual bias sliders.

`Shadow_Distance` still refreshes CSM uniforms/frustums correctly. CSM frustum updates are skipped while shadows are disabled.

## Low-end performance

**Settings → Display → Low Power Mode** applies a one-click low-cost profile: FXAA/Bloom off, object + shadow LOD on, shorter render distances, render scale 0.75, 10 physics solver iterations, and 2 physics substeps. Turning it off restores the previous values.

`Render Scale` (0.5–1.0) lowers the internal rendering resolution independently. At 0.75 the framebuffer uses 56% as many pixels. Distance LOD, shadow LOD, and the hidden FPS counter's DOM/canvas work are throttled to reduce CPU cost on weak machines.

## Races

Race scenarios have checkpoint markers, laps, positions, standings, current/best lap times, and saved best laps.

## Developer handoff (read this first if the chat moves)

This fork is a heavily extended Sketchbook 0.5. The game in `index.html` loads `build/assets/world.glb` and `build/sketchbook.min.js`. Everything below is true as of the latest `main` commit; when in doubt, trust the code + this section over older docs.

### Repo map

- `src/ts/world/World.ts` — renderer, main loop, physics stepping (fixed 60 Hz Cannon with sanitized/clamped frame deltas and non-finite body repair), settings (`params`), shadow/light-leak/render-scale/low-power application, scenario launching, out-of-bounds/water recovery (`isOutOfBounds`: more than 2 m under sea level counts as drowning only where the ocean mesh actually covers, within 3 m; the ocean has a hole under the main platform, whose tunnels and sunken figure-8 crossover are below sea level and dry), `H`/`T` key handling.
- `src/ts/core/InputManager.ts` — keyboard/mouse/pointer-lock routing to the current `IInputReceiver`; tracks physically held keys so controller+keyboard OR together safely; `isUiInputBlocked` gates gameplay input while menus/chat/GUI have focus. `src/ts/core/GamepadLayout.ts` — turns any browser `Gamepad` into named Xbox controls: standard mapping, the HID layout (GameSir K1 FLUX etc., hat-switch D-pad, Windows/macOS vs Linux axis order) and per-controller recorded layouts. `src/ts/core/GamepadManager.ts` — edge-triggered context bindings (on foot / car / plane / helicopter / free camera), camera stick, menu navigation, the setup recorder, hot-plug/disconnect release.
- `src/ts/characters/Character.ts` + `character_states/` — on-foot controller, animation states, vehicle entry/exit/seat switching. `Character.findVehicleToEnter` scores seats by planned path length (+ height difference + seat-type penalty; a passenger seat next to a free driver seat counts as "slide over"). `VehicleEntryPlanner.ts` plans the walk: every car's collision hull projected to the ground and grown by the character radius, upright static boxes as extra obstacles, a visibility graph over the hull corners with lazy raycasts against static geometry, a grid A* fallback, and a final approach square to the door. `VehicleEntryInstance.ts` follows it (replans when the car moves, stall detection, keeps walking after the key is released, 20 s timeout) and stops steering once the door animation starts; `OpenVehicleDoor` only backs out for a direction key pressed after the door started opening, not one that was already held.
- `src/ts/vehicles/` — `Vehicle` base (seats/doors/wheels/first-person camera), `Car` (gears, analog `controllerSteering`, jump, reset-flip), `Truck/Van/Coupe/Hatchback/Offroad`, `Airplane`, `Helicopter`. Original steering angle/spring/speed scaling were deliberately retained.
- `src/ts/net/NetworkManager.ts` — all multiplayer (below). `VoiceChat.ts` — WebRTC mesh voice with proximity gain.
- `src/ts/game/LODManager.ts` — per-client object/shadow LOD centered on the **local player** (not camera), geometry bounding-sphere distances, hysteresis, original-state restore.
- `src/ts/game/RaceManager.ts` — checkpoint discovery from scenario AI paths, laps/standings/HUD. `CarSpawner.ts` — `B`/GUI spawner with ground-snapped placement, blocked-placement feedback, per-player cap of 3 in multiplayer.
- `src/ts/ui/MenuManager.ts` — main menu column, maps, lobbies, settings tabs (Graphics/Controls/Online/Advanced, defined in `buildSettings`), controller test, chat panel, admin; Esc/Enter handling. `GamepadManager` relies on its `screen` names, a button labelled exactly "Back", and `.primary` items. `src/ts/ui/MapInfo.ts` — map display names + notes. `src/ts/core/SketchbookGUI.ts` — the Sandbox panel; persists scalar settings to `localStorage` key `sketchbook.gui.settings`, including the Settings-menu values registered with `gui.persist()` in `World.createParamsGUI`.
- `src/ts/characters/PlayerTexture.ts` — applies `build/assets/texture.png` to every `boxman` material (local/AI/remote), `flipY=false`, sRGB, white tint.
- `src/ts/physics/colliders/` — Box/Trimesh colliders. Trimeshes are world-space, chunked (≤48 m / ≤256 tris) and centered per chunk for broadphase cost; `src/lib/cannon/cannon.js` is a locally patched Cannon fork (Uint32 trimesh indices, octree query pruning, collision-matrix reset optimization, quaternion normalization/clamping fixes). Do not replace it with stock cannon.js casually.
- `build/assets/world.glb` — the whole map (original areas + Harbor Island + Container Port + Wildwood). Scenes: races, stunts, default/aviation free roam, `harbor_free`, `harbor_race`, `port_free`, `wild_free`, `wild_race`.
- `tools/prepare-firebase-site.js` — assembles the Firebase Hosting `site/` output (hub page + `site/projects/Sketchbook0.5/`).
- `functions/` — scheduled `dailyReset` (prepared, **not deployed**; needs Blaze). See `docs/HOSTING.md`.

### Build & deploy

```bash
npm run build            # production bundle + generated types in build/
npm run dev              # webpack dev server (dev bundle contains dev client; never publish it)
npm run deploy:firebase  # build + prepare site + deploy Hosting only
npx firebase-tools@11.24.0 deploy --only database   # deploy RTDB rules after editing database.rules.json
npm run deploy:all       # hosting + database + firestore rules + functions (needs Blaze for functions)
```

The website/hub page now lives in its own repo (`realhumanname-website`, sibling checkout) — it deploys to the same Firebase site and assembles `site/projects/…` from this repo, so deploy the live site from there (`npm run deploy:firebase` in that repo). This repo's own `deploy:firebase` no longer contains the hub page.

Live URLs: hub `https://realhumanname.web.app/`, game `https://realhumanname.web.app/projects/Sketchbook0.5/`, GitHub Pages mirror `https://realhumanwjvna-j7.github.io/Sketchbook0.5/`. GitHub Actions build/deploy Pages on push to `main`. Firebase projects: hosting site `realhumanname`, RTDB project `multiplayer-626a6`. After any source change: rebuild, verify no `webpack-dev-server/client` string in `build/sketchbook.min.js`, `git diff --check`, commit the generated `build/` outputs too (they are tracked), push, redeploy Firebase, and verify the live bundle + `world.glb` markers.

### Multiplayer model (Firebase Realtime Database, guest mode)

No Firebase Auth/Firestore. Identity is a guest uid + username in `localStorage` (`sketchbook.guest`); anyone named `RealHumanName` is client-side admin only (not secure). Lobbies `Lobby1`–`Lobby10` under `lobbies/{lobby}/`.

- `players/{uid}` — pose (x/y/z), velocity (`vx/vy/vz`, scaled to wall-clock time when the sender runs below full speed), yaw `rotation`, `animation`, `inVehicle`, `vehicleOwnerUid`, `vehicleKey`, `seatName`, sender clock `t`. `inVehicle` is true for **any occupied seat** (driver or passenger), derived from `occupyingSeat`, not just the driver.
- `vehicles/{ownerUid}/{key}` — pose + quaternion, velocity, `vehicleModel`, compact wheels `w` (`[x, y, z, steer, radius]` per wheel; spin is recomputed by the receiver from speed), `occupiedSeats` + `occupants`, `t`. Keys (`car0`, `car1`, …) are stable per vehicle. A scenario car you drove stays published (and `claimedBy` you) after you get out, so passengers and other players keep seeing it.
- Sending: 20 Hz, and only when something changed beyond a small tolerance; otherwise one heartbeat per second. A player standing still costs 1 write/s.
- Receiving (`src/ts/net/SnapshotBuffer.ts`): snapshot interpolation. Each receiver learns the sender's clock offset (sliding minimum of arrival − `t`), renders remote players and cars one send interval plus a measured jitter margin in the past (typically 100–200 ms), and interpolates with Catmull-Rom/Hermite curves and quaternion slerp. A playback clock drifts toward its target instead of jumping, short gaps are bridged by up to 0.3 s of extrapolation, a pause after "at rest" is held rather than smeared, and jumps over 25 m (respawn, teleport) snap. In a synthetic test against the old 60 Hz snap-and-extrapolate code, frame-to-frame speed stutter dropped from 11.8 → 0.19 (good link) and 17.0 → 0.26 (typical Wi-Fi), with a third of the writes.
- Remote players have name tags (fade out past 60–90 m; **Settings → Online → Name tags**). Main menu → **Players** lists everyone in the lobby with distance, status and a **Go to** button (moves you next to them; on foot only), and **Leave** returns you to single player.
- Local testing: `?rtdbEmulator=127.0.0.1:9000` (only honoured when the page itself is on `localhost`) points the game at a Firebase Realtime Database emulator.
- `vehicleSeats/{ownerUid}/{vehicleKey}/{seatName}` — **server-arbitrated seat registry**: claims/releases are RTDB transactions (exactly one holder wins), with `onDisconnect().remove()`. Passenger claims enter directly after winning; driver claims transfer the vehicle and the claimant acks (`driverReceived`) before the owner removes its copy. Releases happen on exit, scenario launch, lobby leave, and disconnect.
- `vehicleRequests/{uid}` / `vehicleTransfers/{uid}` — legacy/owner-mediated request and transfer queues (driver transfer, owner-initiated seat grants).
- `spawns/{uid}/count` — per-player spawned-vehicle count (max 3), checked in `CarSpawner` against both local and remote counts.
- `chat/{lobby}/messages`, `voice/{lobby}/{uid}` (WebRTC signaling), `presence/{uid}`, `bans/`, `moderation/` (name-gated admin kick/ban).

Scenario restriction in multiplayer: `stunt_2`, `stunt_1`, `default`, `default001`, `harbor_free`, `wild_free` only (see `MULTIPLAYER_SCENARIOS`). Remote collision proxies (players/cars) follow synced poses and respect **Settings → World → Player/Vehicle Collisions** at both body and shape level. Physics is **client-authoritative** — the owner simulates, others mirror kinematic proxies; there is no server physics. See `docs/SERVER_AUTHORITATIVE_MULTIPLAYER.md` for the migration notes.

### Settings & persistence gotchas

- GUI settings persist in `localStorage` (`sketchbook.gui.settings`) and are restored on load — a saved `Player_Vehicle_Collisions=false` makes multiplayer car collisions look broken even though defaults are on. Check there first when collision reports come in.
- `Controller_Camera_Sensitivity` defaults to 6 (controller-only, independent of mouse sensitivity). Low Power Mode snapshots/restores render distance, shadow map size, solver iterations, and substeps; first-run low-power auto-detection applies to Chromebooks/weak GPUs (`?quality=low|high` URL param overrides).
- `Esc` opens / backs out of the menu, `H` hides the side panels only (frames/HUD/chat stay), `Shift+H` reopens the main menu, `T` toggles chat, `R` resets a flipped car, `B` spawner, `F` enter/exit, `G` passenger entry, `X` seat switch, `V` first-person, `Shift+C` free camera, `Shift+R` restart scenario.

### Known limitations (honest list)

- No server-authoritative physics; remote vehicles/players are kinematic proxies driven by interpolated snapshots, so they show where the other player was ~100–200 ms ago. Bumping into a remote car is resolved on your side only.
- Scenario vehicles spawn per-client; when a remote proxy supersedes an uncontrolled local copy at the same spot, the local copy is removed (dedupe), so a car can vanish locally when its owner leaves.
- Scheduled `dailyReset` Cloud Function is prepared in `functions/` but **not deployed** (needs Blaze); it only clears transient data (chat/presence/lobbies/voice/moderation/requests/transfers/spawns), never accounts/bans.
- Vehicle-entry A* is a local grid search around player↔door, not a full navmesh; close range (<3 m) intentionally goes straight in.
- Background/hidden tabs throttle `requestAnimationFrame`, so physics/network tests in unfocused tabs can look frozen even though the focused client is fine.

### Handoff checklist

1. `git fetch` and check `origin/main` first — Claude/user may have pushed map or physics updates (the map is `world.glb`; source-vs-generated conflicts usually only occur in `build/sketchbook.min.js`, which is safe to regenerate from merged source with `npm run build`).
2. Rebuild, run `git diff --check`, confirm no dev-client string in the bundle, commit generated outputs with the source change.
3. Deploy hosting (`npm run deploy:firebase`); deploy `database` rules separately whenever `database.rules.json` changes.
4. Verify live bundle markers (feature strings), `world.glb` scenario names, and GitHub Actions (build + Pages) before declaring done.
5. Keep hostile test state out of production lobbies: use two tabs with distinct guest uids in `Lobby9`/`Lobby10`, leave the lobby when finished.

## Credits

Original Sketchbook by [swift502](https://github.com/swift502). Contributors: aleqsunder, barhatsor, danshuri.
