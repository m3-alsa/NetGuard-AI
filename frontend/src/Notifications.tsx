import { useEffect, useRef, useState } from 'react'
import { api, Dialog } from './shared'

type Notice = {
  id: string
  read: boolean
  critical: boolean
  time: string
  page: string
  event: string
  code: string
  engagement: string | null
}
type Feed = { items: Notice[]; pending: number; unread: number }
type Go = (page: string, id?: string) => void
const empty: Feed = { items: [], pending: 0, unread: 0 }

export function useInbox(go: Go, revalidate: () => void) {
  const check = useRef(revalidate)
  check.current = revalidate
  const [feed, setFeed] = useState<Feed>(empty)
  const [live, connect] = useState(false)
  const [error, fail] = useState('')
  const [quick, show] = useState(false)
  const seq = useRef(0)
  async function update(action = '') {
    const ticket = ++seq.current
    try {
      const next = await api<Feed>('notifications' + action, action ? {} : undefined)
      if (ticket === seq.current) {
        setFeed(next)
        fail('')
      }
      return next
    } catch (e) {
      if (ticket === seq.current) {
        setFeed(empty)
        fail((e as Error).message)
      }
    }
  }
  useEffect(() => {
    let closed = false
    let socket: WebSocket | undefined
    let retry = 0
    let reconnect = false
    function start() {
      if (closed) return
      const scheme = location.protocol === 'https:' ? 'wss' : 'ws'
      socket = new WebSocket(scheme + '://' + location.host + '/api/v1/notifications/stream')
      socket.onmessage = (event) => {
        if (!closed) {
          if (event.data === 'access' || reconnect) check.current()
          reconnect = false
          connect(true)
          void update()
        }
      }
      socket.onclose = () => {
        if (!closed) {
          connect(false)
          reconnect = true
          retry = window.setTimeout(start, 4000)
        }
      }
    }
    function online() {
      window.clearTimeout(retry)
      void update()
      if (!socket || socket.readyState === WebSocket.CLOSED) start()
    }
    function offline() {
      seq.current++
      setFeed(empty)
      connect(false)
      socket?.close()
      fail('Offline · reconnect to refresh')
    }
    online()
    const backup = window.setInterval(() => {
      if (socket?.readyState !== WebSocket.OPEN) void update()
    }, 10000)
    window.addEventListener('online', online)
    window.addEventListener('offline', offline)
    return () => {
      closed = true
      seq.current++
      socket?.close()
      window.clearInterval(backup)
      window.clearTimeout(retry)
      window.removeEventListener('online', online)
      window.removeEventListener('offline', offline)
    }
  }, [])
  async function visit(item: Notice) {
    // Resolve access again before navigating, including for previously read links.
    const current = await update(item.critical ? '' : '/' + item.id + '/read')
    const allowed = current?.items.find((row) => row.id === item.id)
    if (!allowed) return
    show(false)
    go(allowed.page, allowed.engagement || 'All')
  }
  function list(items: Notice[]) {
    return (
      <div className="noticeList">
        {error && <p role="alert">{error}</p>}
        {!items.length && !error && <p>No current notifications.</p>}
        {items.map((item) => (
          <div key={item.id} className={'noticeRow ' + (item.critical && !item.read ? 'urgent' : '')}>
            <button onClick={() => visit(item)}>
              <strong>
                {!item.read && <span className="unreadDot" aria-label="Unread" />}
                {item.code} {item.event}
              </strong>
              <span>
                {item.critical ? (item.read ? 'Acknowledged · ' : 'Action required · ') : ''}
                {new Date(item.time).toLocaleString()} · {item.page}
              </span>
            </button>
            {item.critical && !item.read && (
              <button className="primary" onClick={() => update('/' + item.id + '/acknowledge')}>
                Acknowledge
              </button>
            )}
          </div>
        ))}
      </div>
    )
  }
  return {
    bell: (
      <>
        <button
          className="bell"
          aria-label="Notifications"
          title={feed.unread + ' unread'}
          onClick={() => {
            show(true)
            void update()
          }}
        >
          <svg
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <path d="M6 9a6 6 0 0 1 12 0c0 6 3 6 3 8H3c0-2 3-2 3-8M10 20q2 3 4 0" />
          </svg>
          {feed.unread > 0 && <span>{feed.unread}</span>}
        </button>
        {quick && (
          <Dialog title="Recent notifications" close={() => show(false)}>
            {list([...feed.items].sort((a, b) => b.time.localeCompare(a.time)).slice(0, 5))}
            <button
              className="primary"
              onClick={() => {
                show(false)
                go('Notifications')
              }}
            >
              View all notifications
            </button>
          </Dialog>
        )}
      </>
    ),
    page: (
      <div className="platform">
        <div className="heading">
          <div>
            <h1>Notifications</h1>
            <p>
              {feed.unread} unread · {feed.pending} awaiting acknowledgement ·{' '}
              {live ? 'Live' : 'Reconnecting'}
            </p>
          </div>
          <button
            disabled={!feed.items.some((i) => !i.read && !i.critical)}
            onClick={() => update('/read-all')}
          >
            Mark all as read
          </button>
        </div>
        <section className="ibox">{list(feed.items)}</section>
      </div>
    ),
  }
}
