type Cue = 'tap' | 'harvest' | 'build' | 'book' | 'jade' | 'photo'

// A few short phrases in D pentatonic. Each pair is [seconds, semitones from D4].
const phrases = [
  [
    [0, 0],
    [0.65, 2],
    [1.15, 4],
    [2.45, 7],
    [3.35, 4],
    [4.7, 2],
  ],
  [
    [0, -5],
    [0.9, 2],
    [1.25, 4],
    [2.4, 2],
    [3.7, 0],
  ],
  [
    [0, 7],
    [0.55, 9],
    [1.6, 12],
    [2.2, 9],
    [3.7, 7],
    [4.3, 4],
  ],
  [
    [0, 4],
    [1.1, 2],
    [1.45, 0],
    [2.5, -3],
    [3.05, -5],
    [4.6, 0],
  ],
] as const

// A single plucked string, repitched for the whole score. The higher partials
// decay faster than the fundamental, with a slight release of string tension.
function stringSample(ctx: AudioContext): AudioBuffer {
  const rate = 24000
  const buffer = ctx.createBuffer(1, 3 * rate, rate)
  const samples = buffer.getChannelData(0)
  for (let i = 0; i < samples.length; i++) {
    const t = i / rate
    const phase = 2 * Math.PI * 293.665 * (t + 0.00042 * (1 - Math.exp(-18 * t)))
    const attack = Math.min(t * 190, 1)
    samples[i] =
      attack *
      (0.59 * Math.sin(phase) * Math.exp(-2.4 * t) +
        0.23 * Math.sin(phase * 2.002) * Math.exp(-4.8 * t) +
        0.13 * Math.sin(phase * 3.007) * Math.exp(-7.8 * t) +
        0.05 * Math.sin(phase * 5.019) * Math.exp(-18 * t))
  }
  return buffer
}

/** All nodes and timers are created only after the player enables sound. */
export class IslandAudio {
  private ctx?: AudioContext
  private output!: GainNode
  private music!: GainNode
  private noise!: AudioBuffer
  private string!: AudioBuffer
  private timer?: ReturnType<typeof setInterval>
  private paused = false
  private phrase = 0
  private nextMusic = 0
  private nextBird = 0

  async setEnabled(on: boolean): Promise<boolean> {
    if (!on) {
      this.stopTimer()
      const ctx = this.ctx
      this.ctx = undefined
      if (ctx && ctx.state !== 'closed') {
        // Fade out the old context independently of any subsequent toggle.
        this.output?.gain.setTargetAtTime(0, ctx.currentTime, 0.014)
        setTimeout(() => void ctx.close().catch(() => {}), 95)
      }
      return false
    }

    let ctx = this.ctx
    try {
      if (!ctx) {
        this.ctx = ctx = new AudioContext()
        this.setup(ctx)
      }
      if (this.paused) {
        await ctx.suspend()
      } else {
        await ctx.resume()
        if (this.ctx === ctx && !this.paused && this.timer === undefined) {
          this.output.gain.setTargetAtTime(0.52, ctx.currentTime, 0.12)
          this.timer = setInterval(() => this.schedule(), 750)
        }
      }
      return this.ctx === ctx
    } catch {
      if (ctx && this.ctx === ctx) await this.setEnabled(false)
      return false
    }
  }

  suspend(paused: boolean): void {
    if (this.paused === paused) return
    this.paused = paused
    if (!this.ctx) return
    if (paused) {
      this.stopTimer()
      this.output.gain.setValueAtTime(0, this.ctx.currentTime)
      void this.ctx.suspend().catch(() => {})
    } else {
      void this.setEnabled(true)
    }
  }

  private stopTimer(): void {
    clearInterval(this.timer)
    this.timer = undefined
  }

  private setup(ctx: AudioContext): void {
    this.output = ctx.createGain()
    this.output.gain.value = 0
    this.output.connect(ctx.destination)
    this.music = ctx.createGain()
    this.music.connect(this.output)

    const echo = ctx.createDelay(1)
    echo.delayTime.value = 0.32
    const soft = ctx.createBiquadFilter()
    soft.frequency.value = 1800
    const feedback = ctx.createGain()
    feedback.gain.value = 0.23
    this.music.connect(echo).connect(soft).connect(feedback)
    feedback.connect(echo)
    feedback.connect(this.output)

    this.string = stringSample(ctx)
    this.noise = ctx.createBuffer(2, 24000 * 5, 24000)
    for (let channel = 0; channel < 2; channel++) {
      const data = this.noise.getChannelData(channel)
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1
    }

    // Independent bands and slow, out-of-phase swells for the breeze and falls.
    for (const [hz, speed, volume, swell] of [
      [310, 0.74, 0.086, 0.073],
      [1420, 1, 0.032, 0.131],
    ]) {
      const source = ctx.createBufferSource()
      source.buffer = this.noise
      source.loop = true
      source.playbackRate.value = speed
      const filter = ctx.createBiquadFilter()
      filter.type = 'bandpass'
      filter.frequency.value = hz
      const gain = ctx.createGain()
      gain.gain.value = volume
      source.connect(filter).connect(gain).connect(this.output)
      const lfo = ctx.createOscillator()
      lfo.frequency.value = swell
      const depth = ctx.createGain()
      depth.gain.value = volume * 0.28
      lfo.connect(depth).connect(gain.gain)
      lfo.start()
      source.start()
    }
    this.nextMusic = ctx.currentTime + 0.6
    this.nextBird = ctx.currentTime + 3
  }

