import type {FrameQuality} from './live-scan-gate';

export const liveReviewMs=3000;

// Rank useful frames without rewarding extreme exposure or sensor noise.
export function liveReviewScore({brightness,contrast,sharpness}:FrameQuality){
  if(brightness<15||brightness>245||contrast<12||sharpness<8)return -1;
  return Math.log1p(sharpness)*12+contrast*.08-Math.abs(brightness-128)*.15;
}
