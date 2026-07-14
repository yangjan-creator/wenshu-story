// 閱讀視圖（Plan：多一個完成部分瀏覽）：純顯示層自動重新分章節，約每 3,000 字切一「話」。
// 不動真實章節結構——只讀 body_md 重切，供 read-view 顯示用。純函式、決定論、無 Date/random。

export type ReadChapterInput = { id: string; title: string; body_md: string };
export type ReadSlicePart = { chapterId: string; chapterTitle: string; text: string };
export type ReadSlice = { no: number; chars: number; parts: ReadSlicePart[] };

export const DEFAULT_SLICE_TARGET = 3000;

type Para = { chapterId: string; chapterTitle: string; text: string };

function flattenParagraphs(chapters: ReadChapterInput[]): Para[] {
  const out: Para[] = [];
  for (const ch of chapters) {
    const body = (ch.body_md ?? '').trim();
    if (!body) continue;
    for (const raw of body.split(/\n\n+/)) {
      const text = raw.trim();
      if (text) out.push({ chapterId: ch.id, chapterTitle: ch.title, text });
    }
  }
  return out;
}

function buildSlice(no: number, group: Para[]): ReadSlice {
  const parts: ReadSlicePart[] = [];
  for (const p of group) {
    const last = parts[parts.length - 1];
    if (last && last.chapterId === p.chapterId) {
      last.text += '\n\n' + p.text;
    } else {
      parts.push({ chapterId: p.chapterId, chapterTitle: p.chapterTitle, text: p.text });
    }
  }
  const chars = group.map((p) => p.text).join('\n\n').length;
  return { no, chars, parts };
}

/** 段落切話：貪婪累加＋在可接受窗（0.6x–1.4x target）內取離 target 最近的段落邊界；
 * 超窗大段落（>1.4x target）獨立成一話。話可跨章，每段記來源章供 UI 顯示「來源：〈章名〉」。 */
export function sliceForReading(chapters: ReadChapterInput[], target = DEFAULT_SLICE_TARGET): ReadSlice[] {
  const min = target * 0.6;
  const max = target * 1.4;
  const paras = flattenParagraphs(chapters);
  if (paras.length === 0) return [];

  const groups: Para[][] = [];
  let cur: Para[] = [];
  let curLen = 0;

  const flush = () => {
    if (cur.length === 0) return;
    groups.push(cur);
    cur = [];
    curLen = 0;
  };

  for (let i = 0; i < paras.length; i++) {
    const p = paras[i];
    const pLen = p.text.length;

    if (pLen > max) {
      flush();
      groups.push([p]);
      continue;
    }
    if (curLen > 0 && curLen + pLen > max) flush();

    cur.push(p);
    curLen += pLen;

    if (curLen >= min) {
      const next = paras[i + 1];
      if (!next) continue; // 收尾交給迴圈後 flush
      const nextLen = next.text.length;
      const withNext = curLen + nextLen;
      const curDiff = Math.abs(curLen - target);
      const withNextDiff = Math.abs(withNext - target);
      if (nextLen > max || withNext > max || curDiff <= withNextDiff) flush();
    }
  }
  flush();

  return groups.map((g, idx) => buildSlice(idx + 1, g));
}
