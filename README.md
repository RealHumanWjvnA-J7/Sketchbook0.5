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

## Credits

Original Sketchbook by [swift502](https://github.com/swift502). Contributors: aleqsunder, barhatsor, danshuri.
