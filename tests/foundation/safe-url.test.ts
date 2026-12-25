import { test } from 'node:test';
import assert from 'node:assert/strict';
import { safeHttpUrl } from '../../packages/domain/src/safe-url.ts';

test('submission links require an absolute HTTP URL without credentials', () => {
  assert.equal(safeHttpUrl('https://example.org/work'), 'https://example.org/work');
  for (const value of ['javascript:alert(1)', 'data:text/html,test', '//example.org', 'https:example.org', 'https://',
    'https://user:password@example.org', 'https://example.org/ bad', 'https://example.org/\n']) {
    assert.equal(safeHttpUrl(value), null);
  }
});
