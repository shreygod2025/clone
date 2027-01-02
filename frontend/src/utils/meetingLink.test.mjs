import test from 'node:test';
import assert from 'node:assert/strict';

import { JITSI_BASE_URL, buildJitsiRoomLink, normalizeMeetingLink } from './meetingLink.js';

test('buildJitsiRoomLink uses active non-502 host and appends config hash', () => {
  const url = buildJitsiRoomLink('OLLDemo12345', {
    'config.prejoinPageEnabled': true,
    'userInfo.displayName': 'OLL Admin',
  });
  assert.equal(
    url,
    `${JITSI_BASE_URL}/OLLDemo12345#config.prejoinPageEnabled=true&userInfo.displayName=OLL%20Admin`
  );
  assert.equal(url.includes('meet.jit.si'), false);
});

test('normalizeMeetingLink rewrites stored meet.jit.si URLs while keeping external links untouched', () => {
  assert.equal(
    normalizeMeetingLink('https://meet.jit.si/OLLDemoabcd1234#userInfo.moderator=true'),
    `${JITSI_BASE_URL}/OLLDemoabcd1234#userInfo.moderator=true`
  );
  assert.equal(
    normalizeMeetingLink('http://meet.jit.si/oll-room-1'),
    `${JITSI_BASE_URL}/oll-room-1`
  );
  assert.equal(
    normalizeMeetingLink('https://meet.google.com/abc-defg-hij'),
    'https://meet.google.com/abc-defg-hij'
  );
  assert.equal(normalizeMeetingLink(''), '');
});
