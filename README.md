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

Starts when the world finishes loading.

- **Play**
  - Play Singleplayer
  - Play Multiplayer → 10 lobbies (`Lobby1`–`Lobby10`) with live player counts
- **Settings** — current game settings, chat, voice, UI transparency
- **Account Settings** — User Name only
- **Admin** — appears for User Name `RealHumanName` (client-side only in guest mode)

`H` hides menus + controls. `Shift + H` opens the main menu again. Frames/HUD stay visible.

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

Player ↔ vehicle collision is on by default. Turn it off in **Settings → Player / Vehicle Collisions** (also in the main Settings menu). World/ramp collision stays on either way.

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
- 3 spawned vehicles per player. `B`, **Spawn → Spawn car**, **Spawn truck**, **Spawn van**, **Spawn coupe**, **Spawn hatchback**, or **Spawn offroad** works, then stops at 3.
- Lobbies are backed by Firebase Realtime Database presence.
- Remote players use the real `boxman.glb` model, synced position/rotation, current animations, in-vehicle state; pose rendering lerps at render time from 60 Hz packets.
- Vehicle pose sync; remote cars, trucks, vans, coupes, hatchbacks, off-road vehicles, planes, helicopters render with real models + synced wheels.
- All car-based vehicles can be claimed/entered. Empty shared cars retain the ownership-transfer flow for a driver; **multiseat** remote claims reserve individual free seats in place. One driver can share a car with any available passengers; claims are per seat rather than per vehicle, no occupied seat is overwritten, no duplicate is created, and seats are released on exit / disconnect. Only the driver receives vehicle controls.
- Remote collision proxies follow synced poses and use **Player / Vehicle Collisions**. Kinematic proxies stay awake with fresh AABBs/interpolated poses and explicit Characters/Vehicles shape filters, so collisions keep working after the remote body moves.
- Text chat: Global + Proximity.
- Voice: WebRTC mesh with Firebase signaling. Proximity/Full mode in Settings. **Push-to-talk** + in-game toggle. Microphone permission required.

## UI

Black / white / greyscale only. No shadows, bevels, gradients, or rounded corners.

**UI Transparency**: 0% default (opaque), up to 75%.

Race HUD starts at 50% transparent and drops to 25% opacity at the 75% setting.

Frame counter replaced vendored `Stats`: FPS, frame time, optional memory, greyscale graph.

## Player texture

`build/assets/texture.png` replaces the shared `boxman.glb` base-color texture for local, AI, and remote players. The original UVs, materials, skeleton, and animations are preserved; material tint is normalized to white, `flipY` is `false`, and `texture.png` is loaded with sRGB encoding.

## Xbox controller

**Xbox Series X/S, Xbox One, Xbox 360, Xbox Wireless, and standard XInput controllers** are supported through the browser Gamepad API. Connect before or after launching; hot-plug and disconnect release held actions. Keyboard + mouse remain fully usable and OR with controller-held controls. **Settings → Controls** has Controller Enabled, Deadzone, Sensitivity, **Camera Sensitivity (6× default)**, and Invert Y. No controller remapping file or server setup is needed.

### Gameplay

| Controller | On foot | In car | In aircraft / helicopter |
| --- | --- | --- | --- |
| Left stick | Move | Analog steer | Pitch + roll |
| Right stick | Camera | Camera | Camera; aircraft / helicopter yaw uses D-pad right + down |
| **RT** | — | **Accelerate** | Accelerate / ascend |
| **LT** | — | **Brake + reverse** | Brake / reverse |
| **B** | Enter passenger | **Brake** | Brake in aircraft; B or LT or A descend in helicopter |
| **A** | **Jump alias** | **Jump** | Brake; A + LT descend in helicopter |
| **X** | **Push-to-talk** | **Push-to-talk** | **Push-to-talk** |
| **RB** | **Enter** | **Exit** | **Enter / exit** inside; **enter** on foot |
| **LB** | **Open / close menu** | **Open / close menu** | **Open / close menu** |
| **Y** | **Jump** | **Jump** | — |
| LS click | Sprint | — | Wheel brake in aircraft; fast in free camera |
| RS click | — | First-person toggle | First-person toggle |
| **D-pad up** | **Car spawner** | **Car spawner** | **Car spawner** |
| **D-pad left** | **Chat** | **Chat** | **Chat** |
| D-pad right / down | Secondary movement where available | Secondary movement where available | Aircraft yaw |
| View | Spawn chooser | Reset flip | Reset in vehicle where supported |
| Menu / Guide | Main menu | Main menu | Main menu |
| Share (Series X/S when exposed) | Chat | Chat | Chat |

