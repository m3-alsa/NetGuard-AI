import { useLeave } from './Unsaved'
import { useEffect, useState } from 'react'
import { api, Dialog, Icon } from './shared'
import type { Readers } from './Integrations'
import { ReportProfile, type Profile } from './ReportProfile'
import './data-center.css'

type Entry = {
  cveID: string
  vendorProject: string
  product: string
  vulnerabilityName: string
  dateAdded: string
  shortDescription: string
  requiredAction: string
  dueDate: string
  knownRansomwareCampaignUse: string
  forensicTriage: string
  notes: string
  cwes: string
  revision: number
}
type Counts = { new: number; updated: number; duplicate: number; rejected: number }
type Batch = {
  revision: number
  source: string
  filename: string
  actor: string
  created: string
  digest: string
  counts: Counts
}
type Preview = {
  rows: { line: number; id: string; status: string; title: string; reason: string; changed: string[] }[]
  token: string
  counts: Counts
  digest: string
  revision: number
}
type Database = { version: string; size: number; counts: Record<string, number> }
type Catalog = { readers: Readers; items: Entry[]; history: Batch[]; database: Database; profile: Profile }
const fmt = (v: number) => v.toLocaleString('en-US')
const date = (v: string) => new Date(v).toLocaleString('en-GB')
const size = 8
const tabs = ['Enrichment', 'Databases', 'Nmap reports', 'Import history']

function Pager({ count, page, set }: { count: number; page: number; set: (v: number) => void }) {
  const last = Math.max(1, Math.ceil(count / size))
  const first = Math.max(1, Math.min(page - 2, last - 4))
  return (
    <div className="dcPager">
      <span>
        {count
          ? 'Showing ' +
            fmt((page - 1) * size + 1) +
            '–' +
            fmt(Math.min(page * size, count)) +
            ' of ' +
            fmt(count)
          : '0'}{' '}
        records
      </span>
      <div>
        <button disabled={page === 1} aria-label="Previous page" onClick={() => set(page - 1)}>
          ‹
        </button>
        {Array.from({ length: Math.min(5, last) }, (_, i) => first + i).map((n) => (
          <button key={n} aria-current={page === n ? 'page' : undefined} onClick={() => set(n)}>
            {n}
          </button>
        ))}
        {last > first + 4 && (
          <>
            <span>…</span>
            <button onClick={() => set(last)}>{last}</button>
          </>
        )}
        <button aria-label="Next page" disabled={page >= last} onClick={() => set(page + 1)}>
          ›
        </button>
      </div>
    </div>
  )
}

function Totals({ counts }: { counts: Counts }) {
  return (
    <div className="dcTotals">
      {Object.entries(counts).map(([name, n]) => (
        <span key={name} className={name}>
          {fmt(n)} {name}
        </span>
      ))}
    </div>
  )
}

