// Notifications: Cbw early warning (three required fields from art. 26 lid 2,
// four optional from Cbb art. 24), the 72-hour notification (art. 27 lid 1)
// and the AVG breach notification (art. 33 lid 3). Each with the moment of
// awareness, which starts the clocks.
import { useState } from 'react'
import { duration, localIso } from '../../engine/clock'
import type { YesNoUnknown } from '../model'
import { useNow, useWorkplace } from '../store'

const HOUR = 3_600_000

function toLocalInput(ms: number | null): string {
  if (!ms) return ''
  return localIso(ms).slice(0, 16).replace(' ', 'T')
}

function fromLocalInput(v: string): number | null {
  if (!v) return null
  // Interpret as Amsterdam time: find the UTC instant whose Amsterdam rendering matches.
  const guess = Date.parse(`${v}:00Z`)
  for (const offset of [1, 2, 0]) {
    const ms = guess - offset * HOUR
    if (localIso(ms).slice(0, 16).replace(' ', 'T') === v) return ms
  }
  return guess - HOUR
}

function Aware({
  value,
  onChange,
  now,
}: {
  value: number | null
  onChange: (ms: number | null) => void
  now: number
}) {
  return (
    <label>
      <span className="req">
        <b>Tijdstip van kennisneming</b>{' '}
        <span className="faint">Amsterdam. Vanaf hier loopt de termijn.</span>
      </span>
      <span style={{ display: 'flex', gap: 6 }}>
        <input
          className="input"
          type="datetime-local"
          value={toLocalInput(value)}
          onChange={(e) => onChange(fromLocalInput(e.target.value))}
        />
        <button className="btn sm" onClick={() => onChange(now)}>
          Nu
        </button>
      </span>
    </label>
  )
}

function YNU({ value, onChange }: { value: YesNoUnknown; onChange: (v: YesNoUnknown) => void }) {
  return (
    <span className="seg">
      {(['ja', 'nee', 'onbekend'] as YesNoUnknown[]).map((v) => (
        <button key={v} className={value === v ? 'on' : ''} onClick={() => onChange(v)}>
          {v}
        </button>
      ))}
    </span>
  )
}

function Deadline({
  awareAt,
  hours,
  now,
  submittedAt,
}: {
  awareAt: number | null
  hours: number
  now: number
  submittedAt: number | null
}) {
  if (!awareAt) return <span className="muted small">Termijn loopt vanaf kennisneming.</span>
  const due = awareAt + hours * HOUR
  const left = due - (submittedAt ?? now)
  return (
    <span
      className="small"
      style={{
        color: left < 0 ? 'var(--high-text)' : left < 2 * HOUR ? 'var(--medium)' : 'var(--text-2)',
      }}
    >
      {submittedAt
        ? `Ingediend ${localIso(submittedAt)} met ${duration(left)} ${left < 0 ? 'te laat' : 'over'}.`
        : `Uiterlijk ${localIso(due)} Amsterdam, nog ${duration(left)}${left < 0 ? ' te laat' : ''}.`}
    </span>
  )
}

