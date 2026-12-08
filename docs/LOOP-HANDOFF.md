# Mailbag loop handoff (2026-12-07, evening)

## What the loop is

No loop is live. The October QA loop (landing, iPhone and Mac screenshots until A+) was stopped when the Mac app went live. This file is the state to pick up from.

## Where things stand

- Mac 1.0 is live on the Mac App Store as Mailbag since 2026-11-17. Its store description still says Hagaki until 1.0.1 ships.
- iPhone 1.0 (build 202611212115) is WAITING_FOR_REVIEW, not accepted yet. Its description was corrected in place from Hagaki to Mailbag on 2026-12-07, which Apple allows while it waits. No appeal was sent and none is needed.
- Mac 1.0.1 (build 202612072300) is uploaded, staged, validates with 0 errors, and is in PREPARE_FOR_SUBMISSION. It is NOT submitted. It carries the Mail.app inbox count fix in `ios/App/MacMail.swift`, which compiles but has not been tried on a real inbox yet.
- The weekly submission gate is blocked: only one submission goes in a week. It opens the evening of 2026-12-14 Pacific if nothing else is submitted first.
- Government mail (gc.ca, canada.ca, gov.*) is never filed into a folder. Fixed in `worker.js` and deployed.
- Landing: rebuilt in the Joshua Tree look (dunes hero, the live inbox in it, a demo with a Clear inbox button that works signed out, Mac App Store links). Live at mailbag.jaybulb.com.
- The README and the GitHub description point to the Mac App Store, and the old hosts are now jaybulb.com.
- Google OAuth: the Mailbag callback is not yet in GCP Web client 1, and the app is not submitted for verification.
- Outlook: parked. It needs a personal Microsoft account with its own directory.
- The glass icon and Inter-based fonts from the October loop were meant for the next store build. Check what 1.0.1 actually carries before calling them shipped.

## Next, in order

1. Submit Mac 1.0.1 (build 202612072300) on 2026-12-14, or sooner on Joshua's explicit yes for Mailbag. Re-read its state from `asc` first, and do not submit anything else that week.
2. Watch the iPhone 1.0 review. Report any Apple message to Joshua; reply to Apple only on his yes.
3. Once 1.0.1 is on the Mac, try the inbox count on a real inbox: the filed and archived tally should match what Mail.app actually moved.
4. Google OAuth: add `https://mailbag.jaybulb.com/auth/callback` in GCP Web client 1, move `GOOGLE_REDIRECT` and `apiBase` to the mailbag host, then submit for verification to lift the unverified-app warning and the 100-user cap.
5. Outlook waits for a personal Microsoft account with its own directory. Then `az login`, register the Entra app, make a secret, `wrangler secret put` both values, deploy, and test on a real mailbox.

## Restart prompt

```
Mailbag: check asc for Mac 1.0.1 (build 202612072300) and the iPhone 1.0 review. Submit 1.0.1 only if it is 2026-12-14 or later Pacific, or Joshua has said yes. Then work the next item in docs/LOOP-HANDOFF.md.
```