function ImportCsv({ close, saved }: { close: () => void; saved: (text: string) => void }) {
  const [file, pick] = useState<File>()
  const [source, setSource] = useState('KEV')
  const [preview, setPreview] = useState<Preview>()
  const [status, filter] = useState('')
  const [page, setPage] = useState(1)
  const [busy, wait] = useState(false)
  const [error, fail] = useState('')
  function reset() {
    setPreview(undefined)
    setPage(1)
    filter('')
    fail('')
  }
  async function send() {
    if (!file || busy) return
    wait(true)
    fail('')
    try {
      if (file.size > 4 * 1024 * 1024) throw Error('Choose a file up to 4 MiB.')
      const raw = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
        await file.arrayBuffer(),
      )
      const body = { raw, filename: file.name, source }
      if (preview) {
        const result = await api<{ revision: number; counts: Counts }>(
          'catalog/import',
          { ...body, token: preview.token },
          'POST',
          45000,
        )
        saved(
          'Import v' +
            result.revision +
            ' saved · ' +
            fmt(result.counts.new) +
            ' new · ' +
            fmt(result.counts.updated) +
            ' updated · ' +
            fmt(result.counts.rejected) +
            ' rejected',
        )
      } else setPreview(await api<Preview>('catalog/import', body, 'POST', 45000))
    } catch (e) {
      reset()
      fail((e as Error).message)
    } finally {
      wait(false)
    }
  }
  const rows = preview?.rows.filter((r) => !status || r.status === status) || []
  return (
    <Dialog
      title="Import KEV records"
      close={() => {
        if (!busy) close()
      }}
    >
      <div className="dcImport">
        <p>UTF-8 CSV · Up to 4 MiB and 10,000 records per file</p>
        <label>
          Source name
          <input
            disabled={busy}
            maxLength={120}
            placeholder="KEV · December release"
            value={source}
            onChange={(e) => {
              reset()
              setSource(e.target.value)
            }}
          />
        </label>
        <label className="dcUpload">
          <Icon name="files" />
          KEV CSV file
          <input
            type="file"
            accept=".csv"
            disabled={busy}
            onChange={(e) => {
              reset()
              pick(e.target.files?.[0])
            }}
          />
        </label>
        {preview && (
          <>
            <h3>Preview · {fmt(preview.rows.length)} records</h3>
            <Totals counts={preview.counts} />
            <label>
              Filter preview
              <select
                value={status}
                onChange={(e) => {
                  filter(e.target.value)
                  setPage(1)
                }}
              >
                <option value="">All rows</option>
                {Object.keys(preview.counts).map((k) => (
                  <option key={k}>{k}</option>
                ))}
              </select>
            </label>
            <div className="dcReview">
              {rows.slice((page - 1) * size, page * size).map((r) => (
                <div key={r.line}>
                  <span>Line {r.line}</span>
                  <strong>{r.id || 'Missing ID'}</strong>
                  <span className={r.status}>{r.status}</span>
                  <p>
                    {r.reason || r.title}
                    {r.changed.length > 0 && (
                      <span className="dcProduct">Changed fields · {r.changed.join(', ')}</span>
                    )}
                  </p>
                </div>
              ))}
            </div>
            <Pager page={page} count={rows.length} set={setPage} />
            <details>
              <summary>File SHA-256 · compared with v{preview.revision}</summary>
              <code>{preview.digest}</code>
            </details>
            <p>
              Only new and updated records will be saved. Existing entries absent from this file are
              retained.
            </p>
          </>
        )}
        {error && <p role="alert">{error}</p>}
        <div className="dcActions">
          <button disabled={busy} onClick={close}>
            Cancel
          </button>
          <button
            className="primary"
            disabled={
              busy ||
              !source.trim() ||
              !file ||
              (!!preview && !preview.counts.new && !preview.counts.updated)
            }
            onClick={send}
          >
            {busy ? 'Processing…' : preview ? 'Confirm import' : 'Preview CSV'}
          </button>
        </div>
      </div>
    </Dialog>
  )
}

