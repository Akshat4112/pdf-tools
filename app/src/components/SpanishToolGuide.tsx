import { spanishToolGuide } from '../lib/spanishPilotContent'
import type { SpanishPath } from '../lib/spanishPilot'

export default function SpanishToolGuide(props: { path: string }) {
  return <div dangerouslySetInnerHTML={{ __html: spanishToolGuide(props.path as Exclude<SpanishPath, '/'>) }} />
}
