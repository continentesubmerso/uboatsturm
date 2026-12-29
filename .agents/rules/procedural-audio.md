---
trigger: glob
globs: "src/game/ProceduralAudio.ts,src/game/core/IAudioSink.ts"
---

# Procedural Web Audio API

## 1. Zero-Asset & Headless Decoupling
- Audio is 100% procedural via Web Audio API; never introduce external audio files.
- Keep audio decoupled behind injectable `IAudioSink` so headless hosts and bots run cleanly without Web Audio or DOM.

## 2. Mobile Web Audio Hygiene
- Unlock/resume `AudioContext` on the first user gesture.
- Always stop and `.disconnect()` ephemeral nodes (`OscillatorNode`, `AudioBufferSourceNode`, one-shot filters/gains) via `onended` or scheduled cleanup to prevent memory and CPU leaks.

## 3. Headroom & Anti-Clipping
- Cap polyphony/gain and use master dynamics/gain staging to prevent clipping or distortion during rapid bursts (20mm FlaK, explosions, sonar pings).
