// Mono sound in twelve-second windows. No microphone and no monitor playback.
//
// By default the windows stand end to end (what the sound-sync experiment expects). Listening
// calibration asks for sliding windows (processorOptions.sliding): the last twelve seconds, handed
// over once eight are there, then every four seconds for the first few windows (a first, rough
// answer soon) and every eight after that (each window is a run of the recognizer: the rest of a
// session costs little more than windows end to end did). End to end, a line cut by a window's
// edge was lost and a session could only come to a result at a multiple of twelve seconds.
const WINDOW_SECONDS = 12
const SLIDING_FIRST_SECONDS = 8
const SLIDING_QUICK_STEP_SECONDS = 4
const SLIDING_QUICK_WINDOWS = 3
const SLIDING_STEP_SECONDS = 8

class SyllableAudioCapture extends AudioWorkletProcessor {
  constructor(options) {
    super()
    const sliding = options?.processorOptions?.sliding === true
    this.first = Math.round(sampleRate * (sliding ? SLIDING_FIRST_SECONDS : WINDOW_SECONDS))
    this.step = Math.round(sampleRate * (sliding ? SLIDING_STEP_SECONDS : WINDOW_SECONDS))
    this.quickStep = Math.round(sampleRate * (sliding ? SLIDING_QUICK_STEP_SECONDS : WINDOW_SECONDS))
    // Windows handed over so far in this session; the first few come quickly.
    this.quickLeft = sliding ? SLIDING_QUICK_WINDOWS : 0
    this.size = Math.round(sampleRate * WINDOW_SECONDS)
    this.ring = new Float32Array(this.size)
    // Samples written since the last gap, and how many of them were there at the last hand-over.
    this.written = 0
    this.handed = 0
    this.expectedFrame = null
    this.continuityId = 0
    this.missing = false
    this.port.onmessage = event => {
      if (event.data?.type === 'reset') this.resetContinuity(false)
    }
  }
  resetContinuity(notify = true) {
    // Missing render input is elapsed time, not a shorter piece of the song.
    // Discard what was gathered instead of joining samples across that gap.
    this.continuityId++
    this.written = 0
    this.handed = 0
    this.expectedFrame = null
    if (notify) this.port.postMessage({ type: 'gap', continuityId: this.continuityId })
  }
  process(inputs) {
    const channels = inputs[0]
    if (!channels?.length || !channels[0].length) {
      if (!this.missing) this.resetContinuity()
      this.missing = true
      return true
    }
    this.missing = false
    if (this.expectedFrame !== null && currentFrame !== this.expectedFrame) this.resetContinuity()
    this.expectedFrame = currentFrame + channels[0].length
    const first = this.first
    for (let index = 0; index < channels[0].length; index++) {
      let sum = 0
      for (const channel of channels) sum += channel[index]
      this.ring[this.written % this.size] = sum / channels.length
      this.written++
      if (this.written >= first && this.written - this.handed >= (this.handed ? (this.quickLeft > 0 ? this.quickStep : this.step) : first)) {
        if (this.quickLeft > 0) this.quickLeft--
        const length = Math.min(this.written, this.size)
        const pcm = new Float32Array(length)
        const start = (this.written - length) % this.size
        const head = Math.min(length, this.size - start)
        pcm.set(this.ring.subarray(start, start + head))
        if (head < length) pcm.set(this.ring.subarray(0, length - head), head)
        const endContextTime = currentTime + (index + 1) / sampleRate
        this.port.postMessage({ pcm, sampleRate, startContextTime: endContextTime - length / sampleRate,
          endContextTime, continuityId: this.continuityId }, [pcm.buffer])
        this.handed = this.written
      }
    }
    return true
  }
}
registerProcessor('syllable-audio-capture', SyllableAudioCapture)
