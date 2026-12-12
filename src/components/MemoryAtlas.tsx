import { useId } from 'react'

/** Static local graticule. The orbit is a local SVG with no animation loop. */
export default function MemoryAtlas() {
  const id = useId()
  return (
    <svg className="memory-atlas" viewBox="0 0 620 410" aria-hidden="true" focusable="false">
      <defs>
        <radialGradient id={id} cx=".29" cy=".27" r=".82">
          <stop stopColor="var(--atlas-light)" />
          <stop offset=".64" stopColor="var(--atlas-mid)" />
          <stop offset="1" stopColor="var(--atlas-edge)" />
        </radialGradient>
        <pattern id={`${id}-grid`} width="38" height="38" patternUnits="userSpaceOnUse">
          <path d="M2 5V0M0 2h5" stroke="currentColor" opacity=".18"/>
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill={`url(#${id}-grid)`}/>
      <g transform="translate(310 205) rotate(-21)">
        <ellipse rx="282" ry="60" stroke="currentColor" fill="none" opacity=".5" />
        <circle r="150" fill={`url(#${id})`} stroke="currentColor" />
        <image href="./atlas-graticule.svg" x="-181" y="-181" width="362" height="362" />
        <ellipse ry="187" rx="87" fill="none" stroke="currentColor" strokeDasharray="3 6" opacity=".65"/>
        <path d="M-282 0a282 60 0 0 0 564 0" fill="none" stroke="currentColor" strokeWidth="1.8"/>
        <circle className="atlas-bead" r="4.5" fill="currentColor" cx="-262" cy="22" />
      </g>
      <g fill="var(--text-secondary)">
        <path d="M236 173l-50-50H79m307 127 60 60h94" stroke="currentColor" fill="none"/>
        <circle fill="var(--text-primary)" stroke="var(--bg-primary)" cx="236" cy="173" r="4"/><circle cx="386" cy="250" r="4"/>
        <text x="79" y="115">01 / CHAT</text><text x="457" y="301">02 / MEDIA</text>
      </g>
    </svg>
  )
}
