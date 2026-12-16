# বিক্রির খাতা — দৈনিক বিক্রির হিসাব

Next.js 16 + Firebase (Google Auth + Firestore) app built from the "Daily Sales Dashboard UI" design.

## Features

- Google login (Firebase Auth), logout
- Real Google login with the user's own name and photo
- "Google Sheets থেকে ইমপোর্ট": pick a sheet from Google Drive → preview → import (no duplicates on re-import);
  an empty sheet shows "এখানে কোনো ডাটা নেই"
- First login: import from Google Sheets or an old Excel (.xlsx) / CSV file → every row is imported and grouped by date
  (understands a date column, or a "date heading" row above that day's rows; Bangla or English digits/headers)
- Add sale: date, product, qty, price → live total; new date = new highlighted day section
- Today / today's entry count / this month's total
- Delete an entry (asks first)
- Auto save with offline cache ("সেভ হচ্ছে…" → "অটো সেভ হয়েছে")
- CSV download, PDF download (print view with only the ledger)
- Responsive from 320 px phones to desktop

## Run

```bash
npm install
npm run dev      # http://localhost:3000
```

Google login needs the Firebase config (below). Without it the login button is disabled and shows a setup message.
For a quick local test without Firebase, set `NEXT_PUBLIC_DEMO_MODE=true` in `.env.local` (fake user, data only in that browser, no Google Sheets).

> This machine's Windows Application Control blocks Next's native SWC/Turbopack binary,
> so the scripts use `--webpack` and `@next/swc-wasm-nodejs` is installed as a fallback.

## Connect Firebase

1. https://console.firebase.google.com → **Add project**.
2. **Build → Authentication → Get started → Sign-in method → Google → Enable**.
   Under **Settings → Authorized domains** add your deploy domain (localhost is already there).
3. **Build → Firestore Database → Create database** (production mode).
4. **Project settings → Your apps → Web (`</>`)** → register app → copy the config.
5. Copy `.env.example` to `.env.local` and fill in the values. Restart `npm run dev`.
6. **Google Sheets import** (button "Google Sheets থেকে ইমপোর্ট" on the dashboard and in the first-login dialog):
   - Open https://console.cloud.google.com with the same project selected.
   - **APIs & Services → Library**: enable **Google Sheets API** and **Google Picker API**.
   - **APIs & Services → Credentials**: open the "Browser key (auto created by Firebase)". If it has
     *API restrictions*, add Google Sheets API and Google Picker API to the list (or make a new key and put it in
     `NEXT_PUBLIC_GOOGLE_API_KEY`). Under *Website restrictions* allow `localhost:3000` and your domain.
   - **OAuth consent screen**: app name, support email; add the scope `.../auth/drive.file`.
     While the app is in *Testing*, add your Google accounts as test users, or publish it
     (`drive.file` is a non-sensitive scope, so no Google verification is needed).
   - The app only gets access to the sheets the user picks in the Google Picker.
7. Publish the security rules: paste `firestore.rules` into **Firestore → Rules**, or run
   `npx firebase-tools deploy --only firestore:rules` (after `firebase login` and `firebase use <project-id>`).

## Data model

```
users/{uid}                      { onboarded, importedCount, bannerDismissed }
users/{uid}/entries/{entryId}    { date: "YYYY-MM-DD", name, qty, price, createdAt }
```

## Current Firebase project

Set up on 2026-12-16 in Google Cloud project `vast-torus-458005-m7` ("My First Project"):
Google sign-in on, Firestore in `asia-south1` (Mumbai) with `firestore.rules` published,
Sheets API + Picker API on, the Firebase browser key allows the Picker API.

## Deploying on your own https domain

`next.config.mjs` proxies `/__/auth/*` to Firebase, and on https the app uses its own domain for login
(needed by Safari/Chrome storage rules). For a domain like `https://khata.example.com`:

1. Firebase console → Authentication → Settings → **Authorized domains**: add `khata.example.com`.
2. Google Cloud → Google Auth Platform → Clients → **Web client**: add
   `https://khata.example.com` to JavaScript origins and
   `https://khata.example.com/__/auth/handler` to redirect URIs.

## Build / deploy

```bash
npm run build && npm start
```

Works on Vercel: add the same `NEXT_PUBLIC_FIREBASE_*` variables in the project settings.
