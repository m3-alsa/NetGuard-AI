import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  useMemo,
  type ReactNode,
} from 'react'
import { Dialog } from './shared'

type Action = () => void
const Guard = createContext({
  leave: (action: Action, _only?: string) => action(),
  register:
    (_name: string): Action =>
    () => {},
})

// Only descriptions live here. Draft content belongs to its authorized editor.
export function Unsaved({ children }: { children: ReactNode }) {
  const entries = useRef(new Map<symbol, string>())
  const [prompt, ask] = useState<{ action: Action; names: string[] }>()
  const guard = useMemo(
    () => ({
      register(name: string) {
        const id = Symbol()
        entries.current.set(id, name)
        return () => {
          entries.current.delete(id)
          if (!entries.current.size) ask(undefined)
        }
      },
      leave(action: Action, only?: string) {
        const names = Array.from(entries.current.values()).filter((name) => !only || name === only)
        if (names.length) ask({ action, names })
        else action()
      },
    }),
    [],
  )
  useLayoutEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (entries.current.size) {
        e.preventDefault()
        e.returnValue = true
      }
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [])
  return (
    <Guard.Provider value={guard}>
      {children}
      {prompt && (
        <div className="page" style={{ display: 'contents' }}>
          <Dialog title="Unsaved changes" close={() => ask(undefined)}>
            <p>{prompt.names.join(' · ')}</p>
            <p>Leaving will discard your unsaved edits.</p>
            <div className="tools">
              <button className="primary" onClick={() => ask(undefined)}>
                Keep editing
              </button>
              <button
                onClick={() => {
                  ask(undefined)
                  prompt.action()
                }}
              >
                Discard and leave
              </button>
            </div>
          </Dialog>
        </div>
      )}
    </Guard.Provider>
  )
}
export function usePending(dirty: boolean, name: string) {
  const { register } = useContext(Guard)
  useLayoutEffect(() => {
    if (dirty) return register(name)
  }, [dirty, name, register])
}
export function useLeave() {
  return useContext(Guard).leave
}
