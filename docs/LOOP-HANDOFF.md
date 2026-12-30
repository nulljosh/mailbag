# Mailbag loop handoff (2026-12-30)

## What the loop is

No loop is live. The UI pass and the mail sorting from 2026-12-29 are finished.

## Where things stand

- Mac 1.1.0 (build 202612300010) and both Pro subscriptions were submitted on 2026-12-29 and are WAITING_FOR_REVIEW. Mac 1.0.1 and iPhone 1.0 are live.
- New in 1.1.0: every message in a list with a short summary, Archive and Trash on each, a resizable window, a splash, a one-time welcome, and no inbox until a mail account is connected. The demo stays because App Review needs it.
- Trash moves iCloud mail to Trash. It used to erase it for good. Live on the Worker.
- iCloud and app-password sign-ins now get previews from the Worker (`mimePreview`). Unit tested and deployed, not yet tried on a real mailbox.
- The iPhone app has the same changes in code but was not looked at on a screen: the Mac Mini has no simulators installed. No iPhone 1.1.0 was submitted.
- The Mac Pro screen hid the monthly plan under the buy button. Fixed in `AppPro.swift` with `.compactPicker`. Other Mac apps carry the old copy of that file, so check them.
- Review notes are capped at 4,000 characters. They are at 3,989.

- 2026-12-30: the web app has its own page at `/app`, with most mail providers, sign out, an API key, `/mcp` and `openapi.json`. Tested against a pretend mail server and the sample inbox. No real Yahoo, AOL, Fastmail, Bell or other account has signed in yet.
- The apps have the same "other email" sign-in in code. It ships with the version after 1.1.0.
- Store words for that version are in `metadata/version/1.2.0/`.

## Next, in order

1. Watch the Mac 1.1.0 review. Reply to Apple only on Joshua's yes.
2. Look at the iPhone app on a real screen or on GitHub's Mac, then submit iPhone 1.1.0.
3. Check the Pro screen in the other Mac apps that use `AppPro.swift`.
4. Run Sort old mail on the real mailboxes and check the result. The inboxes are sorted, the archives were not touched.
5. When 1.1.0 is live, change "seven folders" on the site to match the app.
6. Google OAuth: add `https://mailbag.jaybulb.com/auth/callback` in GCP Web client 1, move `GOOGLE_REDIRECT` and `apiBase` to the mailbag host, then submit for verification.
7. Outlook waits for a personal Microsoft account with its own directory.

## Restart prompt

```
Mailbag: check asc for the Mac 1.1.0 review (build 202612300010). Then work the next item in docs/LOOP-HANDOFF.md.
```
