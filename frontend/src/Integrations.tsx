import { useLeave, usePending } from './Unsaved'
import { useEffect, useState } from 'react'
import { api, Icon } from './shared'
import { Heartbeat, useHealth } from './Overview'
import { ReportProfile, type Profile } from './ReportProfile'
import { readSeverities, severityNames, type SeverityCounts } from './workspace'

export type Readers = { nmap: boolean; nuclei: boolean; limit: number; revision: number }
const tools = ['nmap', 'nuclei'] as const
const names = { nmap: 'Nmap', nuclei: 'Nuclei' }
type Tool = (typeof tools)[number]

function NucleiSummary({ limit }: { limit: number }) {
  const [error, fail] = useState('')
  const [rows, set] = useState<SeverityCounts>()
  const [busy, wait] = useState(false)
  async function preview(file?: File) {
    fail('')
    set(undefined)
    if (!file) return
    wait(true)
    try {
      if (file.size > limit * 1048576) throw Error('Choose a file up to ' + limit + ' MiB.')
      const text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
      set(readSeverities(text))
    } catch (e) {
      fail((e as Error).message)
    } finally {
      wait(false)
    }
  }
  return (
    <section className="dcPanel">
      <div className="dcBand">
        <Icon name="files" />
        Nuclei report summary <span>Offline JSONL</span>
      </div>
      <div className="dcBody">
        <label className="dcUpload">
          Saved Nuclei JSONL
          <input
            type="file"
            accept=".jsonl,.ndjson"
            disabled={busy}
            onChange={(e) => preview(e.target.files?.[0])}
          />
        </label>
        <p>
          One JSON record per line · UTF-8 · Up to 10,000 records and {limit} MiB. Only severity totals are
          shown. No files are sent or saved.
        </p>
        {error && <p role="alert">{error}</p>}
        {rows && (
          <div className="reportSummary" role="status">
            {[...severityNames, 'rejected' as const].map((key) => (
              <div className="summary-card" data-level={key} key={key}>
                <div className="count">{rows[key] || 0}</div>
                <div className="label">{key}</div>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  )
}

export function Integrations() {
  const health = useHealth(true)
  const [settings, set] = useState<Readers>()
  const [draft, edit] = useState<Readers>()
  const [profile, change] = useState<Profile>()
  const [tool, choose] = useState<Tool>('nmap')
  const [busy, wait] = useState(false)
  const [message, tell] = useState('')
  const [error, fail] = useState('')
  const leave = useLeave()
  usePending(
    !!draft &&
      !!settings &&
      (tools.some((k) => draft[k] !== settings[k]) || draft.limit !== settings.limit),
    'Reader settings',
  )
  async function sync(next?: Readers) {
    wait(true)
    fail('')
    tell('')
    try {
      const readers = await api<Readers>('catalog/readers', next, 'PUT')
      set(readers)
      edit(readers)
      if (next) tell('Reader settings saved · v' + readers.revision)
      else change(await api<Profile>('catalog/profile'))
    } catch (e) {
      fail((e as Error).message)
    } finally {
      wait(false)
    }
  }
  useEffect(() => {
    void sync()
  }, [])
  return (
    <div className="dc integrations">
      <div className="dcTop">
        <h1>Tool integrations</h1>
        <button disabled={busy} onClick={() => leave(() => void sync())}>
          <Icon name="refresh-cw" />
          Reload
        </button>
      </div>
      <section className="dcPanel workerPanel">
        <div>
          <h2>
            <Icon name="cpu" />
            Background worker
          </h2>
          <p>Processes sample tasks and evidence checks. Neither Nmap nor Nuclei runs in the background.</p>
        </div>
        <Heartbeat health={health} />
      </section>
      {error && <p role="alert">{error}</p>}
      {settings && draft && (
        <>
          <section className="dcPanel dcBody">
            <div className="bar">
              <h2>Local report readers</h2>
              <span>Shared preferences · v{settings.revision}</span>
            </div>
            <div className="readerGrid">
              {tools.map((key) => (
                <div key={key}>
                  <div>
                    <strong>
                      <Icon name={key === 'nmap' ? 'monitor' : 'shield-check'} />
                      {names[key]}
                    </strong>
                    <p>{key === 'nmap' ? 'XML · Host summaries' : 'JSONL · Severity totals'}</p>
                  </div>
                  <label>
                    <input
                      type="checkbox"
                      role="switch"
                      aria-label={'Enable ' + names[key] + ' reader'}
                      checked={draft[key]}
                      disabled={busy}
                      onChange={(e) => edit({ ...draft, [key]: e.target.checked })}
                    />
                    {draft[key] ? 'Enabled' : 'Disabled'}
                  </label>
                </div>
              ))}
            </div>
            <div className="dcActions">
              <label>
                File limit{' '}
                <select
                  aria-label="Reader file size"
                  value={draft.limit}
                  disabled={busy}
                  onChange={(e) => edit({ ...draft, limit: Number(e.target.value) })}
                >
                  {[1, 2, 3, 4].map((n) => (
                    <option key={n} value={n}>
                      {n} MiB
                    </option>
                  ))}
                </select>
              </label>
              <button disabled={busy} onClick={() => edit(settings)}>
                Reset changes
              </button>
              <button
                className="primary"
                disabled={
                  busy || (tools.every((k) => settings[k] === draft[k]) && settings.limit === draft.limit)
                }
                onClick={() =>
                  draft.limit !== settings.limit || !draft.nmap
                    ? leave(() => void sync(draft), 'Report profile')
                    : void sync(draft)
                }
              >
                Save reader settings
              </button>
            </div>
          </section>
          {message && <p role="status">{message}</p>}
          <div className="dcTabs">
            {tools.map((key) => (
              <button
                key={key}
                aria-pressed={tool === key}
                onClick={() => {
                  if (tool !== key)
                    leave(() => {
                      choose(key)
                      tell('')
                    }, 'Report profile')
                }}
              >
                {key === 'nmap' ? 'Nmap profiles' : 'Nuclei preview'}
              </button>
            ))}
          </div>
          {!settings[tool] ? (
            <p>{names[tool]} reader is disabled. Enable it and save to preview a local report.</p>
          ) : tool === 'nuclei' ? (
            <NucleiSummary key={settings.limit} limit={settings.limit} />
          ) : (
            profile && (
              <ReportProfile
                library
                key={settings.limit}
                maxMiB={settings.limit}
                profile={profile}
                saved={(next) => {
                  change(next)
                  tell('Report settings saved · v' + next.revision)
                }}
              />
            )
          )}
        </>
      )}
    </div>
  )
}
