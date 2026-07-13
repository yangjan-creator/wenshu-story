import type { KeyboardEvent } from 'react';

// 中文輸入法防護：組字確認的 Enter ≠ 送出的 Enter
export function isCompositionEnter(e: KeyboardEvent): boolean {
  return (e.nativeEvent as any).isComposing || (e.nativeEvent as any).keyCode === 229;
}
