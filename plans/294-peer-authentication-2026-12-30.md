# Plan 294 — Authenticate WebRTC peers and align room privacy (#1456)

Status: **Open** — planning / re-audit complete; implementation not started.

## Re-audit finding (2026-12-30)

The issue was written against `8ab3fe1e` and is **stale**. Re-audited against
current `main` (`5273f836`):

- **Already present:** `src/lib/sync/invite.ts` generates 128-bit random room ids
  (`generateRoomId`, `ROOM_ID_BYTES = 16`) and versioned `dks1.` invite tokens
  (`createInvite`/`parseInvite`) that carry only `roomId` + timestamps and **never**
  a password or room name. The "six-character human-readable code" and "room name in
  invite data" the issue cites no longer exist in `invite.ts`.
- **Real current gaps confirmed:**
  - `handleJoin` (`src/components/studio/views/sync-view.tsx:225-260`) joins with a
    **blank password** (unencrypted) unconditionally — no gate when at-rest
    encryption is active (acceptance criterion 5).
  - Presence names/peer IDs are self-asserted and labeled "Identity" without
    disclosing they are not account-backed (`sync-connection-panel.tsx`,
    `src/lib/sync/presence.ts`).
  - No device identity keys, peer fingerprints, or invited/trusted/revoked trust
    states; no membership snapshots or authorization events.
  - `__syncOrigin` (from #1448/#1509) is an unauthenticated ownership hint, not peer
    authentication — this issue is the follow-up that authenticates it.

## Goal

Give WebRTC collaborators authenticated, non-guessable membership and an explicit
trust transition, and require a conscious privacy choice when local at-rest
encryption and room protection differ. Coordinates with #1448 (scope isolation) —
a scoped subset is only as private as its authenticated receivers.

## Decomposition (waves)

| Wave | Goal | Notes |
| --- | --- | --- |
| 0 | Re-audit + ADR 065 | Record current state vs. issue; decide 256-bit capability ids vs. existing 128-bit, device-key model, trust-state machine. **This plan is the re-audit; ADR 065 is the next artifact.** |
| 1 | Blank-password gating when at-rest encryption is active | Gate join/rejoin/auto-join of unencrypted rooms behind an explicit privacy acknowledgment; all choices retain local access offline. Most contained slice; confirmed gap. |
| 2 | Honest presence labeling | Label self-asserted legacy presence vs. authenticated names; disclose public-signaling consequences. |
| 3 | Device identity keys + peer fingerprints + trust states | invited/trusted/revoked; fingerprint comparison; name-change/duplicate indication; persisted authorized identity. |
| 4 | Membership snapshots + authorization events | Through the existing bounded sync history; stop revoked peers receiving new grants; document/test read-forward limits if Y-WebRTC cannot evict immediately. |
| 5 | Capability-id entropy + legacy mode | Default new rooms to verified-invite mode; opt-in visibly-weaker legacy mode; no irreversible migration without preview/backup/local-only fallback. |
| 6 | Tests | Property tests (generation/validation/tampering/expiry); browser tests (trusted invite/accept, MITM/wrong-key, revocation/rejoin, encrypted-workspace interop, mobile presence). |

## Non-goals (from issue)

No central account dependency, federation service, mandatory always-online
revocation server, or claim that a display name alone is identity. Authenticated
identity is not content encryption — a known peer can still see whatever the user
selected for sharing under #1448.

## Close criteria

- [ ] ADR 065 written, registered in INDEX, `pnpm run docs:check` green.
- [ ] Each wave lands as its own PR with fail-first tests (LESSON-041) and a
      mandatory post-CI review.
- [ ] Issue #1456 acceptance criteria re-checked against current code as each wave
      lands (the issue is stale; criteria may need restating).
