import Link from 'next/link';

// 2026-07-13 老爹拍「記得要有設定頁、說明頁」：白話操作指南，靜態頁零依賴。
export default function Help() {
  return (
    <main className="max-w-3xl mx-auto px-6 py-10">
      <div className="flex items-end justify-between mb-8">
        <div>
          <h1 className="h-display text-4xl">使用說明</h1>
          <p className="hint mt-1">從開書到成章的完整流程，照著走就好</p>
        </div>
        <Link href="/projects" className="hint">← 回書庫</Link>
      </div>

      <div className="grid gap-5">
        <section className="panel p-5 grid gap-2">
          <h2 className="text-lg font-black" style={{ fontFamily: 'var(--font-serif)' }}>① 寫作的基本循環</h2>
          <ol className="grid gap-1.5 text-sm list-decimal pl-5">
            <li>書庫 → 點一本書 → 「章節」頁：排章、寫每章大綱、加拍（一拍＝一場戲）。</li>
            <li>點章 → 右上「✒ 開寫作頁 →」進寫作頁。</li>
            <li>先按「✓ 確認大綱」——大綱沒確認，生成按鈕全鎖（左欄會有琥珀提示條說明原因）。</li>
            <li>逐拍按「生成此拍」：AI 即時寫、一次一拍；寫完變成一張「提案」。</li>
            <li>提案卡上看比對結果（見 ③），按「接受入文」才真正落地；不滿意按「拒絕」或圈選正文修訂。</li>
          </ol>
        </section>

        <section className="panel p-5 grid gap-2">
          <h2 className="text-lg font-black" style={{ fontFamily: 'var(--font-serif)' }}>② 設定庫（人物／物件／勢力卡）</h2>
          <ul className="grid gap-1.5 text-sm list-disc pl-5">
            <li>每張卡＝一條條「原子事實」，可單獨編修、刪除、掛標籤（#貨幣、#招式…）。</li>
            <li>事實可掛「隱線」：指定揭曉章之前，AI 生成時只知道「有這回事」但絕不明寫。</li>
            <li>事實條若出現 ⚠「證據已漂移」＝正文改過、原佐證句不見了；按該卡「校準」讓 AI 全書重新核對。</li>
            <li>AI 一切產出不會直接改卡——劇情演進時會生成「更新事實」提案給你拍。</li>
          </ul>
        </section>

        <section className="panel p-5 grid gap-2">
          <h2 className="text-lg font-black" style={{ fontFamily: 'var(--font-serif)' }}>③ 提案與自動比對（AI 不直接動你的稿）</h2>
          <ul className="grid gap-1.5 text-sm list-disc pl-5">
            <li>AI 的每份產出都是提案；接受前系統自動用設定卡的事實逐條比對正文。</li>
            <li><b style={{ color: 'var(--verd-deep)' }}>✓ 比對通過</b>＝綠字，放心收。</li>
            <li><b style={{ color: 'var(--danger)' }}>紅色矛盾清單</b>＝正文違反既定事實（例：事實說人見人愛，正文寫不受寵）；硬要收需再確認一次，系統會記錄是你放行的。</li>
            <li>章節列表裡，章名前的琥珀「✍ N」徽章＝這章有 N 張提案等你審。</li>
          </ul>
        </section>

        <section className="panel p-5 grid gap-2">
          <h2 className="text-lg font-black" style={{ fontFamily: 'var(--font-serif)' }}>④ 版本與還原（永遠救得回來）</h2>
          <ul className="grid gap-1.5 text-sm list-disc pl-5">
            <li>寫作頁「🕘 版本瀏覽器」：每次變動（標題／大綱／拍／正文）都有整章快照。</li>
            <li>勾任兩版按「對比」看紅刪綠增；「還原」是另存新版，歷史永不被洗掉。</li>
          </ul>
        </section>

        <section className="panel p-5 grid gap-2">
          <h2 className="text-lg font-black" style={{ fontFamily: 'var(--font-serif)' }}>⑤ 跟 AI 說話（右下角對話框）</h2>
          <ul className="grid gap-1.5 text-sm list-disc pl-5">
            <li>用白話下指令：「這一章的內容有點薄弱，我要編成兩章，多生成兩個劇情點」。</li>
            <li>小模型先判斷你要做哪類事（寫拍／修訂／拆章／問問題），再走對應管線；產出照樣走提案。</li>
            <li>拆章要先選定一章再說；「在某章前插新章」目前請在章節頁用「＋插」手動加。</li>
          </ul>
        </section>

        <section className="panel p-5 grid gap-2">
          <h2 className="text-lg font-black" style={{ fontFamily: 'var(--font-serif)' }}>⑥ 結構常識</h2>
          <ul className="grid gap-1.5 text-sm list-disc pl-5">
            <li>章號＝顯示位置自動算，插章／拖排全書自動位移；伏筆、隱線都綁「章」本身，永不跑位。</li>
            <li>改了任何拍或大綱 → 該章自動退回「未確認」，要重新按「✓ 確認大綱」才能再生成（防止 AI 照舊表寫）。</li>
            <li>封存（章／卡／事實）都可在「封存區」找回，不是刪除。</li>
          </ul>
        </section>

        <section className="panel p-5 grid gap-2">
          <h2 className="text-lg font-black" style={{ fontFamily: 'var(--font-serif)' }}>⑦ 後台設定</h2>
          <p className="text-sm">
            <Link href="/settings" style={{ color: 'var(--verd)', fontWeight: 700 }}>⚙ 設定頁</Link>
            ：切換三個模型——真正生成正文的（主力）、判斷意圖的（小分類）、比對事實的（審查員）。
          </p>
        </section>
      </div>
    </main>
  );
}
