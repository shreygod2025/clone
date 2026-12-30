import test from 'node:test';
import assert from 'node:assert/strict';
import { setCachedData, hasCachedData, setupFetchCache, clearCache } from './apiCache.js';

test('POST to underscore endpoint invalidates hyphenated cache key (growth_partners -> growth-partners)', async () => {
  clearCache();
  setCachedData('/api/growth-partners', [{ id: 'gp-1', comments: [] }]);
  assert.equal(hasCachedData('/api/growth-partners'), true);

  let responseFulfilled;
  const fakeHttpClient = {
    interceptors: {
      request: { use() {} },
      response: {
        use(fn) {
          responseFulfilled = fn;
        },
      },
    },
  };
  setupFetchCache(fakeHttpClient);

  await responseFulfilled({
    status: 200,
    config: { method: 'post', url: 'https://api.oll.co/api/growth_partners/comment/gp-1' },
    data: { message: 'Comment added' },
  });

  assert.equal(hasCachedData('/api/growth-partners'), false);
});
