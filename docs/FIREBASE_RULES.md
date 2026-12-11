# Firebase rules — guest multiplayer

This build uses **username only**. No passwords, no Firebase Auth, no Firestore.

The web config is already bundled in `src/ts/net/firebaseConfig.ts`. Players only open the site and type a User Name.

Paste `database.rules.json` into:

```text
Firebase console → Realtime Database → Rules → Publish
```

Raw file:

```text
https://raw.githubusercontent.com/RealHumanWjvnA-J7/Sketchbook0.5/main/database.rules.json
```

Firestore is unused. `firestore.rules` denies everything; you can ignore Firestore or paste it too.

## Console steps

1. Realtime Database exists at:
   ```text
   https://console.firebase.google.com/project/multiplayer-626a6/database
   ```

2. Paste the rules from `database.rules.json`, then **Publish**.

3. No Auth setup needed. No authorized domains needed. No Firestore rules needed.

4. Optional admin: the Admin button appears when the User Name is exactly `RealHumanName`.
   This is client-side only in guest mode — anyone can type that name. Real security needs a login provider.

## What the rules allow

- Presence, lobby members, player positions, vehicle positions: read by anyone; write only to your own uid path.
- Spawn counts: capped at 3.
- Chat: create messages with uid + username.
- Voice signaling: write only to your own uid path.
- Bans and moderation: only messages where `by == "RealHumanName"`.

## Important

Guest mode is simple, not hardened. A knowledgeable player with devtools can spoof a uid or username. For a public game with real moderation, add real auth later.

## Daily reset at 2400 PST

Optional Firebase Function `functions/index.js` runs `dailyReset` at 00:00 fixed PST (`Etc/GMT+8`, not PDT).

It clears `chat`, `presence`, `lobbies`, `voice`, `moderation`, `vehicleRequests`, and `vehicleTransfers`. It does not wipe accounts, admins, or bans.

This resets Firebase server **data**; it cannot restart Firebase infrastructure. If you want actual server restarts, schedule a restart on the server you run; static GitHub Pages + Firebase Hosting has no server process to restart.

Deploy:

```bash
npm run deploy:all
```
