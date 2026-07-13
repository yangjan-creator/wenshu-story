import { pool } from '@/lib/db';
import { getCardWithFacts } from '@/lib/repos/cards';
import { getModels } from '@/lib/repos/settings';
import { geminiGenerateJson, type GenJsonFn } from '@/lib/gemini';
import { createProposal } from '@/lib/repos/proposals';

// SPEC_原子事實治理 §9 卡片校準：RAG 撈提及該卡的章節內容 → 模型逐條核對本卡事實 →
// 回報 {factId,verdict,evidence?}，violation/stale 自動開 fact-update 提案（§6）。
// 隨需 audit，人工觸發、一次一卡，不做背景全掃（省錢）。

export type CalibrateVerdict = 'ok' | 'violation' | 'stale' | 'unanchored';
export type CalibrateFinding = {
  factId: string; verdict: CalibrateVerdict; quote?: string; chapterId?: string; reason?: string;
};
export type CalibrateReport =
  | { report: CalibrateFinding[]; checkedAt: string; model: string; factUpdateProposalIds: string[] }
  | { error: string; checkedAt: string };

const REPORT_SCHEMA = {
  type: 'object',
  properties: {
    report: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          factId: { type: 'string' },
          verdict: { type: 'string', enum: ['ok', 'violation', 'stale', 'unanchored'] },
          quote: { type: 'string' },
          chapterId: { type: 'string' },
          newText: { type: 'string' },
          reason: { type: 'string' },
        },
        required: ['factId', 'verdict'],
      },
    },
  },
  required: ['report'],
};

/** 直接查章節正文（非 chunks 索引——避免依賴人工觸發的 reindex 是否跑過，永遠讀最新正文）。
 * 用卡名/別名字面比對，簡單可靠；命中的整章正文交給模型自行找引句。 */
async function gatherCardChapters(projectId: string, names: string[]): Promise<{ chapterId: string; text: string }[]> {
  if (!names.length) return [];
  const rows = (
    await pool.query(
      `select id, body_md from chapters where project_id=$1 and status<>'archived' and body_md is not null and body_md<>''`,
      [projectId],
    )
  ).rows;
  return rows.filter((r) => names.some((n) => r.body_md.includes(n))).map((r) => ({ chapterId: r.id, text: r.body_md }));
}

export async function runCalibrate(x: { cardId: string; gen?: GenJsonFn }): Promise<CalibrateReport> {
  const checkedAt = new Date().toISOString();
  try {
    const card = await getCardWithFacts(x.cardId);
    if (!card) throw new Error('card_not_found');
    const models = await getModels();
    const names = [card.title, ...(card.aliases ?? [])].filter(Boolean);
    const chunks = await gatherCardChapters(card.project_id, names);

    if (card.facts.length === 0 || chunks.length === 0) {
      return { report: [], checkedAt, model: models.checker, factUpdateProposalIds: [] };
    }

    const gen = x.gen ?? geminiGenerateJson;
    const system = [
      '你是小說事實校準員。逐條核對「既定事實」是否仍與「相關正文」相符：',
      'ok＝相符；violation＝正文與事實直接矛盾；stale＝事實過時、正文已有更精確或更新的版本；',
      'unanchored＝正文裡找不到能佐證這條事實的內容（不算矛盾，只是沒寫到）。',
      'verdict 為 violation 或 stale 時，附 newText＝事實應更新為的新版精簡陳述句、quote＝正文原句佐證、chapterId＝該句所在章 id。',
    ].join('\n');
    const user = [
      '【既定事實】', card.facts.map((f) => `- factId=${f.id} ${f.text}`).join('\n'),
      '【相關正文】',
      chunks.map((c) => `[chapterId=${c.chapterId}]\n${c.text}`).join('\n\n'),
    ].join('\n\n');
    const out = await gen({ system, user, model: models.checker, schema: REPORT_SCHEMA });

    const report: CalibrateFinding[] = [];
    const factUpdateProposalIds: string[] = [];
    for (const f of out?.report ?? []) {
      const fact = card.facts.find((ff) => ff.id === f.factId);
      if (!fact) continue; // 幻覺 factId 不採信
      const verdict: CalibrateVerdict = f.verdict;
      report.push({ factId: fact.id, verdict, quote: f.quote, chapterId: f.chapterId, reason: f.reason });
      if (verdict === 'violation' || verdict === 'stale') {
        const chapterId = chunks.some((c) => c.chapterId === f.chapterId) ? f.chapterId : chunks[0].chapterId;
        const fu = await createProposal({
          projectId: card.project_id, kind: 'fact-update', targetType: 'card', targetId: card.id,
          payload: {
            cardId: card.id, factId: fact.id, newText: f.newText || f.quote || fact.text,
            evidence: { kind: 'anchored', chapterId, quote: f.quote ?? '' },
            origin: 'calibrate',
          },
          author: 'gemini',
        });
        factUpdateProposalIds.push(fu.id);
      }
    }
    return { report, checkedAt, model: models.checker, factUpdateProposalIds };
  } catch (e: any) {
    return { error: String(e?.message ?? e).slice(0, 300), checkedAt }; // R16 不吞：記錄真錯誤
  }
}
