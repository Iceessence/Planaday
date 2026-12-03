/**
 * Prompt 1.10B: the Web Audio processing graph for Windows and the browser. It implements the order documented in
 * musicAudioProcessing.ts:
 *
 *   element -> strip gain (loudness x crossfade envelope) -> bus
 *   bus -> dry ----------------------------------------------------------------------> volume -> analyser -> output
 *   bus -> wet: preamp -> 10 peaking filters -> headroom -> compressor -> limiter ---> volume
 *
 * Pure Audio, and Custom with no optional stage active, use the dry path, and the wet path is disconnected so it costs
 * nothing. Every gain change is smoothed. One graph serves both audio elements, so crossfades share the same processing
 * and never create a second authoritative player.
 */
import {
  EQ10_FREQUENCIES_HZ, EQ_BAND_Q, GAIN_SMOOTHING_SEC, crossfadeGains,
  type AudioProcessingChain, type CompressorSettings,
} from './musicAudioProcessing';

const dbToLinear = (db: number) => Math.pow(10, db / 20);
const linearToDb = (x: number) => 20 * Math.log10(Math.max(x, 1e-12));

/**
 * The automatic makeup gain that the Web Audio DynamicsCompressorNode applies, following the Chromium implementation
 * (blink DynamicsCompressorKernel): makeup = (1 / curve(1.0)) ^ 0.6. The graph divides it out so the compressor and
 * limiter only ever reduce the level. The packaged-app check measures the real node against this value.
 */
export function compressorMakeupDb(settings: Pick<CompressorSettings, 'thresholdDb' | 'kneeDb' | 'ratio'>): number {
  const { thresholdDb, kneeDb, ratio } = settings;
  if (ratio <= 1) return 0;
  const linearThreshold = dbToLinear(thresholdDb);
  const kneeCurve = (x: number, k: number) => (x < linearThreshold ? x : linearThreshold + (1 - Math.exp(-k * (x - linearThreshold))) / k);
  const slopeAt = (x: number, k: number) => {
    if (x < linearThreshold) return 1;
    const x2 = x * 1.001;
    return (linearToDb(kneeCurve(x2, k)) - linearToDb(kneeCurve(x, k))) / (linearToDb(x2) - linearToDb(x));
  };
  const kneeX = dbToLinear(thresholdDb + kneeDb);
  let minK = 0.1;
  let maxK = 10000;
  let k = 5;
  for (let i = 0; i < 15; i++) {
    if (slopeAt(kneeX, k) < 1 / ratio) maxK = k;
    else minK = k;
    k = Math.sqrt(minK * maxK);
  }
  const kneeThresholdDb = thresholdDb + kneeDb;
  const yKneeDb = linearToDb(kneeCurve(dbToLinear(kneeThresholdDb), k));
  const saturateFull = 1 < dbToLinear(kneeThresholdDb) ? kneeCurve(1, k) : dbToLinear(yKneeDb + (0 - kneeThresholdDb) / ratio);
  return 0.6 * -linearToDb(saturateFull);
}

export interface TrackStrip {
  readonly gain: GainNode;
  /** The loudness gain the strip rests at outside a fade. */
  restingGain: number;
}

const TRANSPARENT: CompressorSettings = { thresholdDb: 0, ratio: 1, kneeDb: 0, attackSec: 0.003, releaseSec: 0.25 };

export class WebAudioProcessingGraph {
  readonly bus: GainNode;
  readonly volume: GainNode;
  readonly analyser: AnalyserNode;
  private readonly dry: GainNode;
  private readonly wetIn: GainNode;
  private readonly preamp: GainNode;
  private readonly filters: BiquadFilterNode[];
  private readonly headroom: GainNode;
  private readonly compressor: DynamicsCompressorNode;
  private readonly compressorTrim: GainNode;
  private readonly limiter: DynamicsCompressorNode;
  private readonly limiterTrim: GainNode;
  private readonly wetOut: GainNode;
  private wetConnected = false;
  private wetDetachTimer: ReturnType<typeof setTimeout> | null = null;
  private chain: AudioProcessingChain | null = null;

  constructor(readonly ctx: BaseAudioContext, destination: AudioNode = ctx.destination) {
    this.bus = ctx.createGain();
    this.dry = ctx.createGain();
    this.wetIn = ctx.createGain();
    this.preamp = ctx.createGain();
    this.filters = EQ10_FREQUENCIES_HZ.map((frequency) => {
      const f = ctx.createBiquadFilter();
      f.type = 'peaking';
      f.frequency.value = Math.min(frequency, ctx.sampleRate / 2 - 1);
      f.Q.value = EQ_BAND_Q;
      f.gain.value = 0;
      return f;
    });
    this.headroom = ctx.createGain();
    this.compressor = ctx.createDynamicsCompressor();
    this.compressorTrim = ctx.createGain();
    this.limiter = ctx.createDynamicsCompressor();
    this.limiterTrim = ctx.createGain();
    this.wetOut = ctx.createGain();
    this.volume = ctx.createGain();
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 128;
    this.setDynamics(this.compressor, this.compressorTrim, TRANSPARENT, 0);
    this.setDynamics(this.limiter, this.limiterTrim, TRANSPARENT, 0);
    let node: AudioNode = this.wetIn;
    for (const next of [this.preamp, ...this.filters, this.headroom, this.compressor, this.compressorTrim, this.limiter, this.limiterTrim, this.wetOut]) {
      node.connect(next);
      node = next;
    }
    this.bus.connect(this.dry);
    this.dry.connect(this.volume);
    this.wetOut.connect(this.volume);
    this.wetOut.gain.value = 0;
    this.volume.connect(this.analyser);
    this.analyser.connect(destination);
  }

