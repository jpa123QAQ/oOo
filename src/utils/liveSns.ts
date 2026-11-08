import type { SnsPost } from '../types/sns'

export function compareSnsPosts(a: SnsPost,b: SnsPost): number {
  if(a.createTime!==b.createTime)return b.createTime-a.createTime
  if(/^\d{1,20}$/.test(a.id)&&/^\d{1,20}$/.test(b.id))return BigInt(a.id)>BigInt(b.id)?-1:BigInt(a.id)<BigInt(b.id)?1:0
  return b.id.localeCompare(a.id)
}

/** An authoritative time window can update existing likes/comments and deletions.
 * While reading further down, defer new posts to the existing "newer" hint. */
export function reconcileSnsPosts(current:SnsPost[],fresh:SnsPost[],options:{includeNew:boolean;complete:boolean;minimumTime:number;coverageTime?:number}):SnsPost[]{
  const freshById=new Map(fresh.map(post=>[post.id,post])),currentIds=new Set(current.map(post=>post.id))
  const boundary=options.coverageTime??(fresh.length?Math.min(...fresh.map(post=>post.createTime)):Infinity)
  let changed=false
  const result:SnsPost[]=[]
  for(const post of current){
    const update=freshById.get(post.id)
    if(update){
      const merged={...post,...Object.fromEntries(Object.entries(update).filter(([,value])=>value!==undefined))}
      if(JSON.stringify(merged)!==JSON.stringify(post)){result.push(merged);changed=true}else result.push(post)
    }else if(post.createTime<options.minimumTime||(!options.complete&&post.createTime<=boundary))result.push(post)
    else changed=true
  }
  if(options.includeNew)for(const post of freshById.values())if(!currentIds.has(post.id)){result.push(post);currentIds.add(post.id);changed=true}
  return changed?result.sort(compareSnsPosts):current
}