export function NotifyWindow() {
  const now = useNow()
  const n = useWorkplace((s) => s.notifications)
  const setN = useWorkplace((s) => s.setNotifications)
  const submit = useWorkplace((s) => s.submitNotification)
  const [tab, setTab] = useState<'early' | '72' | 'avg'>('early')
  const e = n.cbwEarly
  const l = n.cbw72
  const a = n.avg
  const setE = (p: Partial<typeof e>) => setN({ cbwEarly: { ...e, ...p } })
  const setL = (p: Partial<typeof l>) => setN({ cbw72: { ...l, ...p } })
  const setA = (p: Partial<typeof a>) => setN({ avg: { ...a, ...p } })
  const ro = (submitted: number | null) => (submitted ? { disabled: true } : {})

  return (
    <>
      <div className="h">
        <h1>Meldingen</h1>
        <span className="sub">
          simulatie van het NCSC-meldpunt en het AP-formulier. Velden letterlijk uit de wet, bron in
          de kennisbank.
        </span>
        <span className="grow" />
        <span className="seg">
          <button className={tab === 'early' ? 'on' : ''} onClick={() => setTab('early')}>
            Cbw vroegtijdige waarschuwing{e.submittedAt ? ' (ingediend)' : ''}
          </button>
          <button className={tab === '72' ? 'on' : ''} onClick={() => setTab('72')}>
            Cbw melding 72 uur{l.submittedAt ? ' (ingediend)' : ''}
          </button>
          <button className={tab === 'avg' ? 'on' : ''} onClick={() => setTab('avg')}>
            AVG-datalek{a.submittedAt ? ' (ingediend)' : ''}
          </button>
        </span>
      </div>
      <section className="pane">
        <div className="pane-b scroll">
          {tab === 'early' && (
            <div className="form" style={{ maxWidth: 980 }}>
              <div className="muted small">
                Cbw art. 26: onverwijld, uiterlijk 24 uur na kennisneming, aan CSIRT (NCSC) en
                bevoegde autoriteit. Drie verplichte onderdelen (lid 2), vier "zo mogelijk" (Cbb
                art. 24).{' '}
                <Deadline awareAt={e.awareAt} hours={24} now={now} submittedAt={e.submittedAt} />
              </div>
              <Aware value={e.awareAt} onChange={(ms) => setE({ awareAt: ms })} now={now} />
              <div className="row" style={{ gridTemplateColumns: '1fr 1fr' }}>
                <label>
                  <span className="req">
                    <b>
                      a. Vermoedelijk veroorzaakt door een onrechtmatige of kwaadwillige handeling
                    </b>
                  </span>
                  <YNU value={e.unlawful} onChange={(v) => setE({ unlawful: v })} />
                  <textarea
                    className="textarea"
                    rows={2}
                    placeholder="Waarop baseer je dat"
                    value={e.unlawfulNote}
                    onChange={(ev) => setE({ unlawfulNote: ev.target.value })}
                    {...ro(e.submittedAt)}
                  />
                </label>
                <label>
                  <span className="req">
                    <b>b. Kan grensoverschrijdende gevolgen hebben</b>
                  </span>
                  <YNU value={e.crossBorder} onChange={(v) => setE({ crossBorder: v })} />
                  <textarea
                    className="textarea"
                    rows={2}
                    placeholder="Welke andere landen of entiteiten"
                    value={e.crossBorderNote}
                    onChange={(ev) => setE({ crossBorderNote: ev.target.value })}
                    {...ro(e.submittedAt)}
                  />
                </label>
              </div>
              <div className="row" style={{ gridTemplateColumns: '1fr 1fr 1fr 1fr' }}>
                <label>
                  <span className="req">
                    <b>c. Functionaris: naam</b>
                  </span>
                  <input
                    className="input"
                    value={e.contactName}
                    onChange={(ev) => setE({ contactName: ev.target.value })}
                    {...ro(e.submittedAt)}
                  />
                </label>
                <label>
                  <span>Functie</span>
                  <input
                    className="input"
                    value={e.contactRole}
                    onChange={(ev) => setE({ contactRole: ev.target.value })}
                    {...ro(e.submittedAt)}
                  />
                </label>
                <label>
                  <span className="req">Telefoon</span>
                  <input
                    className="input"
                    value={e.contactPhone}
                    onChange={(ev) => setE({ contactPhone: ev.target.value })}
                    {...ro(e.submittedAt)}
                  />
                </label>
                <label>
                  <span>E-mail</span>
                  <input
                    className="input"
                    value={e.contactEmail}
                    onChange={(ev) => setE({ contactEmail: ev.target.value })}
                    {...ro(e.submittedAt)}
                  />
                </label>
              </div>
              <div className="muted small" style={{ marginTop: 4 }}>
                Zo mogelijk (Cbb art. 24)
              </div>
              <div className="row" style={{ gridTemplateColumns: '1fr 1fr' }}>
                <label>
                  <span>a. Vermoedelijk tijdstip van aanvang</span>
                  <input
                    className="input"
                    placeholder="datum en tijd, UTC of Amsterdam erbij"
                    value={e.startTime}
                    onChange={(ev) => setE({ startTime: ev.target.value })}
                    {...ro(e.submittedAt)}
                  />
                </label>
                <label>
                  <span>c. Prognose van de hersteltijd</span>
                  <input
                    className="input"
                    value={e.recoveryEstimate}
                    onChange={(ev) => setE({ recoveryEstimate: ev.target.value })}
                    {...ro(e.submittedAt)}
                  />
                </label>
                <label>
                  <span>b. Aard en merkbare gevolgen</span>
                  <textarea
                    className="textarea"
                    rows={3}
                    value={e.natureAndImpact}
                    onChange={(ev) => setE({ natureAndImpact: ev.target.value })}
                    {...ro(e.submittedAt)}
                  />
                </label>
                <label>
                  <span>d. Genomen of voorgenomen maatregelen</span>
                  <textarea
                    className="textarea"
                    rows={3}
                    value={e.measures}
                    onChange={(ev) => setE({ measures: ev.target.value })}
                    {...ro(e.submittedAt)}
                  />
                </label>
              </div>
              <div>
                <button
                  className="btn primary"
                  disabled={!!e.submittedAt}
                  onClick={() => submit('cbwEarly')}
                >
                  {e.submittedAt ? 'Ingediend' : 'Indienen bij het meldpunt (simulatie)'}
                </button>
              </div>
            </div>
          )}
          {tab === '72' && (
            <div className="form" style={{ maxWidth: 980 }}>
              <div className="muted small">
                Cbw art. 27 lid 1: onverwijld, uiterlijk 72 uur na kennisneming. Volgt op de
                vroegtijdige waarschuwing.{' '}
                <Deadline awareAt={e.awareAt} hours={72} now={now} submittedAt={l.submittedAt} />
              </div>
              <label>
                <span>
                  a. Indien van toepassing: update van de informatie uit de vroegtijdige
                  waarschuwing
                </span>
                <textarea
                  className="textarea"
                  rows={3}
                  value={l.update}
                  onChange={(ev) => setL({ update: ev.target.value })}
                  {...ro(l.submittedAt)}
                />
              </label>
              <label>
                <span>
                  b. Initiële beoordeling van het significante incident, met inbegrip van de ernst
                  en de gevolgen
                </span>
                <textarea
                  className="textarea"
                  rows={4}
                  value={l.assessment}
                  onChange={(ev) => setL({ assessment: ev.target.value })}
                  {...ro(l.submittedAt)}
                />
              </label>
              <label>
                <span>c. Indien beschikbaar: de indicatoren voor aantasting</span>
                <textarea
                  className="textarea mono"
                  rows={3}
                  placeholder="IP-adressen, domeinen, hashes, accounts"
                  value={l.iocs}
                  onChange={(ev) => setL({ iocs: ev.target.value })}
                  {...ro(l.submittedAt)}
                />
              </label>
              <label>
                <span>
                  d. Informatie waarmee CSIRT en bevoegde autoriteit eventuele grensoverschrijdende
                  gevolgen kunnen bepalen
                </span>
                <textarea
                  className="textarea"
                  rows={3}
                  value={l.crossBorderInfo}
                  onChange={(ev) => setL({ crossBorderInfo: ev.target.value })}
                  {...ro(l.submittedAt)}
                />
              </label>
              <div>
                <button
                  className="btn primary"
                  disabled={!!l.submittedAt || !e.submittedAt}
                  onClick={() => submit('cbw72')}
                >
                  {l.submittedAt ? 'Ingediend' : 'Indienen (simulatie)'}
                </button>
                {!e.submittedAt && (
                  <span className="muted small" style={{ marginLeft: 10 }}>
                    Eerst de vroegtijdige waarschuwing.
                  </span>
                )}
              </div>
            </div>
          )}
          {tab === 'avg' && (
            <div className="form" style={{ maxWidth: 980 }}>
              <div className="muted small">
                AVG art. 33: aan de Autoriteit Persoonsgegevens zonder onredelijke vertraging en
                indien mogelijk uiterlijk 72 uur na kennisneming, tenzij waarschijnlijk geen risico.
                Staat los van de Cbw-melding.{' '}
                <Deadline awareAt={a.awareAt} hours={72} now={now} submittedAt={a.submittedAt} />
              </div>
              <Aware value={a.awareAt} onChange={(ms) => setA({ awareAt: ms })} now={now} />
              <label>
                <span className="req">a. Aard van de inbreuk in verband met persoonsgegevens</span>
                <textarea
                  className="textarea"
                  rows={3}
                  value={a.nature}
                  onChange={(ev) => setA({ nature: ev.target.value })}
                  {...ro(a.submittedAt)}
                />
              </label>
              <div className="row" style={{ gridTemplateColumns: '1fr 1fr' }}>
                <label>
                  <span>
                    Waar mogelijk: categorieën van betrokkenen en persoonsgegevensregisters
                  </span>
                  <input
                    className="input"
                    value={a.categories}
                    onChange={(ev) => setA({ categories: ev.target.value })}
                    {...ro(a.submittedAt)}
                  />
                </label>
                <label>
                  <span>Bij benadering: aantal betrokkenen en registers</span>
                  <input
                    className="input"
                    value={a.count}
                    onChange={(ev) => setA({ count: ev.target.value })}
                    {...ro(a.submittedAt)}
                  />
                </label>
              </div>
              <label>
                <span className="req">
                  b. Naam en contactgegevens van de functionaris voor gegevensbescherming of een
                  ander contactpunt
                </span>
                <input
                  className="input"
                  value={a.contact}
                  onChange={(ev) => setA({ contact: ev.target.value })}
                  {...ro(a.submittedAt)}
                />
              </label>
              <label>
                <span className="req">c. Waarschijnlijke gevolgen van de inbreuk</span>
                <textarea
                  className="textarea"
                  rows={3}
                  value={a.consequences}
                  onChange={(ev) => setA({ consequences: ev.target.value })}
                  {...ro(a.submittedAt)}
                />
              </label>
              <label>
                <span className="req">
                  d. Voorgestelde of genomen maatregelen, waaronder beperking van de eventuele
                  nadelige gevolgen
                </span>
                <textarea
                  className="textarea"
                  rows={3}
                  value={a.measures}
                  onChange={(ev) => setA({ measures: ev.target.value })}
                  {...ro(a.submittedAt)}
                />
              </label>
              <div>
                <button
                  className="btn primary"
                  disabled={!!a.submittedAt}
                  onClick={() => submit('avg')}
                >
                  {a.submittedAt ? 'Ingediend' : 'Indienen bij de AP (simulatie)'}
                </button>
              </div>
            </div>
          )}
        </div>
      </section>
    </>
  )
}
