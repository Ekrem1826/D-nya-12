// Distance along the optical axis needed to fit the corners on a perspective camera.
// The chosen centre is slightly towards the near goal to compensate for perspective.
export function fitPitch(aspect: number, fovDegrees: number, halfWidth: number, halfLength: number,
  tilt: number, shift: number, pan: number) {
  const tan = Math.tan(fovDegrees*Math.PI/360);
  const horizontal = (halfWidth + Math.abs(pan)) / (tan * aspect);
  const distance = (z: number) => Math.max(horizontal, Math.abs(z)*Math.cos(tilt)/tan)
    + z*Math.sin(tilt);
  return Math.max(distance(halfLength-shift), distance(-halfLength-shift));
}