  createStrip(source: AudioNode, restingGain = 1): TrackStrip {
    const gain = this.ctx.createGain();
    gain.gain.value = restingGain;
    source.connect(gain);
    gain.connect(this.bus);
    return { gain, restingGain };
  }

  get activeChain(): AudioProcessingChain | null {
    return this.chain;
  }

  /** True when the processed path carries the signal. */
  get processing(): boolean {
    return Boolean(this.chain?.processing);
  }

  apply(chain: AudioProcessingChain, smoothingSec = GAIN_SMOOTHING_SEC): void {
    this.chain = chain;
    const now = this.ctx.currentTime;
    const useWet = chain.mode === 'custom' && chain.processing;
    if (useWet) this.attachWet();
    this.ramp(this.preamp.gain, dbToLinear(chain.preampDb), now, smoothingSec);
    this.filters.forEach((f, i) => this.ramp(f.gain, chain.bandsDb[i] ?? 0, now, smoothingSec));
    this.ramp(this.headroom.gain, dbToLinear(chain.headroomDb), now, smoothingSec);
    this.setDynamics(this.compressor, this.compressorTrim, chain.compressor ?? TRANSPARENT, smoothingSec);
    this.setDynamics(this.limiter, this.limiterTrim, chain.limiter ?? TRANSPARENT, smoothingSec);
    this.ramp(this.dry.gain, useWet ? 0 : 1, now, smoothingSec);
    this.ramp(this.wetOut.gain, useWet ? 1 : 0, now, smoothingSec);
    if (!useWet) this.scheduleWetDetach(smoothingSec);
  }

  setVolume(linear: number, smoothingSec = GAIN_SMOOTHING_SEC): void {
    this.ramp(this.volume.gain, Math.max(0, linear), this.ctx.currentTime, smoothingSec);
  }

  /** Moves a strip to its loudness gain, cancelling any fade on it. */
  setStripGain(strip: TrackStrip, linear: number, smoothingSec = GAIN_SMOOTHING_SEC): void {
    strip.restingGain = Math.max(0, linear);
    this.hold(strip.gain.gain);
    this.ramp(strip.gain.gain, strip.restingGain, this.ctx.currentTime, smoothingSec);
  }

  /** Equal-power fade of a strip from silence up to its loudness gain, or from its current level down to silence. */
  fadeStrip(strip: TrackStrip, direction: 'in' | 'out', durationSec: number): void {
    const param = strip.gain.gain;
    const now = this.ctx.currentTime;
    const start = this.hold(param);
    const steps = 32;
    const curve = new Float32Array(steps + 1);
    for (let i = 0; i <= steps; i++) {
      const g = crossfadeGains(i / steps);
      curve[i] = direction === 'in' ? g.incoming * strip.restingGain : g.outgoing * start;
    }
    param.setValueCurveAtTime(curve, now, Math.max(0.05, durationSec));
  }

  dispose(): void {
    if (this.wetDetachTimer) clearTimeout(this.wetDetachTimer);
    for (const node of [this.bus, this.dry, this.wetIn, this.preamp, ...this.filters, this.headroom, this.compressor, this.compressorTrim,
      this.limiter, this.limiterTrim, this.wetOut, this.volume, this.analyser]) {
      try { node.disconnect(); } catch { /* already disconnected */ }
    }
  }

  private attachWet() {
    if (this.wetDetachTimer) {
      clearTimeout(this.wetDetachTimer);
      this.wetDetachTimer = null;
    }
    if (!this.wetConnected) {
      this.bus.connect(this.wetIn);
      this.wetConnected = true;
    }
  }

  /** Disconnects the processed path once the fade to the dry path has finished, so idle stages cost no CPU. */
  private scheduleWetDetach(smoothingSec: number) {
    if (!this.wetConnected || this.wetDetachTimer) return;
    this.wetDetachTimer = setTimeout(() => {
      this.wetDetachTimer = null;
      if (this.chain && this.chain.mode === 'custom' && this.chain.processing) return;
      try { this.bus.disconnect(this.wetIn); } catch { /* not connected */ }
      this.wetConnected = false;
    }, Math.ceil(smoothingSec * 8 * 1000) + 50);
  }

  private setDynamics(node: DynamicsCompressorNode, trim: GainNode, s: CompressorSettings, smoothingSec: number) {
    const now = this.ctx.currentTime;
    node.threshold.value = s.thresholdDb;
    node.knee.value = s.kneeDb;
    node.ratio.value = s.ratio;
    node.attack.value = s.attackSec;
    node.release.value = s.releaseSec;
    this.ramp(trim.gain, dbToLinear(-compressorMakeupDb(s)), now, smoothingSec);
  }

  private hold(param: AudioParam): number {
    const now = this.ctx.currentTime;
    const value = param.value;
    const withHold = param as AudioParam & { cancelAndHoldAtTime?: (t: number) => AudioParam };
    if (typeof withHold.cancelAndHoldAtTime === 'function') withHold.cancelAndHoldAtTime(now);
    else {
      param.cancelScheduledValues(now);
      param.setValueAtTime(value, now);
    }
    return value;
  }

  private ramp(param: AudioParam, target: number, now: number, smoothingSec: number) {
    if (smoothingSec <= 0) {
      param.cancelScheduledValues(now);
      param.value = target;
      return;
    }
    param.cancelScheduledValues(now);
    param.setValueAtTime(param.value, now);
    param.setTargetAtTime(target, now, smoothingSec / 3);
  }
}
