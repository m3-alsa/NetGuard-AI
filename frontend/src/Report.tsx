import { usePending } from './Unsaved'
import { useState, useEffect } from 'react'
import { api, Dialog, Icon } from './shared'
import type { Snapshot } from './Drafts'
import './report.css'

type Judgment = { severity: string; priority: string; reason: string }
type Branding = { organization: string; header: string; footer: string; logo: string }
type Working = { summary: string; map: boolean; recommendations: Record<string, string> }
type State = {
  closed: boolean
  request: { reason: string; details: string } | null
  number: number
  version: number
  working: Working
  judgments: Record<string, Judgment>
  saved: string
  approved: string | null
  digest: string | null
  brand: Branding
  blocked: string[]
  modelConfigured: boolean
  suggestion: string | null
  corrections: { time: string; reason: string; actor: string; old: string; new: string }[]
}

export function Acceptance({
  path,
  snapshot,
  close,
  accepted,
}: {
  path: string
  snapshot: Snapshot
  close: () => void
  accepted: () => Promise<void>
}) {
  const [choices, set] = useState<Record<string, Judgment>>({})
  const [error, fail] = useState('')
  const [busy, wait] = useState(false)
  const incomplete = Object.entries(snapshot.inventory.cases).filter(([key, c]) => {
    const choice = choices[key]
    return (c.analysis.conflict && !choice?.severity) || (choice && !choice.reason.trim())
  })
  async function accept() {
    wait(true)
    try {
      await api(path, { action: 'accept', judgments: choices })
      await accepted()
    } catch (e) {
      fail((e as Error).message)
      wait(false)
    }
  }
  return (
    <Dialog
      title="Accept assessment"
      close={() => {
        if (!busy) close()
      }}
    >
      <p>
        Verify evidence and freeze your decisions. Acceptance opens the report editor and ends the return
        cycle.
      </p>
      {Object.entries(snapshot.inventory.cases).map(([key, c]) => {
        const ref = c.analysis.reference
        const choice = choices[key] || { severity: '', priority: '', reason: '' }
        const update = (patch: Partial<Judgment>) => set({ ...choices, [key]: { ...choice, ...patch } })
        return (
          <div className="judgment" key={key}>
            <h3>{key}</h3>
            <p>
              {c.status} · Observed {c.severity || 'Unrated'} · {ref?.source || 'Reference'}{' '}
              {ref?.severity || 'Unrated'}
            </p>
            {c.analysis.conflict && <p className="warning">Resolve severity conflict to accept.</p>}
            <label>
              Reviewer severity
              <select
                value={choice.severity}
                onChange={(e) => {
                  if (e.target.value) update({ severity: e.target.value })
                  else {
                    const next = { ...choices }
                    delete next[key]
                    set(next)
                  }
                }}
              >
                <option value="">
                  {c.analysis.conflict ? 'Choose severity' : 'Keep source assessment'}
                </option>
                {['Critical', 'High', 'Medium', 'Low', 'Informational'].map((l) => (
                  <option key={l}>{l}</option>
                ))}
              </select>
            </label>
            {choice.severity && (
              <>
                {c.status === 'Confirmed' && (
                  <label>
                    Reviewer priority
                    <select value={choice.priority} onChange={(e) => update({ priority: e.target.value })}>
                      <option value="">Keep proposal</option>
                      <option>High</option>
                      <option>Normal</option>
                      <option>Low</option>
                    </select>
                  </label>
                )}
                <label>
                  Judgment reason
                  <input
                    maxLength={500}
                    placeholder="State why this decision changed"
                    value={choice.reason}
                    onChange={(e) => update({ reason: e.target.value })}
                  />
                </label>
              </>
            )}
          </div>
        )
      })}
      {error && <p role="alert">{error}</p>}
      {!!incomplete.length && (
        <p role="status">Severity and reason required · {incomplete.map(([key]) => key).join(', ')}</p>
      )}
      <button className="primary" disabled={busy || !!incomplete.length} onClick={accept}>
        Confirm acceptance
      </button>
    </Dialog>
  )
}

