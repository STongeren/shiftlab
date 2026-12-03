# Shiftlab

An offline SOC shift simulator for training L1 and L2 analysts.

A shift is not a quiz. You get a queue of 20 to 40 incidents, a Sentinel-style workplace with real KQL and real table schemas, mail, chat with colleagues, a customer file, and a clock. Somewhere in the noise there are zero, one or two real incidents. You triage, investigate, escalate, report, and hand over. Afterwards the debrief lays the attack timeline next to yours.

Everything runs in the browser from a single folder. No server, no cloud, no data leaves the machine. All data is synthetic, generated from a seed, for a fictional telecom operator.

In het Nederlands: een offline oefenwerkplek voor SOC-analisten, gebouwd rond diensten met ruis in plaats van losse opdrachten. Zie docs/ voor het ontwerp.

## Status

Work in progress. Foundation only. See docs/ARCHITECTUUR.md and docs/DATAMODEL.md.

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

## Docs

| File | What |
|---|---|
| docs/ARCHITECTUUR.md | engine, tables, KQL, workplace, grader, debrief |
| docs/DATAMODEL.md | every table with its columns |
| docs/EIGENDOM.md | ownership and licence |
| docs/CBW.md | Dutch incident notification rules, with sources |

## Licence

All rights reserved. See LICENSE.
