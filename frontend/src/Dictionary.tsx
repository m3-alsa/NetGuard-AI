import { useState, useEffect } from 'react'
import { api, Dialog, Icon } from './shared'
import './management.css'

type Entry = { category: string; key: string; label: string; aliases: string[] }
type Suggestion = { id: string; value: string; category: string; count: number }
type Library = {
  revision: number
  version: number
  entries: Record<string, Entry>
  published: Record<string, Entry>
  suggestions: Suggestion[]
  history: { version: number; actor: string; time: string }[]
}
const categories = ['Finding', 'Service']
const spelling = (x: string) => x.trim().replace(/\s+/g, ' ').toLowerCase()
const words = (e: Entry) => [e.key, e.label, ...e.aliases]
const showEntry = (e?: Entry) => (e ? [e.label, ...e.aliases].join(' · ') : 'New definition')
type Editor = {
  category: string
  key: string
  label: string
  aliases: string
  editing?: string
  suggestion?: string
}

export function Dictionary({ go }: { go: (p: string) => void }) {
  const [data, set] = useState<Library>()
  const [tab, open] = useState('Definitions')
  const [filter, select] = useState('All')
  const [query, search] = useState('')
  const [form, edit] = useState<Editor>()
  const [decision, decide] = useState<{ item: Suggestion; target: string; action: string }>()
  const [confirmation, ask] = useState('')
  const [busy, wait] = useState(false)
  const [message, tell] = useState('')
  const [error, fail] = useState('')
  function close() {
    edit(undefined)
    decide(undefined)
    ask('')
    fail('')
  }
  async function sync(action = '', values: Record<string, unknown> = {}) {
    if (busy) return
    wait(true)
    fail('')
    tell('')
    try {
      const next = await api<Library>(
        'dictionary',
        action ? { action, revision: data?.revision, ...values } : undefined,
      )
      set(next)
      close()
      if (action === 'publish') {
        tell('Dictionary published · local-v' + next.version)
        open('Definitions')
      } else if (action)
        tell(
          action === 'reject'
            ? 'Suggestion rejected.'
            : action === 'discard'
              ? 'Draft discarded.'
              : 'Draft saved. Published definitions are unchanged.',
        )
    } catch (e) {
      fail((e as Error).message)
    } finally {
      wait(false)
    }
  }
  useEffect(() => {
    void sync()
  }, [])
  const rows = Object.entries(data?.entries || {})
  const changed = rows.filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(data?.published[k]))
  const matches = rows.filter(
    ([, e]) =>
      (filter === 'All' || filter === e.category) &&
      words(e).some((w) => spelling(w).includes(spelling(query))),
  )
  const aliases =
    form?.aliases
      .split(',')
      .map((a) => a.trim())
      .filter(Boolean) || []
  const entry = form && { category: form.category, label: form.label.trim(), key: form.key.trim(), aliases }
  const duplicate =
    entry &&
    rows.find(
      ([id, e]) =>
        id !== form?.editing &&
        entry.category === e.category &&
        words(e).some((w) => words(entry).map(spelling).includes(spelling(w))),
    )
  const alert = error && <p role="alert">{error}</p>
  const modal = form || decision || confirmation
  const blocked = () => {
    if (!busy) close()
  }
  const counts: Record<string, number> = {
    Definitions: rows.length,
    Suggestions: data?.suggestions.length || 0,
    Changes: changed.length,
    History: data?.history.length || 0,
  }
  return (
    <div className="inventory management">
      <div className="heading">
        <div>
          <h1>Dictionary</h1>
          <p>Normalize terms for future engagements. Approved work keeps its pinned edition.</p>
        </div>
        <div className="mgButtons">
          <button onClick={() => go('Knowledge')}>Knowledge</button>
          <button disabled={busy} onClick={() => sync()}>
            <Icon name="refresh-cw" />
            Reload
          </button>
        </div>
      </div>
      {!modal && alert}
      {message && <p role="status">{message}</p>}
      {data && (
        <>
          <div className="mgBanner">
            <Icon name="database" />
            <div>
              <strong>Published · local-v{data.version}</strong>
              <small>Shared draft · revision {data.revision}</small>
            </div>
            <button disabled={!changed.length || busy} onClick={() => open('Changes')}>
              Review changes · {changed.length}
            </button>
          </div>
          <div className="mgButtons mgTabs">
            {Object.entries(counts).map(([name, n]) => (
              <button
                key={name}
                aria-pressed={tab === name}
                onClick={() => {
                  open(name)
                  tell('')
                }}
              >
                {name} · {n}
              </button>
            ))}
          </div>
          <section className="ibox">
            {tab === 'Definitions' && (
              <>
                <div className="mgBar">
                  <div className="mgButtons">
                    <input
                      type="search"
                      aria-label="Search definitions"
                      placeholder="Identifier, name or alias"
                      value={query}
                      onChange={(e) => search(e.target.value)}
                    />
                    <div className="mgButtons mgTabs" role="group" aria-label="Definition category">
                      {['All', ...categories].map((c) => (
                        <button key={c} aria-pressed={filter === c} onClick={() => select(c)}>
                          {c}
                        </button>
                      ))}
                    </div>
                  </div>
                  <button
                    className="primary"
                    onClick={() =>
                      edit({
                        key: '',
                        label: '',
                        aliases: '',
                        category: filter === 'All' ? 'Finding' : filter,
                      })
                    }
                  >
                    Add definition
                  </button>
                </div>
                <p>
                  {matches.length} matching definitions · {rows.length} in draft
                </p>
                <div className="mgHead">
                  <span>Canonical name</span>
                  <span>Category</span>
                  <span>Aliases</span>
                  <span>Action</span>
                </div>
                {matches.map(([id, e]) => (
                  <div className="mgRun" key={id}>
                    <div>
                      <strong>{e.label}</strong>
                      <small>{e.key}</small>
                    </div>
                    <div>
                      {e.category}
                      {changed.some(([k]) => id === k) && (
                        <small className="warning">{data.published[id] ? 'Modified' : 'New'}</small>
                      )}
                    </div>
                    <span>{e.aliases.join(' · ') || '—'}</span>
                    <button onClick={() => edit({ ...e, aliases: e.aliases.join(', '), editing: id })}>
                      Edit
                    </button>
                  </div>
                ))}
              </>
            )}
            {tab === 'Suggestions' && (
              <>
                <h2>Unmapped terms</h2>
                <p>
                  Each applied, verified evidence record contributes once per term. Accept or merge into the
                  draft before publishing.
                </p>
                {!data.suggestions.length && <p>No new terms from verified evidence.</p>}
                {data.suggestions.map((s) => (
                  <div key={s.id} className="mgBar mgProposal">
                    <div>
                      <strong>{s.value}</strong>
                      <small>
                        {s.category} · {s.count} distinct evidence records
                      </small>
                    </div>
                    <div className="mgButtons">
                      <button
                        onClick={() =>
                          edit({
                            category: s.category,
                            key: spelling(s.value)
                              .replace(/[^a-z0-9]+/g, '-')
                              .slice(0, 64),
                            label: s.value,
                            aliases: '',
                            suggestion: s.id,
                          })
                        }
                      >
                        Accept
                      </button>
                      <button
                        disabled={!rows.some(([, r]) => r.category === s.category)}
                        onClick={() => decide({ item: s, target: '', action: 'merge' })}
                      >
                        Merge
                      </button>
                      <button onClick={() => decide({ item: s, target: '', action: 'reject' })}>
                        Reject
                      </button>
                    </div>
                  </div>
                ))}
              </>
            )}
            {tab === 'Changes' && (
              <>
                <div className="mgBar">
                  <h2>Changes since local-v{data.version}</h2>
                  <div className="mgButtons">
                    <button disabled={busy || !changed.length} onClick={() => ask('discard')}>
                      Discard draft
                    </button>
                    <button
                      className="primary"
                      disabled={busy || !changed.length}
                      onClick={() => ask('publish')}
                    >
                      Publish dictionary
                    </button>
                  </div>
                </div>
                {!changed.length && <p>The draft matches the published edition.</p>}
                {changed.map(([id, e]) => (
                  <div className="mgDiff" key={id}>
                    <b>{id}</b>
                    <div>
                      <small>Published</small>
                      {showEntry(data.published[id])}
                    </div>
                    <div>
                      <small>Draft</small>
                      {showEntry(e)}
                    </div>
                  </div>
                ))}
              </>
            )}
            {tab === 'History' && (
              <>
                <h2>Publication history</h2>
                {data.history.map((h) => (
                  <div key={h.version} className="mgDiff">
                    <b>local-v{h.version}</b>
                    <span>{h.actor}</span>
                    <span>{new Date(h.time).toLocaleString('en-GB')}</span>
                  </div>
                ))}
              </>
            )}
          </section>
          {form && entry && (
            <Dialog
              title={
                form.editing ? 'Edit definition' : form.suggestion ? 'Accept suggestion' : 'New definition'
              }
              close={blocked}
            >
              <fieldset className="mgForm" disabled={busy}>
                <label>
                  Category
                  <select
                    disabled={!!form.editing || !!form.suggestion}
                    value={form.category}
                    onChange={(e) => edit({ ...form, category: e.target.value })}
                  >
                    {categories.map((c) => (
                      <option key={c}>{c}</option>
                    ))}
                  </select>
                </label>
                <label>
                  Stable identifier
                  <input
                    placeholder="inventory-record"
                    maxLength={64}
                    disabled={!!form.editing}
                    value={form.key}
                    onChange={(e) => edit({ ...form, key: e.target.value })}
                  />
                </label>
                <label className="mgWide">
                  Canonical name
                  <input
                    placeholder="Asset inventory"
                    maxLength={120}
                    value={form.label}
                    onChange={(e) => edit({ ...form, label: e.target.value })}
                  />
                </label>
                <label className="mgWide">
                  Aliases · comma separated
                  <input
                    placeholder="Register, Stock"
                    maxLength={3400}
                    value={form.aliases}
                    onChange={(e) => edit({ ...form, aliases: e.target.value })}
                  />
                </label>
              </fieldset>
              <p>
                Use a lowercase identifier with digits, underscores or hyphens. Existing identifiers are
                fixed.
              </p>
              {duplicate && (
                <p className="warning">
                  Already mapped to {duplicate[1].label} · {duplicate[1].key}
                </p>
              )}
              {alert}
              <button
                className="primary"
                disabled={
                  busy || !!duplicate || !entry.label || !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(entry.key)
                }
                onClick={() =>
                  sync(form.suggestion ? 'accept' : 'save', {
                    entry,
                    editing: form.editing,
                    suggestion: form.suggestion,
                  })
                }
              >
                Save to draft
              </button>
            </Dialog>
          )}
          {decision && (
            <Dialog
              title={decision.action === 'merge' ? 'Merge as an alias' : 'Reject suggestion'}
              close={blocked}
            >
              <p>
                {decision.item.category} · {decision.item.value}
              </p>
              {decision.action === 'merge' ? (
                <label className="mgForm">
                  Merge target
                  <select
                    value={decision.target}
                    onChange={(e) => decide({ ...decision, target: e.target.value })}
                  >
                    <option value="">Choose a definition</option>
                    {rows
                      .filter(([, v]) => v.category === decision.item.category)
                      .map(([k, v]) => (
                        <option key={k} value={k}>
                          {v.label}
                        </option>
                      ))}
                  </select>
                </label>
              ) : (
                <p>This term will be dismissed without creating a definition.</p>
              )}
              {alert}
              <button
                className="primary"
                disabled={busy || (decision.action === 'merge' && !decision.target)}
                onClick={() =>
                  sync(decision.action, { target: decision.target, suggestion: decision.item.id })
                }
              >
                {decision.action === 'merge' ? 'Confirm merge' : 'Confirm rejection'}
              </button>
            </Dialog>
          )}
          {confirmation && (
            <Dialog
              title={
                confirmation === 'publish' ? 'Publish local-v' + (data.version + 1) : 'Discard shared draft'
              }
              close={blocked}
            >
              <p>
                {changed.length} changes ·{' '}
                {confirmation === 'publish'
                  ? 'Only future approvals use this edition.'
                  : 'All pending changes will be lost.'}
              </p>
              {alert}
              <button className="primary" disabled={busy} onClick={() => sync(confirmation)}>
                {confirmation === 'publish' ? 'Confirm publication' : 'Confirm discard'}
              </button>
            </Dialog>
          )}
        </>
      )}
    </div>
  )
}
