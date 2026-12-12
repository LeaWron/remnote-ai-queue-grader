import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
const { createStaticServer } = require('../scripts/serve-dist.cjs');
async function listen(server: http.Server) { await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve)); return (server.address() as AddressInfo).port; }
async function close(server: http.Server) { server.closeAllConnections(); await new Promise<void>(resolve=>server.close(()=>resolve())); }
function request(port: number, path: string, method='GET', body='') {
  return new Promise<{status:number;headers:http.IncomingHttpHeaders;rawHeaders:string[];body:string}>((resolve,reject)=>{
    const req=http.request({hostname:'127.0.0.1',port,path,method,headers:{Origin:'null','Content-Type':'application/json',Authorization:'Bearer test-placeholder',Accept:'text/event-stream',Referer:'http://browser.invalid',Host:'browser.invalid'}},res=>{
      let text='';res.setEncoding('utf8');res.on('data',chunk=>text+=chunk);res.on('error',reject);res.on('end',()=>resolve({status:res.statusCode!,headers:res.headers,rawHeaders:res.rawHeaders,body:text}));
    });req.on('error',reject);req.end(body);
  });
}
test('Origin:null OPTIONS 预检由代理处理，不访问上游', async () => {
  let calls=0;const upstream=http.createServer((_req,res)=>{calls++;res.end();});const target=await listen(upstream);
  const proxy:http.Server=createStaticServer(undefined,`http://127.0.0.1:${target}`),port=await listen(proxy);
  try {for(const path of ['/ollama','/ollama/v1/chat/completions']) {
    const response=await request(port,path,'OPTIONS');assert.equal(response.status,204);assert.equal(response.body,'');
    assert.equal(response.headers['access-control-allow-origin'],'*');assert.equal(response.headers['access-control-allow-methods'],'GET, POST, OPTIONS');
    assert.equal(response.headers['access-control-allow-headers'],'Content-Type, Authorization');assert.equal(response.headers['access-control-max-age'],'86400');
  }assert.equal(calls,0);}finally{await close(proxy);await close(upstream);}
});
test('POST SSE 零缓冲透传，过滤 Origin/Referer/原 Host，并覆盖上游 CORS', {timeout:5000}, async () => {
  let finish!:()=>void;const gate=new Promise<void>(resolve=>{finish=resolve;});let upstreamFinished=false;
  let seen:http.IncomingHttpHeaders={},seenPath='',seenBody='';
  const upstream=http.createServer(async(req,res)=>{
    seen=req.headers;seenPath=req.url!;for await(const chunk of req) seenBody+=chunk;
    res.writeHead(200,{'Content-Type':'text/event-stream','Access-Control-Allow-Origin':'http://wrong.invalid','Access-Control-Allow-Headers':'Wrong','X-Upstream':'yes'});
    res.write('data: {"choices":[{"delta":{"content":"第一段"}}]}\n\n');
    await gate;upstreamFinished=true;res.end('data: [DONE]\n\n');
  });const target=await listen(upstream),proxy:http.Server=createStaticServer(undefined,`http://127.0.0.1:${target}`),port=await listen(proxy);
  try {
    const response=await new Promise<{body:string;headers:http.IncomingHttpHeaders;raw:string[]}>((resolve,reject)=>{
      const req=http.request({hostname:'127.0.0.1',port,path:'/ollama/v1/chat/completions?test=1',method:'POST',headers:{Origin:'null',Referer:'http://browser.invalid',Host:'browser.invalid','Content-Type':'application/json',Authorization:'Bearer test-placeholder',Accept:'text/event-stream'}},res=>{
        let body='',first=true;res.setEncoding('utf8');res.on('error',reject);
        res.on('data',chunk=>{body+=chunk;if(first){first=false;try{assert.equal(upstreamFinished,false);assert.equal(res.statusCode,200);}catch(e){reject(e);}finally{finish();}}});
        res.on('end',()=>resolve({body,headers:res.headers,raw:res.rawHeaders}));
      });req.on('error',reject);req.end('{"stream":true}');
    });
    assert.equal(seen.origin,undefined);assert.equal(seen.referer,undefined);assert.equal(seen.host,`127.0.0.1:${target}`);
    assert.equal(seen.authorization,'Bearer test-placeholder');assert.equal(seen.accept,'text/event-stream');assert.equal(seen['content-type'],'application/json');
    assert.equal(seenBody,'{"stream":true}');assert.equal(seenPath,'/v1/chat/completions?test=1');
    assert.match(response.body,/第一段/);assert.match(response.body,/\[DONE\]/);assert.equal(response.headers['x-upstream'],'yes');
    assert.equal(response.headers['access-control-allow-origin'],'*');assert.equal(response.headers['access-control-allow-headers'],'Content-Type, Authorization');
    assert.equal(response.raw.filter(value=>value.toLowerCase()==='access-control-allow-origin').length,1);
  }finally{finish();await close(proxy);await close(upstream);}
});
test('GET 保留上游非200状态和 JSON，裸 /ollama 路由正确映射 /', async () => {
  const paths:string[]=[];const upstream=http.createServer((req,res)=>{paths.push(req.url!);res.writeHead(418,{'Content-Type':'application/json'});res.end('{"error":"test"}');});
  const target=await listen(upstream),proxy:http.Server=createStaticServer(undefined,`http://127.0.0.1:${target}`),port=await listen(proxy);
  try{for(const path of ['/ollama','/ollama/api/tags']){const response=await request(port,path);assert.equal(response.status,418);assert.equal(response.body,'{"error":"test"}');assert.equal(response.headers['access-control-allow-origin'],'*');}assert.deepEqual(paths,['/','/api/tags']);}
  finally{await close(proxy);await close(upstream);}
});
test('OLLAMA_TARGET 环境变量及上游不可达返回502 JSON + CORS', async () => {
  const unavailable=http.createServer(),target=await listen(unavailable);await close(unavailable);
  const previous=process.env.OLLAMA_TARGET;process.env.OLLAMA_TARGET=`http://127.0.0.1:${target}`;
  const proxy:http.Server=createStaticServer();if(previous===undefined)delete process.env.OLLAMA_TARGET;else process.env.OLLAMA_TARGET=previous;
  const port=await listen(proxy);
  try{const response=await request(port,'/ollama/v1/chat/completions','POST','{}');assert.equal(response.status,502);assert.equal(response.headers['access-control-allow-origin'],'*');assert.match(response.headers['content-type']!,/application\/json/);assert.ok(JSON.parse(response.body).error.message);}
  finally{await close(proxy);}
});
test('客户端断开会终止上游流，不残留推理连接', {timeout:5000}, async () => {
  let disconnected!:()=>void;const closed=new Promise<void>(resolve=>{disconnected=resolve;});
  const upstream=http.createServer((_req,res)=>{res.on('close',disconnected);res.writeHead(200,{'Content-Type':'text/event-stream'});res.write('data: first\n\n');});
  const target=await listen(upstream),proxy:http.Server=createStaticServer(undefined,`http://127.0.0.1:${target}`),port=await listen(proxy);
  try{await new Promise<void>((resolve,reject)=>{const req=http.get(`http://127.0.0.1:${port}/ollama/stream`,res=>{res.once('data',()=>{res.destroy();resolve();});res.on('error',()=>{});});req.on('error',reject);});await closed;}
  finally{await close(proxy);await close(upstream);}
});
