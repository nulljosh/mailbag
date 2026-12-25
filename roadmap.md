# Mailbag roadmap

> Priority tier 1 (2026-10-17): live blocker, work first. Order: live blockers, ship pushes, active features, portfolio, exploratory. See docs/LOOP-HANDOFF.md.

## Blocked on Joshua
- Outlook needs a personal Microsoft account with its own directory. The current Microsoft account cannot register apps. See docs/LOOP-HANDOFF.md.

## Waiting on Apple
- Mac 1.0.1 (build 202612072300), submitted 2026-12-15 on Joshua's yes.
- iPhone 1.0 (build 202611212115), resubmitted 2026-11-21 after a 2.1 rejection.

## Open
- [ ] Better filtering, next up (Joshua, 2026-12-16). Ideas for small-business mail: let people set their own sender rules, and add Customers and Suppliers folders. (Contact-form leads now stay in the inbox. The web has two sender rules, Always keep sender and Always file to a folder. Still open: those rules in the apps, and the two new folders.)
- [ ] Run Sort old mail on the real mailboxes and check the result. The first run misfiled some iCloud mail and was partly undone, the second moved nothing, and the session fix has only been tested on one made-up email.

## Ingested 2026-10-16

## Ingested 2026-10-25

## Ingested 2026-11-13

## Ingested 2026-11-16
- [x] (Mailbag) Address some mail automatically, with the user's consent. On the web: a box, off by default, that files machine mail on each visit.
- [ ] Ingest Mac notes into the wiki. The wiki is not in this repo.

## Ingested 2026-11-23

- [ ] **Mailbag**
  - Screenshots (not yet read): `notes/attachments/2026-11-23/22799-1.png`
- [ ] **Mailbag**: Mailbag
  - Inspo
  - Screenshots (not yet read): `notes/attachments/2026-11-23/22921-1.png`

## Ingested 2026-12-17
- [ ] (Note "Mailbox") Add a feature that goes through all our mailboxes and simplifies them into a few, then addresses anything that needs addressing until the remaining mail can be archived. Done on the web: old folders merge into ours, mail that needs you stays with a link to open it, and Clear inbox brings up the next batch until none is left (iPhone too). Merging old folders is now on the iPhone (bottom of the list) and in Mac Settings for Gmail and iCloud sign-ins. Left: merging old folders in the Mac app's Mail mode, which needs Mail.app to move them.
- [ ] (Note "Mailbox") Add smart mailbox integration, and some sort of interface for the app if we need one. The Mac app now has its own smart mailboxes in Mail mode: each kind of filed mail from every account in one list. Not done: showing them in Mail's own sidebar, which Mail does not open to other apps.
- [ ] (Note "Mailbag") Why not on iOS? The App Store page on iPhone says "Not compatible with this device" and "Only on Mac". (notes/attachments/2026-12-17/24281-1.png)

## Ingested 2026-12-19
- [ ] (Note "Mailbag") App needs a splash screen.
- [x] (Note "Mailbag") Easier login with email providers. The form opens the right page at Apple (or Google in the apps), says where to tap, takes the password however it is pasted, and on the web connects by itself. Someone who types their real password is stopped before it goes anywhere.

## Ingested 2026-12-22
- [x] (Note "Mailbag") The main interface should be a to do list of all the mail that hasn't been organized and or replied to yet. On the web, iPhone and Mac the list leaves out replied mail. The app versions still need a release.
