import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nativeRecommendCss, RECOMMEND_CSS_ID } from '../src/utils/core';
import type { QueueInteractionScore } from '@remnote/plugin-sdk';
test('原生推荐 CSS 使用稳定注册 ID', () => {
  assert.equal(RECOMMEND_CSS_ID, 'ai-queue-grader-recommend');
});
for (const [score, suffix] of [[0,'forgotten'], [0.5,'partial'], [1,'with-effort'], [1.5,'immediately']] as const) {
  test(`原生 ${score} 推荐高亮只匹配对应按钮及角标`, () => {
    const css = nativeRecommendCss(score);
    const selectors = [
      `div[data-test="Accuracy Buttons"] button[data-test="accuracy-button-${score}"]`,
      `.rn-queue__answer-btns button[data-test="accuracy-button-${score}"]`,
      `.rn-queue__answer-btns .rn-queue__answer-btn--${suffix}`,
    ];
    for (const selector of selectors) {
      assert.ok(css.includes(`${selector}::after`));
      assert.ok(css.slice(0, css.indexOf('{')).includes(selector));
    }
    assert.match(css, /box-shadow: inset 0 0 0 3px #2563eb, 0 4px 16px rgba\(37, 99, 235, 0.25\) !important/);
    assert.match(css, /content: "AI 推荐 · Enter" !important/);
    assert.match(css, /pointer-events: none !important/);
    assert.match(css, /top: 6px !important/);
    assert.match(css, /right: 6px !important/);
    assert.doesNotMatch(css, /top: -|outline:|translateY/);
    const buttons = [...css.matchAll(/accuracy-button-([\d.]+)/g)].map(match => match[1]);
    assert.deepEqual([...new Set(buttons)], [String(score)]);
    assert.doesNotMatch(css, /background:.*(?:red|green)|display: none/);
  });
}
test('非复习评分值不生成 CSS，避免意外选择器', () => {
  assert.equal(nativeRecommendCss(2), '');
  assert.equal(nativeRecommendCss(NaN as QueueInteractionScore), '');
});
