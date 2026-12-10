import type { RNPlugin, RichTextInterface, WidgetLocation } from '@remnote/plugin-sdk';
import { RemObject } from '@remnote/plugin-sdk/dist/name_spaces/rem';
import { assembleContent, TextNode } from './core';
export async function readCurrentCard(plugin: RNPlugin) {
  const errors: string[] = [];
  async function attempt<T>(step: string, read: () => Promise<T>): Promise<T | undefined> {
    try { return await read(); }
    catch (e) { errors.push(`${step}: ${e instanceof Error ? e.message : String(e)}`); return undefined; }
  }
  const ctx = await attempt('WidgetContext', () => plugin.widget.getWidgetContext<WidgetLocation.FlashcardUnder>());
  const card = (ctx?.cardId ? await attempt('card.findOne', () => plugin.card.findOne(ctx.cardId)) : undefined)
    || await attempt('queue.getCurrentCard', () => plugin.queue.getCurrentCard());
  const rem = (card ? await attempt('card.getRem', () => card.getRem()) : undefined)
    || (card?.remId ? await attempt('card.remId', () => plugin.rem.findOne(card.remId)) : undefined)
    || (ctx?.remId ? await attempt('context.remId', () => plugin.rem.findOne(ctx.remId)) : undefined);
  if (!rem) {
    if (card || ctx?.cardId || ctx?.remId || errors.length) throw new Error(`无法读取当前卡片关联的 Rem。${errors.join('；')}`);
    return undefined;
  }
  const id = card?._id || ctx?.cardId || ctx?.remId || rem._id;
  const stringify = (rt?: RichTextInterface): Promise<string> => !rt || rt.length === 0 ? Promise.resolve('') : plugin.richText.toString(rt);
  const seen = new Set<string>([rem._id]);
  let budget = 150;
  async function children(parent: RemObject, depth: number): Promise<TextNode[]> {
    if (depth > 3 || budget <= 0) return [];
    const result: TextNode[] = [];
    let descendants: RemObject[];
    try { descendants = (await parent.getChildrenRem() || []).filter(Boolean); }
    catch { return []; }
    for (const child of descendants) {
      if (seen.has(child._id) || budget-- <= 0) continue;
      seen.add(child._id);
      try {
        result.push({ id: child._id, front: await stringify(child.text), back: await stringify(child.backText), children: await children(child, depth + 1) });
      } catch { /* A malformed child must not prevent reading the main card. */ }
    }
    return result;
  }
  let front = await stringify(rem.text), clozeAnswer = '';
  if (card && typeof card.type === 'object' && card.type !== null && 'clozeId' in card.type) {
    const clozeId = card.type.clozeId;
    const hidden: RichTextInterface = (rem.text || []).map(part => typeof part === 'object' && part !== null && 'cId' in part && part.cId === clozeId ? '[…]' : part);
    clozeAnswer = `完整填空上下文：${front}`;
    front = await stringify(hidden);
  }
  return assembleContent(id, front, await stringify(rem.backText), await children(rem, 1), card?.type === 'backward', clozeAnswer);
}
