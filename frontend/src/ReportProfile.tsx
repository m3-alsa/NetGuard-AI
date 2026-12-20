import { useLeave, usePending } from './Unsaved'
import { useEffect, useState, useLayoutEffect } from 'react'
import { api, Icon } from './shared'

export type Profile = { revision: number; limit: number; layout: string; grouping: string }
type Observation = { status: string; family: string; kind: string; services: number; named: number }

// Local aggregate preview. The original file and host identifiers stay out of the database.
async function readSummary(file: File, maxMiB: number) {
  if (file.size > maxMiB * 1024 * 1024) throw Error('Choose a file up to ' + maxMiB + ' MiB.')
  const text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
  // Discard the optional stylesheet instruction before parsing. Never resolve it.
  const source = text.replace(/<\?xml-stylesheet\s[^?]*\?>/gi, '').replace(/<!DOCTYPE\s+nmaprun\s*>/i, '')
  if (/<!DOCTYPE|<!ENTITY|<\?xml-stylesheet/i.test(source))
    throw Error('External declarations are not supported.')
  const xml = new DOMParser().parseFromString(source, 'application/xml')
  if (xml.querySelector('parsererror') || xml.documentElement.nodeName !== 'nmaprun')
    throw Error('Expected a saved Nmap XML report.')
  const hosts = Array.from(xml.documentElement.children).filter((n) => n.nodeName === 'host')
  if (!hosts.length) throw Error('This report has no host records.')
  return hosts.map((host) => {
    const ports = host.querySelectorAll('ports > port')
    return {
      status: host.querySelector('status')?.getAttribute('state') || 'Unknown',
      family: host.querySelector('address')?.getAttribute('addrtype') || 'Unknown',
      kind: host.querySelector('osclass')?.getAttribute('type') || 'Unknown',
      services: ports.length,
      named: host.querySelectorAll('ports > port > service[name]').length,
    }
  })
}

