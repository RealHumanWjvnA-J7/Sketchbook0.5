# Firebase rules

I cannot read your Firebase console without your login. These are the rules this build expects.

## Console setup

1. Firebase project: `multiplayer-626a6`
2. Authentication → Sign-in method → **Email/Password: Enabled**
3. Firestore Database → create database → Rules → paste `firestore.rules`
4. Realtime Database → create database → Rules → paste `database.rules.json`
5. Fill the web config. Either edit `src/ts/net/firebaseConfig.ts`, or use **Account Settings → Firebase web config** in the game. Paste the whole `firebaseConfig` object into the box and click Apply, which saves it in the browser and reloads. No rebuild needed for the browser-saved version.
6. In Authentication → Users, copy your UID.
7. Realtime Database → create:

```json
{
  "admins": {
    "<YOUR_UID>": {
      "admin": true
    }
  }
}
```

That is the only admin gate. The username `RealHumanName` is shown in the UI, but the panel is locked unless `/admins/<uid>/admin` is `true`.

## Rules, plain

- Signed-in users can read user profiles and presence.
- Users can only write their own profile and presence.
- Usernames can be claimed once by the signed-in uid. Nobody can edit them after.
- Lobby membership is per uid. You can only enter/leave yourself.
- Chat messages: signed-in read; create only with your own uid; edit/delete only your own.
- Voice signaling is per uid. You can only write your own offer/answer/candidate node.
- Moderation (kick/ban) is admins only. Ban state is stored in `bans/{uid}`.
- Admin flag is admins only.
- No public write access anywhere.

## Username sign-in

Firebase Auth wants an email. This app maps a User Name to:

```text
<lowercase-username>@sketchbook.local
```

So `RealHumanName` signs in as `realhumanname@sketchbook.local`. The password is the real password. Display name is stored separately in `users/{uid}`.

If you want real emails instead, type the full email in the User Name field; it is used as-is.

## Admin data

Admin panel reads:

- `users/{uid}` from Firestore
- `presence/{uid}` from Realtime Database
- `lobbies/{lobby}/members/{uid}` for lobby counts

Kick/ban writes `moderation/{uid}`, and the target client removes itself from the lobby. Ban writes `bans/{uid} = true` and logs the target out.

## Deploy

```bash
npm install -g firebase-tools
firebase login
firebase deploy --only firestore:rules,database,hosting
```

Hosting uses the repo root and ignores source folders. The built bundle must exist: `npm run build`.
