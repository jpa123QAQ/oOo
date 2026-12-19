/// <reference lib="es2022.array" />
export type MomentSource = {url:string;thumb:string;key?:string;thumbKey?:string}
type FetchImage = (payload:{url:string;key?:string})=>Promise<{success:boolean;dataUrl?:string;status?:number}>
export type MomentPhoto = {src:string;quality:'original'|'thumbnail'}
export async function decodePhoto(src:string){
  const img=new Image()
  img.src=src
  await img.decode()
  if(!img.naturalWidth || !img.naturalHeight) throw Error('图片无有效尺寸')
}

// A thumbnail and the full-size resource can expire independently.
export async function resolvePhoto(media:MomentSource, fetch:FetchImage, options:{
  skipKey?:boolean;current?:MomentPhoto;cancelled?:()=>boolean;decode?:(src:string)=>Promise<void>
}={}):Promise<MomentPhoto|undefined>{
  const {current,cancelled,skipKey,decode=decodePhoto}=options
  if(current?.quality==='original')return current
  const tried=new Set<string>()
  const order=current?['original'] as const:['thumbnail','original'] as const
  for(const quality of order){
    if(cancelled?.())return
    const thumb=quality==='thumbnail'
    const url=thumb?media.thumb:media.url
    if(!url)continue
    const key=skipKey?undefined:thumb?(media.thumbKey||media.key):media.key
    const id=JSON.stringify([url,key])
    if(tried.has(id))continue
    tried.add(id)
    try{
      const result=await fetch({url,key})
      if(cancelled?.())return
      if(!result.success||!result.dataUrl?.startsWith('data:image/'))continue
      await decode(result.dataUrl)
      if(!cancelled?.())return {src:result.dataUrl,quality}
    }catch{ /* Try the other source, including its disk cache. */ }
  }
  return cancelled?.()?undefined:current
}

export function olderBoundary(posts:{createTime:number}[]){
  const end=posts.at(-1)?.createTime
  // A zero endTime means no filter in the database.
  return {end,offset:end?posts.filter(p=>p.createTime===end).length:posts.length}
}
