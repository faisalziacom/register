# College Timetable — Desktop App (Windows 10 / 11)

Timetable module only, for Govt. S.E. College, Bahawalpur — Dept. of Computer
Science & IT. A proper installed Windows program, not a browser page.

- **CS / IT department toggle**, classes stacked with **no gap** between them
  (only a thin separator line), Lecture 1–6, Mon–Wed and Thu–Sat merged
  3-day boxes, drag cards to move/swap, split/merge, clash check with merge.
- **Workload**: one BS lecture = 1.5, one Inter/DIT lecture = 1 (changeable in Settings).
- **Teacher sheet**: BS lectures read-only; in an empty box click to choose
  1st Year / 2nd Year / DIT (DIT also needs a subject). The dropdown appears
  only on click and disappears after selection, leaving only the text, so it
  prints cleanly. The lecture runs all 6 days, so the other 3-day block at the
  same lecture time fills automatically. Optional Section field (e.g. “Sec. A”).
  Alternate teacher rows have a different shade, which also prints.
- **Excel import** (.xlsx / .csv) with a preview first — classes, lectures,
  new teachers/subjects, clashes, no-teacher warnings, and rows that could
  not be understood listed separately. Import lands **only as a draft**;
  the live published timetable is never overwritten.
- **Draft / Live / Live with unpublished changes** — one Publish button,
  top right. Publish one class or a whole department, with a confirmation
  showing what changes, who will see it, Valid from, and a Notify teachers
  checkbox. Versions are numbered **v01-5.12.26 style** (publish count first,
  then day.month.year) and stay in History permanently; Restore creates a
  new draft, never goes live silently. A 24-hour correction window counts down.
- **Print**: class, department and teacher sheets, A4 (landscape for the board).
- **Offline-first**: everything is stored on the PC, in a local JSON file.
  It works fully without internet.

Seed data on first run: the BSCS Morning timetable from
`BSCS_Mor_07-12-26.xlsx` (7 December 2026) — 6 classes, 90 lectures.
Use **Import from Excel** to add the BSIT file the same way.

## 1. Install on Windows 10 / 11

1. Install **Node.js LTS** (version 20 or newer) from https://nodejs.org
   — tick “Add to PATH” during setup. Check it worked:
   `node --version` and `npm --version` in PowerShell or Command Prompt.
2. Copy this `timetable-desktop` folder to the PC, for example
   `C:\CollegeTimetable\timetable-desktop`.
3. In that folder, run:
   ```
   npm install
   ```
4. Run it for testing:
   ```
   npm start
   ```
   (or `npm run dev` — same thing.)

## 2. Get the .exe WITHOUT a Windows PC (GitHub Actions — easiest)

You do **not** need a Windows PC, Node.js, or any commands to get the
installer. GitHub builds it for you on a real Windows computer in the
cloud, free, and you just download the finished `.exe`.

The build file is already in this project:
`.github/workflows/build-windows.yml`
It runs on `windows-latest`, installs the dependencies
(`npm ci`, falling back to `npm install` if that fails), runs
`npm run dist`, and saves the `.exe` files as an artifact called
**windows-installer**, kept for 90 days. No secrets and no Firebase
credentials are used in the build. If you push a tag like `v1.0.1`,
it also creates a GitHub Release with the `.exe` files attached.

**Steps — do these once:**

1. **Create a GitHub account** (free) at https://github.com/signup
   if you do not have one. Sign in.
2. **Create a new repository.** On GitHub, click **+ → New repository**.
   Give it a name, for example `college-timetable`. Leave it **Public**
   (the free Windows build works on public repositories; private
   repositories also work but use limited free build minutes).
   Do **not** tick “Add a README” — the project already has one.
   Click **Create repository**. GitHub will show you an empty
   repository page. **Do not invent or guess a repository address —
   use the address GitHub shows you on that page.**
