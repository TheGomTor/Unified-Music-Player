# In-app updates: one-time setup

Tunebridge checks for new versions in a **public** GitHub repository that holds only the finished APKs, never the code.
Every build of `main` (that is, every merge) is published there automatically. Builds of test branches are not.

You do this once. It takes about 5 minutes.

## Part 1: Make the releases repository

1. Open **github.com/new**.
2. **Repository name:** `Tunebridge-releases` (exactly this; the app looks for it).
3. Choose **Public**.
4. Tick **Add a README file** (a release needs at least one commit in the repository).
5. Tap **Create repository**.

6. Open README.md, tap the pencil, and replace its text with the text of `docs/release/releases-readme.md` from this repo
   (what Tunebridge is, which APK to pick, how to install and update). **Commit changes**.

**What you should see now:** a repository with only README.md, explaining Tunebridge.

## Part 2: Make a token that can only write there

1. Open **github.com/settings/personal-access-tokens/new** (Settings › Developer settings › Personal access tokens › Fine-grained tokens › Generate new token).
2. **Token name:** `Tunebridge releases`. **Expiration:** the longest you're comfortable with (you'll repeat Part 2 and 3 when it runs out).
3. **Repository access:** **Only select repositories** › pick `Tunebridge-releases` (only that one).
4. **Permissions › Repository permissions › Contents:** **Read and write**. Leave everything else as it is.
5. Tap **Generate token** and copy it. GitHub shows it only once.

## Part 3: Give the token to the build

1. Open the code repository **Unified-Music-Player** › **Settings** › **Secrets and variables** › **Actions**.
2. **New repository secret**. **Name:** `RELEASES_TOKEN`. **Secret:** paste the token. **Add secret**.

**What you should see now:** after the next merge, a release named like "Tunebridge 1.3.70 / 2.1.19 (build 276)" in
Tunebridge-releases, with two APKs. Without the secret the build still works, with a warning that nothing was published.

## On the phone

- Settings › Backup & help › **About Tunebridge** › **Check for updates**. With **Check once a day by itself** on (the default),
  Tunebridge also looks 20 s after start-up, at most once a day, and shows "Tunebridge X is available" with **Update**.
- The first time, Android asks to **Allow from this source** for Tunebridge (the "Install unknown apps" switch). Turn it on,
  go back, and tap Update again.
- Android's installer then asks **Update**. Your music, playlists and settings stay.
- 1.x updates to the newest 1.x, Tunebridge 2 to the newest Tunebridge 2.

## If something goes wrong

- **"Couldn't check for updates: GitHub answered HTTP 404"**: the repository isn't called `Tunebridge-releases`, isn't public, or has no releases yet.
- **"…signed with a different key"**: that build was made without the signing secrets (a throwaway key). Check the `ANDROID_KEYSTORE_*` secrets.
- **"…HTTP 403"**: GitHub limits checks without signing in to 60 an hour per network; try again later.
