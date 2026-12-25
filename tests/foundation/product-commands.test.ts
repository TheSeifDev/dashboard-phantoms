import test from 'node:test';
import assert from 'node:assert/strict';
import { productCommands, parseCommand } from '../../apps/web/lib/product-commands.ts';
import { cairoInputToInstant } from '../../packages/domain/src/cairo-input.ts';

test('commands are restricted to their workspace and section', () => {
  assert.equal(productCommands('member','performance').length, 0);
  assert.equal(productCommands('team','notes')[0].id, 'note');
  assert.equal(productCommands('admin','notes').length, 0);
});
test('command parser rejects extra authority fields and unsafe links', () => {
  const command = productCommands('admin','references')[0];
  const data = {title:'Docs',url:'https://example.org',description:'Guide',category:'docs'};
  assert.equal(parseCommand(command, data).url, 'https://example.org/');
  assert.equal(parseCommand(command, data).team_slug, null);
  assert.throws(() => parseCommand(command, {...data,member_id:'123'}));
  assert.throws(() => parseCommand(command, {...data,url:'javascript:alert(1)'}));
});
test('Cairo input uses seasonal offsets and rejects invalid wall times', () => {
  assert.equal(cairoInputToInstant('2026-01-15T12:00'), '2026-01-15T10:00:00.000Z');
  assert.equal(cairoInputToInstant('2026-07-15T12:00'), '2026-07-15T09:00:00.000Z');
  assert.throws(() => cairoInputToInstant('2026-02-30T12:00'));
});
