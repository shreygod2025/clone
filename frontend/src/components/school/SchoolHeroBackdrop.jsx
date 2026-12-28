import React from 'react';

/**
 * Decorative ambient orbs and 56px grid overlay used inside `.oll-blue-hero`
 * to match the RoboticsBeginnerLanding `#0A1F44` dark navy hero aesthetic.
 */
export default function SchoolHeroBackdrop() {
  return (
    <>
      <div className="oll-orb oll-orb-red" style={{ width: 460, height: 460, top: -140, left: -120 }} aria-hidden="true" />
      <div className="oll-orb oll-orb-blue" style={{ width: 520, height: 520, bottom: -180, right: -140 }} aria-hidden="true" />
      <div className="oll-orb oll-orb-light" style={{ width: 380, height: 380, top: '35%', right: '30%' }} aria-hidden="true" />
      <div className="oll-blue-grid" aria-hidden="true" />
    </>
  );
}
