import { useEffect, useState } from 'react'
import { api } from './shared'

type Boundary = { scope: string; exclusions: string }
type Result = Boundary & { included: string; excluded: string; remaining: string }
export function ScopeReview({
  scope,
  exclusions,
  apply,
  ready,
}: {
  scope: string
  exclusions: string
  apply: (values: Boundary) => void
  ready: (key: string) => void
}) {
  const [result, set] = useState<Result>()
  const [error, fail] = useState('')
  const [attempt, retry] = useState(0)
  useEffect(() => {
    let current = true
    ready('')
    set(undefined)
    fail('')
    if (!scope.trim()) return
    const timer = setTimeout(async () => {
      try {
        const response = await api<Result>('engagements/scope-review', { scope, exclusions })
        if (!current) return
        set(response)
        if (response.scope === scope.trim() && response.exclusions === exclusions.trim())
          ready(JSON.stringify([scope, exclusions]))
      } catch (e) {
        if (current) fail((e as Error).message)
      }
    }, 280)
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [scope, exclusions, attempt, ready])
  if (!scope.trim()) return <p>Enter at least one authorized network or address.</p>
  if (error)
    return (
      <div role="alert">
        {error}
        <button onClick={() => retry(attempt + 1)}>Check again</button>
      </div>
    )
  if (!result) return <p role="status">Checking the authorization boundary…</p>
  const changed = result.scope !== scope.trim() || result.exclusions !== exclusions.trim()
  return (
    <div className="scopeReview" role="status">
      {changed && (
        <>
          <strong>Review the network addresses</strong>
          <p>
            A prefix covers the whole network. Confirm the included and excluded ranges before continuing.
          </p>
          <pre>
            Included · {result.scope}
            {'\n'}Excluded · {result.exclusions || 'None'}
          </pre>
          <button onClick={() => apply({ scope: result.scope, exclusions: result.exclusions })}>
            Use reviewed addresses
          </button>
        </>
      )}
      <div className="addressCounts">
        {['Included', 'Excluded', 'Remaining'].map((name, i) => (
          <div key={name}>
            <span>{name}</span>
            <strong>{[result.included, result.excluded, result.remaining][i]}</strong>
          </div>
        ))}
      </div>
      <p>
        Unique addresses, including network and broadcast addresses. This is an authorization count, not a
        host count.
      </p>
    </div>
  )
}
