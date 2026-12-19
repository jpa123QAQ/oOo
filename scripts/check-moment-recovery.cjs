const {test}=require('node:test'),assert=require('node:assert/strict')
const {buildSync}=require('esbuild'), path=require('node:path'),Module=require('node:module')
function load(src){
 const file=path.resolve(__dirname,'..',src),m=new Module(file,module)
 m.filename=file;m.paths=module.paths
 m._compile(buildSync({entryPoints:[file],bundle:true,platform:'node',format:'cjs',write:false}).outputFiles[0].text,file)
 return m.exports
}
const {resolvePhoto,olderBoundary}=load('src/utils/momentImage.ts')
const {parseSnapshotSns}=load('electron/services/snapshotSns.ts')
const source={url:'orig',thumb:'thumb',key:'a',thumbKey:'b'}
const decode=async()=>{},failed={success:false,status:404},success={success:true,dataUrl:'data:image/jpeg;base64,QQ=='}
test('six missing thumbnails try the corresponding originals with their own keys',async()=>{
 for(let i=0;i<6;i++){
 const calls=[]
 const pic=await resolvePhoto(source,async x=>{calls.push(x);return x.url==='thumb'?failed:success},{decode})
 assert.deepEqual(calls,[{url:'thumb',key:'b'},{url:'orig',key:'a'}]);assert.equal(pic.quality,'original')
 }
})
test('failed original keeps verified thumbnail in preview and save',async()=>{
 const current=await resolvePhoto(source,async()=>success,{decode})
 assert.equal(current.quality,'thumbnail')
 assert.equal(await resolvePhoto(source,async()=>failed,{current,decode}),current)
 assert.equal((await resolvePhoto(source,async()=>success,{current,decode})).quality,'original')
})
test('both resources offline do not fabricate deletion or return broken sources',async()=>{
 assert.equal(await resolvePhoto(source,async()=>failed,{decode}),undefined)
 assert.equal(await resolvePhoto(source,async()=>{throw Error()},{decode}),undefined)
 assert.equal(await resolvePhoto(source,async()=>success,{decode:async()=>{throw Error()}}),undefined)
})
test('decode failure and cancellation',async()=>{
 let count=0
 assert.equal((await resolvePhoto(source,async()=>success,{decode:async()=>{if(++count===1)throw Error()}})).quality,'original')
 assert.equal(await resolvePhoto(source,async()=>success,{cancelled:()=>true,decode}),undefined)
})
test('legacy utf16, timestamp fallback, post id vs media id',()=>{
 const xml='<TimeLineObject><ContentObject><MediaList><Media><id>11</id><Url>http://mmsns.qpic.cn/demo/0</Url><Thumb>http://mmsns.qpic.cn/demo/150</Thumb></Media></MediaList></ContentObject></TimeLineObject>'
 const p=parseSnapshotSns({tid:'234',content:Buffer.from('\ufeff'+xml,'utf16le'),create_time:1762578310000})
 assert.equal(p.id,'234');assert.equal(p.media.length,1);assert.equal(p.media[0].thumb,'https://mmsns.qpic.cn/demo/150');assert.equal(p.createTime,1762578310)
})
test('same-second and unknown date pagination avoid skipping posts',()=>{
 const feed=[12,11,11,11,11,0,0,0,0].map((createTime,id)=>({createTime,id})),seen=[]
 for(let n=0;n<6;n++){
 const {end,offset}=olderBoundary(seen)
 seen.push(...feed.filter(p=>!end||p.createTime<=end).slice(offset,offset+2))
 }
 assert.deepEqual(seen,feed)
})
