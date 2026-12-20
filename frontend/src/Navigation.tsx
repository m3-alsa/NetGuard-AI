import { useState, useEffect } from 'react'
import { Dialog, Icon, Logo, type Role } from './shared'

type Group = { label: string; icon: string; pages: string[] }
export function groupsFor(role: Role): Group[] {
  const manager = role === 'manager'
  const analyst = role === 'analyst'
  return [
    {
      label: 'Workspace',
      icon: 'folder',
      pages: manager ? ['Clients', 'Engagements'] : ['Engagements', ...(analyst ? ['My operations'] : [])],
    },
    {
      label: 'Assessment',
      icon: 'shield-check',
      pages: ['Evidence', 'Assets', ...(manager ? ['Reports', 'Report template'] : ['Drafts'])],
    },
    ...(manager
      ? [
          {
            label: 'Tools & data',
            icon: 'database',
            pages: ['Tool integrations', 'Data center', 'Dictionary', 'Knowledge', 'Backups'],
          },
          {
            label: 'Administration',
            icon: 'settings-2',
            pages: ['Employees', 'Service health', 'Settings', 'Activity log', 'API Explorer'],
          },
        ]
      : [{ label: 'Account', icon: 'user-round', pages: ['Activity'] }]),
  ]
}

type Props = {
  role: Role
  page: string
  go: (name: string) => void
  change: () => void
  logout: () => void
  mobile: boolean
  close: () => void
}
export function Navigation({ role, page, go, change, logout, mobile, close }: Props) {
  const groups = groupsFor(role)
  const current = groups.find((g) => g.pages.includes(page))?.label
  const [open, show] = useState<string | undefined>(current || 'Workspace')
  useEffect(() => {
    if (current) show(current)
  }, [current, page])
  useEffect(() => {
    const mq = window.matchMedia('(max-width:920px)')
    const reset = () => {
      if (!mq.matches) close()
    }
    mq.addEventListener('change', reset)
    return () => mq.removeEventListener('change', reset)
  }, [close])
  function visit(name: string) {
    go(name)
    close()
  }
  const contents = (
    <>
      <Logo />
      <div className="role">{role}</div>
      <button
        aria-label="Overview"
        title="Overview"
        className={page === 'Overview' ? 'selected' : ''}
        onClick={() => visit('Overview')}
      >
        <Icon name="layout-dashboard" />
        <span>Overview</span>
      </button>
      {groups.map((group) => (
        <div className="navGroup" key={group.label}>
          <button
            aria-label={group.label}
            title={group.label}
            aria-expanded={open === group.label}
            className={current === group.label ? 'currentGroup' : ''}
            onClick={() => show(open === group.label ? undefined : group.label)}
          >
            <Icon name={group.icon} />
            <span>{group.label}</span>
            <Icon name={open === group.label ? 'chevron-up' : 'chevron-down'} />
          </button>
          {open === group.label && (
            <div className="navChildren">
              {group.pages.map((link) => (
                <button
                  key={link}
                  aria-label={link}
                  title={link}
                  aria-current={page === link ? 'page' : undefined}
                  className={page === link ? 'selected' : ''}
                  onClick={() => visit(link)}
                >
                  {link}
                </button>
              ))}
            </div>
          )}
        </div>
      ))}
      <div className="spacer" />
      <button
        title="Change password"
        aria-label="Change password"
        onClick={() => {
          close()
          change()
        }}
      >
        <Icon name="key-round" />
        <span>Change password</span>
      </button>
      <button
        title="Sign out"
        aria-label="Sign out"
        onClick={() => {
          close()
          logout()
        }}
      >
        <Icon name="log-out" />
        <span>Sign out</span>
      </button>
    </>
  )
  return mobile ? (
    <Dialog title="Navigation" close={close}>
      <div className="navMobile">{contents}</div>
    </Dialog>
  ) : (
    <aside aria-label="Main navigation">{contents}</aside>
  )
}
