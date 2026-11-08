// Fail the Windows release build before packaging if the converter is missing.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),{execFileSync}=require('node:child_process');
if(process.platform==='win32'){
 const binary=path.resolve(__dirname,'../node_modules/ffmpeg-static/ffmpeg.exe');
 const expected='3256173f3f8bffd7df12227c68adf68025edb1832273a9530688a7bb1ed8edec';
 if(!fs.existsSync(binary)||crypto.createHash('sha256').update(fs.readFileSync(binary)).digest('hex')!==expected)throw Error('Bundled FFmpeg 9.0.2 is missing or invalid. Run PREPARE-MEDIA.ps1 before building.');
 const version=execFileSync(binary,['-version'],{timeout:10000,windowsHide:true,encoding:'utf8'}).split(/\r?\n/)[0];if(!version.includes('9.0.2'))throw Error('Unexpected converter version');console.log(version);
}
