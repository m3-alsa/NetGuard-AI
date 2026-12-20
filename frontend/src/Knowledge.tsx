import { useEffect, useState } from 'react'
import { api, Dialog } from './shared'

export type Reference = { source: string; severity: string | null; guidance: string }
type Counts = Record<string, number>
type Library = {
  version: number
  items: Record<string, Reference>
  history: {
    version: number
    filename: string
    source: string
    actor: string
    time: string
    digest: string
    counts: Counts
  }[]
}
type Preview = {
  version: number
  token: string
  counts: Counts
  rows: { line: number; status: string; reason: string }[]
}
const summary = (counts: Counts) =>
  Object.entries(counts)
    .map(([k, n]) => n + ' ' + k)
    .join(' · ')

export function Knowledge({
  openCatalog,
  openDictionary,
}: {
  openCatalog: () => void
  openDictionary: () => void
}) {
  const [level, filter] = useState('All')
  const [sourceFilter, restrict] = useState('')
  const [selected, view] = useState('')
  const [library, set] = useState<Library>()
  const [query, search] = useState('')
  const [file, pick] = useState<File>()
  const [source, name] = useState('')
  const [preview, show] = useState<Preview>()
  const [busy, wait] = useState(false)
  const [message, tell] = useState('')
  useEffect(() => {
    api<Library>('knowledge')
      .then(set)
      .catch((e) => tell(e.message))
  }, [])
  async function submit() {
    if (!file || busy) return
    wait(true)
    tell('')
    try {
      if (file.size > 65536) throw Error('File exceeds 64 KiB.')
      const raw = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
        await file.arrayBuffer(),
      )
      const result = await api<Preview>('knowledge', {
        raw,
        source: source.trim(),
        filename: file.name,
        token: preview?.token,
      })
      if (!preview) show(result)
      else {
        show(undefined)
        tell('Published v' + result.version)
        restrict('')
        set(await api<Library>('knowledge'))
      }
    } catch (e) {
      show(undefined)
      tell((e as Error).message)
    } finally {
      wait(false)
    }
  }
  const entries = Object.entries(library?.items || {})
  const sources = Array.from(new Set(entries.map(([, v]) => v.source))).sort()
  const matches = entries.filter(
    ([k, v]) =>
      (level === 'All' || (v.severity || 'Unrated') === level) &&
      (!sourceFilter || sourceFilter === v.source) &&
      [k, v.source, v.guidance].some((s) => s.toLowerCase().includes(query.trim().toLowerCase())),
  )
  const record = library?.items[selected]
  return (
    <div className="inventory management library">
      <div className="mgBar">
        <h1>Local knowledge</h1>
        <div className="mgButtons">
          <button onClick={openDictionary}>Dictionary</button>
          <button className="primary" onClick={openCatalog}>
            KEV library &amp; CSV imports
          </button>
        </div>
      </div>
      <p>
        Reference guidance · Existing assessments require analyst review before using updated references.
      </p>
      {library && (
        <dl className="mgStats mgSummary">
          <div>
            <dt>Reference keys</dt>
            <dd>{entries.length}</dd>
          </div>
          <div>
            <dt>Sources</dt>
            <dd>{sources.length}</dd>
          </div>
          <div>
            <dt>Published edition</dt>
            <dd>v{library.version}</dd>
          </div>
          <div>
            <dt>Last import</dt>
            <dd>
              {library.history.length
                ? new Date(library.history[0].time).toLocaleString('en-GB')
                : 'No imports'}
            </dd>
          </div>
        </dl>
      )}
      {selected && record && (
        <Dialog title={selected} close={() => view('')}>
          <strong>
            {record.source} · {record.severity || 'Unrated'}
          </strong>
          <p>{record.guidance}</p>
          <small>Reference v{library?.version} · A matching key alone does not establish a finding.</small>
        </Dialog>
      )}
      {message && <p role="status">{message}</p>}
      <div className="inventoryGrid">
        <section className="ibox">
          <h2>Definitions {library && '· v' + library.version}</h2>
          <div className="mgButtons">
            <select aria-label="Knowledge severity" value={level} onChange={(e) => filter(e.target.value)}>
              {['All', 'Critical', 'High', 'Medium', 'Low', 'Informational', 'Unrated'].map((s) => (
                <option key={s} value={s}>
                  {s === 'All' ? 'All severities' : s}
                </option>
              ))}
            </select>
            <select
              aria-label="Knowledge source"
              value={sourceFilter}
              onChange={(e) => restrict(e.target.value)}
            >
              <option value="">All sources</option>
              {sources.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
            <input
              aria-label="Search knowledge"
              placeholder="Search by key or source"
              value={query}
              onChange={(e) => search(e.target.value)}
            />
          </div>
          <p>{matches.length} matching references</p>
          {matches.map(([k, v]) => (
            <div className="definition" key={k}>
              <h3>
                <button className="textLink" onClick={() => view(k)}>
                  {k}
                </button>
              </h3>
              <strong>
                {v.severity || 'No severity'} · {v.source}
              </strong>
              <p>{v.guidance}</p>
            </div>
          ))}
        </section>
        <section className="ibox">
          <h2>Import references</h2>
          <p>UTF-8 JSONL · 200 rows · 64 KiB max</p>
          <details>
            <summary>Example row</summary>
            <code>
              {JSON.stringify({ key: 'owner-missing', severity: 'High', guidance: 'Verify ownership.' })}
            </code>
          </details>
          <label>
            Reference source
            <input
              disabled={busy}
              maxLength={100}
              placeholder="Internal review · v2"
              value={source}
              onChange={(e) => {
                name(e.target.value)
                show(undefined)
              }}
            />
          </label>
          <label>
            Local file
            <input
              style={{ maxWidth: '100%' }}
              type="file"
              disabled={busy}
              onChange={(e) => {
                pick(e.target.files?.[0])
                show(undefined)
              }}
            />
          </label>
          {preview && (
            <>
              <p>
                Compared with v{preview.version} · {summary(preview.counts)}
              </p>
              <div style={{ maxHeight: 210, overflow: 'auto' }}>
                {preview.rows.map((r) => (
                  <p key={r.line}>
                    {r.line} · {r.status} · {r.reason}
                  </p>
                ))}
              </div>
              <button disabled={busy} onClick={() => show(undefined)}>
                Cancel preview
              </button>
            </>
          )}
          <button
            className="primary"
            disabled={
              busy ||
              !file ||
              !source.trim() ||
              (!!preview && !(preview.counts.new + preview.counts.updated))
            }
            onClick={submit}
          >
            {preview ? 'Publish valid rows' : 'Preview import'}
          </button>
        </section>
      </div>
      <section className="ibox">
        <h2>Recent imports</h2>
        {!library?.history.length && <p>No imports recorded.</p>}
        {library?.history.map((h) => (
          <details key={h.version}>
            <summary>
              v{h.version} · {h.filename} · {h.source}
            </summary>
            <p>
              {h.actor} · {new Date(h.time).toLocaleString()}
            </p>
            <p>{summary(h.counts)}</p>SHA-256 · {h.digest}
          </details>
        ))}
      </section>
    </div>
  )
}