export function Report({
  offline,
  correctionPending,
  draftId,
  id,
  snapshot,
  refresh,
}: {
  offline: boolean
  correctionPending: boolean
  id: string
  draftId: string
  snapshot: Snapshot
  refresh: () => Promise<void>
}) {
  const path = 'engagements/' + id + '/report'
  const [state, set] = useState<State>()
  const [mode, view] = useState('Split view')
  const [working, edit] = useState<Working>()
  const [reason, explain] = useState('')
  const [dialog, show] = useState(false)
  const [busy, wait] = useState(false)
  const [generating, generate] = useState(false)
  const [error, fail] = useState('')
  const [message, tell] = useState('')
  const [suggestion, suggest] = useState('')
  async function load() {
    const result = await api<State>(path)
    set(result)
    edit(result.working)
    suggest(result.suggestion || '')
  }
  useEffect(() => {
    void load().catch((e) => fail(e.message))
  }, [path])
  // A new request changes only the banner. Keep local edits and the submitted
  // snapshot mounted when the manager or reviewer changes delivery status.
  const needsRequest = correctionPending && !!state && !state.request && !busy
  useEffect(() => {
    if (!needsRequest) return
    let live = true
    api<State>(path)
      .then((next) => {
        if (live && next.request)
          set((previous) =>
            previous && previous.version === next.version
              ? { ...previous, request: next.request }
              : previous,
          )
      })
      .catch((e) => {
        if (live) fail(e.message)
      })
    return () => {
      live = false
    }
  }, [path, needsRequest])
  const dirty = !!working && !!state && JSON.stringify(working) !== JSON.stringify(state.working)
  usePending(dirty || !!reason, 'Report working copy')
  // Unmount top-layer dialogs while retaining the draft only in this assignment.
  useEffect(() => {
    if (offline) show(false)
  }, [offline])
  if (offline) return null
  if (!state || !working)
    return (
      <p role="status" id="editor">
        {error || 'Loading report…'}
      </p>
    )
  const { brand, approved, judgments } = state
  if (state.closed && !state.request)
    return (
      <section className="report ibox">
        <h2>Archived report</h2>
        <a href={'/api/v1/' + path + '/document'}>Download approved Word</a>
      </section>
    )

  const findings = Object.entries(snapshot.inventory.cases)
  async function persist(approve: boolean) {
    wait(true)
    fail('')
    tell('')
    try {
      if (approve && state!.closed)
        await api(path + '/correction', { version: state!.version, reason, working })
      else if (approve) await api(path + '/approve', { version: state!.version, reason })
      else await api(path + '/working-copy', { version: state!.version, working }, 'PUT')
      show(false)
      explain('')
      await load()
      await refresh()
      tell(approve ? 'Word document approved.' : 'Working copy saved.')
    } catch (e) {
      show(false)
      fail((e as Error).message)
    } finally {
      wait(false)
    }
  }
  async function generateText() {
    generate(true)
    fail('')
    try {
      const result = await api<{ text: string }>(path + '/suggest', {}, 'POST', 50000)
      suggest(result.text)
    } catch (e) {
      fail((e as Error).message)
    } finally {
      generate(false)
    }
  }
  function recommendation(key: string, text: string) {
    const next = { ...working!.recommendations }
    if (text) next[key] = text
    else delete next[key]
    edit({ ...working!, recommendations: next })
  }
  return (
    <section className="report ibox" id="editor">
      {state.request && (
        <div className="warning">
          <strong>Correction requested · {state.request.reason}</strong>
          <p>{state.request.details}</p>
          {state.closed && <p>Closed assessment. Confirm to save and approve the correction together.</p>}
        </div>
      )}
      <div className="bar">
        <div>
          <h2>Report editor</h2>
          <small>
            {snapshot.job.code} · Accepted v{state.number}
          </small>
          <p>{dirty ? 'Unsaved changes' : 'Saved · ' + new Date(state.saved).toLocaleString()}</p>
        </div>
        <div className="actions">
          {approved && <a href={'/api/v1/' + path + '/document'}>Download approved Word</a>}
          {!state.closed && (
            <button disabled={busy || !dirty} onClick={() => persist(false)}>
              Save report
            </button>
          )}
          <button
            className="primary"
            disabled={busy || (dirty && !state.closed) || !working.summary.trim() || !!state.blocked.length}
            onClick={() => show(true)}
          >
            {approved ? 'Correct report' : 'Approve report'}
          </button>
        </div>
      </div>
      {state.blocked.length > 0 && <p role="alert">Evidence unavailable · {state.blocked.join(', ')}</p>}
      {error && <p role="alert">{error}</p>}
      {message && <p role="status">{message}</p>}
      <div className="bar reportModes">
        <div className="actions">
          {['Edit only', 'Split view', 'Preview only'].map((m) => (
            <button key={m} aria-pressed={mode === m} onClick={() => view(m)}>
              {m}
            </button>
          ))}
        </div>
        <small>
          {working.summary.length} / 4000 characters ·{' '}
          {findings.filter(([key]) => working.recommendations[key]?.trim()).length} of {findings.length}{' '}
          recommendations
        </small>
      </div>
      {!working.summary.trim() && <p>Add an executive summary before approval.</p>}
      <div className="inventoryGrid" data-view={mode}>
        <fieldset disabled={busy}>
          <label>
            Executive summary
            <textarea
              rows={5}
              maxLength={4000}
              placeholder="Write the report in English"
              value={working.summary}
              onChange={(e) => edit({ ...working, summary: e.target.value })}
            />
          </label>
          {!!Object.keys(snapshot.inventory.assets).length && (
            <label className="mapCheck">
              <input
                type="checkbox"
                checked={working.map}
                onChange={(e) => edit({ ...working, map: e.target.checked })}
              />
              Include relationship map
            </label>
          )}
          {findings.map(([key, c]) => (
            <div className="draftRow" key={key}>
              <h3>{key}</h3>
              <p>
                {c.status} ·{' '}
                {judgments[key]?.severity || c.severity || c.analysis.reference?.severity || 'Unrated'} ·{' '}
                {judgments[key]?.reason}
              </p>
              {!state.closed && c.status === 'Confirmed' && c.definition === 'owner-missing' && (
                <div className="advice">
                  {suggestion ? (
                    <>
                      <strong>Local suggestion · Review before use</strong>
                      <p>{suggestion}</p>
                      <button
                        disabled={!!working.recommendations[key]}
                        onClick={() => recommendation(key, suggestion)}
                      >
                        Insert suggestion
                      </button>
                    </>
                  ) : (
                    <button disabled={generating || !state.modelConfigured} onClick={generateText}>
                      {!state.modelConfigured
                        ? 'Local model not configured'
                        : generating
                          ? 'Generating…'
                          : 'Request local suggestion'}
                    </button>
                  )}
                </div>
              )}
              <label>
                Recommendation for {key}
                <textarea
                  rows={3}
                  maxLength={1600}
                  placeholder="Assign an owner and a review date"
                  value={working.recommendations[key] || ''}
                  onChange={(e) => recommendation(key, e.target.value)}
                />
              </label>
            </div>
          ))}
        </fieldset>
        <div>
          <h3>Content preview</h3>
          <div className="paper">
            {brand.logo && <img alt="Organization logo" src={'data:image/png;base64,' + brand.logo} />}
            <small>
              {brand.organization} · {brand.header}
            </small>
            <h2>Security assessment</h2>
            <strong>
              {snapshot.job.code} · {snapshot.job.organization}
            </strong>
            <p>{working.summary || 'Executive summary pending'}</p>
            <h3>Scope and coverage</h3>
            <p>
              {new Date(snapshot.job.start).toLocaleString('en-GB')} –{' '}
              {new Date(snapshot.job.end).toLocaleString('en-GB')} · local time
            </p>
            <p>{snapshot.job.scope}</p>
            <p>Exclusions · {snapshot.job.exclusions || 'None recorded'}</p>
            <p>
              {snapshot.tasks.length} tasks · {Object.keys(snapshot.inventory.assets).length} assets ·{' '}
              {findings.length} findings
            </p>
            {snapshot.warnings.map((w) => (
              <p key={w}>{w}</p>
            ))}
            {working.map && (
              <>
                <h3>Verified relationships</h3>
                <img
                  alt="Map for report"
                  style={{ maxWidth: '100%', maxHeight: 'none' }}
                  src={'/api/v1/engagements/' + id + '/drafts/' + draftId + '/map.png'}
                />
                {snapshot.inventory.links.map((l) => (
                  <p key={l.ends.join()}>{l.ends.join(' ↔ ')}</p>
                ))}
                <p>{snapshot.inventory.unlinked.join(', ')}</p>
              </>
            )}
            {findings.map(([key, c]) => (
              <div key={key}>
                <h3>{key}</h3>
                <p>
                  {c.status} · {c.service || 'Unspecified service'} · Observed {c.severity || 'Unrated'}
                </p>
                <p>
                  Reference · {c.analysis.reference?.source || 'Unavailable'} ·{' '}
                  {c.analysis.reference?.severity || 'Unrated'} · Knowledge v
                  {snapshot.inventory.knowledge.version}
                </p>
                {judgments[key] && (
                  <p>
                    Reviewer · {judgments[key].severity} · {judgments[key].reason}
                  </p>
                )}
                {c.status === 'Confirmed' && (
                  <p>Priority · {judgments[key]?.priority || c.analysis.priority || 'Unassigned'}</p>
                )}
                <small>
                  Evidence · {c.sources.map((s) => s.number + ' L' + s.line).join(' · ') || 'No references'}
                </small>
                <p>{working.recommendations[key]}</p>
              </div>
            ))}
            <small>
              {snapshot.receipts.length} evidence records · {brand.footer}
            </small>
          </div>
        </div>
      </div>
      {approved && (
        <details>
          <summary>Approval and correction history</summary>
          <p>
            {approved} · SHA-256 {state.digest}
          </p>
          {state.corrections.map((c) => (
            <p key={c.time}>
              {c.time} · {c.actor} · {c.reason}
              <br />
              {c.old} → {c.new}
            </p>
          ))}
        </details>
      )}
      {dialog && (
        <Dialog
          title={approved ? 'Replace approved file' : 'Approve Word document'}
          close={() => {
            if (!busy) show(false)
          }}
        >
          <p>
            Confirm the English text and the full accepted assessment. The manager will receive access to
            this document.
          </p>
          {approved && (
            <label>
              Correction reason
              <input
                placeholder="Correct the summary after review"
                value={reason}
                onChange={(e) => explain(e.target.value)}
                maxLength={500}
              />
            </label>
          )}
          <button
            className="primary"
            disabled={busy || (!!approved && !reason.trim())}
            onClick={() => persist(true)}
          >
            Confirm approval
          </button>
        </Dialog>
      )}
    </section>
  )
}

