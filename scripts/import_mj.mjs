// MJ 匯入器（I-1 提前版）：mj-story MASTER.md → 正式站（90章/900拍/三卷/核心卡+隱線閘）→ reindex。
// 用法：node scripts/import_mj.mjs https://story-production-8ed1.up.railway.app
import fs from 'node:fs';

const BASE = process.argv[2] || 'http://localhost:3100';
const MASTER = '/home/sky/projects/mj-story/03-full-story/MJ_FULL_STORY_90x900_MASTER.md';

async function api(path, method = 'GET', body) {
  const r = await fetch(BASE + path, {
    method, headers: { 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const j = r.status === 204 ? null : await r.json().catch(() => null);
  if (!r.ok) throw new Error(`${method} ${path} → ${r.status}: ${JSON.stringify(j).slice(0, 200)}`);
  return j?.data;
}

// ── 解析 MASTER：大關標題/prose/小關 ──
function parseMaster() {
  const src = fs.readFileSync(MASTER, 'utf8');
  const lines = src.split('\n');
  const chapters = [];
  let cur = null;
  let inProse = false;
  for (const line of lines) {
    const t = line.match(/^### 大關 (\d+) ｜(.+?)(?:　場景：.*)?$/);
    if (t) {
      cur = { no: +t[1], title: t[2].trim(), prose: [], beats: [] };
      chapters.push(cur);
      inProse = false;
      continue;
    }
    if (!cur) continue;
    if (/^\*\*兵階\*\*/.test(line)) { inProse = true; continue; }
    const b = line.match(/^- (\d+)-(\d+) (.+)$/);
    if (b && +b[1] === cur.no) {
      inProse = false;
      const [summary, anno] = b[3].split('　・');
      cur.beats.push({ no: +b[2], summary: summary.trim(), scene: (anno ?? '').trim() });
      continue;
    }
    if (inProse && line.trim() && !line.startsWith('#') && !line.startsWith('---')) cur.prose.push(line.trim());
    if (line.startsWith('## ') || line.startsWith('# ')) inProse = false;
  }
  return chapters;
}

// ── 核心卡（正典忠實濃縮；隱線閘之後掛章 ID）──
const CARDS = [
  // 人物
  { type: 'character', title: '澈', aliases: ['皇九子'], facts: [
    '厭倦法家、自願離宮尋鏡的正派皇九子——非棄子非被貶',
    '師從墨家，精通機關算數，親近百姓，兼愛非攻',
    '真實身分＝太一良知靈台的人族鏡器靈轉世，自己全然不知|R84',
    '找鏡是表面動機：鬼谷子占出唯有找到鏡才解天之痕',
    '終局以「人」的身分合身成完整靈台，淨化靈樞' ]},
  { type: 'character', title: '赤瑤', aliases: ['鳳凰之後', '妖族公主'], facts: [
    '失憶少女，在難民營以身護孤兒，與澈在難民營並肩後入隊',
    '以鳳焰療癒與遠程壓制，後排定位，不站前排肉搏',
    '鳳凰之後——妖族正統繼承者；誰掌握公主誰握長老會主權|R53',
    '被明霄獨自藏於人間，連四神獸都以為她已死|R53',
    '大關52替澈擋玉帝必殺一擊，神軀碎裂殞命；大關62建木涅槃復活' ]},
  { type: 'character', title: '明霄', aliases: ['骨面妖將', '面具妖將'], facts: [
    '妖族大將軍，戴窮奇骨面的先鋒，殺招屢屢詭異偏開澈',
    '窮奇之子——四凶弒君者之子卻藏良知，惡父之子藏善念|R55',
    '獨自救下重傷失憶的赤瑤藏於人間，視如親妹，孤獨守秘|R55',
    '妖族鏡器靈轉世，與澈同源|R84',
    '大關55卸面具與澈結盟；終局把生存權交給澈的人性後消散' ]},
  { type: 'character', title: '陵光', aliases: ['執劍人'], facts: [
    '仙族執劍人，奉命維護天道，因天機大亂無法推演真相',
    '查出玉帝放逐西王母真相，大關53血雨中折劍叛道',
    '仙族鏡器靈轉世（不自知）|R84',
    '大關79靈台之光覺醒點醒眾仙，率六御倒戈築血肉長城' ]},
  { type: 'character', title: '玉帝', aliases: ['玉皇大帝', '天帝'], facts: [
    '仙族實權共主，權力慾被靈樞放大蠱惑的當權者——被利用而不自知',
    '假扮公道強壓停戰，實為奪三鏡：人鏡(52)→妖鏡(63建木戰趁亂)→仙鏡(73)',
    '正面戰力與復活的鳳凰共主僅伯仲——鳳凰也打不贏他',
    '最後宣布連六御眾仙都要獻祭，信仰崩塌眾仙倒戈',
    '傀儡本質：靈樞的皮囊，大關89絕望中灰飛煙滅' ]},
  { type: 'character', title: '渾帝', aliases: ['老皇帝'], facts: [
    '人族皇帝，只想安穩求生，被法家逐步架空',
    '澈離宮時贈墨家羅盤，父子最後好好道別',
    '商黎騙太子弒父，渾帝明知死局反手替太子擋死士一擊而亡——愛能遮掩過錯',
    '遺言「愛、包容、多元」成為人族反攻的信念火種' ]},
  { type: 'character', title: '太子瑱', aliases: ['瑱'], facts: [
    '渾帝長子，師從法家，被商黎騙去弒父後徹底覺醒',
    '戴「恭順」面具隱忍兩年，祭旗大典撕面具掀墨甲矩陣',
    '當朝碾殺商黎，奪回國家機器；後拉總閘讓王都翻轉成青銅要塞' ]},
  { type: 'character', title: '鬼谷子', aliases: [], facts: [
    '陰陽家，占出「天下將大亂」與「唯有找到鏡才解天之痕」',
    '天機大亂後棄占卜改物理算力，降維破解西王母神紋成方舟核心',
    '大關12被澈自法家鷹犬手中救下入隊' ]},
  { type: 'character', title: '商黎', aliases: [], facts: [
    '法家領袖，玉帝在人間的代理人（澈初不知）',
    '把災民折算成損耗的冷血算式，架空渾帝推行去人性嚴律',
    '騙太子弒父奪權；祭旗大典被太子以重型機關當朝碾殺（大關33）' ]},
  { type: 'character', title: '清璉', aliases: [], facts: [
    '澈之妹，萬民愛戴的公主，人族求援時被質押給仙軍浮空艦隊',
    '大關67被澈突入艦隊救回，帶回仙族內部關鍵情報入隊' ]},
  { type: 'character', title: '西王母', aliases: [], facts: [
    '仙族善方領袖，真正戰力第一——玉帝打不贏她只能設計封印崑崙',
    '仙之鏡持有者；殘念指引「太一的根系——建木」',
    '大關73為護聯軍化仙元為絕對護盾，獨扛玉帝殺招殞落' ]},
  { type: 'character', title: '鳳凰共主', aliases: ['鳳凰'], facts: [
    '妖族共主，凌駕長老會；施展大技能壓制妖族兇心時被四凶趁虛圍殺殞落',
    '鳳凰＝太一生命源泉所化「活體律法」，建木尚存意識不滅可涅槃',
    '大關62與赤瑤同時涅槃甦醒；63浴火降臨封印四凶，但正面對玉帝仍伯仲難勝' ]},
  { type: 'character', title: '白虎', aliases: [], facts: [
    '四神獸之首，被四凶「人類害死鳳凰與公主」謊言蒙蔽而率軍攻人族',
    '大關49死守大荒門戶被澈攔下；53鳳鳴破謊後醒悟' ]},
  { type: 'character', title: '朱雀', aliases: [], facts: [
    '四神獸，妖之鏡的暗中掌管者',
    '大關63建木戰役瀕死時被玉帝奪走妖之鏡、被赤瑤救回',
    '大關75被鍊鏡出關的玉帝降維清算，力竭消散——妖族最後善方殞落' ]},
  { type: 'character', title: '厲滄', aliases: [], facts: [
    '（PD 暫擬名待老爹定）山口叛軍頭目，凶名之下實有護民之心',
    '大關5被澈隻身入寨以兼愛之理折服，率眾歸附成義軍根基' ]},
  { type: 'character', title: '酷正', aliases: [], facts: [
    '（PD 暫擬名待老爹定）法家大將，奉商黎命把澈逼入禁區深淵（大關16）' ]},
  // 物件
  { type: 'object', title: '衍金', aliases: ['青銅衍金礦'], facts: [
    '禁區深淵的青光礦石：溶入青銅可吸收妖火仙術能量衝擊',
    '靠吸收的能量自動修復、越戰越硬——人族科技翻盤起點（反轉樞紐①）',
    '終局顯出本相：太一碎裂的身體，隨歸一回收殆盡' ]},
  { type: 'object', title: '人類鏡', aliases: ['人之鏡'], facts: [
    '太一良知靈台化成的三鏡之一，藏上古廢墟，大關42現世',
    '鏡光能拂拭惡念、消退被靈樞煽動的兇性',
    '器靈即澈本人——貫穿全程無人知曉|R84',
    '大關52停戰大典被玉帝強奪' ]},
  { type: 'object', title: '妖之鏡', aliases: [], facts: [
    '三鏡之一，由四神獸之首朱雀暗中掌管；器靈轉世＝明霄|R84',
    '大關63建木戰役中玉帝趁封印四凶混亂自瀕死朱雀身上奪走' ]},
  { type: 'object', title: '仙之鏡', aliases: [], facts: [
    '三鏡之一，西王母持有；器靈轉世＝陵光|R84',
    '大關73西王母殞落後落入玉帝之手——三鏡至此盡歸' ]},
  { type: 'object', title: '方舟核心', aliases: ['方舟反應核心'], facts: [
    '鬼谷子把西王母古神紋「降維破解」成的純物理微型核心',
    '核聚變級動能，驅動青銅墨甲；過載可砸穿天道封印' ]},
  { type: 'object', title: '青銅墨甲', aliases: ['墨甲'], facts: [
    '衍金＋方舟核心的鋼鐵巨鎧：無靈力，純齒輪、衍金裝甲、核聚變動能',
    '吸神魔之力自癒、幾十噸液壓怪力；兵階 T1凡兵→T2衍金兵→T3墨甲→T4完全體' ]},
  { type: 'object', title: '建木', aliases: ['建木梧桐'], facts: [
    '太一的根系；鳳凰涅槃重生之所——建木尚存鳳凰意識不滅',
    '大關56西王母殘念揭示、61破壁、62鳳凰母女涅槃甦醒' ]},
  // 勢力
  { type: 'faction', title: '人族', aliases: ['墨家'], facts: [
    '三族唯一無神力的凡人，最弱卻最堅韌；墨家青銅機關文明',
    '被妖族屠殺、法家極權、仙族殖民三方絞殺到只剩三分之二國土（谷底）',
    '靠衍金與方舟核心翻盤，王都翻轉成青銅要塞對天宣戰' ]},
  { type: 'faction', title: '妖族', aliases: [], facts: [
    '山海經凶獸血脈；善方（鳳凰/四神獸）與惡方（四凶）並存，長老會八席',
    '入侵人族＝兇心被靈樞煽動失控（底層）＋四凶嫁禍謊言（政治）雙驅動' ]},
  { type: 'faction', title: '仙族', aliases: ['天庭'], facts: [
    '道教神系；三清無實權、六御議政、玉帝實權共主',
    '以「拯救者」之名殖民人間，圈地掠奪、視凡人如螻蟻',
    '核心衝突＝玉帝（主戰蔑人）vs 西王母（反戰護人）' ]},
  { type: 'faction', title: '四凶', aliases: [], facts: [
    '饕餮/混沌/檮杌/窮奇——趁鳳凰施展壓制大技時圍殺共主奪權',
    '對外嫁禍「人類害死鳳凰與公主」游說四神獸攻人族',
    '大關63被鳳凰率三族善方聯軍封印' ]},
  { type: 'faction', title: '法家', aliases: [], facts: [
    '想消滅人性的律法主義：把人變成數字的冷酷體制',
    '真野心＝廢王制自己成王；騙太子弒父',
    '「為公益可犧牲個體」的算式被渾帝捨身之愛砸碎' ]},
  // 術語
  { type: 'term', title: '靈樞', aliases: [], facts: [
    '太一殘心被眾生惡念污染長出的滅世人格——全劇真正幕後黑手',
    '手法：把惡意侵入三族人心、挑動戰爭、以相殺怨恨為養分',
    '大關89玉帝殞滅後現最終形態，被澈（靈台）以人性正面擊潰' ]},
  { type: 'term', title: '靈台', aliases: [], facts: [
    '太一的良知，化為三面鏡，器靈轉世為澈/明霄/陵光三人|R84',
    '三人合身只能保留一個意識——明霄陵光把生存權交給澈的人性',
    '以澈人性為核心覺醒的完整靈台＝淨化靈樞的唯一解' ]},
  { type: 'term', title: '歸一', aliases: [], facts: [
    '表層＝靈樞的滅世意志（融萬界回混沌）',
    '真義＝萬物歸於人、三界歸於一：太一不歸於神、合併歸於「人」',
    '神性獸性回收、界壁崩解、太一之心回歸每個凡人體內' ]},
  { type: 'term', title: '天機大亂', aliases: [], facts: [
    '崑崙被放逐引發因果鏈崩斷：神魔全部失去占卜預知，戰略盲打',
    '是玉帝欺天大謊與四凶嫁禍能成立的前提' ]},
  // 鐵律（敘事鐵律→rule 卡，生成時全量進 system）
  { type: 'rule', title: '單一澈視角', facts: [
    '讀者＝澈：只寫澈親眼所見、親耳所聞、親身所感；他人內心不可直寫',
    '澈不在場的事件不得直接敘述；澈當下不知的陰謀用「（澈此時不知…）」旁註體' ]},
  { type: 'rule', title: '鏡＝自己壓到終局', facts: [
    '「鏡的器靈就是澈自己」到大關84異次元才第一次得知——非漸悟，全程不揭',
    '84 前只可寫「莫名共鳴/相親」，禁任何明示' ]},
  { type: 'rule', title: '澈非棄子', facts: [
    '澈＝厭倦法家、自願請纓離宮的正派皇子；禁寫成被貶怨懟的棄子' ]},
  { type: 'rule', title: '敵族三段遞進', facts: [
    '前段(1-33)敵＝人族；中段(34-63)敵＝妖族；後段(64-90)敵＝仙族/靈樞',
    '兵階同步：T1凡兵→T2衍金兵→T3墨甲→T4完全體' ]},
  { type: 'rule', title: '禁用詞', facts: [
    '禁現代詞彙：邏輯、系統、數據、資訊、能量值、百分比等——一律改上古語感表述' ]},
];

const STYLE_SAMPLE = `天崩了一角，血色的異相掛在皇都上空整整三日，城外的饑民像潮水一樣往城門湧。澈站在凌霄殿的偏廊上，聽著法家的商黎用冰冷的數字把災民折算成「可拋棄的損耗」，他第一次覺得那件皇袍重得讓他喘不過氣。
---
簽約進行到一半，玉帝終於撕下偽善的面具，啟動了吸飽妖仙大戰毀滅能量的靈樞，動用絕對的降維力量碾壓全場。面對足以抹殺一切的滅世一擊，澈發出歇斯底里的怒吼、驅動殘破的墨甲迎著神罰瘋狂衝鋒。泣血的鳳鳴響徹雲霄，赤瑤替澈接下了玉帝的必殺一擊，神軀在半空轟然碎裂、淒美殞命。`;

async function main() {
  const chapters = parseMaster();
  const beatSum = chapters.reduce((s, c) => s + c.beats.length, 0);
  console.log(`解析：${chapters.length} 大關 / ${beatSum} 小關`);
  if (chapters.length !== 90 || beatSum !== 900) throw new Error(`數量不對！應 90/900，實得 ${chapters.length}/${beatSum}`); // R16 對帳

  // 1) 建專案
  const project = await api('/api/projects', 'POST', {
    name: '墨甲要塞',
    lengthPlan: {
      targetWords: 1_000_000, wordsPerChapter: [2500, 3000], beatsPerChapter: [2, 3],
      volumes: [
        { title: '前段·敵＝人族', share: 0.37 },
        { title: '中段·敵＝妖族', share: 0.33 },
        { title: '後段·敵＝仙族靈樞', share: 0.3 },
      ],
    },
  });
  console.log('專案：', project.id);

  // 2) 三卷
  const volIds = [];
  for (const t of ['前段·敵＝人族（1–33）', '中段·敵＝妖族（34–63）', '後段·敵＝仙族靈樞（64–90）'])
    volIds.push((await api(`/api/projects/${project.id}/volumes`, 'POST', { title: t })).id);

  // 3) 90 章＋900 拍
  const chIdByNo = {};
  for (const c of chapters) {
    const vol = c.no <= 33 ? volIds[0] : c.no <= 63 ? volIds[1] : volIds[2];
    const ch = await api(`/api/projects/${project.id}/chapters`, 'POST', { title: c.title, volumeId: vol });
    chIdByNo[c.no] = ch.id;
    await api(`/api/chapters/${ch.id}`, 'PATCH', {
      baseVersion: 1,
      outlineMd: c.prose.join('\n'),
      beats: c.beats.map((b) => ({ no: b.no, summary: b.summary, ...(b.scene ? { scene: b.scene } : {}) })),
    });
    if (c.no % 15 === 0) console.log(`章進度 ${c.no}/90`);
  }

  // 4) 卡＋事實條（|R<N> 尾標＝隱線閘掛大關 N 的章）
  let cardN = 0, factN = 0;
  for (const card of CARDS) {
    const created = await api(`/api/projects/${project.id}/cards`, 'POST', {
      type: card.type, title: card.title, aliases: card.aliases ?? [],
    });
    for (const raw of card.facts) {
      const m = raw.match(/^(.*)\|R(\d+)$/);
      const text = m ? m[1] : raw;
      const reveal = m ? chIdByNo[+m[2]] : undefined;
      await api(`/api/cards/${created.id}/facts`, 'POST', {
        text, ...(reveal ? { revealAtChapterId: reveal } : {}),
      });
      factN++;
    }
    await api(`/api/cards/${created.id}`, 'PATCH', { status: 'canon' });
    cardN++;
  }
  // 風格卡（範文放 notes——組裝器讀 notes 當範文）
  const style = await api(`/api/projects/${project.id}/cards`, 'POST', { type: 'style', title: '文風·青銅水墨', notesMd: STYLE_SAMPLE });
  await api(`/api/cards/${style.id}/facts`, 'POST', { text: '架空上古語感；句短而有骨；戰場寫實不浮誇；情感內斂到最後一刻才炸' });
  await api(`/api/cards/${style.id}`, 'PATCH', { status: 'canon' });
  console.log(`卡：${cardN + 1} 張 / 事實條：${factN + 1} 條`);

  // 5) 索引
  console.log('reindex（embedding，約 1–2 分）…');
  const idx = await api(`/api/projects/${project.id}/reindex`, 'POST');
  console.log('索引：', JSON.stringify(idx));
  console.log('✅ 完成：', `${BASE}/projects/${project.id}/structure`);
}

main().catch((e) => { console.error('FAILED:', e.message); process.exit(1); });
