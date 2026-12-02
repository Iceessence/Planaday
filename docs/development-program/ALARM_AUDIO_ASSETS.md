# Planaday peaceful alarm sounds

The eight MP3 files in [the bundled library](../../public/alarm-sounds/) are original, deterministic Planaday synthesis. The [generator](../../scripts/generate-alarm-sounds.mjs) combines oscillators, envelopes and seeded filtered noise. No samples, recordings, external music libraries or streamed assets are used. The audio assets are available under [CC0 1.0 Universal](https://creativecommons.org/publicdomain/zero/1.0/). FFmpeg with libmp3lame encodes the development output and is not bundled with the application.

| Sound | Source synthesis | Decoded peak / RMS (dBFS) |
| --- | --- | --- |
| Morning Dew | Six spaced, gently attacked piano notes with decaying harmonics | −16.34 / −29.65 |
| First Light | Slowly crossfading, detuned warm harmonics | −17.62 / −28.48 |
| Forest Awakening | Small groups of soft pitch-swept calls over filtered forest ambience | −17.16 / −32.18 |
| Ocean Sunrise | Slow noise swells with soft, distant notes | −14.12 / −28.68 |
| Bamboo Garden | Damped bamboo-like chimes and two layers of flowing-water synthesis | −17.08 / −32.39 |
| Celestial Drift | Layered airy pads and spaced, softly attacked inharmonic bells | −17.42 / −30.62 |
| Gentle Rain | Filtered rainfall textures and occasional quiet piano notes | −15.62 / −28.49 |
| Mountain Morning | Airy, lightly modulated flute notes over low breeze | −15.16 / −27.81 |

Each sound is approximately 16 seconds, mono at 24 kHz, encoded at 48 kbps. The eight files total 772,584 bytes. The compositions use a 450 ms smooth fade at both seams, with note and ambience envelopes inside the loop. Decoding found zero clipped samples and peaks below −86 dBFS in the first and last five milliseconds. The generator attenuates peaks over its ceiling and retains sufficiently quiet material at its original gain. The table reports decoded digital signal levels, which are separate from software gain, Android volume steps and physical acoustic loudness.

Android reads the same packaged assets with the native player. The production web build includes all eight in the install-time offline cache. The legacy sound IDs and synthesis remain available. Existing synthesized sounds with peaks above the reference ceiling are attenuated before encoding or output. Imported files are retained as supplied and receive the configured playback gain.
