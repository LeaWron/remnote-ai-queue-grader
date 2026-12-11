import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
const { createStaticServer } = require('../scripts/serve-dist.cjs');
test('静态服务：GET/HEAD/CORS/OPTIONS、MIME、404 和目录/符号链接路径穿越保护', async () => {
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(),'remnote-serve-'));
  const root=path.join(temporary,'dist'); await fs.mkdir(root);
  await fs.writeFile(path.join(root,'index.html'),'<h1>ok</h1>');
  await fs.writeFile(path.join(root,'manifest.json'),'{}');
  await fs.writeFile(path.join(root,'queue-sandbox.js'),'console.log(1)');
  await fs.writeFile(path.join(root,'README.md'),'# Hello');
  await fs.writeFile(path.join(temporary,'secret.txt'),'private');
  await fs.symlink(path.join(temporary,'secret.txt'),path.join(root,'escape.txt'));
  const server: http.Server=createStaticServer(root);
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  const port=(server.address() as import('node:net').AddressInfo).port;
  async function request(url:string,method='GET') {
    return new Promise<{status:number;headers:http.IncomingHttpHeaders;body:string}>((resolve,reject)=>{
      const req=http.request({hostname:'127.0.0.1',port,path:url,method},res=>{
        let body='';res.setEncoding('utf8');res.on('data',chunk=>body+=chunk);res.on('end',()=>resolve({status:res.statusCode!,headers:res.headers,body}));
      });req.on('error',reject);req.end();
    });
  }
  try {
    const home=await request('/'); assert.equal(home.status,200);assert.equal(home.body,'<h1>ok</h1>');
    for (const [url,mime] of [['/manifest.json','application/json'],['/queue-sandbox.js','text/javascript'],['/README.md','text/markdown']]) {
      const res=await request(url+'?v=1','HEAD');assert.equal(res.status,200);assert.equal(res.body,'');assert.ok(res.headers['content-type']?.startsWith(mime));assert.equal(res.headers['cache-control'],'no-cache');assert.equal(res.headers['access-control-allow-origin'],'*');
    }
    const preflight=await request('/manifest.json','OPTIONS');assert.equal(preflight.status,204);assert.equal(preflight.headers['access-control-allow-headers'],'baggage, sentry-trace');
    for (const url of ['/../secret.txt','/%2e%2e/secret.txt','/%2e%2e%2fsecret.txt','/escape.txt','/missing','/subdir/']) {const res=await request(url);assert.equal(res.status,404,url);assert.doesNotMatch(res.body,/private/);}
    assert.equal((await request('/%ZZ')).status,400);assert.equal((await request('/%00')).status,400);assert.equal((await request('/','POST')).status,405);
    await fs.rename(root,path.join(temporary,'removed'));
    assert.equal((await request('/')).status,404);
  } finally {await new Promise<void>((resolve,reject)=>server.close(e=>e?reject(e):resolve()));await fs.rm(temporary,{recursive:true,force:true});}
});