Controller steering includes deadzone, curved response, analog magnitude, safe speed scaling + drift correction, disconnected-pad release, and context-sensitive driving. Original car steering angle, spring damping, maximum steering, speed scaling, and reset/direction logic are retained. Independent voice push-to-talk uses **X**. RB enter prefers a free driver seat; **B** on foot requests a free passenger seat; B inside cars brakes.

### Menu

D-pad + left stick navigate; **A** activate; **B** Back; **Y** Settings; **LB**, **Menu**, or **Guide** hide / close; **View** Main; **D-pad left** or **Share** toggle chat when exposed. Slider left/right adjusts; select left/right changes; checkbox A toggles. A on-screen keyboard for chat/user-name fields is not added; keyboard remains available.

## Controls

| Key | Action |
| --- | --- |
| `W A S D` | Move / steer |
| `Shift` | Sprint |
| `Space` | Jump / handbrake |
| `F` / `G` | Enter nearest free **driver** / **passenger** seat (scored free-door matching + local-grid **A\* obstacle-aware auto-approach + replanning**; falls back to any free seat) |
| `F` | Exit vehicle |
| `V` | Car camera / first-person toggle |
| `R` | Reset flipped vehicle upright |
| `T` | Show / hide chat |
| `B` | Car / truck / van / coupe / hatchback / off-road spawner |
| `Shift + C` | Free camera |
| `Shift + R` | Restart scenario / race |
| `H` | Hide menus |
| `Shift + H` | Main menu |

No scroll-to-change-time. Time Scale is in Settings.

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

- `src/ts/world/World.ts` — renderer, main loop, physics stepping (fixed 60 Hz Cannon with sanitized/clamped frame deltas and non-finite body repair), settings (`params`), shadow/light-leak/render-scale/low-power application, scenario launching, out-of-bounds/water recovery, `H`/`T` key handling.
- `src/ts/core/InputManager.ts` — keyboard/mouse/pointer-lock routing to the current `IInputReceiver`; tracks physically held keys so controller+keyboard OR together safely; `isUiInputBlocked` gates gameplay input while menus/chat/GUI have focus. `src/ts/core/GamepadManager.ts` — Xbox (Series X/S, One, 360, XInput) + GameSir-K1 FLUX shifted-layout normalization, context-sensitive bindings, menu navigation, hot-plug/disconnect release.
- `src/ts/characters/Character.ts` + `character_states/` — on-foot controller, animation states, vehicle entry/exit/seat switching. Vehicle entry scoring lives in `Character.findVehicleToEnter`; approach motion (straight-in within 3 m of a door, otherwise local-grid A* with line-of-sight smoothing and stall replanning) lives in `VehicleEntryInstance.ts`.
- `src/ts/vehicles/` — `Vehicle` base (seats/doors/wheels/first-person camera), `Car` (gears, analog `controllerSteering`, jump, reset-flip), `Truck/Van/Coupe/Hatchback/Offroad`, `Airplane`, `Helicopter`. Original steering angle/spring/speed scaling were deliberately retained.
- `src/ts/net/NetworkManager.ts` — all multiplayer (below). `VoiceChat.ts` — WebRTC mesh voice with proximity gain.
- `src/ts/game/LODManager.ts` — per-client object/shadow LOD centered on the **local player** (not camera), geometry bounding-sphere distances, hysteresis, original-state restore.
- `src/ts/game/RaceManager.ts` — checkpoint discovery from scenario AI paths, laps/standings/HUD. `CarSpawner.ts` — `B`/GUI spawner with ground-snapped placement, blocked-placement feedback, per-player cap of 3 in multiplayer.
- `src/ts/ui/MenuManager.ts` — main menu, settings (Display/Controls/World/Chat/Voice/Debug), chat panel, admin. `src/ts/core/SketchbookGUI.ts` — right-panel GUI; persists scalar settings to `localStorage` key `sketchbook.gui.settings`.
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

