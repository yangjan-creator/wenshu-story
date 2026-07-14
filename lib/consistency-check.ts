import { pool } from '@/lib/db';
import { getModels } from '@/lib/repos/settings';
import { geminiGenerateJson, type GenJsonFn } from '@/lib/gemini';
import { matchCardsByName, selectFacts, unionCardRefs, listNotYetIntroduced } from '@/lib/constraints';
import { createProposal } from '@/lib/repos/proposals';
import type { Chapter } from '@/lib/repos/chapters';

// SPEC_原子事實治理 §5 一致性審查站：「檢驗和比對」——提案正文 vs 該章約束包 facts（未 gated）
// 逐條比對，evolution 自動另開 fact-update 提案（§6）。checker 失敗（含未設 API key）不擋提案，
// 存 {error} 視為未審（呼叫端仍可正常 accept）。§7 分級：inferred（軟約束）的 violation 降級為
// notice，不擋接受；只有 decree/anchored（硬約束）矛盾才是真正的 violation。

export type CheckVerdict = 'violation' | 'evolution' | 'ok' | 'notice';
export type CheckFinding = { factId: string; card: string; verdict: CheckVerdict; quote: string; reason: string };
export type Checks =
  | { findings: CheckFinding[]; checkedAt: string; model: string; factUpdateProposalIds: string[]; factsCount?: number }
  | { error: string; checkedAt: string };

const FINDING_SCHEMA = {
  type: 'object',
  properties: {
    findings: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          factId: { type: 'string' },
          verdict: { type: 'string', enum: ['violation', 'evolution', 'ok'] },
          quote: { type: 'string' },
          reason: { type: 'string' },
          newText: { type: 'string' },
        },
        required: ['factId', 'verdict', 'reason'],
      },
    },
  },
  required: ['findings'],
};

/** 提案是否含硬約束矛盾（decree/anchored 的 violation）——accept 端點用來擋放行。
 * findings 存進 db 時已把 inferred 的 violation 降級為 notice，這裡只需認字面 'violation'。 */
export function hasHardViolation(checks: any): boolean {
  return Array.isArray(checks?.findings) && checks.findings.some((f: any) => f.verdict === 'violation');
}

