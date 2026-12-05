# Shiftlab

An offline SOC shift simulator for training L1 and L2 analysts.

![The unified audit log of one mailbox: the owner's Outlook session, the owner's phone, and a third session from a hosting address that set the inbox rule](docs/screens/29-officeactivity-sessies.jpg)

Real KQL on Sentinel-shaped tables. Here one mailbox in the unified audit log: two sessions of its owner, and a third one from a hosting address that read the mail and set the rule.

![The phishing mail a colleague reported, with the original headers: SPF and DKIM pass, DMARC bestguesspass, for a lookalike domain](docs/screens/30-mail-headers.jpg)

A mailbox, a chat with colleagues and a ticket. The reported mail carries its original headers; the domain in them is the clue.

![The debrief: what follows from what was missed, next to where the expert hesitated](docs/screens/32-debrief-gevolgen.jpg)

The debrief shows what happens after the shift because of what was missed, and where an experienced analyst would have hesitated.

A shift is not a quiz. You get a queue of 20 to 40 incidents, a Sentinel-style workplace with real KQL and real table schemas, mail, chat with colleagues, a customer file, and a clock. Somewhere in the noise there are zero, one or two real incidents. You triage, investigate, escalate, report, and hand over. Afterwards the debrief lays the attack timeline next to yours.

Everything runs in the browser from a single folder. No server, no cloud, no data leaves the machine. All data is synthetic, generated from a seed, for a fictional telecom operator.

In het Nederlands: een offline oefenwerkplek voor SOC-analisten, gebouwd rond diensten met ruis in plaats van losse opdrachten. Zie docs/ voor het ontwerp.

## Status

Work in progress. The data generator is in place: a seeded fictional telco, twenty-four Sentinel-shaped tables (non-interactive sign-ins, Identity Protection risk detections, the Entra audit log and Microsoft Graph activity included), decoys with truth labels, analytics rules that produce alerts and incidents grouped the way Sentinel groups them. The KQL engine runs on top of it: the operators, aggregations and functions an L1 or L2 uses, with Kusto's type rules and Sentinel's error messages, bound to the simulation clock and ingestion delay. The workplace is in place: a start screen with seed, shift start, duration and clock speed; a loading screen while the history is generated; and twelve windows in one Sentinel-dark shell: incident queue and detail (assign, severity, comments, close with classification), Logs with the KQL editor and bookmarks, entity pages, watchlists, mail with full headers, chat with colleagues and structured actions (escalate, ask for help, request the fraud desk, the NOC or IT), the ticket, the customer file with its audit trail, the knowledge base with playbooks and the Cbw cheat sheet, the notification forms, the handover and the clock with SLA timers. Every action goes to the journal. Shifts are content in a fixed format (docs/DIENST-SCHRIJVEN.md): metadata, levels 0 to 2b as switches on the same generator, injects on simulation time (mail, chat, phone call, alert, rows, source outage, late logs, prescribed replies), the attack timeline as truth, expected actions with ordering rules, a rubric per field and the debrief. Four shifts are written. "Rustige nacht" is a night with noise and no incident on level 0 and 1; on 2a and 2b the VPN caller is the way in: a SIM swap on their business line, a password reset by SMS code to that line, and an attacker on the VPN who swaps customer SIMs through the CRM. "Donderdagochtend" (dienst B) is the demo shift on levels 0, 1, 2a and 2b: a lookalike domain phishes employees, one falls for the MFA fatigue, the attacker comes in over the VPN and takes a jump host, plants persistence and exfiltrates. "Vrijdagmiddag" runs on levels 1, 2a and 2b: a proxy phishing page takes a Finance mailbox with password and MFA, the attacker hides payment mail with an inbox rule and sends a fake bank change to accounts payable before the 16:00 payment run, and the unified audit log (OfficeActivity) arrives late, the way it does. "Zondagavond" runs on levels 0, 1, 2a and 2b: on Friday two people in Sales give an attacker's app consent to read and send their mail, through Microsoft's own sign-in page; the app reads both mailboxes over the weekend through Microsoft Graph and on Sunday evening mails customers a fake change of bank details. A password reset does not help; the grant has to go. The player sees only the shift name and a neutral briefing; what a shift is about shows in the trainer panel and the debrief. Shifts carry a cast per seed and can lay their attack into the data with a script inject using the generator’s own helpers, so the evidence sits among the noise; friction (a late forwarder, an EDR gap on one host) is a level switch. The investigation state is derived from the journal; colleagues answer from it (CERT asks the seven questions it still misses before taking over, L2 hints on the levels that allow it). The grader scores correctness 50, order 30, SLA 10 and notifications 10, and the debrief puts the attack timeline next to the player's, the first quarter apart, every expected action with its why, every field next to a senior's example, the consequences, and "what do I do differently" with last time's number. Trainer mode: a panel in the shell (answer key, injects without code, observation note, dossier switch that is off by default, see docs/PRIVACY.md) and a second screen on #trainer that follows the shift over a BroadcastChannel and can pause, speed up and inject. The workplace is keyboard-navigable with a visible focus ring, honours prefers-reduced-motion, and meets WCAG AA contrast in both colour sets (the blue of the Sentinel portal, or green, chosen on the start screen); every action is a short one-shot sound, nothing loops, and there are no pop-ups. Screenshots in docs/screens. Design and data: docs/ARCHITECTUUR.md, docs/DATAMODEL.md, docs/TIJD.md, docs/KQL.md, docs/REALISME-TODO.md. Writing a shift: docs/DIENST-SCHRIJVEN.md. Running a session: docs/TRAINER.md. Player privacy: docs/PRIVACY.md. The first measured playtest: docs/PLAYTEST-1.md. Handover and offline use: docs/HANDOVER.md. Ownership and licence: docs/EIGENDOM.md.

## Run

```
npm install
npm run dev
```

Build an offline package:

```
npm run build
```

Open `dist/index.html` directly from the file system.

## Tests

```
npm test
```

Generate one shift and write a hundred random rows per table to `tmp/samples`, with counts and timings:

```
npm run sample
```

Run the fifteen queries an analyst types most often against a generated shift and print the first rows of each:

```
npm run kql
```

Check that switching shifts frees the old one (four shifts in a row, forced GC), and time a union over every table:

```
npm run leaks
npx tsx scripts/union-timing.ts
```

Play every shift on every level over eight seeds, with a careful and a hasty bot, and print each grade:

```
SCORES=1 SWEEP=8 npx vitest run tests/playthrough- --silent=false
```

## Docs

| File                    | What                                                             |
| ----------------------- | ---------------------------------------------------------------- |
| docs/ARCHITECTUUR.md    | engine, tables, KQL, workplace, grader, debrief                  |
| docs/TIJD.md            | clocks, skew, ingestion delay, activity curve                    |
| docs/KQL.md             | the KQL subset: what works, types, semantics, how to run a query |
| docs/KQL-AFWIJKINGEN.md | where the engine knowingly differs from Kusto                    |
| docs/REALISME-TODO.md   | what still differs from a real workspace, and when it gets fixed |
| docs/DATAMODEL.md       | every table with its columns                                     |
| docs/EIGENDOM.md        | ownership and licence                                            |
| docs/CBW.md             | Dutch incident notification rules, with sources                  |
| docs/screens/           | screenshots of every window                                      |

## Licence

All rights reserved. See LICENSE.
