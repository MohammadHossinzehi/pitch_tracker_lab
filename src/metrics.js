// Standard melody extraction metrics (MIREX / mir_eval conventions).
// Reference and estimate are aligned per frame; NaN (or non positive) means unvoiced.

export const centsBetween = (est, ref) => 1200 * Math.log2(est / ref);

const isVoiced = (f) => Number.isFinite(f) && f > 0;

/**
 * @param {ArrayLike<number>} ref reference f0 per frame
 * @param {ArrayLike<number>} est estimated f0 per frame (NaN when the estimator says unvoiced)
 * @param {{ tolerance?: number, ignore?: (t:number)=>boolean }} opts tolerance in cents (default 50)
 */
export function evaluate(ref, est, { tolerance = 50, ignore = () => false } = {}) {
  if (ref.length !== est.length) throw new RangeError(`length mismatch: ${ref.length} vs ${est.length}`);
  let refV = 0, refU = 0, hitV = 0, falseAlarm = 0, rawHit = 0, chromaHit = 0, correctU = 0, frames = 0;
  let octaveErrors = 0, gross = 0;
  const fine = [];
  for (let t = 0; t < ref.length; t++) {
    if (ignore(t)) continue;
    frames++;
    const rv = isVoiced(ref[t]);
    const ev = isVoiced(est[t]);
    if (rv) {
      refV++;
      if (ev) hitV++;
      if (ev) {
        const c = centsBetween(est[t], ref[t]);
        if (Math.abs(c) <= tolerance) { rawHit++; fine.push(Math.abs(c)); } else gross++;
        const wrapped = ((c % 1200) + 1800) % 1200 - 600;
        if (Math.abs(wrapped) <= tolerance) chromaHit++;
        if (Math.abs(c) > tolerance && Math.abs(wrapped) <= tolerance) octaveErrors++;
      }
    } else {
      refU++;
      if (ev) falseAlarm++; else correctU++;
    }
  }
  fine.sort((a, b) => a - b);
  const median = fine.length ? fine[fine.length >> 1] : NaN;
  const mean = fine.length ? fine.reduce((s, v) => s + v, 0) / fine.length : NaN;
  return {
    frames,
    voicingRecall: refV ? hitV / refV : NaN,
    voicingFalseAlarm: refU ? falseAlarm / refU : NaN,
    rawPitchAccuracy: refV ? rawHit / refV : NaN,
    rawChromaAccuracy: refV ? chromaHit / refV : NaN,
    grossErrorRate: hitV ? gross / hitV : NaN,
    octaveErrorRate: hitV ? octaveErrors / hitV : NaN,
    overallAccuracy: frames ? (rawHit + correctU) / frames : NaN,
    meanCentsError: mean,
    medianCentsError: median,
  };
}
