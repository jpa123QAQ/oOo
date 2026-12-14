import { memo, useId } from 'react'

type Plate = 'dusk' | 'tide' | 'leaf' | 'fog' | 'ribbon' | 'ink' | 'prism' | 'dawn' | 'rose' | 'scope' | 'print'
const range = (n: number) => Array.from({ length: n }, (_, i) => i)
const peaks = [
  'M0 196 Q70 146 140 168 T340 154 L437 163 510 141 586 136 615 147 730 103 782 113 825 91 885 114 960 79 1010 85V330H0Z',
  'M0 221 Q110 156 238 197L345 175 429 181 486 159 555 172 591 166 653 184 759 161 866 121 920 148 1010 117V330H0Z',
  'M0 247 Q130 220 266 225 T515 195 L626 201 733 187 816 192 929 164 1010 175V330H0Z'
]

/** Vector plates are decoration, never hit targets. All paths are deterministic. */
export default memo(function EditionArt({ plate, variant = 0 }: { plate: Plate; variant?: number }) {
  const id = useId().replace(/[^a-z0-9]/gi,'')
  const fill = (key: string) => 'url(#' + id + key + ')'
  const landscape = plate === 'dusk' || plate === 'fog'
  return <svg aria-hidden="true" focusable="false" className={'edition-art art-' + plate}
    viewBox={plate === 'fog' ? '0 0 1000 710' : landscape ? '0 0 1000 320' : '0 0 460 300'}
    preserveAspectRatio={landscape ? 'xMaxYMid slice' : plate === 'tide' ? 'none' : 'xMidYMid meet'}>
    {plate === 'fog' && <>
      <defs>
        <linearGradient id={id+'mist'} x2="0" y2="1">
          <stop stopColor="var(--peaks)"/><stop offset="1" stopColor="var(--haze)" stopOpacity=".05"/>
        </linearGradient>
        <radialGradient id={id+'moon'}>
          <stop stopColor="var(--sun)" stopOpacity=".84"/><stop offset="1" stopColor="var(--sun)" stopOpacity="0"/>
        </radialGradient>
      </defs>
      <circle cx="760" cy="285" r="310" fill={fill('moon')}/>
      <circle cx="760" cy="285" r="68" fill="var(--sun)" opacity=".83"/>
      <circle cx="760" cy="285" r="92" fill="none" stroke="var(--sun)" strokeDasharray="1 6"/>
      <g fill={fill('mist')}>
        <path d="M280 524Q520 406 645 348T821 310Q887 308 1010 221V740H280Z" opacity=".43"/>
        <path d="M353 503C528 445 614 242 721 332S906 376 1010 373V730H353Z" opacity=".53"/>
        <path d="M211 630C578 471 601 550 774 423S933 381 1010 329V721H211Z" opacity=".73"/>
        <path d="M106 696C317 670 523 429 688 473S869 617 1010 468V740H106Z" opacity=".64"/>
        <path d="M555 730Q780 635 874 574T1010 538V740H555Z"/>
      </g>
      <g fill="none" stroke="var(--peaks)" strokeWidth="1.6" strokeLinecap="round">
        <path d="M555 211q11 -2 17 4q6 -10 16 -9M610 234q8 -1 12 4q3 -8 11 -7M606 179q7 0 10 4q3 -7 9 -8"/>
      </g>
    </>}
    {plate === 'dusk' && <>
      <defs>
        <linearGradient id={id+'sky'} x2="0.18" y2="1">
          <stop stopColor="var(--sky)"/><stop offset=".69" stopColor="var(--haze)"/>
          <stop offset="1" stopColor="var(--lake)"/>
        </linearGradient>
        <linearGradient id={id+'wash'}>
          <stop stopColor="white" stopOpacity="0"/><stop offset=".5" stopColor="white"/>
        </linearGradient>
        <mask id={id+'land'}><rect width="1000" height="320" fill={fill('wash')}/></mask>
        <radialGradient id={id+'air'}><stop stopColor="var(--sun)" stopOpacity=".74"/><stop offset="1" stopColor="var(--sun)" stopOpacity="0"/></radialGradient>
        <clipPath id={id+'cut'}><rect width="1000" height="213"/></clipPath>
      </defs>
      <g mask={fill('land')}>
        <rect width="1000" height="320" fill={fill('sky')}/>
        <ellipse cx="724" cy="135" rx="243" ry="192" fill={fill('air')}/>
        <circle cx="724" cy="135" r="77" fill="var(--sun)"/>
        <g clipPath={fill('cut')}>{peaks.map((d,i)=><path key={i} d={d} fill="var(--peaks)" opacity={.19+i*.15}/>)}</g>
        <path d="M0 214H1000V320H0Z" fill="var(--lake)" opacity=".54"/>
        <path d="M0 277 Q259 230 512 257T1000 217V321H0Z" fill="var(--lake)" opacity=".26"/>
        <g stroke="var(--sun)" strokeLinecap="round">
          {range(26).map(i=><path key={i} d={'M'+(723+Math.sin(i*7)*14)+' '+(214+i*3.8)+'h'+(Math.sin(i*.84)*46+8)} opacity={.94-i*.031} strokeWidth={i%3===0?1.8:.8}/>)}
          {range(18).map(i=><path key={i} d={'M'+(406+i*33)+' '+(228+Math.sin(i*43)*9+i*3)+'h'+(i%3*24+15)} opacity=".41"/>)}
        </g>
        <g fill="none" stroke="var(--peaks)" strokeWidth="1.6" strokeLinecap="round">
          <path d="M501 104q10 -3 16 4q4 -9 14 -10M545 88q8 -1 12 4q3 -8 11 -7M561 117q7 0 10 4q3 -7 9 -8"/>
        </g>
        <path d="M840 245h35l-6 4h-24Z" fill="var(--peaks)"/>
        <path d="M859 242v-30l-17 30Zm3-24v24h10Z" fill="var(--sun)"/>
      </g>
    </>}
    {plate==='tide' && <>

      {range(30).map(i=><path key={i} d={'M-15 '+(168+i*4.5)+'Q70 '+(100+i*4.6)+' 215 '+(172+i*4.4)+'T500 '+(121+i*6)}
        stroke="currentColor" fill="none" strokeWidth={i%6===0?1.9:.82} opacity={.72-i*.016}/>)}
      <path d="M253 187l29 -73v65zm34-59v50l18-3zM254 193l55 -12 -10 10 -34 7Z" fill="currentColor"/>
      <path d="M129 92q11-4 18 4q6-11 16-12m27-23q7-2 12 4q4-8 10-8" stroke="currentColor" strokeWidth="2" fill="none"/>
    </>}
    {plate==='leaf' && <g stroke="currentColor" fill="none">
      <circle cx="223" cy="153" r="123" strokeDasharray="1 5" opacity=".7"/>
      {[[-61,.65],[54,.8],[11,1]].map(([a,s],index)=><g key={a} transform={'translate(212 228) rotate('+a+') scale('+s+')'}>
        <path d="M0 62Q-9 19 0 -28" strokeWidth="1.6"/>
        <path d="M0-18Q-10-47-91-116 Q-68-179-12-183L0-152L8-184Q65-188 93-125Q23-74 0-18" fill="currentColor" opacity={.09+index*.04}/>
        {range(40).map(i=>{
          const x=(i-19.5)/20
          return <path key={i} opacity=".66" strokeWidth=".9" d={'M0 -18 Q'+(x*38)+' -96 '+(x*92)+' '+(-184+62*x*x+Math.cos(i*1.3)*4+Math.max(0,24-180*Math.abs(x)))}/>
        })}
      </g>)}
    </g>}
    {plate==='prism' && <g transform="rotate(-32 230 150)" fill="none">
      {range(14).map(i=><ellipse key={i} cx={161+i*12} cy="150" rx="91" ry="110"
        stroke={i%4===0?'#fff':'currentColor'} strokeWidth={i%4===0?3:1.2} opacity={.3+i*.035} />)}
      <ellipse cx="318" cy="150" rx="91" ry="110" fill="white" opacity=".18"/>
    </g>}
    {(plate==='rose'||plate==='print'||plate==='ink'||plate==='scope') && <g stroke="currentColor" fill="none">
      {plate==='rose' && range(58).map(i=><ellipse key={i} cx="230" cy="149" rx="137" ry="86" transform={'rotate('+i*3.103+' 230 149)'} opacity=".39" strokeWidth=".73"/>)}
      {plate==='print' && range(25).map(i=><rect key={i} width="166" height="166" x={90+i*5} y={43+i*1.8} transform={'rotate('+(i*1.75-20)+' 230 150)'} opacity=".54" strokeWidth=".9"/>)}
      {plate==='ink' && range(24).map(i=><path key={i} d={'M-10 '+(240-i*4)+' C160 '+(92-i*9)+' 275 '+(350-i*7)+' 470 '+(87+i*6)} opacity=".65"/>)}
      {plate==='scope' && <>
        {range(100).map(i=><path key={i} d={i%5===0?'M230 4v11':'M230 5v4'} transform={'rotate('+i*3.6+' 230 150)'} opacity={i%5===0?.84:.45}/>)}
        <ellipse cx="230" cy="150" rx="221" ry="48" transform="rotate(-23 230 150)"/>
        <circle cx="230" cy="150" r="121" strokeDasharray="2 5"/>
        <circle cx="380" cy="53" r="6" fill="currentColor"/>
      </>}
    </g>}
    {(plate==='dawn'||plate==='ribbon') && <g stroke="currentColor" fill="none">
      {range(24).map(i=> <path key={i}
        d={'M-18 '+(177+i*4)+' C87 '+(40+variant*18+i*3)+' 123 '+(352-i*4)+' 229 '+(137+i*4)+' S345 '+(60+variant*21+i*9)+' 486 '+(95+i*6)}
        opacity={.85-i*.024} strokeWidth={i%5===0?1.7:1}/>)}
    </g>}
  </svg>
})

