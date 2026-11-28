import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planSync } from '../src/sync-plan.ts';

const M = <V>(o: Record<string, V>) => new Map(Object.entries(o));

test('同期の段取り：新しいほうに合わせる', () => {
  const a = planSync({
    local: M({ 'day:1': { v: 5 }, 'day:2': { v: 1 }, 'day:3': { v: 2 } }),
    remote: M({ 'day:1': { v: 3, id: 'r1' }, 'day:2': { v: 4, id: 'r2' }, 'day:3': { v: 2, id: 'r3' } }),
    deleted: new Map(), knownRemote: new Set(['day:1', 'day:2', 'day:3']),
  });
  assert.deepEqual(a, [
    { do: 'upload', key: 'day:1', remoteId: 'r1' },
    { do: 'download', key: 'day:2', remoteId: 'r2' },
  ]);
});

test('同期の段取り：はじめての同期は全部送る・全部受け取る', () => {
  const a = planSync({
    local: M({ 'day:1': { v: 5 }, 'photo:p': { v: 1 } }),
    remote: M({ 'todo:x': { v: 9, id: 'rx' } }),
    deleted: new Map(), knownRemote: new Set(),
  });
  assert.deepEqual(a, [
    { do: 'upload', key: 'day:1' },
    { do: 'upload', key: 'photo:p' },
    { do: 'download', key: 'todo:x', remoteId: 'rx' },
  ]);
});

test('同期の段取り：この端末で消したものはドライブからも消す', () => {
  const a = planSync({
    local: new Map(),
    remote: M({ 'todo:x': { v: 9, id: 'rx' } }),
    deleted: M({ 'todo:x': 100 }), knownRemote: new Set(['todo:x']),
  });
  assert.deepEqual(a, [{ do: 'deleteRemote', key: 'todo:x', remoteId: 'rx' }]);
});

test('同期の段取り：ほかの端末で消されたものはこの端末からも消す', () => {
  const a = planSync({
    local: M({ 'todo:x': { v: 9 } }),
    remote: new Map(),
    deleted: new Map(), knownRemote: new Set(['todo:x']),
  });
  assert.deepEqual(a, [{ do: 'deleteLocal', key: 'todo:x' }]);
});

test('同期の段取り：消したあと同じ日にまた書いたら、書いたほうを残す', () => {
  const a = planSync({
    local: M({ 'day:1': { v: 20 } }),
    remote: M({ 'day:1': { v: 10, id: 'r1' } }),
    deleted: M({ 'day:1': 15 }), knownRemote: new Set(['day:1']),
  });
  assert.deepEqual(a, [{ do: 'upload', key: 'day:1', remoteId: 'r1' }]);
});
