import type { RNPlugin } from '@remnote/plugin-sdk';
import { completionUrl, createSseParser, isLocalApiUrl } from './core';
type Messages = { role: string; content: string }[];
export function localProxyBase(plugin: Pick<RNPlugin, 'rootURL'>): string {
  const candidates = [globalThis.location?.origin, plugin.rootURL];
  for (const candidate of candidates) {
    try {
      if (!candidate) continue;
      const url = new URL(candidate);
      if (url.protocol === 'http:' && url.hostname === 'localhost') return url.origin;
    } catch { /* A sandbox may expose an opaque or unavailable origin. */ }
  }
  return 'http://localhost:18765';
}
function isLocalProxy(endpoint: string): boolean {
  const url = new URL(endpoint);
  return isLocalApiUrl(endpoint) && /^\/(proxy|ollama)(\/|$)/.test(url.pathname);
}
async function request(plugin: RNPlugin, messages: Messages, signal: AbortSignal, stream: boolean) {
  const [base, key, model] = await Promise.all(['apiBaseUrl','apiKey','modelName'].map(id => plugin.settings.getSetting<string>(id)));
  signal.throwIfAborted();
  const endpoint = completionUrl(base || 'https://api.openai.com/v1');
  if (!key?.trim() && !isLocalApiUrl(endpoint)) throw new Error('请先在插件设置中配置 apiKey；仅本地服务允许留空。');
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (key?.trim()) headers.Authorization = `Bearer ${key.trim()}`;
  if (!model?.trim()) throw new Error('请先在插件设置中配置 modelName。');
  const init: RequestInit = { method: 'POST', signal, headers, body: JSON.stringify({ model: model.trim(), messages, temperature: 0.2, stream }) };
  try { return await fetch(endpoint, init); }
  catch (error) {
    if (!(error instanceof TypeError) || signal.aborted || isLocalProxy(endpoint)) throw error;
    try {
      signal.throwIfAborted();
      return await fetch(`${localProxyBase(plugin)}/proxy/${endpoint}`, init);
    } catch { if (signal.aborted) signal.throwIfAborted(); throw error; }
  }
}
function checkResponse(res: Response) {
  if (!res.ok) throw new Error(`AI 请求失败（HTTP ${res.status}）。请检查 API 地址、密钥、模型和额度。`);
}
async function jsonContent(res: Response): Promise<string> {
  const data = await res.json();
  const content = data?.choices?.[0]?.message?.content;
  if (typeof content !== 'string' || !content.trim()) throw new Error('AI 返回内容为空或格式不兼容，请重试。');
  return content;
}
export async function chat(plugin: RNPlugin, messages: Messages, signal: AbortSignal): Promise<string> {
  const res = await request(plugin, messages, signal, false);
  checkResponse(res);
  const text = await jsonContent(res); signal.throwIfAborted(); return text;
}
export async function chatStream(plugin: RNPlugin, messages: Messages, signal: AbortSignal, onDelta: (accumulated: string) => void): Promise<string> {
  async function fallback() {
    signal.throwIfAborted();
    const text = await chat(plugin, messages, signal);
    signal.throwIfAborted(); onDelta(text); return text;
  }
  const res = await request(plugin, messages, signal, true);
  if ([400, 404, 405, 406, 415, 422, 501].includes(res.status)) {
    await res.body?.cancel().catch(() => {}); return fallback();
  }
  checkResponse(res);
  if (!res.headers.get('Content-Type')?.toLowerCase().includes('text/event-stream')) {
    // Servers may ignore stream:true and return a normal completion.
    const data = await res.json(); signal.throwIfAborted();
    const text = data?.choices?.[0]?.message?.content;
    if (typeof text !== 'string' || !text.trim()) return fallback();
    onDelta(text); return text;
  }
  if (!res.body) return fallback();
  const reader = res.body.getReader(), decoder = new TextDecoder();
  const parser = createSseParser(text => { signal.throwIfAborted(); onDelta(text); });
  const abort = () => { void reader.cancel().catch(() => {}); };
  signal.addEventListener('abort', abort, { once: true });
  try {
    signal.throwIfAborted();
    while (!parser.done) {
      const chunk = await reader.read(); signal.throwIfAborted();
      if (chunk.done) break;
      parser.push(decoder.decode(chunk.value, { stream: true }));
    }
    parser.push(decoder.decode()); parser.end(); signal.throwIfAborted();
  } finally {
    signal.removeEventListener('abort', abort);
    await reader.cancel().catch(() => {}); reader.releaseLock();
  }
  return parser.text.trim() ? parser.text : fallback();
}
