# Server-authoritative multiplayer

Current `v0.5` multiplayer is **not server-authoritative physics**. It has:

- real remote model + animation sync
- remote pose interpolation
- rendered in-seat players
- remote wheel pose sync
- remote collision proxies
- shared car ownership handoff
- no-duplicate claiming for shared spawned cars
- stronger local Cannon stepping

But every client still simulates its own local world. Remote players/vehicles are kinematic proxies. That can still desync or let someone no-clip; collision conflicts are not arbitrated.

The clean fix is a real server, not more client patches.

## Recommended shape

1. Replace Firebase RTDB pose writes with **WebSocket** or **WebRTC DataChannels + Firebase auth only**.
2. Run one Node process per lobby (or one process with 10 lobby worlds).
3. Server owns `CANNON.World`, vehicle physics, character capsules, scenario, vehicle spawns, ownership, kicks, spawn counts, chat history.
4. Load `world.glb`, build physics colliders, keep one vehicle registry with stable `vehicleId`.
5. Tick physics at 60 Hz. Broadcast snapshots at 20–60 Hz:
   ```ts
   { serverTime, players, vehicles, projectiles, lobby }
   ```
6. Clients send only **inputs**, not poses:
   ```ts
   { throttle, reverse, steering, brake, handbrake, move, jump, sprint, enter, exit, resetFlip }
   ```
7. Clients render interpolated remote snapshots. Local player can predict + reconcile, but the server remains authoritative.
8. Car entry/exit is a server command. Server rejects double claims. No client removes/recreates a shared car.
9. Voice/chat can stay Firebase or move to WebRTC; server relays signaling if needed.
10. Server handles daily reset at midnight PST + restart scheduling, not a client/Firebase scheduled reset.

## If you keep Firebase Realtime Database

You can keep Firebase for accounts/chat/signaling, but move *physics + vehicle ownership* to the Node server. Firebase RTDB alone cannot give reliable no-clip collision arbitration between independently simulated clients.
