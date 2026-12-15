# Play music from OneDrive

Tunebridge can play the music you keep in folders on your **OneDrive**, with a personal Microsoft account
(Outlook, Hotmail, Live) or a work or school account. You pick the folders; their songs show up in your library next
to the music on your phone and play straight from OneDrive (you need internet while they play). Tunebridge only
**reads** your files. It never changes, moves or deletes anything on your OneDrive.

The app's Microsoft registration is built into Tunebridge, so there's nothing to set up on Microsoft's side for you.
Only the person who looks after Tunebridge does Part 2, once.

## Part 1: Add your music folder

1. Open **⚙ Settings**, scroll to **Streaming services › OneDrive** and tap **Sign in with Microsoft**.
2. Your browser opens Microsoft's sign-in page. Pick your account (or sign in).
3. Microsoft asks whether **Tunebridge** may read your files. Tap **Accept**.
4. The browser hands you back to Tunebridge by itself. If your phone asks which app should open the link, choose
   **Tunebridge**.

> **What you should see now:** "Signed in as" with your name under OneDrive, and a folder list.

5. Tap your way to the folder that holds your music (or switch to **Shared with me**), then tap **Use "…"** at the
   bottom.

> **What you should see now:** the folder under OneDrive, and after a moment "… songs" in its line. The first time,
> Tunebridge reads each song's details (title, artist, album, cover) from the file, which takes a while for big folders;
> after that only new or changed files are read. Folders inside the one you picked are included.

6. To add another folder, tap **Add a folder** again. To stop using one, tap **Remove** next to it.
7. **Sign out** forgets the sign-in on this phone. The OneDrive songs leave the library; playlists keep them as
   "unavailable" until you sign in and add the folder again.

## Part 2: One-time Microsoft registration (for the person who looks after Tunebridge)

This gives the app its Microsoft "client ID". It's free and takes about 5 minutes. Everyone who uses your build of
Tunebridge then signs in with it.

1. On a computer, go to **entra.microsoft.com** and sign in with your Microsoft account.
2. Open **Identity › Applications › App registrations** (or search for "App registrations" at the top) and click
   **New registration**.
3. Fill in the form:
   - **Name:** `Tunebridge`
   - **Supported account types:** "Accounts in any organizational directory (Any Microsoft Entra ID tenant -
     Multitenant) and personal Microsoft accounts (e.g. Skype, Xbox)".
   - **Redirect URI:** choose **Public client/native (mobile & desktop)** and type `unifiedplayer://onedrive-callback`
4. Click **Register**.

> **What you should see now:** the app's Overview page with an **Application (client) ID** like
> `1a2b3c4d-1234-5678-9abc-def012345678`.

5. Open **API permissions** › **Add a permission** › **Microsoft Graph** › **Delegated permissions**, tick
   `Files.Read.All` and `offline_access`, and click **Add permissions**. (Leave **User.Read**, which is there already.
   You don't need "Grant admin consent".)
6. Copy the **Application (client) ID** from the Overview page.
7. Put it into the app's builds: on **github.com**, open the Tunebridge repository, then **Settings › Secrets and
   variables › Actions**, the **Variables** tab, **New repository variable**. Name: `ONEDRIVE_CLIENT_ID`, value: the ID
   you copied. Click **Add variable**.
8. Start a new build (or wait for the next one) and install it. The client ID isn't a secret: it only tells Microsoft
   which app is asking, and the sign-in itself always happens on Microsoft's page.

> **What you should see now:** in the new build, **Sign in with Microsoft** is no longer greyed out.

## If something goes wrong

- **The OneDrive card says the build has no Microsoft app registration:** Part 2 isn't done yet, or the build
  started before the `ONEDRIVE_CLIENT_ID` variable was added. Check the variable's name, then build again.
- **Entra says your account has no directory, or won't let you register apps:** some personal accounts need a
  (free) Microsoft Entra directory first. Signing up for a free Azure account creates one; Microsoft may ask for a card
  to check who you are, but registering an app costs nothing.
- **"AADSTS50011: The redirect URI … does not match":** in the app registration's **Authentication** page, the
  **Mobile and desktop applications** platform must list exactly `unifiedplayer://onedrive-callback`.
- **"Need admin approval" with a work or school account:** your organisation only lets its IT team approve apps. Ask
  them to approve Tunebridge, or use a personal account.
- **Back in Tunebridge it says "Sign-in was cancelled":** the browser was closed before Microsoft sent you back. Try
  again and finish on Microsoft's page; if your phone asks which app should open the link, choose **Tunebridge**.
- **Songs show the file name instead of the title:** Tunebridge couldn't read that file's details (often a weak
  connection). It tries again at the next scan (Settings › Sources › Rescan).

These steps were written without access to Microsoft's live pages. If a button is named differently, look for the
closest match, and tell whoever looks after Tunebridge so the guide can be fixed.
