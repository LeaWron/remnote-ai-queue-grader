import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { RNPlugin } from '@remnote/plugin-sdk';
import { completionUrl, isLocalApiUrl, gradeMessages, quizMessages } from '../src/utils/core';
import { chat } from '../src/utils/api';
test('完整 completion URL 自动去重，含尾斜杠和空格', () => {
  assert.equal(completionUrl(' https://api.example/v1/chat/completions/// '), 'https://api.example/v1/chat/completions');
  assert.equal(completionUrl('http://localhost:1234/v1'), 'http://localhost:1234/v1/chat/completions');
});
test('本地 URL 免 key 判断：IPv4、IPv6、localhost 与伪装域名', () => {
  for (const base of ['http://localhost:11434/v1','http://127.0.0.1:1234/v1','http://[::1]:8000/v1']) assert.equal(isLocalApiUrl(base), true);
  for (const base of ['https://localhost.evil.com/v1','https://example.com/localhost','http://192.168.1.1/v1','https://api.openai.com/v1']) assert.equal(isLocalApiUrl(base), false);
  assert.throws(() => isLocalApiUrl('invalid'));
});
function plugin(base: string, key: string): RNPlugin {
  const settings: Record<string,string> = { apiBaseUrl: base, apiKey: key, modelName:'local-model' };
  return {settings:{getSetting:async(id:string)=>settings[id]}} as unknown as RNPlugin;
}
test('本地空 key 不发 Authorization，非空 key 发送 Bearer，远端空 key 拒绝', async () => {
  const original = globalThis.fetch;
  const requests: RequestInit[] = [];
  globalThis.fetch = async (_url, init) => { requests.push(init!); return new Response(JSON.stringify({choices:[{message:{content:'ok'}}]}), {status:200}); };
  try {
    const signal = new AbortController().signal;
    for (const base of ['http://localhost:1234/v1','http://127.0.0.1/v1','http://[::1]/v1']) {
      assert.equal(await chat(plugin(base,''), [], signal), 'ok');
      assert.equal((requests[requests.length - 1].headers as Record<string,string>).Authorization, undefined);
    }
    await chat(plugin('http://localhost/v1',' real-key '), [], signal);
    assert.equal((requests[requests.length - 1].headers as Record<string,string>).Authorization, 'Bearer real-key');
    const count = requests.length;
    await assert.rejects(chat(plugin('https://example.com/v1',''), [], signal), /apiKey/);
    assert.equal(requests.length, count);
  } finally { globalThis.fetch = original; }
});
test('Prompt 固定三段精简 Markdown，解析限制一至两句', () => {
  const card = {id:'c',front:'q',answer:'a'};
  const prompt = gradeMessages(card,'u')[0].content;
  for (const text of ['惜字如金','150~220','### 评分：XX/100','### 遗漏或错误','### 关键补充','禁止寒暄']) assert.ok(prompt.includes(text));
  assert.match(quizMessages(card)[0].content,/explanation严格控制在1~2句/);
});
