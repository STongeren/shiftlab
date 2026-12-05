// Customer file. Opening one is an action that is logged (CrmAudit_CL) and
// allowed only with an incident or ticket context; too many openings without
// one raise an alert on the player. CRM detail and SIM history come from the
// fraud desk after a request, with simulation delay.
import { useMemo, useState } from 'react'
import { localShort } from '../../engine/clock'
import { Icon } from '../icons'
import { useNow, useSession, useWorkplace } from '../store'
import { KV, Pane, Utc } from '../ui'

export function CustomerFile() {
  const session = useSession()
  const now = useNow()
  const focus = useWorkplace((s) => s.customerFocus)
  const openings = useWorkplace((s) => s.customerOpenings)
  const openCustomer = useWorkplace((s) => s.openCustomer)
  const requests = useWorkplace((s) => s.crmRequests)
  const requestCrm = useWorkplace((s) => s.requestCrm)
  const ticket = useWorkplace((s) => s.ticket)
  const open = useWorkplace((s) => s.open)
  const setChannel = useWorkplace((s) => s.setChannel)
  const [value, setValue] = useState('')

  const world = session.dataset.world
  const customer = useMemo(
    () =>
      focus ? (world.customers.find((c) => c.msisdn === focus || c.id === focus) ?? null) : null,
    [world, focus],
  )
  const msisdn = customer?.msisdn ?? focus
  const crmDone = requests.some((r) => r.done && r.kind === 'crm' && r.msisdn === msisdn)
  const simDone = requests.some((r) => r.done && r.kind === 'sim' && r.msisdn === msisdn)
  const pending = requests.filter((r) => !r.done && r.msisdn === msisdn)
  const outside = openings.filter((o) => !o.inIncident).length
  const lastOpening = openings.length ? openings[openings.length - 1] : null

  const crm = useMemo(
    () =>
      msisdn && crmDone
        ? session.dataset
            .table('CrmAudit_CL')
            .window(session.dataset.rangeStart, now + 1, now)
            .filter((r) => r.Msisdn === msisdn && r.Channel !== 'soc-tool')
            .slice(-12)
            .reverse()
        : [],
    [session, msisdn, crmDone, now],
  )
  const sim = useMemo(
    () =>
      msisdn && simDone
        ? session.dataset
            .table('SimChange_CL')
            .window(session.dataset.rangeStart, now + 1, now)
            .filter((r) => r.Msisdn === msisdn)
            .slice(-12)
            .reverse()
        : [],
    [session, msisdn, simDone, now],
  )
  const portal = useMemo(
    () =>
      msisdn
        ? session.dataset
            .table('PortalLogin_CL')
            .window(session.dataset.rangeStart, now + 1, now)
            .filter((r) => r.Msisdn === msisdn)
            .slice(-8)
            .reverse()
        : [],
    [session, msisdn, now],
  )
  const desk = useMemo(
    () =>
      msisdn
        ? session.dataset
            .table('ServiceDesk_CL')
            .window(session.dataset.rangeStart, now + 1, now)
            .filter((r) => r.CallerMsisdn === msisdn)
            .slice(-6)
            .reverse()
        : [],
    [session, msisdn, now],
  )

  const submit = () => {
    const v = value.trim()
    if (!v) return
    openCustomer(v)
    setValue('')
  }
  const ask = (kind: 'crm' | 'sim' | 'block') => {
    if (!msisdn) return
    requestCrm(msisdn, kind, ticket.incident)
    setChannel('fraudedesk')
  }

  return (
    <>
      <div className="h">
        <h1>Klantdossier</h1>
        <span className="sub">
          alleen met incident of ticket. Elke opening wordt gelogd in CrmAudit_CL op jouw naam.
        </span>
        <span className="grow" />
        <span
          className={`small ${outside > 3 ? 'warn' : 'muted'}`}
          style={{ color: outside > 3 ? 'var(--warn)' : undefined }}
        >
          {openings.length} geopend deze dienst, {outside} zonder incidentcontext
        </span>
      </div>
      <div className="toolbar">
        <input
          className="input"
          style={{ width: 280 }}
          placeholder="Msisdn (316...) of klantnummer"
          aria-label="Msisdn of klantnummer"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && submit()}
        />
        <button className="btn primary" onClick={submit} disabled={!value.trim()}>
          <Icon.search size={12} /> Dossier openen
        </button>
        {ticket.incident ? (
          <span className="muted small">Context: ticket voor incident {ticket.incident}</span>
        ) : (
          <span className="small" style={{ color: 'var(--warn)' }}>
            Geen incident in je ticket: een opening telt als "zonder context".
          </span>
        )}
      </div>
      {!msisdn ? (
        <div className="grid">
          <div className="empty">
            Zoek een klant op msisdn of klantnummer uit een incident, alert of ticket.
          </div>
        </div>
      ) : (
        <div className="cols" style={{ gridTemplateColumns: '320px 1fr 1fr' }}>
          <Pane title="Klant" scroll>
            {customer ? (
              <KV
                items={[
                  ['Klantnummer', customer.id],
                  ['Naam', customer.name],
                  ['Msisdn', customer.msisdn],
                  ['Abonnement', customer.plan],
                  ['Plaats', customer.city],
                  ['E-mail', customer.email],
                  ['Portaalaccount', customer.portalAccount ? 'ja' : 'nee'],
                  ['IMSI', crmDone ? customer.imsi : 'via fraudedesk'],
                  ['ICCID', crmDone ? customer.iccid : 'via fraudedesk'],
                ]}
                wrap
              />
            ) : (
              <div className="muted">
                Geen klant met dit nummer. Dossier geopend op {msisdn}, de opening is wel gelogd.
              </div>
            )}
            {lastOpening && (
              <div
                className={`small ${lastOpening.inIncident ? 'muted' : ''}`}
                style={{ marginTop: 10, color: lastOpening.inIncident ? undefined : 'var(--warn)' }}
              >
                Geopend {localShort(lastOpening.at)}{' '}
                {lastOpening.inIncident ? 'met incidentcontext' : 'zonder incidentcontext'}
              </div>
            )}
            <div style={{ display: 'grid', gap: 6, marginTop: 12 }}>
              <div className="muted small">Via de fraudedesk (met simvertraging)</div>
              <button
                className="btn sm"
                disabled={crmDone || pending.some((p) => p.kind === 'crm')}
                onClick={() => ask('crm')}
              >
                {crmDone
                  ? 'CRM-detail ontvangen'
                  : pending.some((p) => p.kind === 'crm')
                    ? 'CRM-detail aangevraagd'
                    : 'CRM-detail opvragen'}
              </button>
              <button
                className="btn sm"
                disabled={simDone || pending.some((p) => p.kind === 'sim')}
                onClick={() => ask('sim')}
              >
                {simDone
                  ? 'SIM-historie ontvangen'
                  : pending.some((p) => p.kind === 'sim')
                    ? 'SIM-historie aangevraagd'
                    : 'SIM-historie opvragen'}
              </button>
              <button
                className="btn sm"
                disabled={
                  pending.some((p) => p.kind === 'block') ||
                  requests.some((r) => r.done && r.kind === 'block' && r.msisdn === msisdn)
                }
                onClick={() => ask('block')}
              >
                Nummer blokkeren voor wijzigingen
              </button>
              <button className="btn ghost sm" onClick={() => open('chat')}>
                Naar #fraudedesk
              </button>
            </div>
          </Pane>
          <Pane title={`CRM-audit${crmDone ? '' : ' (nog niet opgevraagd)'}`} scroll>
            {!crmDone ? (
              <div className="muted small">
                Wie wat wijzigde in het CRM, met kanaal, verificatie en override. Komt van de
                fraudedesk.
              </div>
            ) : crm.length === 0 ? (
              <div className="muted small">Geen CRM-wijzigingen in het bereik.</div>
            ) : (
              crm.map((r, i) => (
                <div
                  key={i}
                  style={{ borderLeft: '2px solid var(--line-2)', paddingLeft: 8, marginBottom: 8 }}
                >
                  <div className="small">
                    <Utc ms={Number(r.TimeGenerated)} />{' '}
                    <b style={{ fontWeight: 500 }}>{String(r.Action)}</b> via {String(r.Channel)}{' '}
                    door {String(r.AgentId)}
                  </div>
                  <div className="small muted">
                    verificatie {String(r.VerificationMethod)}
                    {r.Override ? `, override: ${String(r.OverrideReason)}` : ''}
                    {r.CaseId ? `, case ${String(r.CaseId)}` : ''}
                  </div>
                </div>
              ))
            )}
            <div className="muted small" style={{ marginTop: 10, marginBottom: 4 }}>
              Portaal-aanmeldingen
            </div>
            {portal.length === 0 && <div className="faint small">Geen</div>}
            {portal.map((r, i) => (
              <div key={i} className="small" style={{ padding: '2px 0' }}>
                <Utc ms={Number(r.TimeGenerated)} /> {String(r.Result)} vanaf {String(r.Ip)}
                {r.NewDevice ? ', nieuw apparaat' : ''}, MFA {String(r.MfaMethod)}
              </div>
            ))}
          </Pane>
          <Pane title={`SIM-historie${simDone ? '' : ' (nog niet opgevraagd)'}`} scroll>
            {!simDone ? (
              <div className="muted small">
                Provisioning uit HSS/UDM: welke SIM wanneer actief werd. Komt van de fraudedesk.
              </div>
            ) : sim.length === 0 ? (
              <div className="muted small">Geen SIM-wijzigingen in het bereik.</div>
            ) : (
              sim.map((r, i) => (
                <div
                  key={i}
                  style={{ borderLeft: '2px solid var(--line-2)', paddingLeft: 8, marginBottom: 8 }}
                >
                  <div className="small">
                    <Utc ms={Number(r.TimeGenerated)} />{' '}
                    <b style={{ fontWeight: 500 }}>{String(r.ChangeType)}</b> via{' '}
                    {String(r.Channel)} door {String(r.AgentId)}
                  </div>
                  <div className="small muted mono">
                    {String(r.OldIccid)} naar {String(r.NewIccid)}, {String(r.ProvisioningStatus)}
                  </div>
                </div>
              ))
            )}
            <div className="muted small" style={{ marginTop: 10, marginBottom: 4 }}>
              Servicedesk-contacten
            </div>
            {desk.length === 0 && <div className="faint small">Geen</div>}
            {desk.map((r, i) => (
              <div key={i} className="small" style={{ padding: '2px 0' }}>
                <Utc ms={Number(r.TimeGenerated)} /> {String(r.TicketId)} {String(r.Summary)} (
                {String(r.Outcome)})
              </div>
            ))}
          </Pane>
        </div>
      )}
    </>
  )
}
