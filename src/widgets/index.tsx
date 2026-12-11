import { declareIndexPlugin, ReactRNPlugin, WidgetLocation, AppEvents } from '@remnote/plugin-sdk';
import { RECOMMEND_CSS_ID, nativeRecommendCss } from '../utils/core';
import { createLatestAsyncWriter, recommendationMessageScore } from '../utils/recommendation';
const cleanups = new WeakMap<ReactRNPlugin, () => Promise<void>>();
function installRecommendationListener(plugin: ReactRNPlugin) {
  let stopped = false;
  const writeCss = createLatestAsyncWriter((css: string) => plugin.app.registerCSS(RECOMMEND_CSS_ID, css));
  const update = (css: string) => { void writeCss(css).catch(e => console.error('[AI Queue Grader] recommendation CSS error:', e)); };
  const onMessage = (event: unknown) => {
    if (stopped) return;
    const score = recommendationMessageScore(event);
    if (score !== undefined) update(score == null ? '' : nativeRecommendCss(score));
  };
  const clear = () => { if (!stopped) update(''); };
  plugin.event.addListener(AppEvents.MessageBroadcast, undefined, onMessage);
  plugin.event.addListener(AppEvents.QueueLoadCard, undefined, clear);
  plugin.event.addListener(AppEvents.QueueExit, undefined, clear);
  update('');
  cleanups.set(plugin, async () => {
    stopped = true;
    plugin.event.removeListener(AppEvents.MessageBroadcast, undefined, onMessage);
    plugin.event.removeListener(AppEvents.QueueLoadCard, undefined, clear);
    plugin.event.removeListener(AppEvents.QueueExit, undefined, clear);
    await writeCss('');
  });
}
async function onActivate(plugin: ReactRNPlugin) {
  await cleanups.get(plugin)?.();
  installRecommendationListener(plugin);
  for (const setting of [
    { id: 'apiBaseUrl', title: 'API Base URL', defaultValue: 'https://api.openai.com/v1', description: '支持 OpenAI、DeepSeek、OpenRouter、Ollama 等 OpenAI 兼容接口；填写包含 /v1 的基础地址。' },
    { id: 'apiKey', title: 'API Key', defaultValue: '', description: '用于 Bearer 认证。本地服务（Ollama / LM Studio 等）可留空。仅发送给配置的 API 地址；这是普通字符串设置。' },
    { id: 'modelName', title: '模型名称', defaultValue: 'gpt-4o-mini' },
  ]) await plugin.settings.registerStringSetting(setting);
  await plugin.settings.registerDropdownSetting({
    id: 'ratingButtonMode', title: '评分按钮模式', defaultValue: '4',
    options: [
      { key: '4', value: '4', label: '4 按钮：Again / Hard / Good / Easy' },
      { key: '2', value: '2', label: '2 按钮：Again / Good' },
    ],
  });
  await plugin.settings.registerDropdownSetting({
    id: 'quizPrefetchMode', title: 'AI 多选自动出题', defaultValue: 'on_quiz_mode',
    options: [
      { key: 'on_quiz_mode', value: 'on_quiz_mode', label: '多选模式切卡自动生成（推荐，不浪费额度）' },
      { key: 'always', value: 'always', label: '所有卡片后台预生成（切到多选秒出，会消耗额外额度）' },
      { key: 'manual', value: 'manual', label: '关闭，仅手动点击生成' },
    ],
  });
  await plugin.settings.registerBooleanSetting({ id: 'autoFocusInput', title: '新卡片自动聚焦输入框', defaultValue: true });
  await plugin.settings.registerBooleanSetting({ id: 'soundOnComplete', title: 'AI 响应完成提示音', defaultValue: true });
  await plugin.app.registerWidget('queue', WidgetLocation.FlashcardUnder, { dimensions: { width: '100%', height: 'auto' } });
}
async function onDeactivate(plugin: ReactRNPlugin) {
  const cleanup = cleanups.get(plugin);
  cleanups.delete(plugin);
  if (cleanup) await cleanup();
  else await plugin.app.registerCSS(RECOMMEND_CSS_ID, '');
}
declareIndexPlugin(onActivate, onDeactivate);