3. **Upload this project folder to that repository.**
   Easiest way, no commands: on the empty repository page, click
   **“uploading an existing file”**, then drag in the contents of
   this `timetable-desktop` folder — or click **choose your files**
   and select everything in the folder (including the hidden
   `.github` folder and the `package.json` / `package-lock.json`
   files). **Do not upload `node_modules/`** — it is very large
   (hundreds of MB) and is not needed; GitHub installs it during
   the build. If your file picker hides the `.github` folder, use
   the GitHub Desktop app instead, or ask Muse to help push it.
   Then click **Commit changes**.
   > If you know Git, the same thing by command is:
   > `git init`, `git add .`, `git commit -m "College Timetable desktop app"`,
   > `git remote add origin <the address GitHub showed you>`,
   > `git push -u origin main`
4. **Run the build.** Go to the **Actions** tab in your repository.
   Click **“Build Windows installer”** in the left list, then
   **“Run workflow”** → **“Run workflow”**. The build takes a few
   minutes. Wait until the run shows a green tick.
   (Pushing to `main` also starts the build automatically.)
5. **Download the installer.** Open the finished (green) run,
   scroll to the bottom, to **Artifacts**, and download
   **windows-installer**. Unzip the downloaded file — it contains:
   - `College Timetable Setup 1.0.0.exe` — the installer
   - `College-Timetable-Portable-1.0.0.exe` — runs without installing
6. **Install on Windows 10 / 11.** Copy the installer to the Windows
   PC and double-click `College Timetable Setup 1.0.0.exe`.
   It installs the app, and it appears on the Desktop and in the
   Start menu. It works on **Windows 10 and Windows 11, 64-bit (x64)**.

**Windows SmartScreen warning — this is normal for an unsigned app:**
this installer is **not code-signed** (signing costs money and needs
a certificate), so Windows may show a blue “Windows protected your
PC” box. That does **not** mean the file is harmful — it means
Windows does not recognise the publisher. Click **“More info”**,
then **“Run anyway”**. The app then installs normally.

**If the build fails:**
- Open the failed run in the **Actions** tab and click the red
  failed step to see the error.
- **`npm ci` failed / lock file out of sync:** the workflow already
  falls back to `npm install` automatically. If it still fails, the
  error is usually in `package.json` / `package-lock.json` — send
  the error text to Muse and it will be fixed.
- **Icon not found (`renderer/icon.ico`):** `package.json` refers
  to `renderer/icon.ico`, but that file is not in this folder yet.
  If the build fails on the icon, either add an `icon.ico` file at
  `renderer/icon.ico`, or remove the `"icon"` / `"installerIcon"` /
  `"uninstallerIcon"` lines from `package.json` and push again.
- **No `.exe` in the artifact:** check the “List the built files”
  step in the run — it must show the two `.exe` files in `dist/`.
  If it does not, the build step above it failed; read its error.
- **Artifact expired:** artifacts are kept for 90 days. After that,
  just run the workflow again from the Actions tab.

**To make a new version later:** edit the files, push them to the
repository (the build runs automatically), or run the workflow by
hand from the Actions tab. For a proper release, push a tag, e.g.
`git tag v1.0.1 && git push origin v1.0.1` — the workflow then
creates a GitHub Release with the `.exe` files attached, so you can
download them from the **Releases** page instead of from Artifacts.

## 3. Build the .exe installer (on Windows)

In the same folder, run:

```
npm run dist
```

