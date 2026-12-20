import { useEffect, useRef, useState } from 'react'
import { Icon } from './shared'
import type { Queue } from './Operations'
import { summarize } from './sequence'
import './monitor.css'

type Props = {
  task: Queue['items'][number]
  code: string
  offline: boolean
  suspended: boolean
  updated: string
  refresh: () => void
  revoke: () => void
  close: () => void
  inspect: () => void
}

// A socket is an invalidation signal only. Render the ordered REST snapshot, never
// append incoming events to stale state or replay a task on reconnect.
export function TaskMonitor({
  task,
  code,
  offline,
  suspended,
  updated,
  refresh,
  revoke,
  close,
  inspect,
}: Props) {
  const [mini, collapse] = useState(false)
  const [connected, live] = useState(false)
  const [following, follow] = useState(true)
  const log = useRef<HTMLDivElement>(null)
  const latest = useRef({ refresh, revoke, version: task.version })
  latest.current = { refresh, revoke, version: task.version }
  const running = task.status === 'Running'
  useEffect(() => {
    if (!running || suspended) return
    let disposed = false
    let socket: WebSocket | undefined
    let timer = 0
    function subscribe() {
      if (disposed) return
      const scheme = location.protocol === 'https:' ? 'wss' : 'ws'
      socket = new WebSocket(scheme + '://' + location.host + '/api/v1/tasks/' + task.id + '/stream')
      socket.onmessage = (event) => {
        if (!disposed && event.data === 'revoked') {
          disposed = true
          latest.current.revoke()
          return
        }
        if (disposed || !/^\d+$/.test(event.data)) return
        live(true)
        if (Number(event.data) > latest.current.version) latest.current.refresh()
      }
      socket.onclose = () => {
        if (disposed) return
        live(false)
        latest.current.refresh()
        timer = window.setTimeout(subscribe, 4500)
      }
    }
    subscribe()
    return () => {
      disposed = true
      window.clearTimeout(timer)
      socket?.close()
      live(false)
    }
  }, [task.id, running, suspended])
  useEffect(() => {
    if (log.current && following) log.current.scrollTop = log.current.scrollHeight
  }, [following, mini, task.version])
  const op = task.operations[task.index]
  const totals = summarize(task.operations)
  const signal = offline
    ? 'Offline · Last known state'
    : !running
      ? 'Recorded history'
      : connected
        ? 'Live · WebSocket'
        : 'Syncing · REST'
  return (
    <section className={'taskMonitor' + (mini ? ' compact' : '')} aria-label="Task monitor">
      <div className="monitorTitle">
        <Icon name="activity" />
        <b>
          {code} / T{task.number} · {task.status}
        </b>
        <button aria-label={mini ? 'Expand monitor' : 'Minimize monitor'} onClick={() => collapse(!mini)}>
          <Icon name={mini ? 'chevron-up' : 'chevron-down'} />
        </button>
        <button aria-label="Close monitor" onClick={close}>
          <Icon name="x" />
        </button>
      </div>
      <div className="monitorSignal">
        <span className={connected && !offline && running ? 'streaming' : ''}>{signal}</span>
        <time>{updated}</time>
      </div>
      {!mini && (
        <>
          <div className="monitorFocus">
            <strong>{task.name}</strong>
            <p>
              O{task.index + 1} / {task.operations.length} · {op.label || op.name} · {op.status}
            </p>
            <small>
              {totals.completed} completed · {totals.skipped} skipped · {totals.receipts} receipts
            </small>
          </div>
          <div
            className="monitorFeed"
            ref={log}
            role="log"
            aria-label="Recorded events"
            aria-live={following ? 'polite' : 'off'}
            tabIndex={0}
          >
            {task.events.map((e, i) => (
              <div key={i}>
                <time>{new Date(e.time).toLocaleTimeString('en-GB')}</time>
                <span>
                  <b>{e.actor}</b> · {e.message}
                </span>
              </div>
            ))}
          </div>
          <div className="monitorFoot">
            <button aria-pressed={following} onClick={() => follow(!following)}>
              {following ? 'Stop auto-scroll' : 'Follow latest'}
            </button>
            <button
              disabled={offline}
              onClick={() => {
                collapse(true)
                inspect()
              }}
            >
              View task <Icon name="arrow-right" />
            </button>
          </div>
        </>
      )}
    </section>
  )
}
