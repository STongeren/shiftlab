# Shiftlab

An offline SOC shift simulator for training L1 and L2 analysts.

A shift is not a quiz. You get a queue of 20 to 40 incidents, a Sentinel-style workplace with real KQL and real table schemas, mail, chat with colleagues, a customer file, and a clock. Somewhere in the noise there are zero, one or two real incidents. You triage, investigate, escalate, report, and hand over. Afterwards the debrief lays the attack timeline next to yours.

Everything runs in the browser from a single folder. No server, no cloud, no data leaves the machine. All data is synthetic, generated from a seed, for a fictional telecom operator.

In het Nederlands: een offline oefenwerkplek voor SOC-analisten, gebouwd rond diensten met ruis in plaats van losse opdrachten. Zie docs/ voor het ontwerp.

## Status

Work in progress. The data generator is in place: a seeded fictional telco, eighteen Sentinel-shaped tables, decoys with truth labels, analytics rules that produce alerts and incidents grouped the way Sentinel groups them. The KQL engine runs on top of it: the operators, aggregations and functions an L1 or L2 uses, with Kusto's type rules and Sentinel's error messages, bound to the simulation clock and ingestion delay. The workplace is in place: a start screen with seed, shift start, duration and clock speed; a loading screen while the history is generated; and twelve windows in one Sentinel-dark shell: incident queue and detail (assign, severity, comments, close with classification), Logs with the KQL editor and bookmarks, entity pages, watchlists, mail with full headers, chat with colleagues and structured actions (escalate, ask for help, request the fraud desk or NOC), the ticket, the customer file with its audit trail, the knowledge base with playbooks and the Cbw cheat sheet, the notification forms, the handover and the clock with SLA timers. Every action goes to the journal. Shifts are content in a fixed format (docs/DIENST-SCHRIJVEN.md): metadata, levels 0 to 2b as switches on the same generator, injects on simulation time (mail, chat, phone call, alert, rows, source outage, late logs, prescribed replies), the attack timeline as truth, expected actions with ordering rules, a rubric per field and the debrief. The first shift is "Rustige nacht", a night with noise and no incident, on level 0 (guided tour) and level 1. The investigation state is derived from the journal; colleagues answer from it (CERT asks the seven questions it still misses before taking over, L2 hints on the levels that allow it). The grader scores correctness 50, order 30, SLA 10 and notifications 10, and the debrief puts the attack timeline next to the player's, the first quarter apart, every expected action with its why, every field next to a senior's example, the consequences, and "what do I do differently" with last time's number. Trainer mode: a panel in the shell (answer key, injects without code, observation note, dossier switch that is off by default, see docs/PRIVACY.md) and a second screen on #trainer that follows the shift over a BroadcastChannel and can pause, speed up and inject. Screenshots in docs/screens. See docs/ARCHITECTUUR.md, docs/DATAMODEL.md, docs/TIJD.md, docs/KQL.md and docs/REALISME-TODO.md.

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