Live URLs: hub `https://realhumanname.web.app/`, game `https://realhumanname.web.app/projects/Sketchbook0.5/`, GitHub Pages mirror `https://realhumanwjvna-j7.github.io/Sketchbook0.5/`. GitHub Actions build/deploy Pages on push to `main`. Firebase projects: hosting site `realhumanname`, RTDB project `multiplayer-626a6`. After any source change: rebuild, verify no `webpack-dev-server/client` string in `build/sketchbook.min.js`, `git diff --check`, commit the generated `build/` outputs too (they are tracked), push, redeploy Firebase, and verify the live bundle + `world.glb` markers.

### Multiplayer model (Firebase Realtime Database, guest mode)

No Firebase Auth/Firestore. Identity is a guest uid + username in `localStorage` (`sketchbook.guest`); anyone named `RealHumanName` is client-side admin only (not secure). Lobbies `Lobby1`–`Lobby10` under `lobbies/{lobby}/`.

- `players/{uid}` — pose (x/y/z), yaw `rotation`, `animation`, `inVehicle`, `vehicleOwnerUid`, `vehicleKey`, `seatName`; published at 60 Hz. `inVehicle` is true for **any occupied seat** (driver or passenger), derived from `occupyingSeat`, not just the driver.
- `vehicles/{ownerUid}/{key}` — pose quaternion, `vehicleModel`, wheels, `occupiedSeats` + `occupants`; 60 Hz. Remote vehicles render from this with short dead-reckoning (no exponential trailing), and their physics proxies are kinematic bodies that stay awake with refreshed AABBs.
- `vehicleSeats/{ownerUid}/{vehicleKey}/{seatName}` — **server-arbitrated seat registry**: claims/releases are RTDB transactions (exactly one holder wins), with `onDisconnect().remove()`. Passenger claims enter directly after winning; driver claims transfer the vehicle and the claimant acks (`driverReceived`) before the owner removes its copy. Releases happen on exit, scenario launch, lobby leave, and disconnect.
- `vehicleRequests/{uid}` / `vehicleTransfers/{uid}` — legacy/owner-mediated request and transfer queues (driver transfer, owner-initiated seat grants).
- `spawns/{uid}/count` — per-player spawned-vehicle count (max 3), checked in `CarSpawner` against both local and remote counts.
- `chat/{lobby}/messages`, `voice/{lobby}/{uid}` (WebRTC signaling), `presence/{uid}`, `bans/`, `moderation/` (name-gated admin kick/ban).

Scenario restriction in multiplayer: `stunt_2`, `stunt_1`, `default`, `default001`, `harbor_free`, `wild_free` only (see `MULTIPLAYER_SCENARIOS`). Remote collision proxies (players/cars) follow synced poses and respect **Settings → World → Player/Vehicle Collisions** at both body and shape level. Physics is **client-authoritative** — the owner simulates, others mirror kinematic proxies; there is no server physics. See `docs/SERVER_AUTHORITATIVE_MULTIPLAYER.md` for the migration notes.

### Settings & persistence gotchas

- GUI settings persist in `localStorage` (`sketchbook.gui.settings`) and are restored on load — a saved `Player_Vehicle_Collisions=false` makes multiplayer car collisions look broken even though defaults are on. Check there first when collision reports come in.
- `Controller_Camera_Sensitivity` defaults to 6 (controller-only, independent of mouse sensitivity). Low Power Mode snapshots/restores render distance, shadow map size, solver iterations, and substeps; first-run low-power auto-detection applies to Chromebooks/weak GPUs (`?quality=low|high` URL param overrides).
- `H` hides menus only (frames/HUD/chat stay), `Shift+H` reopens the main menu, `T` toggles chat, `R` resets a flipped car, `B` spawner, `F` enter/exit, `G` passenger entry, `X` seat switch, `V` first-person, `Shift+C` free camera, `Shift+R` restart scenario.

### Known limitations (honest list)

- No server-authoritative physics; remote vehicles/players are kinematic proxies synced at 60 Hz. Fast remote motion can still tunnel visually for a frame or two.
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