function Records({ data, upload }: { data: Catalog; upload: () => void }) {
  const [query, search] = useState(''),
    [vendor, choose] = useState(''),
    [ransomware, filter] = useState('')
  const [selected, open] = useState<Entry>()
  const [page, setPage] = useState(1)
  const [sort, order] = useState('Newest added')
  const vendors = [...new Set(data.items.map((r) => r.vendorProject))].sort()
  const known = data.items.filter((r) => r.knownRansomwareCampaignUse === 'Known').length
  const percent = data.items.length ? (100 * known) / data.items.length : 0
  const rows = data.items.filter(
    (r) =>
      (!vendor || vendor === r.vendorProject) &&
      (!ransomware || ransomware === r.knownRansomwareCampaignUse) &&
      [r.cveID, r.product, r.vendorProject, r.vulnerabilityName, r.cwes]
        .join(' ')
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  )
  rows.sort((a, b) =>
    sort === 'Newest added'
      ? b.dateAdded.localeCompare(a.dateAdded)
      : sort === 'Due date'
        ? a.dueDate.localeCompare(b.dueDate)
        : a.cveID.localeCompare(b.cveID),
  )
  const current = Math.min(page, Math.max(1, Math.ceil(rows.length / size)))
  const batch = data.history.find((b) => b.revision === selected?.revision)
  return (
    <>
      <section className="dcStats dcPanel">
        {[
          ['database', 'CVE records', data.items.length],
          ['files', 'Vendors', vendors.length],
          ['shield-check', 'Ransomware use', known],
        ].map(([icon, name, n], index) => (
          <div key={name}>
            <div className="dcSymbol">
              <Icon name={String(icon)} />
            </div>
            <div>
              <span>{name}</span>
              <b>{fmt(Number(n))}</b>
            </div>
            {index === 2 && (
              <div className="dcMeter">
                <span>{percent.toFixed(1)}% known</span>
                <progress value={known} max={data.items.length || 1} />
              </div>
            )}
          </div>
        ))}
      </section>
      <section className="dcPanel">
        <div className="dcFilters">
          <input
            aria-label="Search enrichment"
            type="search"
            placeholder="Search CVE ID, vendor, product or CWE"
            value={query}
            onChange={(e) => {
              search(e.target.value)
              setPage(1)
            }}
          />
          <select
            aria-label="Vendor"
            value={vendor}
            onChange={(e) => {
              choose(e.target.value)
              setPage(1)
            }}
          >
            <option value="">All vendors</option>
            {vendors.map((v) => (
              <option key={v}>{v}</option>
            ))}
          </select>
          <select
            aria-label="Ransomware use"
            value={ransomware}
            onChange={(e) => {
              filter(e.target.value)
              setPage(1)
            }}
          >
            <option value="">Ransomware · All</option>
            <option>Known</option>
            <option>Unknown</option>
          </select>
          <select
            aria-label="Order records"
            value={sort}
            onChange={(e) => {
              order(e.target.value)
              setPage(1)
            }}
          >
            <option>Newest added</option>
            <option>Due date</option>
            <option>CVE ID</option>
          </select>
        </div>
        <div className="dcRow dcHead">
          <span>CVE ID</span>
          <span>Vendor / Product</span>
          <span>Date added</span>
          <span>Remediation due</span>
          <span>Ransomware use</span>
        </div>
        {rows.slice((current - 1) * size, current * size).map((row) => (
          <button key={row.cveID} className="dcRow" onClick={() => open(row)}>
            <code>{row.cveID}</code>
            <span>
              <strong>{row.vendorProject}</strong>
              <span className="dcProduct">{row.product}</span>
            </span>
            <time>{row.dateAdded}</time>
            <time>{row.dueDate}</time>
            <span className={'dcPill ' + row.knownRansomwareCampaignUse}>
              {row.knownRansomwareCampaignUse}
            </span>
            <span aria-hidden="true">›</span>
          </button>
        ))}
        {!rows.length && (
          <div className="dcBlank">
            <div className="dcSymbol">
              <Icon name="database" />
            </div>
            <h2>{data.items.length ? 'No matching records' : 'Start your enrichment library'}</h2>
            <p>
              {data.items.length
                ? 'Try another filter or CVE ID.'
                : 'Preview a local KEV file, resolve data issues and confirm changes.'}
            </p>
            {data.items.length ? (
              <button
                onClick={() => {
                  search('')
                  choose('')
                  filter('')
                  setPage(1)
                }}
              >
                Clear filters
              </button>
            ) : (
              <button className="primary" onClick={upload}>
                Choose a CSV file
              </button>
            )}
          </div>
        )}
        <Pager count={rows.length} page={current} set={setPage} />
      </section>
      {selected && (
        <Dialog title={selected.cveID} close={() => open(undefined)}>
          <div className="dcDetail">
            <h3>{selected.vulnerabilityName}</h3>
            <p>
              {selected.vendorProject} · {selected.product}
            </p>
            <dl>
              {Object.entries({
                Description: selected.shortDescription,
                'Required action': selected.requiredAction,
                'Catalog dates': selected.dateAdded + ' → ' + selected.dueDate,
                'Ransomware use': selected.knownRansomwareCampaignUse,
                'Forensic triage': selected.forensicTriage,
                CWE: selected.cwes,
                Notes: selected.notes,
                Source: batch && batch.source + ' · ' + batch.filename + ' · v' + batch.revision,
              }).map(([k, v]) => (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd>{v || '—'}</dd>
                </div>
              ))}
            </dl>
          </div>
        </Dialog>
      )}
    </>
  )
}

function Databases({ db, go }: { db: Database; go: (page: string) => void }) {
  const [result, set] = useState('')
  const [busy, wait] = useState(false)
  async function check() {
    wait(true)
    try {
      const r = await api<{ total: number; invalid: number; time: string }>(
        'catalog/integrity',
        undefined,
        undefined,
        45000,
      )
      set(date(r.time) + ' · ' + r.total + ' files checked · ' + r.invalid + ' integrity failures')
    } catch (e) {
      set((e as Error).message)
    } finally {
      wait(false)
    }
  }
  return (
    <section className="dcPanel dcBody">
      <div className="bar">
        <h2>PostgreSQL · {db.version}</h2>
        <strong>{(db.size / 1048576).toFixed(1)} MiB</strong>
      </div>
      <div className="dcGrid">
        {Object.entries(db.counts).map(([name, n]) => (
          <div key={name}>
            <span>{name}</span>
            <b>{fmt(n)}</b>
          </div>
        ))}
      </div>
      <h3>Evidence & report integrity</h3>
      <p>Compare the stored SHA-256 digests with the original evidence and approved Word files.</p>
      <p role="status">{result}</p>
      <div className="dcActions">
        <button className="primary" disabled={busy} onClick={check}>
          {busy ? 'Verifying…' : 'Verify files'}
        </button>
        {['Dictionary', 'Knowledge', 'Backups', 'Service health', 'Settings', 'Activity log'].map(
          (page) => (
            <button key={page} onClick={() => go(page)}>
              {page}
            </button>
          ),
        )}
      </div>
    </section>
  )
}

