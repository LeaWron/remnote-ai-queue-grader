import React, { useEffect, useRef, useState } from 'react';
import { AppEvents, renderWidget, usePlugin } from '@remnote/plugin-sdk';
import { CardContent, gradeMessages, parseQuiz, Quiz, quizMessages, quizScore, extractGradeScore, RatingMode, RatingOption, recommendedRating } from '../utils/core';
import { readCurrentCard } from '../utils/card';
import { chat, chatStream } from '../utils/api';
import { primeAudio, playCompleteChime } from '../utils/sound';
import { Markdown } from '../components/Markdown';
import { RECOMMEND_MESSAGE_TYPE } from '../utils/recommendation';
function QueueWidget() {
  const plugin = usePlugin();
  const [card, setCard] = useState<CardContent>();
  const [mode, setMode] = useState<'grade' | 'quiz'>('grade');
  const [answer, setAnswer] = useState('');
  const [result, setResult] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [quiz, setQuiz] = useState<Quiz>();
  const [selected, setSelected] = useState<string[]>([]);
  const [submitted, setSubmitted] = useState(false);
  const [ratingMode, setRatingMode] = useState<RatingMode>('4');
  const [finalGradeScore, setFinalGradeScore] = useState<number>();
  const [quizRatingReady, setQuizRatingReady] = useState(false);
  const [ratingBusy, setRatingBusy] = useState(false);
  const [rated, setRated] = useState(false);
  const ratingLock = useRef(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const containerRef = useRef<HTMLElement>(null);
  const request = useRef<AbortController>();
  const epoch = useRef(0);
  const cardVersion = useRef(0);
  const currentId = useRef<string>();
  const loadingCard = useRef(false);
  function syncRecommendCss(score: RatingOption['score'] | null) {
    void plugin.messaging.broadcast({ type: RECOMMEND_MESSAGE_TYPE, score })
      .catch(e => console.error('[AI Queue Grader] recommendation broadcast error:', e));
  }
  function cancel() { ++cardVersion.current; syncRecommendCss(null); setFinalGradeScore(undefined); setQuizRatingReady(false); request.current?.abort(); request.current = undefined; setBusy(false); }
  function reset() { ++cardVersion.current; cancel(); setAnswer(''); setResult(''); setError(''); setQuiz(undefined); setSelected([]); setSubmitted(false); setFinalGradeScore(undefined); setQuizRatingReady(false); setRated(false); }
  useEffect(() => {
    let alive = true;
    async function refresh(force = false) {
      const generation = ++epoch.current;
      // Invalidate outgoing AI work immediately on the queue event, before awaiting SDK calls.
      if (force) { loadingCard.current = true; reset(); setCard(undefined); }
      try {
        loadingCard.current = true;
        const content = await readCurrentCard(plugin);
        if (!alive || generation !== epoch.current) return;
        if (force || content?.id !== currentId.current) {
          reset(); currentId.current = content?.id;
        }
        setCard(content);
      } catch (e) {
        console.error('[AI Queue Grader] read card error:', e);
        if (alive && generation === epoch.current) {
          reset(); setCard(undefined); currentId.current = undefined;
          const msg = e instanceof Error ? e.message : String(e);
          setError(`读取当前卡片失败：${msg}`);
        }
      }
      finally { if (alive && generation === epoch.current) loadingCard.current = false; }
    }
    const load = () => { void refresh(true); };
    const exit = () => { ++epoch.current; currentId.current = undefined; loadingCard.current = false; reset(); setCard(undefined); };
    plugin.event.addListener(AppEvents.QueueLoadCard, undefined, load);
    plugin.event.addListener(AppEvents.QueueExit, undefined, exit);
    void refresh(true);
    // Backup for clients that miss queue events. Do not overlap card extraction.
    const timer = setInterval(() => { if (!loadingCard.current) void refresh(); }, 1500);
    return () => { syncRecommendCss(null); alive = false; ++epoch.current; ++cardVersion.current; request.current?.abort(); clearInterval(timer); plugin.event.removeListener(AppEvents.QueueLoadCard, undefined, load); plugin.event.removeListener(AppEvents.QueueExit, undefined, exit); };
  }, [plugin]);
  useEffect(() => {
    let active = true;
    void Promise.all([
      plugin.settings.getSetting<string>('ratingButtonMode').catch(() => '4'),
      plugin.settings.getSetting<boolean>('autoFocusInput').catch(() => true),
    ]).then(([buttonMode, autoFocus]) => {
      if (!active) return;
      setRatingMode(buttonMode === '2' ? '2' : '4');
      if (autoFocus !== false && mode === 'grade' && document.activeElement !== containerRef.current) inputRef.current?.focus();
    });
    return () => { active = false; };
  }, [plugin, card?.id, mode]);
  const ratingScore = mode === 'grade' ? finalGradeScore : quizRatingReady && quiz ? quizScore(selected, quiz.correctAnswers) : undefined;
  const recommendation = ratingScore === undefined ? undefined : recommendedRating(ratingScore, ratingMode);
  useEffect(() => {
    if (recommendation && !busy && !ratingBusy && !rated) containerRef.current?.focus({ preventScroll: true });
  }, [ratingScore, ratingMode, mode, busy, ratingBusy, rated, card?.id]);
  useEffect(() => {
    syncRecommendCss(card && recommendation && !busy && !ratingBusy && !rated ? recommendation.score : null);
    return () => { syncRecommendCss(null); };
  }, [plugin, card?.id, recommendation?.score, busy, ratingBusy, rated, mode]);
  async function rateCard(option: RatingOption) {
    if (!card || ratingScore === undefined || busy || rated || ratingLock.current) return;
    const id = card.id, version = cardVersion.current;
    syncRecommendCss(null);
    ratingLock.current = true; setRatingBusy(true); setError('');
    try {
      const current = await readCurrentCard(plugin);
      if (cardVersion.current !== version || currentId.current !== id || current?.id !== id) return;
      // No await between the final identity check and the SDK write.
      await plugin.queue.rateCurrentCard(option.score);
      if (cardVersion.current === version) setRated(true);
    } catch (e) {
      if (cardVersion.current === version) setError(`评分失败：${e instanceof Error ? e.message : String(e)}`);
    } finally { ratingLock.current = false; setRatingBusy(false); }
  }
  useEffect(() => {
    function onEnter(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      if (event.key !== 'Enter' || event.repeat || event.isComposing || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey
        || target?.closest?.('textarea,input,select,[contenteditable="true"]') || !recommendation || busy || ratingBusy || rated) return;
      event.preventDefault(); event.stopImmediatePropagation();
      void rateCard(recommendation);
    }
    document.addEventListener('keydown', onEnter, true);
    return () => document.removeEventListener('keydown', onEnter, true);
  });
  async function revealAnswer(id: string, valid: () => boolean) {
    if (!valid() || currentId.current !== id) return;
    if (!(await plugin.queue.hasRevealedAnswer().catch(() => true))) {
      const current = await readCurrentCard(plugin).catch(() => undefined);
      if (valid() && currentId.current === id && current?.id === id) {
        await plugin.queue.showAnswer().catch(() => {});
      }
    }
  }
  async function submitQuiz() {
    if (!card || !quiz || submitted || !selected.length) return;
    const version = cardVersion.current;
    setSubmitted(true);
    await revealAnswer(card.id, () => cardVersion.current === version);
    if (cardVersion.current === version) setQuizRatingReady(true);
  }
  async function run(kind: 'grade' | 'quiz') {
    if (!card || request.current || ratingLock.current || rated || (kind === 'grade' && !answer.trim())) return;
    primeAudio(); // Must run synchronously inside the click / keyboard user gesture.
    syncRecommendCss(null);
    ++cardVersion.current; // Invalidate an earlier quiz submission still awaiting reveal.
    const snapshot = card;
    const controller = new AbortController();
    request.current = controller; setBusy(true); setError('');
    if (kind === 'grade') { setResult(''); setFinalGradeScore(undefined); }
    else { setQuiz(undefined); setSelected([]); setSubmitted(false); setFinalGradeScore(undefined); setQuizRatingReady(false); setRated(false); }
    const timeout = setTimeout(() => controller.abort('timeout'), 90000);
    try {
      const soundEnabled = await plugin.settings.getSetting<boolean>('soundOnComplete').catch(() => true);
      if (controller.signal.aborted || request.current !== controller) return;
      const content = kind === 'grade'
        ? await chatStream(plugin, gradeMessages(snapshot, answer), controller.signal, text => {
          if (!controller.signal.aborted && request.current === controller && currentId.current === snapshot.id) setResult(text);
        })
        : await chat(plugin, quizMessages(snapshot), controller.signal);
      // Use the same context-aware resolver when validating the response target.
      const current = await readCurrentCard(plugin);
      if (controller.signal.aborted || request.current !== controller || current?.id !== snapshot.id) return;
      if (kind === 'grade') {
        setResult(content);
        await revealAnswer(snapshot.id, () => !controller.signal.aborted && request.current === controller);
        if (!controller.signal.aborted && request.current === controller && currentId.current === snapshot.id) setFinalGradeScore(extractGradeScore(content));
      } else setQuiz(parseQuiz(content));
      if (soundEnabled !== false && !controller.signal.aborted && request.current === controller) {
        const completedCard = await readCurrentCard(plugin).catch(() => undefined);
        if (!controller.signal.aborted && request.current === controller && currentId.current === snapshot.id && completedCard?.id === snapshot.id) playCompleteChime();
      }
    } catch (e) {
      if (request.current === controller && (!controller.signal.aborted || controller.signal.reason === 'timeout')) setError(controller.signal.reason === 'timeout' ? 'AI 请求超时，请重试。' : e instanceof TypeError ? '网络请求失败，请检查网络、API 地址及服务端 CORS 设置。' : e instanceof Error ? e.message : 'AI 请求失败，请重试。');
    } finally { clearTimeout(timeout); if (request.current === controller) { request.current = undefined; setBusy(false); } }
  }
  const score = finalGradeScore;
  const scoreClass = (value: number) => value >= 80 ? 'score good-score' : value >= 50 ? 'score medium-score' : 'score low-score';
  return <section className="aiq" tabIndex={-1} ref={containerRef} aria-label="AI 复习助手">
    <style>{`
      html,body{margin:0;background:transparent} .aiq{outline:none;box-sizing:border-box;width:100%;height:auto;padding:12px;font:14px/1.6 system-ui,sans-serif;color:var(--rn-clr-content-primary,inherit);background:var(--rn-clr-background-primary,transparent)}
      .aiq *{box-sizing:border-box}.aiq nav{display:flex;gap:8px;margin-bottom:10px}.aiq button,.aiq textarea{font:inherit;color:inherit;border:1px solid rgba(128,128,128,.4);border-radius:7px;background:rgba(128,128,128,.07)}
      .aiq button{cursor:pointer;padding:6px 12px}.aiq button[aria-selected=true]{background:rgba(80,130,220,.18);border-color:#708ed0}.aiq button:disabled{opacity:.5;cursor:default}.aiq textarea{width:100%;min-height:100px;resize:vertical;padding:9px;display:block;margin:8px 0}.aiq .actions{display:flex;gap:8px}.aiq .result{overflow-wrap:anywhere;padding:14px;border:1px solid rgba(128,128,128,.22);border-radius:10px;background:rgba(128,128,128,.05);margin-top:14px}.aiq .error{color:var(--rn-clr-red,#cf5050)}.aiq .option{display:block;padding:8px;margin:7px 0;border:1px solid rgba(128,128,128,.3);border-radius:6px}.aiq .correct{border-color:#388b63;background:rgba(50,160,95,.15)}.aiq .wrong{border-color:#cd5555;background:rgba(210,65,65,.12)}.aiq input{margin-right:8px}.aiq .muted{opacity:.7;font-size:12px}.aiq strong.score{display:inline-block;border-radius:20px;padding:3px 11px;font-size:16px;margin-bottom:8px}.aiq .good-score{color:var(--rn-clr-green,#32956b);background:rgba(50,160,95,.13)}.aiq .medium-score{color:var(--rn-clr-orange,#ba7e24);background:rgba(210,150,40,.13)}.aiq .low-score{color:var(--rn-clr-red,#cf5050);background:rgba(210,65,65,.12)}
      .aiq button:focus-visible{outline:2px solid var(--rn-clr-blue,#658ad8);outline-offset:2px}
      .aiq{border:1px solid rgba(128,128,128,.22);border-radius:12px;margin:4px 0}.aiq .markdown{line-height:1.7}.aiq .markdown h1,.aiq .markdown h2,.aiq .markdown h3,.aiq .markdown h4{line-height:1.4;margin:16px 0 7px;font-weight:650}.aiq .markdown h1{font-size:1.4em}.aiq .markdown h2{font-size:1.25em}.aiq .markdown h3{font-size:1.1em}.aiq .markdown h4{font-size:1em}.aiq .markdown>:first-child{margin-top:0}.aiq .markdown>:last-child{margin-bottom:0}.aiq .markdown p{margin:7px 0;white-space:pre-wrap}.aiq .markdown ul,.aiq .markdown ol{padding-left:23px;margin:8px 0}.aiq .markdown li{margin:4px 0}.aiq .markdown code{font:0.9em/1.6 ui-monospace,SFMono-Regular,monospace;background:rgba(128,128,128,.13);padding:2px 5px;border-radius:4px}.aiq .markdown pre{overflow-x:auto;padding:12px;border-radius:7px;background:rgba(128,128,128,.1);white-space:pre}.aiq .markdown pre code{padding:0;background:transparent}.aiq .markdown blockquote{margin:10px 0;padding:4px 12px;border-left:3px solid rgba(128,128,128,.5);opacity:.85}
    `}</style>
    <nav role="tablist" aria-label="模式">{(['grade','quiz'] as const).map(m => <button key={m} role="tab" aria-selected={mode === m} onClick={() => { if (mode !== m) { cancel(); setError(''); setMode(m); } }}>{m === 'grade' ? 'AI 批改' : 'AI 多选'}</button>)}</nav>
    {!card ? <p className="muted">等待当前复习卡片…</p> : mode === 'grade' ? <>
      <textarea aria-label="你的回答" ref={inputRef} value={answer} placeholder="写下你的回答，Cmd/Ctrl + Enter 提交评估" onChange={e => { syncRecommendCss(null); setAnswer(e.target.value); setFinalGradeScore(undefined); }} onKeyDown={e => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); void run('grade'); } }} />
      <div className="actions"><button disabled={busy || ratingBusy || rated || !answer.trim()} onClick={() => void run('grade')}>{busy ? '评估中…' : 'AI 评估'}</button>{busy && <button onClick={cancel}>取消</button>}</div>
      {result && <div className="result" aria-live="polite">{score !== undefined && <strong className={scoreClass(Number(score))}>{score} / 100</strong>}<Markdown content={result} /></div>}
    </> : <>
      <div className="actions"><button disabled={busy || ratingBusy || rated} onClick={() => void run('quiz')}>{busy ? '生成中…' : quiz ? '重新生成多选题' : '生成多选题'}</button>{busy && <button onClick={cancel}>取消</button>}</div>
      {quiz && <><p>{quiz.question}</p><p className="muted">可单选或多选；全部选对得 100 分。</p>{quiz.options.map(o => <label key={o.id} className={`option ${submitted ? quiz.correctAnswers.includes(o.id) ? 'correct' : selected.includes(o.id) ? 'wrong' : '' : ''}`}>
        <input type="checkbox" disabled={submitted} checked={selected.includes(o.id)} onChange={e => setSelected(previous => e.target.checked ? [...previous, o.id] : previous.filter(x => x !== o.id))} />{o.id}. {o.text}{submitted && (quiz.correctAnswers.includes(o.id) ? ' ✓ 正确选项' : selected.includes(o.id) ? ' ✗ 误选' : '')}
      </label>)}<button disabled={submitted || !selected.length} onClick={() => void submitQuiz()}>提交作答</button>{submitted && <div className="result"><strong className={scoreClass(quizScore(selected, quiz.correctAnswers))}>{quizScore(selected, quiz.correctAnswers)} / 100</strong>正确答案：{quiz.correctAnswers.join('、')}<Markdown content={quiz.explanation} /></div>}</>}
    </>}
    {error && <p role="alert" className="error">{error}</p>}
    <p className="muted">点击评估或生成时，会将当前卡片内容发送至你配置的 AI 服务。</p>
  </section>;
}
renderWidget(QueueWidget);