type Named = Profile & { name: string }
const libraryPath = 'catalog/reader-profiles'
export function ReportProfile({
  library = false,
  profile,
  saved,
  maxMiB,
}: {
  library?: boolean
  maxMiB: number
  profile: Profile
  saved: (p: Profile) => void
}) {
  const [name, rename] = useState('')
  const [selected, select] = useState('')
  const [items, list] = useState<Named[]>([])
  const [message, tell] = useState('')
  const [draft, change] = useState(profile)
  const entry = items.find((i) => i.name === selected)
  const clean = name.trim()
  const valid = /^[\p{L}\p{N}_ .()-]{1,60}$/u.test(clean)
  const same = (a: Profile, b: Profile) =>
    a.layout === b.layout && a.limit === b.limit && a.grouping === b.grouping
  const overwrite = entry?.name === clean
  const leave = useLeave()
  usePending(name !== selected || !same(entry || profile, draft), 'Report profile')
  function choose(item?: Named) {
    select(item?.name || '')
    rename(item?.name || '')
    change(item ? { ...profile, limit: item.limit, layout: item.layout, grouping: item.grouping } : profile)
    fail('')
    tell('')
  }
  useEffect(() => {
    if (!library) return
    let active = true
    api<{ items: Named[] }>(libraryPath)
      .then((data) => {
        if (active) list(data.items)
      })
      .catch((e) => {
        if (active) fail(e.message)
      })
    return () => {
      active = false
    }
  }, [library])
  async function saveNamed() {
    wait(true)
    fail('')
    tell('')
    try {
      const next = await api<Named>(
        libraryPath,
        { ...draft, name: clean, revision: overwrite ? entry!.revision : 0 },
        'PUT',
      )
      list((prev) => [next, ...prev.filter((i) => i.name !== next.name)])
      choose(next)
      tell('Profile saved · ' + next.name + ' · v' + next.revision)
    } catch (e) {
      fail((e as Error).message)
    } finally {
      wait(false)
    }
  }
  // Apply confirmed defaults before the controls can receive input. A passive
  // effect here could overwrite the first click after opening this tab.
  useLayoutEffect(() => change(profile), [profile])
  const [records, set] = useState<Observation[]>([])
  const [error, fail] = useState('')
  const [busy, wait] = useState(false)
  const subset = records.slice(0, draft.limit)
  const groups = new Map<string, number>()
  for (const row of subset) {
    const group =
      draft.grouping === 'Status' ? row.status : draft.grouping === 'Address family' ? row.family : row.kind
    groups.set(group, (groups.get(group) || 0) + 1)
  }
  const services = subset.reduce((total, r) => total + r.services, 0)
  const named = subset.reduce((total, r) => total + r.named, 0)
  async function preview(file?: File) {
    set([])
    fail('')
    if (!file) return
    wait(true)
    try {
      set(await readSummary(file, maxMiB))
    } catch (e) {
      fail((e as Error).message)
    } finally {
      wait(false)
    }
  }
  async function save() {
    wait(true)
    fail('')
    try {
      saved(await api<Profile>('catalog/profile', draft, 'PUT'))
    } catch (e) {
      fail((e as Error).message)
    } finally {
      wait(false)
    }
  }
  return (
    <section className="dcPanel dcProfile">
      <div className="dcBand">
        <Icon name="settings-2" />
        {library ? 'Nmap · Report profiles' : 'Nmap report settings'}{' '}
        <span>Default · v{profile.revision}</span>
      </div>
      <div className="dcBody">
        {library && (
          <>
            <p>
              Create a named layout for offline reports. No file is required. These settings do not run
              Nmap.
            </p>
            <div className="profileLibrary">
              <label>
                Saved report profiles
                <select
                  disabled={busy}
                  value={selected}
                  onChange={(e) => {
                    const next = items.find((i) => i.name === e.target.value)
                    leave(() => choose(next), 'Report profile')
                  }}
                >
                  <option value="">New from default</option>
                  {items.map((i) => (
                    <option key={i.name} value={i.name}>
                      {i.name} · v{i.revision}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Report profile name
                <input
                  disabled={busy}
                  maxLength={60}
                  placeholder="Monthly inventory"
                  value={name}
                  onChange={(e) => {
                    rename(e.target.value)
                    tell('')
                  }}
                />
              </label>
              <button disabled={busy} onClick={() => leave(() => choose(), 'Report profile')}>
                New profile
              </button>
            </div>
            {name && !valid && (
              <p>Use letters, numbers, spaces, dots, underscores, parentheses or hyphens.</p>
            )}
          </>
        )}
        <fieldset className="profileOptions" disabled={busy}>
          <div className="bar">
            <h3>Host records in preview</h3>
            <output>{draft.limit}</output>
          </div>
          <input
            type="range"
            aria-label="Host record limit"
            min={1}
            max={1000}
            value={draft.limit}
            onChange={(e) => change({ ...draft, limit: Number(e.target.value) })}
          />
          <div className="dcChoices limits">
            {[25, 100, 250, 500, 1000].map((n) => (
              <button
                key={n}
                aria-pressed={n === draft.limit}
                onClick={() => change({ ...draft, limit: n })}
              >
                {n}
              </button>
            ))}
          </div>
          <h3>Report layout</h3>
          <div className="dcChoices">
            {[
              ['Summary', 'Host counts', 'database'],
              ['Inventory', 'Service totals', 'files'],
              ['Coverage', 'Service naming coverage', 'activity'],
            ].map(([layout, help, icon]) => (
              <button
                key={layout}
                aria-pressed={draft.layout === layout}
                onClick={() => change({ ...draft, layout })}
              >
                <Icon name={icon} />
                <strong>{layout}</strong>
                <span>{help}</span>
              </button>
            ))}
          </div>
          <h3>Group records by</h3>
          <div className="dcChoices">
            {['Status', 'Address family', 'Device type'].map((grouping) => (
              <button
                key={grouping}
                aria-pressed={draft.grouping === grouping}
                onClick={() => change({ ...draft, grouping })}
              >
                {grouping}
              </button>
            ))}
          </div>
        </fieldset>
        {library && (
          <>
            <div className="profileRecap">
              {draft.layout} · By {draft.grouping.toLowerCase()} · First {draft.limit} records
            </div>
            <div className="dcActions">
              <button
                className="primary"
                disabled={busy || !valid || !!(overwrite && entry && same(entry, draft))}
                onClick={saveNamed}
              >
                {overwrite ? 'Update profile' : entry ? 'Save as new profile' : 'Save profile'}
              </button>
            </div>
            {message && <p role="status">{message}</p>}
          </>
        )}
        <details open={!library}>
          <summary>Preview a saved report (optional)</summary>
          <label className="dcUpload">
            <Icon name="files" />
            Saved Nmap XML · {maxMiB} MiB max
            <input
              type="file"
              disabled={busy}
              accept=".xml"
              onChange={(e) => preview(e.target.files?.[0])}
            />
          </label>
          <p>Preview aggregate counts in this browser. Saving stores the profile only.</p>
        </details>
        {records.length > 0 && (
          <div className="dcResult">
            <h3>
              {draft.layout} · {subset.length} of {records.length} hosts
            </h3>
            {draft.layout === 'Inventory' && (
              <p>
                {services} service {services === 1 ? 'record' : 'records'} · {named} named
              </p>
            )}
            {draft.layout === 'Coverage' && (
              <p>{services ? Math.round((100 * named) / services) + '% named' : 'No service records'}</p>
            )}
            {[...groups].map(([name, n]) => (
              <div className="bar" key={name}>
                <span>{name}</span>
                <progress max={subset.length} value={n} />
                <strong>{n}</strong>
              </div>
            ))}
          </div>
        )}
        {error && <p role="alert">{error}</p>}
        <div className="dcActions">
          <button
            disabled={busy}
            onClick={() => {
              choose(entry)
            }}
          >
            Discard changes
          </button>
          <button className="primary" disabled={busy || same(profile, draft)} onClick={save}>
            {library ? 'Use as default' : 'Save report settings'}
          </button>
        </div>
      </div>
    </section>
  )
}
