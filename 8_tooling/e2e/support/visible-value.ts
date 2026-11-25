import type { Locator, Page } from '@playwright/test';

type ValueId = 'connection-name' | 'connection-address' | 'connection-status' | 'rule-title';

export function visibleValue(scope: Locator | Page, id: ValueId, expected: string) {
  const words = expected.trim().split(/\s+/).map(word => word.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&'));
  const wholeValue = new RegExp('^\\s*' + words.join('\\s+') + '\\s*$');
  return scope.getByTestId(id).filter({ hasText: wholeValue, visible: true });
}
