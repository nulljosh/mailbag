# Mailbag roadmap

> Priority tier 1 (2026-10-17): live blocker, work first. Order: live blockers, ship pushes, active features, portfolio, exploratory. See docs/LOOP-HANDOFF.md.

## Blocked on Joshua
- Outlook needs a personal Microsoft account with its own directory. The current Microsoft account cannot register apps. See docs/LOOP-HANDOFF.md.

## Live on the stores (App Store Connect, read 2026-12-28)
- Mac 1.0.1 (build 202612072300) is live. Submitted 2026-12-15 on Joshua's yes.
- iPhone 1.0 (build 202611212115) is live. Resubmitted 2026-11-21 after a 2.1 rejection.

## Open
- [x] Better filtering, next up (Joshua, 2026-12-16). Contact-form leads stay in the inbox. The web, iPhone and Mac have two sender rules, Always keep sender and Always file to a folder, and those rules can file to Customers and Suppliers. The app versions still need a release.
- [ ] Run Sort old mail on the real mailboxes and check the result. The first run misfiled some iCloud mail and was partly undone, the second moved nothing, and the session fix has not run on real mail. `test.js` now sends more made-up mail through it first, as Joshua asked.

## Ingested 2026-10-16

## Ingested 2026-10-25

## Ingested 2026-11-13

## Ingested 2026-11-16
- [ ] Ingest Mac notes into the wiki. The wiki is not in this repo.

## Ingested 2026-11-23

- [ ] **Mailbag**
  - Screenshots (not yet read): `notes/attachments/2026-11-23/22799-1.png`
- [ ] **Mailbag**: Mailbag
  - Inspo
  - Screenshots (not yet read): `notes/attachments/2026-11-23/22921-1.png`

## Ingested 2026-12-17
- [ ] (Note "Mailbox") Add a feature that goes through all our mailboxes and simplifies them into a few, then addresses anything that needs addressing until the remaining mail can be archived. Done on the web: old folders merge into ours, mail that needs you stays with a link to open it, and Clear inbox brings up the next batch until none is left (iPhone too). Merging old folders is now on the iPhone (bottom of the list) and in Mac Settings for Gmail and iCloud sign-ins. Mac Mail mode merges Mail.app's old mailboxes in Mac Settings (`MacMail.merge`), written but not built or run yet; it needs a new Mac version. Mail that needs you also has Write a reply, a started answer you finish and send yourself (`replyDraft` in `worker.js`). The iPhone and Mac need a new version for it.
- [ ] (Note "Mailbag") Why not on iOS? The App Store page on iPhone says "Not compatible with this device" and "Only on Mac". (notes/attachments/2026-12-17/24281-1.png)

## Ingested 2026-12-19
- [ ] (Note "Mailbag") App needs a splash screen.

## Ingested 2026-12-22
