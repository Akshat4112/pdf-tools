const stopTracks = stream => stream.getTracks().forEach(track => track.stop())

// A small test-only lifecycle model; the caller must wire actual workspace exit.
export function makeCameraSession(video, open, onState) {
  let generation = 0
  let active = null
  let starting = false
  function stop() {
    generation++
    starting = false
    if (active) stopTracks(active)
    active = null
    video.srcObject = null
    onState('idle')
  }
  async function start() {
    if (starting || active) return
    const token = ++generation
    starting = true
    onState('requesting')
    let stream
    try {
      stream = await open({ video: { facingMode: { ideal: 'environment' } }, audio: false })
    } catch {
      if (token === generation) {
        starting = false
        onState('unavailable')
      }
      return
    }
    if (token !== generation) {
      stopTracks(stream)
      return
    }
    starting = false
    active = stream
    video.srcObject = stream
    onState('preview')
  }
  return { start, stop }
}
