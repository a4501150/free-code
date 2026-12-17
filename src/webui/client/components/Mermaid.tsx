import { useEffect, useState } from 'react'
import { renderMermaidDiagram } from '../mermaidLoader.js'

type State =
  | { status: 'loading' }
  | { status: 'ready'; svg: string }
  | { status: 'failed' }

export function Mermaid({ source }: { source: string }): React.ReactElement {
  const [state, setState] = useState<State>({ status: 'loading' })

  useEffect(() => {
    let active = true
    setState({ status: 'loading' })
    renderMermaidDiagram(source).then(
      svg => active && setState({ status: 'ready', svg }),
      () => active && setState({ status: 'failed' }),
    )
    return () => {
      active = false
    }
  }, [source])

  if (state.status === 'ready') {
    return (
      <div
        className="md-mermaid"
        // mermaid itself renders with securityLevel: 'strict', which sanitizes
        // labels and strips click handlers. FilterXSS cannot be reused here:
        // its transcript allowlist has no svg/path/rect/g/text/marker entries.
        dangerouslySetInnerHTML={{ __html: state.svg }}
      />
    )
  }

  // Loading, offline (LAN with no internet), and parse errors all show the
  // original fence like any other code block. The hint names the reason when
  // we know it.
  return (
    <div className="md-mermaid md-mermaid--fallback">
      <div className="md-mermaid__hint">
        {state.status === 'loading'
          ? 'mermaid diagram…'
          : 'mermaid diagram — not rendered'}
      </div>
      <pre>
        <code>{source}</code>
      </pre>
    </div>
  )
}