export function DataCenter({ go }: { go: (page: string) => void }) {
  const [data, set] = useState<Catalog>()
  const leave = useLeave()
  const [tab, select] = useState(tabs[0])
  const [modal, show] = useState(false)
  const [error, fail] = useState('')
  const [message, tell] = useState('')
  const [busy, wait] = useState(false)
  async function refresh() {
    wait(true)
    fail('')
    try {
      const [catalog, readers] = await Promise.all([
        api<Omit<Catalog, 'readers'>>('catalog'),
        api<Readers>('catalog/readers'),
      ])
      set({ ...catalog, readers })
    } catch (e) {
      fail((e as Error).message)
    } finally {
      wait(false)
    }
  }
  useEffect(() => {
    void refresh()
  }, [])
  return (
    <div className="dc">
      <div className="dcTop">
        <h1>Data center</h1>
        <span className={error || busy || !data ? 'dcHealth pending' : 'dcHealth'}>
          {error ? 'Sync failed' : busy ? 'Refreshing…' : data ? 'PostgreSQL connected' : 'Connecting…'}
        </span>
        <button
          aria-label="Refresh data center"
          disabled={busy}
          onClick={() => {
            leave(() => {
              tell('')
              void refresh()
            })
          }}
        >
          <Icon name="refresh-cw" />
        </button>
        <button className="primary" disabled={busy} onClick={() => leave(() => show(true))}>
          <Icon name="files" />
          Import CSV
        </button>
      </div>
      <div className="dcTabs">
        {tabs.map((t) => (
          <button
            key={t}
            disabled={busy}
            aria-pressed={tab === t}
            onClick={() => {
              if (t !== tab)
                leave(() => {
                  select(t)
                  tell('')
                })
            }}
          >
            {t}
          </button>
        ))}
      </div>
      {error && <p role="alert">{error}</p>}
      {message && <p role="status">{message}</p>}
      {data && (
        <>
          {tab === tabs[0] && <Records data={data} upload={() => show(true)} />}
          {tab === tabs[1] && <Databases db={data.database} go={go} />}
          {/* Enter the editor only with refreshed defaults. Explicit refresh already guards dirty edits. */}
          {tab === tabs[2] && !busy &&
            (!data.readers.nmap ? (
              <button onClick={() => go('Tool integrations')}>
                Nmap reader disabled · Manage integrations
              </button>
            ) : (
              <ReportProfile
                maxMiB={data.readers.limit}
                key={data.readers.limit}
                profile={data.profile}
                saved={(profile) => {
                  set({ ...data, profile })
                  tell('Report settings saved · v' + profile.revision)
                }}
              />
            ))}
          {tab === tabs[3] && (
            <section className="dcPanel dcBody">
              <h2>Import history</h2>
              {data.history.length > 0 && (
                <p>
                  {fmt(data.history.length)} confirmed batches ·{' '}
                  {fmt(new Set(data.history.map((b) => b.source)).size)} distinct sources · Last update{' '}
                  {date(data.history[0].created)}
                </p>
              )}
              {!data.history.length && <p>No confirmed imports yet.</p>}
              {data.history.map((b) => (
                <details key={b.revision}>
                  <summary>
                    v{b.revision} · {b.filename} · {date(b.created)}
                  </summary>
                  <p>
                    {b.source} · {b.actor}
                  </p>
                  <Totals counts={b.counts} />
                  <code>SHA-256 · {b.digest}</code>
                </details>
              ))}
            </section>
          )}
        </>
      )}
      {modal && (
        <ImportCsv
          close={() => show(false)}
          saved={(text) => {
            show(false)
            select(tabs[0])
            tell(text)
            void refresh()
          }}
        />
      )}
    </div>
  )
}
