// The trainer's window inside the shell: seed, level and clock; the answer key
// (expected actions, tour, truth) with what is done so far; injects without
// code; the observation note; the dossier switch. Opened from the trainer strip.
import { useMemo, useState } from 'react'
import { localClock } from '../../engine/clock'
import { certQuestions, l2Hints } from '../../engine/state'
import { CHANNELS, type ChannelId } from '../model'
import { expectedFor, matchesAction, tourProgress, type Inject } from '../../shifts'
import { useInvestigation, useSession, useWorkplace } from '../store'
import { gradeFromStore } from '../debrief/grade'
import { clearDossier, loadDossier } from '../debrief/grade'

type InjectKind = 'chat' | 'mail' | 'phone' | 'alert' | 'outage'

const TABLES = [
  'SecurityEvent',
  'SigninLogs',
  'CommonSecurityLog',
  'DnsEvents',
  'DeviceProcessEvents',
  'DeviceNetworkEvents',
  'EmailEvents',
  'Syslog',
]

export function TrainerPanel() {
  const session = useSession()
  const st = useWorkplace()
  const inv = useInvestigation()
  const run = session.run
  const [kind, setKind] = useState<InjectKind>('chat')
  const [channel, setChannel] = useState<ChannelId>('soc')
  const [from, setFrom] = useState('l2')
  const [text, setText] = useState('')
  const [subject, setSubject] = useState('')
  const [caller, setCaller] = useState('')
  const [table, setTable] = useState('SigninLogs')
  const [entity, setEntity] = useState('')
  const [minutes, setMinutes] = useState(30)
  const [sent, setSent] = useState<string | null>(null)
  const [dossierShown, setDossierShown] = useState(false)

  const expected = useMemo(() => (run ? expectedFor(run.shift, run.level) : []), [run])
  const done = (id: string) => {
    const e = expected.find((x) => x.id === id)!
    const hit = st.journal.some((a) => matchesAction(a, e.match))
    return e.forbidden ? !hit : hit
  }
  const tourDone = run ? tourProgress(run.tourSteps, st.journal) : []
  const grade = useMemo(() => (st.answerKey ? gradeFromStore(st) : null), [st, st.answerKey])
  const questions = certQuestions(inv)
  const hints = l2Hints(inv)

  const fire = () => {
    const id = `t${Date.now().toString(36)}`
    let inject: Inject
    if (kind === 'chat') {
      if (!text.trim()) return
      inject = {
        id,
        kind: 'chat',
        atMin: 0,
        channel,
        from: { role: from as 'l2' },
        text: text.trim(),
      }
    } else if (kind === 'mail') {
      if (!subject.trim() || !text.trim()) return
      inject = {
        id,
        kind: 'mail',
        atMin: 0,
        from: { role: from as 'l2' },
        subject: subject.trim(),
        body: text.trim(),
        mailKind: 'internal',
      }
    } else if (kind === 'phone') {
      if (!caller.trim() || !text.trim()) return
      inject = {
        id,
        kind: 'phone',
        atMin: 0,
        caller: caller.trim(),
        callerRole: 'beller',
        transcript: text
          .split('\n')
          .map((l) => l.trim())
          .filter(Boolean),
      }
    } else if (kind === 'alert') {
      if (!entity.trim()) return
      inject = {
        id,
        kind: 'alert',
        atMin: 0,
        rule: {
          id: 'TR-001',
          name: subject.trim() || 'Trainer alert',
          severity: 'Medium',
          tactics: ['Execution'],
          techniques: ['T1059'],
          description: text.trim() || 'Alert ingebracht door de trainer.',
          query: `${table}\n| where TimeGenerated > ago(1h)`,
        },
        compromisedEntity: entity.trim(),
        entities: [
          entity.includes('@')
            ? { Type: 'account', Name: entity.split('@')[0], UPNSuffix: entity.split('@')[1] }
            : /^\d+\.\d+\.\d+\.\d+$/.test(entity)
              ? { Type: 'ip', Address: entity }
              : { Type: 'host', HostName: entity },
        ],
        table,
        startMin: -5,
        endMin: -1,
      }
    } else {
      inject = {
        id,
        kind: 'outage',
        atMin: 0,
        table,
        fromMin: 0,
        toMin: minutes,
        reason: text.trim() || 'bronuitval door de trainer',
      }
    }
    st.trainerInject(inject)
    setSent(`${kind} ${localClock(st.clock.now, false)}`)
    setText('')
  }

  return (
    <>
      <div className="h">
        <h1>Trainer</h1>
        <span className="sub">
          {run
            ? `${run.shift.meta.name}${run.shift.meta.topic ? ` (${run.shift.meta.topic})` : ''}, niveau ${run.level}`
            : 'geen dienst'}
          , seed {session.options.seed}, {st.journal.filter((a) => a.kind !== 'window.open').length}{' '}
          handelingen
        </span>
        <span className="grow" />
        <label className="chk">
          <input
            type="checkbox"
            checked={st.answerKey}
            onChange={(e) => st.setAnswerKey(e.target.checked)}
          />{' '}
          Antwoordsleutel
        </label>
        <label className="chk" title="Standaard uit. Zie docs/PRIVACY.md.">
          <input
            type="checkbox"
            checked={st.dossier}
            onChange={(e) => st.setDossier(e.target.checked)}
          />{' '}
          Dossier
        </label>
      </div>
      <div className="cols" style={{ gridTemplateColumns: '1fr 1fr 1fr' }}>
        <section className="pane">
          <div className="pane-h">Antwoordsleutel</div>
          <div className="pane-b scroll">
            {!st.answerKey ? (
              <div className="muted">
                Uit. Zet de sleutel aan om verwachte handelingen, waarheid en de score tot nu te
                zien.
              </div>
            ) : (
              <>
                {grade && (
                  <div className="muted" style={{ marginBottom: 8 }}>
                    Tot nu: {grade.total} van 100 (juistheid {grade.correctness.score}, volgorde{' '}
                    {grade.order.score}, snelheid {grade.speed.score}, meldingen{' '}
                    {grade.notifications.score}).
                  </div>
                )}
                <div className="pane-sub">Verwachte handelingen</div>
                {expected.map((e) => (
                  <div key={e.id} className={`exp${done(e.id) ? '' : ' miss'}`}>
                    <span className={`mark ${done(e.id) ? 'ok' : 'miss'}`}>
                      {done(e.id) ? 'ja' : 'nog niet'}
                    </span>
                    <div>
                      {e.label}
                      {e.forbidden && <span className="faint"> (niet doen)</span>}
                    </div>
                  </div>
                ))}
                {run && run.tourSteps.length > 0 && (
                  <>
                    <div className="pane-sub">Rondleiding</div>
                    {run.tourSteps.map((t, i) => (
                      <div key={t.window} className={`exp${tourDone[i] ? '' : ' miss'}`}>
                        <span className={`mark ${tourDone[i] ? 'ok' : 'miss'}`}>
                          {tourDone[i] ? 'ja' : 'nog niet'}
                        </span>
                        <div>
                          <span className="faint">{t.window}</span> {t.task}
                        </div>
                      </div>
                    ))}
                  </>
                )}
                {run && run.shift.incidents.length > 0 && (
                  <>
                    <div className="pane-sub">Waarheid</div>
                    {run.shift.incidents.map((inc) => (
                      <div key={inc.id} style={{ marginBottom: 6 }}>
                        <b>{inc.title}</b> <span className="faint">{inc.entry}</span>
                        {inc.timeline.map((s) => (
                          <div key={s.id} className="small">
                            +{s.atMin} min {s.technique.id} {s.what}
                          </div>
                        ))}
                      </div>
                    ))}
                  </>
                )}
              </>
            )}
          </div>
        </section>
        <section className="pane">
          <div className="pane-h">Wat de collega's zien</div>
          <div className="pane-b scroll">
            <div className="pane-sub">De zeven vragen van CERT</div>
            {questions.map((q) => (
              <div key={q.id} className={`exp${q.answered ? '' : ' miss'}`}>
                <span className={`mark ${q.answered ? 'ok' : 'miss'}`}>
                  {q.answered ? 'ja' : 'open'}
                </span>
                <div>
                  {q.question}
                  {!q.answered && <div className="muted small">{q.how}</div>}
                </div>
              </div>
            ))}
            <div className="pane-sub">Wat L2 nu zou zeggen</div>
            {hints.length === 0 ? (
              <div className="muted">Niets; de speler is op koers.</div>
            ) : (
              hints.map((h, i) => (
                <div key={i} className="small" style={{ marginBottom: 4 }}>
                  {h}
                </div>
              ))
            )}
            <div className="pane-sub">Bekeken</div>
            <div className="small muted">
              Tabellen: {Object.keys(inv.tablesSearched).join(', ') || 'geen'}. Entiteiten:{' '}
              {inv.entities.map((e) => e.value).join(', ') || 'geen'}. Bookmarks: {inv.bookmarks}.
              Verzoeken: {inv.requests.length}.
            </div>
          </div>
        </section>
        <section className="pane">
          <div className="pane-h">Inject en notitie</div>
          <div className="pane-b scroll">
            <div className="form">
              <span className="seg">
                {(['chat', 'mail', 'phone', 'alert', 'outage'] as InjectKind[]).map((k) => (
                  <button key={k} className={kind === k ? 'on' : ''} onClick={() => setKind(k)}>
                    {k === 'chat'
                      ? 'Chat'
                      : k === 'mail'
                        ? 'Mail'
                        : k === 'phone'
                          ? 'Telefoon'
                          : k === 'alert'
                            ? 'Alert'
                            : 'Bronuitval'}
                  </button>
                ))}
              </span>
              {(kind === 'chat' || kind === 'mail') && (
                <div className="row">
                  {kind === 'chat' && (
                    <select
                      className="select"
                      value={channel}
                      onChange={(e) => setChannel(e.target.value as ChannelId)}
                    >
                      {CHANNELS.map((c) => (
                        <option key={c.id} value={c.id}>
                          #{c.name}
                        </option>
                      ))}
                    </select>
                  )}
                  <select className="select" value={from} onChange={(e) => setFrom(e.target.value)}>
                    {[
                      ['l2', session.roster.l2.name],
                      ['lead', session.roster.lead.name],
                      ['cert', session.roster.cert.name],
                      ['noc', session.roster.noc[0].name],
                      ['change', session.roster.change.name],
                      ['fraud', session.roster.fraud[0].name],
                      ['servicedesk', session.roster.servicedesk[0].name],
                    ].map(([v, l]) => (
                      <option key={v} value={v}>
                        {l}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              {(kind === 'mail' || kind === 'alert') && (
                <input
                  className="input"
                  placeholder={kind === 'mail' ? 'Onderwerp' : 'Naam van de alert'}
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                />
              )}
              {kind === 'phone' && (
                <input
                  className="input"
                  placeholder="Beller (naam, functie)"
                  value={caller}
                  onChange={(e) => setCaller(e.target.value)}
                />
              )}
              {(kind === 'alert' || kind === 'outage') && (
                <div className="row">
                  <select
                    className="select"
                    value={table}
                    onChange={(e) => setTable(e.target.value)}
                  >
                    {TABLES.map((t) => (
                      <option key={t}>{t}</option>
                    ))}
                  </select>
                  {kind === 'alert' ? (
                    <input
                      className="input"
                      placeholder="Entiteit: upn, host of IP"
                      value={entity}
                      onChange={(e) => setEntity(e.target.value)}
                    />
                  ) : (
                    <input
                      className="input"
                      type="number"
                      min={1}
                      max={480}
                      value={minutes}
                      onChange={(e) => setMinutes(Number(e.target.value))}
                      title="Minuten simtijd"
                    />
                  )}
                </div>
              )}
              <textarea
                className="textarea"
                rows={kind === 'phone' ? 5 : 3}
                placeholder={
                  kind === 'chat'
                    ? 'Bericht'
                    : kind === 'mail'
                      ? 'Tekst van de mail'
                      : kind === 'phone'
                        ? 'Transcript, een regel per zin'
                        : kind === 'alert'
                          ? 'Omschrijving van de alert'
                          : 'Reden (komt in de debrief)'
                }
                value={text}
                onChange={(e) => setText(e.target.value)}
              />
              <div className="row">
                <button className="btn primary" onClick={fire}>
                  Nu inbrengen
                </button>
                {sent && <span className="saved-mark">ingebracht: {sent}</span>}
              </div>
            </div>
            <div className="pane-sub">Observatienotitie</div>
            <textarea
              className="textarea"
              rows={4}
              value={st.trainerNote}
              onChange={(e) => st.setTrainerNote(e.target.value)}
              placeholder="Los van de score. Alleen bewaard als het dossier aan staat."
            />
            {st.dossier && (
              <div style={{ marginTop: 8 }}>
                <button className="btn sm" onClick={() => setDossierShown(!dossierShown)}>
                  Dossier van {session.player.name} ({loadDossier(session.player.name).length})
                </button>{' '}
                <button
                  className="btn sm danger"
                  onClick={() => {
                    clearDossier(session.player.name)
                    setDossierShown(false)
                  }}
                >
                  Wissen
                </button>
                {dossierShown &&
                  loadDossier(session.player.name).map((d, i) => (
                    <div key={i} className="small" style={{ marginTop: 4 }}>
                      {new Date(d.at).toLocaleDateString('nl-NL')} {d.shift} niveau {d.level}:{' '}
                      {d.total} van 100
                      {d.note && <div className="muted">{d.note}</div>}
                    </div>
                  ))}
              </div>
            )}
          </div>
        </section>
      </div>
    </>
  )
}
