import { describe, it, expect } from 'vitest';
import { diffLines } from '@/lib/diff';

// Plan 09 B：版本對比 diff——same/add/del + 空側邊界。

describe('diffLines', () => {
  it('完全相同 → 全部 same', () => {
    const out = diffLines('第一行\n第二行', '第一行\n第二行');
    expect(out).toEqual([{ type: 'same', text: '第一行' }, { type: 'same', text: '第二行' }]);
  });

  it('中段改一行 → 前後 same，中間 del 舊行＋add 新行', () => {
    const out = diffLines('甲\n乙\n丙', '甲\n乙改\n丙');
    expect(out).toEqual([
      { type: 'same', text: '甲' },
      { type: 'del', text: '乙' },
      { type: 'add', text: '乙改' },
      { type: 'same', text: '丙' },
    ]);
  });

  it('新增一行（結尾）→ 其餘 same＋一筆 add', () => {
    const out = diffLines('甲\n乙', '甲\n乙\n丙');
    expect(out).toEqual([
      { type: 'same', text: '甲' }, { type: 'same', text: '乙' }, { type: 'add', text: '丙' },
    ]);
  });

  it('刪掉一行（開頭）→ 一筆 del＋其餘 same', () => {
    const out = diffLines('甲\n乙\n丙', '乙\n丙');
    expect(out).toEqual([
      { type: 'del', text: '甲' }, { type: 'same', text: '乙' }, { type: 'same', text: '丙' },
    ]);
  });

  it('左空右有內容 → 全部 add', () => {
    const out = diffLines('', '新內容第一行\n新內容第二行');
    expect(out).toEqual([
      { type: 'add', text: '新內容第一行' }, { type: 'add', text: '新內容第二行' },
    ]);
  });

  it('左有內容右空 → 全部 del', () => {
    const out = diffLines('舊內容第一行\n舊內容第二行', '');
    expect(out).toEqual([
      { type: 'del', text: '舊內容第一行' }, { type: 'del', text: '舊內容第二行' },
    ]);
  });

  it('兩邊都空 → 空陣列', () => {
    expect(diffLines('', '')).toEqual([]);
  });
});