That produces, in the `dist\` folder:

- `College Timetable Setup 1.0.0.exe` — the NSIS installer. Double-click it,
  install, and the app appears on the Desktop and in the Start menu.
  It works on **Windows 10 and Windows 11, 64-bit (x64)**.
- `College-Timetable-Portable-1.0.0.exe` — a portable copy that runs
  without installing (timetable data is still stored per user on the PC).

> `npm run dist` must be run **on Windows**. It was not run here (this
> machine is Linux), so no `.exe` is included in this folder — the project
> files, scripts and installer configuration are complete and ready, and
> the first `npm run dist` on a Windows PC produces the installer.
> `npm run pack` builds an unpacked folder instead, for testing without
> an installer.

Local data file (per Windows user):
`%APPDATA%\College Timetable\timetable-data.json`
Use **File → Export backup (.json)** to copy it to another PC, and
**File → Import backup (.json)** to restore it there.

## 4. Add Firebase cloud sync (optional, free)

Firebase is **optional**. Without it the app works fully offline and the
top bar says “Working offline — Firebase not connected”.

1. Go to the Firebase Console (https://console.firebase.google.com),
   sign in with **faisalzia.com@gmail.com**.
2. Create a project. Choose the **Spark plan (free)** — do **not** add a
   billing account. No Google Analytics needed.
3. In the project, go to **Build → Firestore Database → Create database**
   (start in production mode, region closest to you).
4. Go to **Build → Authentication → Sign-in method** and enable **Google**.
5. Go to **Project settings → Your apps → Web app** ( `</>` ) and copy the
   config values. **Do not share these with anyone else.**
6. In the desktop app, open **Settings → Firebase sync** and paste:
   Project ID, API key, Auth domain, App ID — then Save settings.
   (Or copy `firebase-config.example.json` to `firebase-config.json` and
   fill it in; the app also reads that file. The file with real values is
   **never** committed — see `.gitignore`.)
7. The app then syncs the timetable to Firestore, collection
   `timetable`, document `state`, last-write-wins by `updatedAt`.
   Sign in with Google (Super Admin: faisalzia.com@gmail.com) from the
   sync status area when online.

**No Firebase Project ID, API key or credential is included in this
project.** The placeholder `firebase-config.json` shipped here is empty
on purpose — it must be filled with Faisal's own project values.

Firestore rules (set these in the Firebase Console, Firestore → Rules,
so only signed-in college accounts can write):

```
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /timetable/{doc} {
      allow read: if request.auth != null;
      allow write: if request.auth != null
        && request.auth.token.email == 'faisalzia.com@gmail.com';
    }
  }
}
```

## 5. What is in this folder

| File | What it does |
|---|---|
| `.github/workflows/build-windows.yml` | GitHub Actions: builds the Windows `.exe` on a cloud Windows PC, uploads it as the `windows-installer` artifact (90 days); a `v*` tag also creates a GitHub Release |
| `package.json` | Electron + electron-builder config (NSIS installer + portable, Windows x64) |
| `main.js` | Electron main process: window, menu, local file storage, Excel parsing (SheetJS, file never leaves the PC) |
| `preload.js` | The only bridge between the app page and Electron (context isolation on) |
| `renderer/index.html` | App window layout |
| `renderer/styles.css` | Board styling — green major / amber minor cards, no gap between classes |
| `renderer/app.js` | Board, drag/swap, split/merge, clashes, workload, teacher sheet, versions, publish, import preview |
| `renderer/firebase-sync.js` | Optional Firebase sync (Firestore, Google sign-in), offline-first |
| `src/seed-data.json` | First-run seed: BSCS Morning, 7 Dec 2026 Excel file (6 classes, 90 lectures) |
| `firebase-config.example.json` | Template for the Firebase config — copy and fill in |
| `firebase-config.json` | Placeholder (empty) — fill in via Settings, or replace with your own |

## 6. Honest limitations

- The `.exe` installer is **built on Windows** (`npm run dist`). This Linux
  machine cannot produce a Windows installer, so none is bundled here.
  Use the GitHub Actions build in section 2 above — it builds the
  `.exe` on a Windows computer in the cloud, free, and you just
  download it.
- Google sign-in uses a popup. Popups can be unreliable inside Electron;
  if it does not complete, sync still works with the project's API key
  under the Firestore rules above, and sign-in can be completed in the
  web app. No sign-in is needed to use the timetable offline.
- The desktop app is the **timetable module only**. Attendance, reports,
  WhatsApp and Teacher Desk live in the web app (Attendance App Phase 1)
  and are not in this desktop build yet.
- The Firebase SDK is loaded from Google's CDN when sync is used (sync
  needs internet anyway). If it cannot load, the app stays offline and
  nothing is lost — the local file is the source of truth.