/** 跑審查＋落 proposals.checks＋evolution 自動開 fact-update 提案，回傳最終存入的 checks。 */
export async function runConsistencyCheck(x: {
  chapter: Chapter; proposalId: string; text: string; gen?: GenJsonFn;
}): Promise<Checks> {
  const checkedAt = new Date().toISOString();
  let result: Checks;
  try {
    // 2026-07-12 事故修：取卡＝明掛 refs ∪ 名字/別名比對（章標題/大綱/拍/提案正文本身）。
    // 原本只認 card_refs——人工/匯入的拍多半沒掛 → 0 事實可比 → 違規句空手放行進真書。
    const beatTexts = (x.chapter.beats ?? []).map((b: any) => b?.summary ?? '');
    const cardIds = [
      ...unionCardRefs(x.chapter.beats ?? []),
      ...(await matchCardsByName(x.chapter.project_id, [x.chapter.title, x.chapter.outline_md, ...beatTexts, x.text])),
    ];
    const facts = (await selectFacts(cardIds, x.chapter.sort_key)).filter((f) => !f.gated);
    const models = await getModels();

    // 未登場硬閘（2026-07-14）：programmatic string match，不靠模型——即使 factsCount=0 也要跑，
    // 不然「本章無設定卡事實可比對」的提案就繞過了這道閘。
    const gateFindings: CheckFinding[] = [];
    for (const n of await listNotYetIntroduced(x.chapter.project_id, x.chapter.sort_key)) {
      const hitName = [n.title, ...n.aliases].find((name) => name && x.text.includes(name));
      if (hitName) {
        gateFindings.push({
          factId: `not-yet:${n.cardId}`, card: n.title, verdict: 'violation',
          quote: hitName, reason: `尚未登場：「${n.title}」在本章的世界裡還不存在，正文卻提及`,
        });
      }
    }

    if (facts.length === 0) {
      // factsCount=0 明寫進紀錄：這是「無事實基礎的未比對」，不是「比對通過」——未登場硬閘仍照跑。
      result = { findings: gateFindings, checkedAt, model: models.checker, factUpdateProposalIds: [], factsCount: 0 } as Checks;
    } else {
      const gen = x.gen ?? geminiGenerateJson;
      // 2026-07-13 老爹拍：判準品質靠教學 prompt＋範例，不靠無腦升模型。三類各給示範，明教「體現≠矛盾」。
      const system = [
        '你是小說一致性審查員。逐條比對「既定事實」與「提案正文」，只回報有問題的條目。',
        '',
        '【判準】',
        'violation＝正文與事實「矛盾」：事實說 A，正文寫非 A。',
        'evolution＝正文顯示事實已「改變」：狀態/立場/關係/能力與舊事實不再相同（未婚→成婚、活→死、敵→友）。',
        'ok＝相符、體現、舉例、補充細節、或正文根本沒碰到這條事實。ok 一律不回報，寧缺勿濫。',
        '注意：正文「做出符合事實性格的行為」是體現，不是矛盾也不是演進。',
        '',
        '【示範】',
        '事實「趙五懼水，終生不近江河」＋正文「趙五縱身躍入江中」',
        '→ violation，quote=「趙五縱身躍入江中」，reason=事實懼水不近江河，正文卻入江。',
        '事實「李三與王家有殺父之仇」＋正文「城破之日，李三背起重傷的王家幼子突圍，自此仇怨兩清」',
        '→ evolution，quote=「自此仇怨兩清」，newText=李三與王家仇怨已解（城破之日救王家幼子）。',
        '事實「甲喜愛機關原理」＋正文「甲蹲在水車旁拆齒輪，琢磨到天黑」',
        '→ 這是「體現」，ok，不回報。',
        '事實「乙是將軍」＋正文全篇只寫丙丁對話、乙未出場',
        '→ 沒碰到，ok，不回報。',
        '',
        '【格式】violation/evolution 都必附 quote＝正文原句逐字抄（不可改寫）；evolution 另附 newText＝事實新版精簡陳述句。',
      ].join('\n');
      const user = [
        '【既定事實】', facts.map((f) => `- factId=${f.factId} [${f.card}] ${f.text}`).join('\n'),
        '【提案正文】', x.text,
      ].join('\n\n');
      const out = await gen({ system, user, model: models.checker, schema: FINDING_SCHEMA });
      const findings: CheckFinding[] = [...gateFindings];
      const factUpdateProposalIds: string[] = [];
      for (const f of out?.findings ?? []) {
        const fact = facts.find((ff) => ff.factId === f.factId);
        if (!fact) continue; // 幻覺 factId 不採信（不是本章約束包裡的事實）
        let verdict: CheckVerdict = f.verdict;
        if (verdict === 'violation' && fact.tier === 'inferred') verdict = 'notice'; // §7 軟約束降級
        // 2026-07-13 判準閘門：evolution 沒附正文引句＝不採信（首日 lite 把 20 條「相符＋補充」全判成
        // evolution、quote 全空 → 自動開 20 張垃圾改卡提案灌爆待辦匣。演進的證據鏈是 anchored quote，
        // 沒有引句的演進本來就立不住——直接丟棄，不進 findings 也不開提案。）
        if (verdict === 'evolution' && !(f.quote ?? '').trim()) continue;
        findings.push({ factId: fact.factId, card: fact.card, verdict, quote: f.quote ?? '', reason: f.reason ?? '' });
        if (verdict === 'evolution') {
          const fu = await createProposal({
            projectId: x.chapter.project_id, kind: 'fact-update', targetType: 'card', targetId: fact.cardId,
            payload: {
              cardId: fact.cardId, factId: fact.factId, newText: f.newText || f.quote || fact.text,
              evidence: { kind: 'anchored', chapterId: x.chapter.id, quote: f.quote ?? '' },
              origin: 'consistency-check',
            },
            author: 'gemini',
          });
          factUpdateProposalIds.push(fu.id);
        }
      }
      result = { findings, checkedAt, model: models.checker, factUpdateProposalIds, factsCount: facts.length };
    }
  } catch (e: any) {
    result = { error: String(e?.message ?? e).slice(0, 300), checkedAt }; // R16 不吞：記錄真錯誤，但不擋提案建立
  }
  await pool.query(`update proposals set checks=$2::jsonb where id=$1`, [x.proposalId, JSON.stringify(result)]);
  return result;
}