export function Template() {
  const [brand, set] = useState<Branding>()
  const [original, remember] = useState<Branding>()
  usePending(JSON.stringify(brand) !== JSON.stringify(original), 'Report template')
  function apply(next: Branding) {
    set(next)
    remember(next)
  }
  const [message, tell] = useState('')
  const [busy, wait] = useState(false)
  useEffect(() => {
    api<Branding>('report-template')
      .then(apply)
      .catch((e) => tell(e.message))
  }, [])
  async function save() {
    wait(true)
    try {
      apply(await api<Branding>('report-template', brand))
      tell('Template saved. Approved documents are unchanged.')
    } catch (e) {
      tell((e as Error).message)
    } finally {
      wait(false)
    }
  }
  return (
    <div className="inventory report">
      <div className="heading">
        <h1>Report template</h1>
      </div>
      {message && <p role="status">{message}</p>}
      {brand && (
        <section className="ibox">
          <h2>Word branding</h2>
          <p>Use English text for the header and footer. Changes apply on approval.</p>
          <fieldset disabled={busy}>
            {(['organization', 'header', 'footer'] as const).map((key) => (
              <label key={key}>
                {key[0].toUpperCase() + key.slice(1)}
                <input
                  placeholder={
                    {
                      organization: 'Northwind University',
                      header: 'Assessment report',
                      footer: 'Confidential',
                    }[key]
                  }
                  value={brand[key]}
                  maxLength={100}
                  onChange={(e) => set({ ...brand, [key]: e.target.value })}
                />
              </label>
            ))}
            <label>
              Logo · PNG up to 250 KiB
              <input
                type="file"
                accept="image/png"
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  if (!file) return
                  if (file.size > 256000) {
                    tell('Logo exceeds 250 KiB')
                    return
                  }
                  const reader = new FileReader()
                  reader.onload = () =>
                    set((current) => current && { ...current, logo: String(reader.result).split(',')[1] })
                  reader.readAsDataURL(file)
                }}
              />
            </label>
            {brand.logo && (
              <>
                <img alt="Logo" src={'data:image/png;base64,' + brand.logo} />
                <button onClick={() => set({ ...brand, logo: '' })}>Remove logo</button>
              </>
            )}
            <button className="primary" disabled={!brand.organization.trim()} onClick={save}>
              <Icon name="check" />
              Save template
            </button>
          </fieldset>
        </section>
      )}
    </div>
  )
}
