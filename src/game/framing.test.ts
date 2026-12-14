import test from 'node:test';
import assert from 'node:assert/strict';
import {fitPitch} from './framing.ts';

test('Both touchlines and both goals fit at default zoom across mobile aspect ratios', () => {
  for (const aspect of [.42, .56, .68, .9, 1.8]) {
    for (const [tilt, shift, pan] of [[.01,0,0],[.28,46,0],[.50,78,14]]) {
      const distance = fitPitch(aspect,45,245,442,tilt,shift,pan);
      for (const x of [-230,230]) for (const z of [-424,424]) {
        const depth = distance - (z-shift)*Math.sin(tilt);
        const half = depth * Math.tan(Math.PI/8);
        assert.ok(Math.abs(x-pan) < half * aspect);
        assert.ok(Math.abs((z-shift)*Math.cos(tilt)) < half);
      }
    }
  }
});
