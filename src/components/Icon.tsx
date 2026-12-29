import { ICON_SIZE } from './icons'

/** A round token like those on the map. */
export default function Icon({ path }: { path: string }) {
  return (
    <svg className="icon" viewBox={`-90 -90 ${ICON_SIZE + 180} ${ICON_SIZE + 180}`} aria-hidden="true">
      <circle cx={ICON_SIZE / 2} cy={ICON_SIZE / 2} r={ICON_SIZE / 2 + 90} />
      <path d={path} />
    </svg>
  )
}
