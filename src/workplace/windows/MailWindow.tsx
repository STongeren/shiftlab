// The SOC mailbox: list, reading pane with full headers on demand, reply and
// forward. The list and the body scroll; nothing else does.
import { useMemo, useState } from 'react'
import { localShort, utcIso } from '../../engine/clock'
import { Icon } from '../icons'
import type { Mail } from '../model'
import { useSession, useWorkplace } from '../store'

export function MailWindow() {
  const session = useSession()
  const mails = useWorkplace((s) => s.mails)
  const folder = useWorkplace((s) => s.mailFolder)
  const setFolder = useWorkplace((s) => s.setMailFolder)
  const focus = useWorkplace((s) => s.mailFocus)
  const focusMail = useWorkplace((s) => s.focusMail)
  const sendMail = useWorkplace((s) => s.sendMail)
  const pulse = useWorkplace((s) => s.pulse)
  const [showHeaders, setShowHeaders] = useState(false)
  const [compose, setCompose] = useState<{
    to: string
    subject: string
    body: string
    inReplyTo: string | null
  } | null>(null)
  const [search, setSearch] = useState('')

  const list = useMemo(() => {
    const s = search.trim().toLowerCase()
    return mails
      .filter((m) => m.folder === folder)
      .filter(
        (m) =>
          !s ||
          m.subject.toLowerCase().includes(s) ||
          m.from.toLowerCase().includes(s) ||
          m.fromName.toLowerCase().includes(s) ||
          m.body.toLowerCase().includes(s),
      )
      .sort((a, b) => b.at - a.at)
  }, [mails, folder, search])
  const mail = mails.find((m) => m.id === focus) ?? null
  const unread = mails.filter((m) => m.folder === 'inbox' && !m.read).length

  const startReply = (m: Mail, all: boolean) => {
    const to = all
      ? [m.from, ...m.to.filter((t) => t !== 'soc@noordkabel.example'), ...m.cc].filter(
          (v, i, a) => a.indexOf(v) === i,
        )
      : [m.from]
    setCompose({
      to: to.join(', '),
      subject: m.subject.startsWith('RE: ') ? m.subject : `RE: ${m.subject}`,
      body: `\n\n-----Oorspronkelijk bericht-----\nVan: ${m.fromName} <${m.from}>\nVerzonden: ${localShort(m.at)}\nOnderwerp: ${m.subject}\n\n${m.body}`,
      inReplyTo: m.id,
    })
  }
  const startForward = (m: Mail) =>
    setCompose({
      to: '',
      subject: m.subject.startsWith('FW: ') ? m.subject : `FW: ${m.subject}`,
      body: `\n\n-----Doorgestuurd bericht-----\nVan: ${m.fromName} <${m.from}>\nAan: ${m.to.join(', ')}\nVerzonden: ${localShort(m.at)}\nOnderwerp: ${m.subject}\n\n${m.body}`,
      inReplyTo: m.id,
    })

  return (
    <>
      <div className="h">
        <h1>Mail</h1>
        <span className="sub">soc@noordkabel.example{unread ? `, ${unread} ongelezen` : ''}</span>
        <span className="grow" />
        <button
          className="btn primary sm"
          onClick={() => setCompose({ to: '', subject: '', body: '', inReplyTo: null })}
        >
          Nieuw bericht
        </button>
      </div>
      <div className="cols" style={{ gridTemplateColumns: '380px 1fr' }}>
        <section className="pane">
          <div className="pane-h" style={{ gap: 6 }}>
            <span className="seg">
              <button className={folder === 'inbox' ? 'on' : ''} onClick={() => setFolder('inbox')}>
                Postvak IN
              </button>
              <button className={folder === 'sent' ? 'on' : ''} onClick={() => setFolder('sent')}>
                Verzonden
              </button>
            </span>
            <input
              className="input"
              style={{ flex: 1, minWidth: 0, height: 26 }}
              placeholder="Zoeken"
              aria-label="Zoeken in de mail"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <div className="mail-list" key={pulse.mail ?? 0}>
            {list.map((m) => (
              <div
                key={m.id}
                className={`mail-item${m.read ? ' read' : ''}${m.id === focus ? ' sel' : ''}`}
                onClick={() => {
                  focusMail(m.id)
                  setShowHeaders(false)
                  setCompose(null)
                }}
              >
                <span className="from">
                  {folder === 'sent' ? m.to.join(', ') : m.fromName || m.from}
                </span>
                <span className="when">{localShort(m.at)}</span>
                <span className="subj">
                  {m.attachments.length > 0 && (
                    <Icon.pin size={11} style={{ marginRight: 4, verticalAlign: '-1px' }} />
                  )}
                  {m.subject}
                </span>
              </div>
            ))}
            {list.length === 0 && <div className="empty">Leeg</div>}
          </div>
        </section>
        {compose ? (
          <section className="pane">
            <div className="pane-h">
              <span>{compose.inReplyTo ? 'Beantwoorden' : 'Nieuw bericht'}</span>
              <span className="grow" />
              <button className="btn ghost sm" onClick={() => setCompose(null)}>
                Annuleren
              </button>
              <button
                className="btn primary sm"
                onClick={() => {
                  sendMail(
                    compose.to
                      .split(/[,;]/)
                      .map((s) => s.trim())
                      .filter(Boolean),
                    compose.subject,
                    compose.body,
                    compose.inReplyTo,
                  )
                  setCompose(null)
                }}
              >
                Verzenden
              </button>
            </div>
            <div className="pane-b" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div className="muted small">
                Van: {session.player.name} &lt;{session.player.email}&gt;
              </div>
              <input
                className="input"
                placeholder="Aan (komma's tussen adressen)"
                aria-label="Aan"
                value={compose.to}
                onChange={(e) => setCompose({ ...compose, to: e.target.value })}
                list="mail-contacts"
              />
              <datalist id="mail-contacts">
                {session.roster.all.map((c) => (
                  <option key={c.upn} value={c.upn}>
                    {c.name}, {c.role}
                  </option>
                ))}
                <option value="cert@noordkabel.example">CERT</option>
                <option value="privacy@noordkabel.example">Privacy officer</option>
                <option value="servicedesk@noordkabel.example">Servicedesk</option>
                <option value="crediteuren@noordkabel.example">Crediteuren</option>
              </datalist>
              <input
                className="input"
                placeholder="Onderwerp"
                aria-label="Onderwerp"
                value={compose.subject}
                onChange={(e) => setCompose({ ...compose, subject: e.target.value })}
              />
              <textarea
                className="textarea"
                aria-label="Bericht"
                style={{ flex: 1 }}
                value={compose.body}
                onChange={(e) => setCompose({ ...compose, body: e.target.value })}
              />
            </div>
          </section>
        ) : mail ? (
          <section className="pane">
            <div className="pane-h" style={{ alignItems: 'flex-start' }}>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 600, fontSize: 15 }}>{mail.subject}</div>
                <div className="small muted" style={{ marginTop: 2 }}>
                  <b style={{ color: 'var(--text-2)', fontWeight: 500 }}>{mail.fromName}</b> &lt;
                  {mail.from}&gt; aan {mail.to.join(', ')}
                  {mail.cc.length > 0 && `, cc ${mail.cc.join(', ')}`}
                  <span style={{ marginLeft: 10 }} title={`${utcIso(mail.at)} UTC`}>
                    {localShort(mail.at)} lokaal
                  </span>
                </div>
              </div>
              <span className="grow" />
              <button
                className={`btn sm${showHeaders ? ' primary' : ''}`}
                onClick={() => setShowHeaders((v) => !v)}
              >
                Headers
              </button>
              {mail.folder === 'inbox' && (
                <>
                  <button className="btn sm" onClick={() => startReply(mail, false)}>
                    Beantwoorden
                  </button>
                  <button className="btn sm" onClick={() => startReply(mail, true)}>
                    Allen
                  </button>
                  <button className="btn sm" onClick={() => startForward(mail)}>
                    Doorsturen
                  </button>
                </>
              )}
            </div>
            <div className="pane-b scroll">
              {mail.attachments.length > 0 && (
                <div style={{ display: 'flex', gap: 6, marginBottom: 10 }}>
                  {mail.attachments.map((a) => (
                    <span
                      key={a.name}
                      className="chip static"
                      title="Bijlagen zijn in deze simulatie niet te openen; de inhoud staat in de mail of in de logs."
                    >
                      <Icon.pin size={11} style={{ marginRight: 4 }} /> {a.name} ({a.size})
                    </span>
                  ))}
                </div>
              )}
              {showHeaders && (
                <div
                  className="headers"
                  style={{
                    marginBottom: 12,
                    padding: '8px 10px',
                    background: 'var(--bg)',
                    border: '1px solid var(--line)',
                    borderRadius: 2,
                  }}
                >
                  {mail.headers}
                </div>
              )}
              <div className="mail-body">{mail.body}</div>
            </div>
          </section>
        ) : (
          <div className="grid">
            <div className="empty">Kies een bericht.</div>
          </div>
        )}
      </div>
    </>
  )
}
