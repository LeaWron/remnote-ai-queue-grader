import React, { useEffect, useRef, useState } from 'react';
import { AppEvents, renderWidget, usePlugin } from '@remnote/plugin-sdk';
import { CardContent, gradeMessages, parseQuiz, Quiz, quizMessages, quizScore, extractGradeScore, extractStreamingGradeScore, RatingMode, RatingOption, recommendedRating, QuizPrefetchMode, normalizeQuizPrefetchMode, hasUsableApiConfig, shouldPrefetchQuiz, GradeFeedback, advanceGradeFeedback, followUpMessages, FollowUpTurn } from '../utils/core';
import { readCurrentCard } from '../utils/card';
import { chat, chatStream } from '../utils/api';
import { primeAudio, playCompleteChime } from '../utils/sound';
import { Markdown } from '../components/Markdown';
import { RECOMMEND_MESSAGE_TYPE } from '../utils/recommendation';
type ViewMode = 'grade' | 'quiz';
interface FollowUpPanelState { draft: string; busy: boolean; error: string; pendingQuestion: string; pendingAnswer: string }
const emptyFollowUp = (): FollowUpPanelState => ({ draft: '', busy: false, error: '', pendingQuestion: '', pendingAnswer: '' });
function QueueWidget() {
  const plugin = usePlugin();
  const [card, setCard] = useState<CardContent>();
  const [mode, setMode] = useState<'grade' | 'quiz'>('grade');
  const modeRef = useRef(mode); modeRef.current = mode;
  const [answer, setAnswer] = useState('');
  const [result, setResult] = useState('');
  const [initialGradeAnswer, setInitialGradeAnswer] = useState('');
  const [followUpHistory, setFollowUpHistory] = useState<Record<ViewMode, FollowUpTurn[]>>({ grade: [], quiz: [] });
  const [followUpPanels, setFollowUpPanels] = useState<Record<ViewMode, FollowUpPanelState>>({ grade: emptyFollowUp(), quiz: emptyFollowUp() });
  const followUpRequest = useRef<Partial<Record<ViewMode, AbortController>>>({});
  const [cardError, setCardError] = useState('');
  const [gradeError, setGradeError] = useState('');
  const [quizError, setQuizError] = useState('');
  const [ratingError, setRatingError] = useState('');
  const [gradeBusy, setGradeBusy] = useState(false);
  const [quizBusy, setQuizBusy] = useState(false);
  const [quiz, setQuiz] = useState<Quiz>();
  const [selected, setSelected] = useState<string[]>([]);
  const [submitted, setSubmitted] = useState(false);
  const [ratingMode, setRatingMode] = useState<RatingMode>('4');
  const [finalGradeScore, setFinalGradeScore] = useState<number>();
  const [liveGradeScore, setLiveGradeScore] = useState<number>();
  const gradeFeedback = useRef<GradeFeedback>({ chimed: false });
  const [quizRatingReady, setQuizRatingReady] = useState(false);
  const [ratingBusy, setRatingBusy] = useState(false);
  const [rated, setRated] = useState(false);
  const [prefetch, setPrefetch] = useState<{ mode: QuizPrefetchMode; configured: boolean }>({ mode: 'on_quiz_mode', configured: false });
  const ratingLock = useRef(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const containerRef = useRef<HTMLElement>(null);
  const gradeRequest = useRef<AbortController>();
  const quizRequest = useRef<AbortController>();
  const quizAttempted = useRef(false);
  const quizGeneration = useRef(0);
  const epoch = useRef(0);
  const cardVersion = useRef(0);
  const currentId = useRef<string>();
  const loadingCard = useRef(false);
  function syncRecommendCss(score: RatingOption['score'] | null) {
    void plugin.messaging.broadcast({ type: RECOMMEND_MESSAGE_TYPE, score })
      .catch(e => console.error('[AI Queue Grader] recommendation broadcast error:', e));
  }
  function cancelGrade(clearScore = true) {
    gradeRequest.current?.abort(); gradeRequest.current = undefined; setGradeBusy(false);
    if (clearScore) { setFinalGradeScore(undefined); setLiveGradeScore(undefined); }
    if (modeRef.current === 'grade') syncRecommendCss(null);
  }
  function cancelQuiz(clearRating = true) {
    ++quizGeneration.current; quizRequest.current?.abort(); quizRequest.current = undefined; setQuizBusy(false); if (clearRating) setQuizRatingReady(false);
    if (modeRef.current === 'quiz') syncRecommendCss(null);
  }
  function clearFollowUp(view: ViewMode) {
    followUpRequest.current[view]?.abort(); delete followUpRequest.current[view];
    setFollowUpHistory(previous => ({ ...previous, [view]: [] }));
    setFollowUpPanels(previous => ({ ...previous, [view]: emptyFollowUp() }));
  }
  function cancelFollowUp(view: ViewMode) {
    followUpRequest.current[view]?.abort(); delete followUpRequest.current[view];
    setFollowUpPanels(previous => ({ ...previous, [view]: { ...previous[view], busy: false } }));
  }
  function reset() {
    ++cardVersion.current; cancelGrade(); cancelQuiz(); clearFollowUp('grade'); clearFollowUp('quiz'); setInitialGradeAnswer(''); syncRecommendCss(null);
    quizAttempted.current = false;
    setAnswer(''); setResult(''); setCardError(''); setGradeError(''); setQuizError(''); setRatingError('');
    setQuiz(undefined); setSelected([]); setSubmitted(false); setRated(false);
    setPrefetch(previous => ({ ...previous, configured: false }));
  }
  useEffect(() => {
    let alive = true;
    async function refresh(force = false) {
      const generation = ++epoch.current;
      if (force) { loadingCard.current = true; reset(); setCard(undefined); }
      try {
        loadingCard.current = true;
        const content = await readCurrentCard(plugin);
        if (!alive || generation !== epoch.current) return;
        if (force || content?.id !== currentId.current) { reset(); currentId.current = content?.id; }
        setCard(content);
      } catch (e) {
        console.error('[AI Queue Grader] read card error:', e);
        if (alive && generation === epoch.current) {
          reset(); setCard(undefined); currentId.current = undefined;
          setCardError(`读取当前卡片失败：${e instanceof Error ? e.message : String(e)}`);
        }
      } finally { if (alive && generation === epoch.current) loadingCard.current = false; }
    }
    const load = () => { void refresh(true); };
    const exit = () => { ++epoch.current; currentId.current = undefined; loadingCard.current = false; reset(); setCard(undefined); };
    plugin.event.addListener(AppEvents.QueueLoadCard, undefined, load);
    plugin.event.addListener(AppEvents.QueueExit, undefined, exit);
    void refresh(true);
    const timer = setInterval(() => { if (!loadingCard.current) void refresh(); }, 1500);
    return () => {
      alive = false; ++epoch.current; ++cardVersion.current; gradeRequest.current?.abort(); quizRequest.current?.abort();
      followUpRequest.current.grade?.abort(); followUpRequest.current.quiz?.abort();
      syncRecommendCss(null); clearInterval(timer);
      plugin.event.removeListener(AppEvents.QueueLoadCard, undefined, load); plugin.event.removeListener(AppEvents.QueueExit, undefined, exit);
    };
  }, [plugin]);
  useEffect(() => {
    let active = true;
    void Promise.all([
      plugin.settings.getSetting<string>('ratingButtonMode').catch(() => '4'),
      plugin.settings.getSetting<boolean>('autoFocusInput').catch(() => true),
      plugin.settings.getSetting<string>('quizPrefetchMode').catch(() => 'on_quiz_mode'),
      ...['apiBaseUrl','apiKey','modelName'].map(id => plugin.settings.getSetting<string>(id).catch(() => '')),
    ]).then(([buttonMode, autoFocus, prefetchMode, base, key, model]) => {
      if (!active) return;
      setRatingMode(buttonMode === '2' ? '2' : '4');
      setPrefetch({ mode: normalizeQuizPrefetchMode(prefetchMode), configured: hasUsableApiConfig(base as string, key as string, model as string) });
      const focusedInput = document.activeElement?.closest('textarea,input,select,[contenteditable="true"]');
      if (autoFocus !== false && mode === 'grade' && document.activeElement !== containerRef.current && !focusedInput) inputRef.current?.focus();
    });
    return () => { active = false; };
  }, [plugin, card?.id, mode]);
  useEffect(() => {
    if (shouldPrefetchQuiz({ prefetchMode: prefetch.mode, viewMode: mode, hasCard: !!card, configured: prefetch.configured,
      hasQuiz: !!quiz, pending: quizBusy, attempted: quizAttempted.current, rated })) void runQuiz(true);
  }, [card?.id, mode, prefetch, quiz, quizBusy, rated]);
  const ratingScore = mode === 'grade' ? finalGradeScore ?? liveGradeScore : quizRatingReady && quiz ? quizScore(selected, quiz.correctAnswers) : undefined;
  const recommendation = ratingScore === undefined ? undefined : recommendedRating(ratingScore, ratingMode);
  useEffect(() => {
    if (recommendation && !ratingBusy && !rated) containerRef.current?.focus({ preventScroll: true });
  }, [ratingScore, ratingMode, mode, ratingBusy, rated, card?.id]);
  useEffect(() => {
    syncRecommendCss(card && recommendation && !ratingBusy && !rated ? recommendation.score : null);
    return () => { syncRecommendCss(null); };
  }, [plugin, card?.id, recommendation?.score, ratingBusy, rated, mode]);
  async function rateCard(option: RatingOption) {
    if (!card || ratingScore === undefined || rated || ratingLock.current) return;
    const id = card.id, version = cardVersion.current;
    syncRecommendCss(null); ratingLock.current = true; setRatingBusy(true); setRatingError('');
    try {
      const current = await readCurrentCard(plugin);
      if (cardVersion.current !== version || currentId.current !== id || current?.id !== id) return;
      cancelGrade(false); cancelQuiz(false); cancelFollowUp('grade'); cancelFollowUp('quiz');
      await plugin.queue.rateCurrentCard(option.score);
      if (cardVersion.current === version) { setRated(true); cancelGrade(); cancelQuiz(); }
    } catch (e) {
      if (cardVersion.current === version) setRatingError(`评分失败：${e instanceof Error ? e.message : String(e)}`);
    } finally { ratingLock.current = false; setRatingBusy(false); }
  }
  useEffect(() => {
    function onEnter(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      if (event.key !== 'Enter' || event.repeat || event.isComposing || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey
        || target?.closest?.('textarea,input,select,[contenteditable="true"]') || !recommendation || ratingBusy || rated) return;
      event.preventDefault(); event.stopImmediatePropagation(); void rateCard(recommendation);
    }
    document.addEventListener('keydown', onEnter, true);
    return () => document.removeEventListener('keydown', onEnter, true);
  });
  async function revealAnswer(id: string, valid: () => boolean) {
    if (!valid() || currentId.current !== id) return;
    if (!(await plugin.queue.hasRevealedAnswer().catch(() => true))) {
      const current = await readCurrentCard(plugin).catch(() => undefined);
      if (valid() && currentId.current === id && current?.id === id) await plugin.queue.showAnswer().catch(() => {});
    }
  }
  async function submitQuiz() {
    if (!card || !quiz || submitted || !selected.length) return;
    const version = cardVersion.current, generation = quizGeneration.current;
    setSubmitted(true);
    const valid = () => cardVersion.current === version && quizGeneration.current === generation;
    await revealAnswer(card.id, valid);
    if (valid()) setQuizRatingReady(true);
  }
  function requestError(e: unknown, controller: AbortController): string {
    return controller.signal.reason === 'timeout' ? 'AI 请求超时，请重试。' : e instanceof TypeError
      ? '网络请求失败，请检查网络、API 地址及服务端 CORS 设置。' : e instanceof Error ? e.message : 'AI 请求失败，请重试。';
  }
  async function runGrade() {
    if (!card || gradeRequest.current || ratingLock.current || rated || !answer.trim()) return;
    primeAudio();
    clearFollowUp('grade'); setInitialGradeAnswer(answer);
    const snapshot = card, version = cardVersion.current, controller = new AbortController();
    const valid = () => !controller.signal.aborted && gradeRequest.current === controller && cardVersion.current === version && currentId.current === snapshot.id;
    gradeRequest.current = controller; setGradeBusy(true); setGradeError(''); setRatingError(''); setResult(''); setFinalGradeScore(undefined); setLiveGradeScore(undefined); gradeFeedback.current = { chimed: false };
    if (modeRef.current === 'grade') syncRecommendCss(null);
    const timeout = setTimeout(() => controller.abort('timeout'), 90000);
    try {
      void revealAnswer(snapshot.id, valid); // Start revealing immediately, in parallel with AI.
      const soundEnabled = await plugin.settings.getSetting<boolean>('soundOnComplete').catch(() => true);
      if (!valid()) return;
      const publishScore = (value: number | undefined) => {
        if (!valid() || value === undefined) return;
        const feedback = advanceGradeFeedback(gradeFeedback.current, value, soundEnabled !== false);
        gradeFeedback.current = feedback;
        setLiveGradeScore(feedback.score);
        if (feedback.playChime) playCompleteChime();
      };
      const content = await chatStream(plugin, gradeMessages(snapshot, answer), controller.signal, text => {
        if (!valid()) return;
        setResult(text); publishScore(extractStreamingGradeScore(text));
      });
      const current = await readCurrentCard(plugin);
      if (!valid() || current?.id !== snapshot.id) return;
      setResult(content);
      const final = extractGradeScore(content) ?? gradeFeedback.current.score;
      publishScore(final); // Non-streaming / missing-newline fallback, never chimes twice.
      setFinalGradeScore(final);
    } catch (e) {
      if (gradeRequest.current === controller && cardVersion.current === version && (!controller.signal.aborted || controller.signal.reason === 'timeout')) {
        setGradeError(requestError(e, controller)); setLiveGradeScore(undefined); setFinalGradeScore(undefined);
        if (modeRef.current === 'grade') syncRecommendCss(null);
      }
    } finally { clearTimeout(timeout); if (gradeRequest.current === controller) { gradeRequest.current = undefined; setGradeBusy(false); } }
  }
  async function runQuiz(automatic = false) {
    if (!card || quizRequest.current || ratingLock.current || rated) return;
    if (!automatic) primeAudio();
    clearFollowUp('quiz');
    const snapshot = card, version = cardVersion.current, controller = new AbortController();
    const valid = () => !controller.signal.aborted && quizRequest.current === controller && cardVersion.current === version && currentId.current === snapshot.id;
    ++quizGeneration.current; quizAttempted.current = true;
    quizRequest.current = controller; setQuizBusy(true); setQuizError(''); setQuiz(undefined); setSelected([]); setSubmitted(false); setQuizRatingReady(false);
    if (modeRef.current === 'quiz') syncRecommendCss(null);
    const timeout = setTimeout(() => controller.abort('timeout'), 90000);
    try {
      const soundEnabled = await plugin.settings.getSetting<boolean>('soundOnComplete').catch(() => true);
      if (!valid()) return;
      const content = await chat(plugin, quizMessages(snapshot), controller.signal);
      const parsed = parseQuiz(content), current = await readCurrentCard(plugin);
      if (!valid() || current?.id !== snapshot.id) return;
      setQuiz(parsed);
      if (soundEnabled !== false && modeRef.current === 'quiz') playCompleteChime();
    } catch (e) {
      if (quizRequest.current === controller && cardVersion.current === version && (!controller.signal.aborted || controller.signal.reason === 'timeout')) setQuizError(requestError(e, controller));
    } finally { clearTimeout(timeout); if (quizRequest.current === controller) { quizRequest.current = undefined; setQuizBusy(false); } }
  }
  async function sendFollowUp() {
    const view = modeRef.current, panel = followUpPanels[view];
    if (!card || !panel.draft.trim() || followUpRequest.current[view] || ratingLock.current || rated
      || (view === 'grade' ? !result : !quiz || !submitted)) return;
    const snapshot = card, version = cardVersion.current, controller = new AbortController();
    const question = panel.draft.trim();
    const context = view === 'grade'
      ? { mode: 'grade' as const, initialAnswer: initialGradeAnswer, initialResult: result }
      : { mode: 'quiz' as const, quiz: quiz!, selectedAnswers: [...selected] };
    const messages = followUpMessages(snapshot, context, followUpHistory[view], question);
    const valid = () => !controller.signal.aborted && followUpRequest.current[view] === controller
      && cardVersion.current === version && currentId.current === snapshot.id;
    followUpRequest.current[view] = controller;
    setFollowUpPanels(previous => ({ ...previous, [view]: { draft: '', busy: true, error: '', pendingQuestion: question, pendingAnswer: '' } }));
    const timeout = setTimeout(() => controller.abort('timeout'), 90000);
    try {
      const response = await chatStream(plugin, messages, controller.signal, text => {
        if (valid()) setFollowUpPanels(previous => ({ ...previous, [view]: { ...previous[view], pendingAnswer: text } }));
      });
      const current = await readCurrentCard(plugin);
      if (!valid() || current?.id !== snapshot.id) return;
      setFollowUpHistory(previous => ({ ...previous, [view]: [...previous[view], { question, answer: response }] }));
      setFollowUpPanels(previous => ({ ...previous, [view]: { ...previous[view], pendingQuestion: '', pendingAnswer: '' } }));
    } catch (e) {
      if (followUpRequest.current[view] === controller && cardVersion.current === version && (!controller.signal.aborted || controller.signal.reason === 'timeout')) {
        setFollowUpPanels(previous => ({ ...previous, [view]: { ...previous[view], error: requestError(e, controller), draft: previous[view].draft || question } }));
      }
    } finally {
      clearTimeout(timeout);
      if (followUpRequest.current[view] === controller) {
        delete followUpRequest.current[view];
        setFollowUpPanels(previous => ({ ...previous, [view]: { ...previous[view], busy: false } }));
      }
    }
  }
  const followUpPanel = followUpPanels[mode];
  const showFollowUp = !!card && (mode === 'grade' ? !!result : submitted && !!quiz);
  const score = finalGradeScore ?? liveGradeScore;
  const error = cardError || ratingError || (mode === 'grade' ? gradeError : quizError);
  const scoreClass = (value: number) => value >= 80 ? 'score good-score' : value >= 50 ? 'score medium-score' : 'score low-score';
  return <section className="aiq" tabIndex={-1} ref={containerRef} aria-label="AI 复习助手">
    <style>{`
      html,body{margin:0;background:transparent} .aiq{outline:none;box-sizing:border-box;width:100%;height:auto;padding:12px;font:14px/1.6 system-ui,sans-serif;color:var(--rn-clr-content-primary,inherit);background:var(--rn-clr-background-primary,transparent)}
      .aiq *{box-sizing:border-box}.aiq nav{display:flex;gap:8px;margin-bottom:10px}.aiq button,.aiq textarea{font:inherit;color:inherit;border:1px solid rgba(128,128,128,.4);border-radius:7px;background:rgba(128,128,128,.07)}
      .aiq button{cursor:pointer;padding:6px 12px}.aiq button[aria-selected=true]{background:rgba(80,130,220,.18);border-color:#708ed0}.aiq button:disabled{opacity:.5;cursor:default}.aiq textarea{width:100%;min-height:100px;resize:vertical;padding:9px;display:block;margin:8px 0}.aiq .actions{display:flex;gap:8px}.aiq .result{overflow-wrap:anywhere;padding:14px;border:1px solid rgba(128,128,128,.22);border-radius:10px;background:rgba(128,128,128,.05);margin-top:14px}.aiq .error{color:var(--rn-clr-red,#cf5050)}.aiq .option{display:block;padding:8px;margin:7px 0;border:1px solid rgba(128,128,128,.3);border-radius:6px}.aiq .correct{border-color:#388b63;background:rgba(50,160,95,.15)}.aiq .wrong{border-color:#cd5555;background:rgba(210,65,65,.12)}.aiq input{margin-right:8px}.aiq .muted{opacity:.7;font-size:12px}.aiq strong.score{display:inline-block;border-radius:20px;padding:3px 11px;font-size:16px;margin-bottom:8px}.aiq .good-score{color:var(--rn-clr-green,#32956b);background:rgba(50,160,95,.13)}.aiq .medium-score{color:var(--rn-clr-orange,#ba7e24);background:rgba(210,150,40,.13)}.aiq .low-score{color:var(--rn-clr-red,#cf5050);background:rgba(210,65,65,.12)}
      .aiq .follow-up{border-top:1px solid rgba(128,128,128,.22);margin-top:16px;padding-top:12px}.aiq .follow-up h3{font-size:14px;margin:0 0 8px}.aiq .follow-up-turn{padding:10px 0;border-bottom:1px solid rgba(128,128,128,.15)}.aiq .follow-up-question{white-space:pre-wrap;overflow-wrap:anywhere;font-weight:600;margin:0 0 6px}.aiq .follow-up textarea{min-height:70px}
      .aiq button:focus-visible{outline:2px solid var(--rn-clr-blue,#658ad8);outline-offset:2px}
      .aiq{border:1px solid rgba(128,128,128,.22);border-radius:12px;margin:4px 0}.aiq .markdown{line-height:1.7}.aiq .markdown h1,.aiq .markdown h2,.aiq .markdown h3,.aiq .markdown h4{line-height:1.4;margin:16px 0 7px;font-weight:650}.aiq .markdown h1{font-size:1.4em}.aiq .markdown h2{font-size:1.25em}.aiq .markdown h3{font-size:1.1em}.aiq .markdown h4{font-size:1em}.aiq .markdown>:first-child{margin-top:0}.aiq .markdown>:last-child{margin-bottom:0}.aiq .markdown p{margin:7px 0;white-space:pre-wrap}.aiq .markdown ul,.aiq .markdown ol{padding-left:23px;margin:8px 0}.aiq .markdown li{margin:4px 0}.aiq .markdown code{font:0.9em/1.6 ui-monospace,SFMono-Regular,monospace;background:rgba(128,128,128,.13);padding:2px 5px;border-radius:4px}.aiq .markdown pre{overflow-x:auto;padding:12px;border-radius:7px;background:rgba(128,128,128,.1);white-space:pre}.aiq .markdown pre code{padding:0;background:transparent}.aiq .markdown blockquote{margin:10px 0;padding:4px 12px;border-left:3px solid rgba(128,128,128,.5);opacity:.85}
    `}</style>
    <nav role="tablist" aria-label="模式">{(['grade','quiz'] as const).map(m => <button key={m} role="tab" aria-selected={mode === m} onClick={() => { if (mode !== m) { primeAudio(); syncRecommendCss(null); modeRef.current = m; setMode(m); } }}>{m === 'grade' ? 'AI 批改' : 'AI 多选'}</button>)}</nav>
    {!card ? <p className="muted">等待当前复习卡片…</p> : mode === 'grade' ? <>
      <textarea aria-label="你的回答" ref={inputRef} value={answer} placeholder="写下你的回答，Cmd/Ctrl + Enter 提交评估" onChange={e => setAnswer(e.target.value)} onKeyDown={e => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); void runGrade(); } }} />
      <div className="actions"><button disabled={gradeBusy || ratingBusy || rated || !answer.trim()} onClick={() => void runGrade()}>{gradeBusy ? '评估中…' : result ? '重新评估' : 'AI 评估'}</button>{gradeBusy && <button onClick={() => cancelGrade()}>取消</button>}</div>
      {(gradeBusy || result) && <div className="result" aria-live="polite">{score !== undefined && <strong className={scoreClass(Number(score))}>{score} / 100</strong>}<Markdown content={result} />{gradeBusy && <p className="muted">{result ? '生成解析中…' : '正在思考与判分…'}</p>}</div>}
    </> : <>
      <div className="actions"><button disabled={quizBusy || ratingBusy || rated} onClick={() => void runQuiz()}>{quizBusy ? '生成中…' : quiz ? '重新生成多选题' : '生成多选题'}</button>{quizBusy && <button onClick={() => cancelQuiz()}>取消</button>}</div>
      {quiz && <><p>{quiz.question}</p><p className="muted">可单选或多选；全部选对得 100 分。</p>{quiz.options.map(o => <label key={o.id} className={`option ${submitted ? quiz.correctAnswers.includes(o.id) ? 'correct' : selected.includes(o.id) ? 'wrong' : '' : ''}`}>
        <input type="checkbox" disabled={submitted} checked={selected.includes(o.id)} onChange={e => setSelected(previous => e.target.checked ? [...previous, o.id] : previous.filter(x => x !== o.id))} />{o.id}. {o.text}{submitted && (quiz.correctAnswers.includes(o.id) ? ' ✓ 正确选项' : selected.includes(o.id) ? ' ✗ 误选' : '')}
      </label>)}<button disabled={submitted || !selected.length} onClick={() => void submitQuiz()}>提交作答</button>{submitted && <div className="result"><strong className={scoreClass(quizScore(selected, quiz.correctAnswers))}>{quizScore(selected, quiz.correctAnswers)} / 100</strong>正确答案：{quiz.correctAnswers.join('、')}<Markdown content={quiz.explanation} /></div>}</>}
    </>}
    {showFollowUp && <div className="follow-up" aria-label="多轮追问">
      <h3>继续追问</h3>
      {followUpHistory[mode].map((turn, index) => <div className="follow-up-turn" key={index}>
        <p className="follow-up-question">{turn.question}</p><Markdown content={turn.answer} />
      </div>)}
      {followUpPanel.pendingQuestion && <div className="follow-up-turn" aria-live="polite">
        <p className="follow-up-question">{followUpPanel.pendingQuestion}</p>
        <Markdown content={followUpPanel.pendingAnswer} />
        {followUpPanel.busy && <p className="muted">{followUpPanel.pendingAnswer ? '回复生成中…' : '正在思考追问…'}</p>}
      </div>}
      <textarea aria-label="继续追问" value={followUpPanel.draft}
        placeholder="继续追问… (Cmd/Ctrl + Enter 发送，Esc 后按 Enter 采纳评分)"
        onChange={e => { const value = e.target.value; setFollowUpPanels(previous => ({ ...previous, [mode]: { ...previous[mode], draft: value } })); }}
        onKeyDown={e => {
          if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); containerRef.current?.focus({ preventScroll: true }); }
          else if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); void sendFollowUp(); }
        }} />
      <div className="actions"><button disabled={followUpPanel.busy || !followUpPanel.draft.trim() || ratingBusy || rated} onClick={() => void sendFollowUp()}>发送追问</button>
        {followUpPanel.busy && <button onClick={() => cancelFollowUp(mode)}>取消追问</button>}</div>
      {followUpPanel.error && <p className="error" role="alert">{followUpPanel.error}</p>}
    </div>}
    {error && <p role="alert" className="error">{error}</p>}
    <p className="muted">评估、生成或启用自动出题时，会将当前卡片内容发送至你配置的 AI 服务。</p>
  </section>;
}
renderWidget(QueueWidget);
