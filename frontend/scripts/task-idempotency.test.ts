import assert from 'node:assert/strict';
import test from 'node:test';

import { clearTaskIdempotencyKey, taskIdempotencyKey, type IdempotencyStorage } from '../src/next/tasks/idempotency';

class MemoryStorage implements IdempotencyStorage {
  #values = new Map<string, string>();
  getItem(key: string) { return this.#values.get(key) ?? null; }
  setItem(key: string, value: string) { this.#values.set(key, value); }
  removeItem(key: string) { this.#values.delete(key); }
}

function uuid(sequence: number) {
  return `00000000-0000-4000-8000-${String(sequence).padStart(12, '0')}`;
}

test('an uncertain retry reuses the same UUID for the same logical request, including after a new helper call', () => {
  const storage = new MemoryStorage();
  let generated = 0;
  const createUuid = () => uuid(++generated);
  const request = { workspace: { kind: 'admin' }, payload: { action: 'create', title: 'A task' } };

  const first = taskIdempotencyKey('create:admin', request, storage, createUuid);
  const retry = taskIdempotencyKey('create:admin', { payload: request.payload, workspace: request.workspace }, storage, createUuid);

  assert.equal(first, uuid(1));
  assert.equal(retry, first);
  assert.equal(generated, 1, 'no new key is minted on retry');
});

test('a changed payload gets a distinct UUID and becomes the current pending intent', () => {
  const storage = new MemoryStorage();
  let generated = 0;
  const createUuid = () => uuid(++generated);

  const first = taskIdempotencyKey('edit:task-1', { title: 'Before' }, storage, createUuid);
  const changed = taskIdempotencyKey('edit:task-1', { title: 'After' }, storage, createUuid);

  assert.notEqual(changed, first);
  assert.equal(taskIdempotencyKey('edit:task-1', { title: 'After' }, storage, createUuid), changed);
});

test('successful completion clears only its matching intent and a later identical action gets a new UUID', () => {
  const storage = new MemoryStorage();
  let generated = 0;
  const createUuid = () => uuid(++generated);
  const request = { action: 'submit', assignmentId: 'assignment-1' };
  const first = taskIdempotencyKey('submit:assignment-1', request, storage, createUuid);

  assert.equal(clearTaskIdempotencyKey('submit:assignment-1', { action: 'other' }, storage), false);
  assert.equal(clearTaskIdempotencyKey('submit:assignment-1', request, storage), true);
  assert.equal(taskIdempotencyKey('submit:assignment-1', request, storage, createUuid), uuid(2));
  assert.notEqual(first, uuid(2));
});

test('different task actions never share a key even when the payload is identical', () => {
  const storage = new MemoryStorage();
  let generated = 0;
  const createUuid = () => uuid(++generated);
  const payload = { action: 'review', decision: 'approved' };

  const one = taskIdempotencyKey('review:assignment-1', payload, storage, createUuid);
  const two = taskIdempotencyKey('review:assignment-2', payload, storage, createUuid);
  assert.notEqual(one, two);
});

test('invalid intent and UUID generator output are rejected', () => {
  assert.throws(() => taskIdempotencyKey('', {}, new MemoryStorage(), () => uuid(1)), /Invalid task action idempotency intent/);
  assert.throws(() => taskIdempotencyKey('create', {}, new MemoryStorage(), () => 'not-a-uuid'), /invalid UUID/);
});

test('blocked session storage still preserves same-tab retries and clears completed keys in memory', () => {
  const blockedStorage: IdempotencyStorage = {
    getItem() { throw new Error('storage blocked'); },
    setItem() { throw new Error('storage blocked'); },
    removeItem() { throw new Error('storage blocked'); },
  };
  let generated = 0;
  const createUuid = () => uuid(++generated);
  const request = { action: 'start', assignmentId: 'assignment-2' };
  const first = taskIdempotencyKey('start:assignment-2', request, blockedStorage, createUuid);

  assert.equal(taskIdempotencyKey('start:assignment-2', request, blockedStorage, createUuid), first);
  assert.equal(clearTaskIdempotencyKey('start:assignment-2', request, blockedStorage), false);
  assert.equal(taskIdempotencyKey('start:assignment-2', request, blockedStorage, createUuid), uuid(2));
});
