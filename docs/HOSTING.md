# Play from the web

No download needed. The build is static. Two ways to host it.

## GitHub Pages

Already configured: `.github/workflows/pages.yml`.

1. GitHub repo → **Settings → Pages**
2. Build and deployment → Source: **GitHub Actions**
3. Push to `main`.

If the `deploy pages` workflow fails at `actions/deploy-pages@v4`, Pages is still disabled or Source is still `None`. The Pages API returns 404 until it is enabled. Enable it, then re-run the failed workflow from the Actions tab.

Workflow builds `build/`, copies `index.html`, `favicon.ico`, and `build/` into a site, then deploys.

Expected URL:

```text
https://realhumanwjvna-j7.github.io/Sketchbook0.5/
```

The game uses relative paths, so it works under that subdirectory.

## Firebase Hosting

Already configured in `firebase.json`.

```bash
npm install -g firebase-tools
firebase login
npm run deploy:all
```

`.firebaserc` already points to `multiplayer-626a6`. `deploy:all` deploys hosting, Firestore rules, and Realtime Database rules.  
Hosting only:

```bash
npm run deploy:firebase
```

Expected hub URL:

```text
https://realhumanname.web.app
```

Expected Sketchbook URL:

```text
https://realhumanname.web.app/projects/Sketchbook0.5/
```

The Firebase project is `multiplayer-626a6`; `hosting.site` selects the `realhumanname` Hosting site. `hosting.public` is `site`. Deploy preparation copies Sketchbook into `site/projects/Sketchbook0.5/`; the original `site/index.html` hub remains at the domain root. The original `https://multiplayer-626a6.web.app` site can remain deployed separately.

## Required before online works

1. Web config is already bundled. No player setup is needed.
2. Enable Email/Password auth.
3. Deploy the rules.
4. Add your hosting domain to Firebase Auth → Settings → Authorized domains:
   - `multiplayer-626a6.web.app`
   - `realhumanwjvna-j7.github.io`
   - `localhost`
5. Add your uid to Realtime Database: `admins/<uid>/admin = true`.

Online features require the Realtime Database rules to be published.
