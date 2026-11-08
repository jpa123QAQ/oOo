import { useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowUpRight, ArrowRight, Leaf, Waves, Sun } from 'lucide-react'
import FunctionIcon from '../components/FunctionIcon'
import { archiveCategories } from '../utils/taskArchive'
import './NatureHome.scss'

export type NatureStyle = 'moss' | 'sunset' | 'coast'
const tasks = ['chat', 'gallery', 'annual', 'assistant', 'analytics', 'export'].map(id => archiveCategories.flatMap(group => group.tasks).find(task => task.id === id)!)
const identities = { moss: ['素庭', 'A QUIETER PLACE TO REMEMBER'], sunset: ['落日', 'THE GOLDEN HOUR COLLECTION'], coast: ['海盐', 'ROOM TO BREATHE'] } as const

export default function NatureHome({ style }: { style: NatureStyle }) {
  const [selected, setSelected] = useState(0)
  const task = tasks[selected]
  const Icon = style === 'moss' ? Leaf : style === 'sunset' ? Sun : Waves
  return <div className={`nature-home nature-${style}`} data-start-layout={style}>
    <header className="nature-masthead"><span><Icon size={18}/>{identities[style][0]}<small>oOo / PERSONAL SPACE</small></span><Link to="/settings">布置我的空间<ArrowUpRight size={15}/></Link></header>
    {style === 'moss' ? <>
      <section className="moss-intro"><div><span className="nature-eyebrow">{identities.moss[1]}</span><h1>让日常，<br/>有一处<em>留白。</em></h1><p>收藏对话与片刻，在安静的空间里重新阅读。</p><Link className="nature-primary" to="/tasks">翻开我的记录<ArrowUpRight size={17}/></Link><span className="nature-hero-note">私人的记录，慢慢整理。</span></div><div className="moss-botanical" aria-hidden="true"><div className="moss-art-label"><span>THE QUIET COLLECTION</span><small>01 — oOo</small></div><i/><i/><i/><div className="moss-stem"/><span>A LITTLE SPACE.<br/>A LITTLE CLARITY.</span><small>静 / STILL</small></div></section>
      <section className="moss-shelf" aria-label="花园里的记录"><Link className="moss-notebook" to="/chat"><small>01 / FIELD NOTES</small><FunctionIcon id="chat" size={30}/><h2>今日，<br/>从一段对话开始。</h2><span>翻开聊天记录<ArrowUpRight size={18}/></span></Link><div className="moss-seeds"><span className="nature-eyebrow">COLLECT · REFLECT · GROW</span>{tasks.slice(1).map(item => <Link key={item.id} to={item.route}><FunctionIcon id={item.id} size={21}/><span>{item.title}</span><ArrowUpRight size={15}/></Link>)}</div></section>
    </> : style === 'sunset' ? <>
      <section className="sunset-intro"><div className="sunset-horizon" aria-hidden="true"><i/><i/><i/></div><span className="nature-eyebrow">{identities.sunset[1]}</span><h1>给忙碌的一天，<br/>留一点<em>余温。</em></h1><p>那些平凡又闪光的片刻，值得再看一遍。</p><Link className="nature-primary" to="/tasks">打开我的时光集<ArrowUpRight size={17}/></Link><span className="sunset-stamp">SLOW DOWN.<br/>LOOK BACK.</span></section>
      <section className="sunset-entries" aria-label="时光集入口">{tasks.map((item, index) => <Link key={item.id} to={item.route}><div><small>0{index + 1} / {item.english}</small><ArrowUpRight size={17}/></div><FunctionIcon id={item.id} size={26}/><h2>{item.title}</h2><p>{item.description}</p></Link>)}</section>
    </> : <>
      <section className="coast-intro"><div><span className="nature-eyebrow">{identities.coast[1]}</span><h1>思绪靠岸，<br/><em>日常舒展。</em></h1><p>在留白里，找到下一件想做的事。</p></div><div className="coast-tide" aria-hidden="true"><svg viewBox="0 0 520 220" fill="none">{[0,1,2,3,4,5].map(i => <path key={i} d={`M-20 ${55+i*23} C100 ${-20+i*23} 180 ${210+i*5} 310 ${105+i*16} S470 ${20+i*20} 550 ${60+i*24}`}/>)}</svg><span>oOo</span><small>THOUGHTS COME & GO.<br/>MEMORIES STAY.</small></div></section>
      <section className="coast-board" aria-label="选择任务"><div className="coast-destinations"><span className="nature-eyebrow">CHOOSE YOUR NEXT STOP</span>{tasks.map((item, index) => <button key={item.id} type="button" aria-pressed={selected === index} onClick={() => setSelected(index)}><small>0{index + 1}</small><FunctionIcon id={item.id} size={20}/><span>{item.title}</span><ArrowRight size={16}/></button>)}</div><div className="coast-detail" aria-live="polite"><span className="nature-eyebrow">ON THE SHORE / 0{selected + 1}</span><FunctionIcon id={task.id} size={48}/><h2>{task.title}</h2><p>{task.description}</p><Link className="nature-primary" to={task.route}>从这里出发<ArrowUpRight size={17}/></Link></div></section>
    </>}
    <footer className="nature-footer"><span>留一点空间，给自己的生活。</span><Link to="/tasks">全部任务<ArrowRight size={14}/></Link></footer>
  </div>
}
