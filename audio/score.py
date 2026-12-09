# Original launch-style score, synthesised from scratch (no samples, no third-party music).
# Bright and optimistic: marimba-like arpeggios, soft pads, warm bass, light kick/clap/shaker, chimes on scene changes.
# usage: python3 score.py out.wav duration intro_end outro_start [chime_t ...]
import sys, wave, numpy as np
SR = 44100
out, dur, intro_end, outro = sys.argv[1], float(sys.argv[2]), float(sys.argv[3]), float(sys.argv[4])
chimes = [float(x) for x in sys.argv[5:]]
N = int(dur * SR); L = np.zeros(N); R = np.zeros(N)
BPM = 112; beat = 60 / BPM; bar = beat * 4
hz = lambda m: 440 * 2 ** ((m - 69) / 12)
# C - G - Am - F  (with a Fmaj7 colour)
PROG = [[60, 64, 67, 72], [59, 62, 67, 71], [57, 60, 64, 69], [57, 60, 65, 69]]
ROOT = [36, 43, 45, 41]

def add(sig, t0, pan=0.0, gain=1.0):
    i = int(t0 * SR)
    if i >= N or i + len(sig) <= 0: return
    s = sig[: max(0, N - i)]
    l, r = gain * np.sqrt((1 - pan) / 2), gain * np.sqrt((1 + pan) / 2)
    L[i:i + len(s)] += s * l; R[i:i + len(s)] += s * r

def env(n, a, d):
    t = np.arange(n) / SR
    return np.minimum(1, t / max(a, 1e-4)) * np.exp(-t / d)

def marimba(m, length=0.9):
    n = int(length * SR); t = np.arange(n) / SR; f = hz(m)
    s = np.sin(2 * np.pi * f * t) * np.exp(-t / 0.35) + 0.35 * np.sin(2 * np.pi * f * 4 * t) * np.exp(-t / 0.06) + 0.12 * np.sin(2 * np.pi * f * 9.8 * t) * np.exp(-t / 0.02)
    return s * np.minimum(1, t / 0.003)

def pad(notes, length):
    n = int(length * SR); t = np.arange(n) / SR; s = np.zeros(n)
    for m in notes:
        for det in (-0.07, 0.07):
            f = hz(m) * 2 ** (det / 12)
            s += np.sin(2 * np.pi * f * t) + 0.25 * np.sin(4 * np.pi * f * t) + 0.08 * np.sin(6 * np.pi * f * t)
    a = np.minimum(1, t / 0.6) * np.minimum(1, (length - t) / 0.5)
    return s * a / (len(notes) * 2)

def bass(m, length):
    n = int(length * SR); t = np.arange(n) / SR; f = hz(m)
    return (np.sin(2 * np.pi * f * t) + 0.2 * np.sin(4 * np.pi * f * t)) * np.minimum(1, t / 0.01) * np.exp(-t / 0.9)

def kick():
    n = int(0.35 * SR); t = np.arange(n) / SR
    ph = 2 * np.pi * np.cumsum(50 + 90 * np.exp(-t / 0.04)) / SR
    return np.sin(ph) * np.exp(-t / 0.12)

rng = np.random.default_rng(3)
def noise_hit(length, decay, hp=True):
    n = int(length * SR); t = np.arange(n) / SR; x = rng.standard_normal(n)
    if hp: x = np.diff(np.concatenate([[0], x]))
    return x * np.exp(-t / decay)

def clap():
    s = np.zeros(int(0.3 * SR))
    for k, o in enumerate((0, 0.011, 0.022)):
        h = noise_hit(0.25, 0.012 if k < 2 else 0.08); i = int(o * SR); s[i:i + len(h)] += h[: len(s) - i]
    return s * 0.5

def chime(m):
    n = int(2.6 * SR); t = np.arange(n) / SR; f = hz(m)
    return (np.sin(2 * np.pi * f * t) + 0.4 * np.sin(2 * np.pi * f * 2.76 * t) * np.exp(-t / 0.4)) * np.exp(-t / 0.9) * np.minimum(1, t / 0.002)

def level(t):
    # intensity by section: intro builds, demo sits underneath, outro lifts
    if t < intro_end: return 0.75 + 0.25 * min(1, t / max(intro_end, 1))
    if t < outro: return 0.42
    return 1.0

ARP = [0, 2, 1, 3, 2, 1, 3, 2]
t = 0.0; b = 0
while t < dur - 0.5:
    ch = PROG[b % 4]; lv = level(t)
    in_intro, in_out = t < intro_end, t >= outro
    add(pad(ch, bar + 0.6), t, 0, 0.16 * lv)
    add(bass(ROOT[b % 4], bar), t, 0, 0.32 * lv)
    for k in range(8):  # eighth-note marimba arpeggio
        m = ch[ARP[k]] + 12
        add(marimba(m), t + k * beat / 2, -0.35 if k % 2 else 0.35, 0.16 * lv)
    groove = (in_intro and t > 7.5) or in_out
    for k in range(4):
        tb = t + k * beat
        if groove or k == 0: add(kick(), tb, 0, (0.55 if groove else 0.3) * lv)
        if groove and k in (1, 3): add(clap(), tb, 0.1, 0.16 * lv)
        for h in (0, 0.5): add(noise_hit(0.06, 0.012), tb + h * beat, 0.4, (0.03 if not (groove) else 0.045) * lv)
    t += bar; b += 1

# rising swell into the outro + chimes on scene changes and the final hit
n = int(2.0 * SR); tt = np.arange(n) / SR
add(noise_hit(2.0, 10) * (tt / 2.0) ** 2 * 0.025, outro - 2.0, 0)
for c in chimes: add(chime(84) + 0.6 * chime(91), c, 0.2, 0.18)
add(chime(84) + chime(88) + chime(91), outro, 0, 0.16)
end_t = dur - 4.2
add(pad([48, 60, 64, 67, 72, 76], 4.2), end_t, 0, 0.3)
add(chime(96) + 0.7 * chime(91), end_t, 0, 0.16)

mix = np.stack([L, R], 1)
fade = np.ones(N); f = int(2.0 * SR); fade[-f:] = np.linspace(1, 0, f); fi = int(0.4 * SR); fade[:fi] = np.linspace(0, 1, fi)
mix *= fade[:, None]
mix = np.tanh(mix / (np.abs(mix).max() * 0.9) * 1.2) * 0.85
with wave.open(out, 'wb') as w:
    w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR)
    w.writeframes((mix * 32767).astype('<i2').tobytes())
print('wrote', out, round(dur, 1), 's')
