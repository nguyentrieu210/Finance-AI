import {defineConfig} from 'vite';
import {financeOcrAssets} from './ocr-assets';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('.',import.meta.url));
const cacheDir=process.env.FINANCE_DEV_CACHE || 'node_modules/.vite';
export default defineConfig({
  plugins:[financeOcrAssets(),react(),tailwindcss()],
  cacheDir,
  server:{
    host:'127.0.0.1',port:18190,strictPort:true,
    allowedHosts:['namviet.gpcds.site'],
    hmr:{protocol:'wss',host:'namviet.gpcds.site',clientPort:2083,path:'/__finance_hmr'},
    fs:{strict:true,allow:[root,...(process.env.FINANCE_DEV_CACHE?[cacheDir]:[])],deny:['.env','.env.*','*.{crt,pem,key}','**/.git/**','**/.*','**/tests/**','**/package-lock.json']},
    cors:false
  }
});