  private pluck(t: number, semitones: number, volume: number): void {
    const ctx = this.ctx!
    const source = ctx.createBufferSource()
    source.buffer = this.string
    source.playbackRate.value = 2 ** (semitones / 12)
    const gain = ctx.createGain()
    gain.gain.value = volume
    source.connect(gain).connect(this.music)
    source.start(t)
  }

  private tone(t: number, from: number, to: number, length: number, volume: number): void {
    const ctx = this.ctx!
    const source = ctx.createOscillator()
    source.frequency.setValueAtTime(from, t)
    source.frequency.exponentialRampToValueAtTime(to, t + length * 0.7)
    const gain = ctx.createGain()
    gain.gain.setValueAtTime(0, t)
    gain.gain.linearRampToValueAtTime(volume, t + Math.min(0.009, length * 0.2))
    gain.gain.exponentialRampToValueAtTime(0.0001, t + length)
    source.connect(gain).connect(this.music)
    source.start(t)
    source.stop(t + length)
  }

  private rustle(t: number, length: number, volume: number): void {
    const ctx = this.ctx!
    const source = ctx.createBufferSource()
    source.buffer = this.noise
    const gain = ctx.createGain()
    gain.gain.setValueAtTime(0, t)
    gain.gain.linearRampToValueAtTime(volume, t + length * 0.27)
    gain.gain.linearRampToValueAtTime(0, t + length)
    source.connect(gain).connect(this.output)
    source.start(t, Math.random() * 4, length)
  }

  private schedule(): void {
    if (!this.ctx || this.ctx.state !== 'running') return
    const t = this.ctx.currentTime + 0.035
    if (t >= this.nextMusic) {
      const phrase = phrases[this.phrase++ % phrases.length]
      const tempo = 0.95 + 0.16 * Math.random()
      for (const [offset, pitch] of phrase) {
        this.pluck(t + offset * tempo, pitch, 0.12 + Math.random() * 0.045)
      }
      this.nextMusic = t + 10 + Math.random() * 7
    }
    if (t >= this.nextBird) {
      const f = 1750 + Math.random() * 620
      this.tone(t, f, f * 1.34, 0.19, 0.019)
      this.tone(t + 0.16, f * 1.26, f * 0.96, 0.22, 0.016)
      if (Math.random() > 0.5) this.tone(t + 0.48, f, f * 1.26, 0.16, 0.013)
      this.nextBird = t + 7 + Math.random() * 12
    }
  }

  cue(name: Cue): void {
    if (this.paused || !this.ctx || this.ctx.state !== 'running') return
    const t = this.ctx.currentTime + 0.005
    switch (name) {
      case 'tap':
        this.tone(t, 680, 360, 0.085, 0.095)
        break
      case 'harvest':
        this.rustle(t, 0.19, 0.033)
        this.pluck(t, 4, 0.16)
        this.pluck(t + 0.12, 7, 0.15)
        this.pluck(t + 0.24, 12, 0.13)
        break
      case 'build':
        this.tone(t, 265, 130, 0.15, 0.2)
        this.rustle(t, 0.055, 0.06)
        this.tone(t + 0.14, 380, 175, 0.13, 0.16)
        this.pluck(t + 0.22, 7, 0.13)
        break
      case 'book':
        this.rustle(t, 0.12, 0.044)
        this.rustle(t + 0.07, 0.16, 0.027)
        break
      case 'jade':
        this.pluck(t, 7, 0.14)
        this.tone(t + 0.1, 880, 880, 1.2, 0.065)
        this.tone(t + 0.25, 1175, 1175, 1.7, 0.055)
        this.tone(t + 0.25, 2354, 2354, 0.85, 0.012)
        break
      case 'photo':
        this.rustle(t, 0.036, 0.087)
        this.rustle(t + 0.07, 0.06, 0.065)
        this.tone(t + 0.07, 610, 280, 0.09, 0.082)
        break
    }
  }
}
