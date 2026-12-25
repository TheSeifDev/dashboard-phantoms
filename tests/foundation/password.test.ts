import test from 'node:test';
import assert from 'node:assert/strict';
import { validNewPassword } from '../../packages/domain/src/password.ts';

test('password changes require matching bounded passwords with letters and numbers', () => {
  assert.equal(validNewPassword('ExamplePassword42','ExamplePassword42'),true);
  assert.equal(validNewPassword('ExamplePassword42','different'),false);
  assert.equal(validNewPassword('onlyletterslong','onlyletterslong'),false);
  assert.equal(validNewPassword('A1' + 'é'.repeat(40),'A1' + 'é'.repeat(40)),false);
  assert.equal(validNewPassword(null,null),false);
});
