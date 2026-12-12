// Original SVG construction for the optional, unofficial Rhine Lab inspired skin.
export function RhineMark({ className = '' }: { className?: string }) {
  return <svg className={className} viewBox="0 0 200 104" fill="none" aria-hidden="true">
    <path d="M100 48C78 25 65 12 45 12C24 12 12 28 12 48S24 84 45 84C65 84 79 68 100 48S135 12 155 12C176 12 188 28 188 48S176 84 155 84C135 84 122 71 100 48Z" stroke="currentColor" strokeWidth="15"/>
    <path d="M31 48H59M45 34V62M142 48H168" stroke="currentColor" strokeWidth="8"/>
    <text x="100" y="103" fill="currentColor" textAnchor="middle" fontSize="9" fontWeight="750" letterSpacing="8">RHINE·LAB</text>
  </svg>
}

export function RhineIdentity() {
  return <div className="rhine-identity" aria-label="莱茵生命风格">
    <RhineMark />
    <div><strong>oOo</strong><small>RHINE LAB / MEMORY STUDIO</small><span>ANALYSIS <b>OS</b></span></div>
  </div>
}
