// Pinned prebuilt OCR assets. No dynamic paths, no uploaded data on this route.
import {readFileSync,createReadStream,statSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import type {Plugin} from 'vite';
const prefix='/assets/finance-ocr/v7/';
const files={
 'worker.js':['tesseract.js/dist/worker.min.js','text/javascript'],
 'core-lstm.js':['tesseract.js-core/tesseract-core-lstm.wasm.js','text/javascript'],
 'vie.traineddata.gz':['@tesseract.js-data/vie/4.0.0_best_int/vie.traineddata.gz','application/octet-stream'],
 'eng.traineddata.gz':['@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz','application/octet-stream'],
 'LICENSE-tesseract.txt':['tesseract.js/LICENSE.md','text/plain'],
 'LICENSE-core.txt':['tesseract.js-core/LICENSE','text/plain'],
} as const;
export function financeOcrAssets():Plugin{
 const assets=new Map(Object.entries(files).map(([name,[relative,mime]])=>[prefix+name,{path:fileURLToPath(new URL('./node_modules/'+relative,import.meta.url)),mime}]));
 const pinnedModels={'vie.traineddata.gz':'2284f610f262a1b19ec8df9f196b9ff6ce38ddb4a66329e998941df4b8961c8d','eng.traineddata.gz':'45b4cb346724ac1774f1c36f42f182b887bcdb28ebe63e6fff90ac41f3fcff91'};
 for(const [name,sha] of Object.entries(pinnedModels)){const asset=assets.get(prefix+name)!;if(createHash('sha256').update(readFileSync(asset.path)).digest('hex')!==sha)throw Error('OCR model integrity mismatch: '+name)}
 return {
  name:'finance-ocr-local-assets',
  configureServer(server){
   server.middlewares.use((req,res,next)=>{
    const path=req.url?.split('?')[0]??'',asset=assets.get(path);
    if(!asset)return next();
    if(req.method!=='GET'&&req.method!=='HEAD'){res.statusCode=405;res.end();return}
    try{
     const size=statSync(asset.path).size;
     res.setHeader('Content-Type',asset.mime);
     res.setHeader('Content-Length',size);
     res.setHeader('Cache-Control','no-store');
     res.setHeader('X-Content-Type-Options','nosniff');
     if(req.method==='HEAD'){res.end();return}
     const stream=createReadStream(asset.path);
     stream.on('error',()=>res.destroy());res.on('close',()=>stream.destroy());stream.pipe(res);
    }catch{res.statusCode=404;res.end()}
   });
  },
  generateBundle(){
   for(const [url,asset] of assets)this.emitFile({type:'asset',fileName:url.slice(1),source:readFileSync(asset.path)});
  }
 };
}
