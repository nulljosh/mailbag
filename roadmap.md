# Mailbag roadmap

> Priority tier 1 (2026-10-17): live blocker, work first. Order: live blockers, ship pushes, active features, portfolio, exploratory. See docs/LOOP-HANDOFF.md.

## Blocked on Joshua
- Outlook needs a personal Microsoft account with its own directory. The school account cannot register apps. See docs/LOOP-HANDOFF.md.

## Ingested 2026-10-16

## Ingested 2026-10-25
- [ ] Submit the next Mac build with Mail.app mode: needs `asc web auth login` (throttled until 12:20Z). Put a justification for the `temporary-exception.apple-events` com.apple.mail entitlement in the review notes (it reads Mail inboxes, sends only sender and subject to /api/sort, files into Mailbag/ folders). Expect a possible entitlement push-back; fallback is a Direct download build.

## Ingested 2026-11-13
- [ ] Note: "Mailbag ?". Report its review status. Last known (root roadmap, 2026-11-08): waiting on Apple. Could not re-pull today: the asc API is blocked by an unaccepted Apple agreement (see vault blocked-on-joshua.md).
