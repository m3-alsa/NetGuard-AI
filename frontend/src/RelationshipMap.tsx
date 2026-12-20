import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { Model } from './Assets'
import { buildGraph, countLabel } from './assessment'
import { Icon } from './shared'

type Props = {
  data: Model
  selected: string
  select: (id: string) => void
  visible: string[]
  sources: (list: Model['links'][number]['sources']) => ReactNode
}

export function RelationshipMap({ data, selected, select, visible, sources }: Props) {
  const [zoom, scale] = useState(100)
  const [near, focus] = useState(false)
  const [expanded, expand] = useState(false)
  const pane = useRef<HTMLDivElement>(null)
  const area = useRef<HTMLDivElement>(null)
  const [narrow, setNarrow] = useState(false)
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setNarrow(entry.contentRect.width < 450))
    observer.observe(area.current!)
    return () => observer.disconnect()
  }, [])
  const matches = new Set(visible)
  // Keep the other endpoint for context, but never promote a hidden peer to a search match.
  const matchingEdges = data.links.filter((e) => e.ends.some((id) => matches.has(id)))
  const graph = buildGraph(
    [...visible, ...matchingEdges.flatMap((e) => e.ends).filter((id) => Object.hasOwn(data.assets, id))],
    matchingEdges,
    near ? selected : '',
    narrow,
  )
  const points = new Map(graph.points.map((p) => [p.id, p]))
  const links = graph.links
  const linked = new Set(links.flatMap((l) => l.ends))
  const isolated = graph.isolated.filter((id) => matches.has(id))
  function choose(id: string) {
    select(id)
    if (near) pane.current?.scrollTo(0, 0)
  }
  function label(id: string) {
    const a = data.assets[id]
    return id + ' · ' + (a.names[0] || 'Unnamed')
  }
  function tile(id: string) {
    const a = data.assets[id]
    const confirmed = Object.values(data.cases).filter(
      (c) => c.asset === id && c.status === 'Confirmed' && !c.blocked,
    ).length
    return (
      <button
        title={label(id)}
        aria-label={label(id)}
        aria-pressed={selected === id}
        className={'graphNode' + (!matches.has(id) ? ' contextNode' : '')}
        onClick={() => choose(id)}
      >
        <span className="glyph">
          <Icon name={a.services.length ? 'server' : 'monitor'} />
        </span>
        <strong>{label(id)}</strong>
        <span>
          {countLabel(a.services.length, 'service')} · {confirmed} confirmed
        </span>
      </button>
    )
  }
  const z = zoom / 100
  return (
    <div ref={area} className={'relations' + (expanded ? ' wideGraph' : '')}>
      <div className="graphHeader">
        <h2>Verified relationships</h2>
        <button aria-pressed={expanded} onClick={() => expand(!expanded)}>
          <Icon name="panel-left" />
          {expanded ? 'Show details' : 'Expand map'}
        </button>
      </div>
      <div className="graphTools">
        <button aria-pressed={near} disabled={!selected} onClick={() => focus(!near)}>
          Direct neighbors
        </button>
        <div>
          <button aria-label="Zoom out" disabled={zoom <= 75} onClick={() => scale(zoom - 25)}>
            −
          </button>
          <button aria-label="Reset zoom" onClick={() => scale(100)}>
            {zoom}%
          </button>
          <button aria-label="Zoom in" disabled={zoom >= 175} onClick={() => scale(zoom + 25)}>
            +
          </button>
        </div>
      </div>
      {linked.size > 0 && (
        <>
          <div
            className="graphCanvas"
            tabIndex={0}
            role="region"
            aria-label="Verified relationship map"
            ref={pane}
          >
            <div className="graphSize" style={{ width: graph.width * z, height: graph.height * z }}>
              <div
                className="graphPlot"
                style={{ width: graph.width, height: graph.height, transform: 'scale(' + z + ')' }}
              >
                <svg width={graph.width} height={graph.height} aria-hidden="true">
                  {links.map(({ ends: [a, b] }) => {
                    const l = points.get(a)!,
                      r = points.get(b)!
                    return (
                      <line
                        key={a + '-' + b}
                        x1={l.x}
                        y1={l.y}
                        x2={r.x}
                        y2={r.y}
                        className={a === selected || b === selected ? 'highlight' : ''}
                      />
                    )
                  })}
                </svg>
                {graph.points
                  .filter((p) => linked.has(p.id))
                  .map((p) => (
                    <div className="graphPin" key={p.id} style={{ left: p.x, top: p.y }}>
                      {tile(p.id)}
                    </div>
                  ))}
              </div>
            </div>
          </div>
          <div className="linkLegend">
            <span />
            Direct evidence · {countLabel(links.length, 'link')}
          </div>
          {links.map(({ ends: [a, b], sources: list }) => (
            <div className="edge" key={a + '-' + b}>
              <b>
                {a} ↔ {b}
              </b>
              {sources(list)}
            </div>
          ))}
        </>
      )}
      {isolated.length > 0 && (
        <>
          <h3>Without verified links</h3>
          <div className="unlinked">
            {isolated.map((id) => (
              <div key={id}>{tile(id)}</div>
            ))}
          </div>
        </>
      )}
      {near && <p>Only the selected asset and its directly evidenced relationships are shown.</p>}
    </div>
  )
}
