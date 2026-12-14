const path = require('node:path'),fs=require('node:fs'),assert=require('node:assert/strict')
const root = path.resolve(__dirname,'..')
const esbuild=require('node:module').createRequire(path.join(root,'package.json'))('esbuild')
const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(),'ooo-cache-test-'))
function load(base) {
  const file=path.join(base,'electron/services/messageCacheService.ts')
  const source=fs.readFileSync(file,'utf8')
  const js=esbuild.transformSync(source,{loader:'ts',format:'cjs',target:'node22'}).code
  const exports={}
  const factory = new Function('require','module',js)
  factory(name=>name==='./config'?{}:require(name), exports)
  return exports.exports.MessageCacheService
}
const data=Array.from({length:100},(_,i)=>({i,content:'光影与对话'.repeat(64),type:1,meta:{id:i}}))
const populate=cache=>{for(let i=0;i<24;i++) cache.set('a','session'+i,data)}
function bench(cache, reuse) {
  populate(cache)
  const times=[]
  const write=()=>reuse?cache.serialize(Object.entries(cache.cache)):JSON.stringify(cache.cache)
  for(let i=0;i<110;i++){
    cache.set('a','session0',data)
    const start=performance.now(),value=write()
    if(i>=10)times.push(performance.now()-start)
    if(i%25===0)assert.equal(value,JSON.stringify(cache.cache))
  }
  clearTimeout(cache.persistTimer)
  return times.sort((a,b)=>a-b)[50]
}
async function main(){
 const Updated=load(root)
 const baseline=bench(new Updated(dir), false), current=bench(new Updated(dir), true)
 console.log({baseline,current,percent:Math.round((1-current/baseline)*100)})
 const c=new Updated(dir)
 const read=()=>JSON.parse(fs.readFileSync(path.join(dir,'session-messages.json'),'utf8'))
 populate(c)
 assert.equal(c.get('a','session1').messages.length,80)
 await c.enqueuePersist(true)
 assert.deepEqual(read(),c.cache)
 c.set('a','session0',[{text:'改后'}])
 c.set('b','session1',[{text:'保留'}])
 const write=c.enqueuePersist(true)
 const token=c.captureWriteToken('a','session1')
 await Promise.all([write,c.delete('a','session1')])
 c.set('a','session1',data,token)
 assert.equal(c.get('a','session1'),undefined)
 assert.deepEqual(read(),c.cache)
 assert.equal(new Updated(dir).get('a','session0').messages[0].text,'改后')
 await c.clearScope('a')
 assert.deepEqual(read(),c.cache)
 assert.equal(Object.keys(read()).length,1)
 c.set('b','session1',[{text:'new'}])
 await Promise.all([c.enqueuePersist(true),c.clear()])
 assert.equal(fs.readdirSync(dir).length,0)
 fs.rmdirSync(dir)
 console.log('PASS serialized bytes, 80-row limit, edits, invalidated tokens, scoped deletes, concurrent clear')
}
main().catch(e=>{console.error(e.message.slice(0,260));process.exitCode=1})
