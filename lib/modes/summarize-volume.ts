import { pool } from '@/lib/db';
import { listChapters } from '@/lib/repos/chapters';
import { getModels } from '@/lib/repos/settings';
import { geminiGenerate, type GenFn } from '@/lib/gemini';

// 分層摘要——長篇記憶（Plan 07B）：每卷濃縮成一段前情摘要，供後續卷的組裝器當「前情」層引用，
// 不必把整卷全文塞進 context（§7 六層組裝器的延伸——現在是七層）。

const SYSTEM =
  '你是全書記憶編輯，把這一卷濃縮成 400–600 字的前情摘要，涵蓋主線事件因果與人物狀態變化，繁體中文，不加標題。';

export async function summarizeVolume(x: { volumeId: string; gen?: GenFn }): Promise<string> {
  const v = (await pool.query(`select project_id from volumes where id=$1`, [x.volumeId])).rows[0];
  if (!v) throw new Error('volume_not_found');

  const chapters = (await listChapters(v.project_id)).filter((c) => c.volume_id === x.volumeId);
  const user =
    chapters
      .map((c) => `【${c.title}】\n大綱：${c.outline_md || '（無）'}\n正文開頭：${(c.body_md ?? '').slice(0, 200)}`)
      .join('\n---\n') || '（本卷尚無章節）';

  const models = await getModels();
  const gen = x.gen ?? geminiGenerate;
  const out = await gen({ system: SYSTEM, user, model: models.main, temperature: 0.3 });
  const summary = out.text.trim();

  await pool.query(`update volumes set summary_md=$2 where id=$1`, [x.volumeId, summary]);
  return summary;
}
