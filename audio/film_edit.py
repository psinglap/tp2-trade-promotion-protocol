# Edits the raw live recording into the launch film: keeps the intro and outro whole, keeps every moment
# something happens in the live run (from the page's cue log), cuts the waits between them, upscales to
# 1080p, and scores it with the original synthesised music fitted to the cut.
import json, subprocess, sys
RAW, CUES, OUT = 'dist/film-raw.webm', 'dist/film-cues.json', 'dist/tp2-launch.mp4'
dur = float(subprocess.check_output(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', RAW]))
cues = json.load(open(CUES))
first = lambda n: next(c['t'] for c in cues if c['name'] == n)
live_start, outro = first('stage'), first('outro')
# keep windows
keep = [(0, live_start + 4.2)]  # intro + the product appearing + start of typing
for c in cues:
    if live_start < c['t'] < outro:
        keep.append((c['t'] - 0.35, c['t'] + max(c.get('hold', 1.2), 1.0)))
keep.append((outro - 0.6, dur))
keep.sort(); merged = []
for a, b in keep:
    if merged and a <= merged[-1][1] + 0.6: merged[-1] = (merged[-1][0], max(merged[-1][1], b))
    else: merged.append((max(0, a), min(dur, b)))
total = sum(b - a for a, b in merged)
def mapt(t):  # raw time -> edited time
    acc = 0
    for a, b in merged:
        if t < a: return acc
        if t <= b: return acc + t - a
        acc += b - a
    return acc
print(f'raw {dur:.1f}s -> film {total:.1f}s in {len(merged)} pieces')
sel = '+'.join(f'between(t,{a:.3f},{b:.3f})' for a, b in merged)
open('dist/film-select.txt', 'w').write(f"select='{sel}',setpts=N/FRAME_RATE/TB,fps=30,scale=1920:1080:flags=lanczos")
# music fitted to the cut
intro_scene = [c['t'] for c in cues if c['name'] == 'intro'][0]
chimes = [mapt(x) for x in (intro_scene + 5.8, intro_scene + 9.6, live_start)]
chimes += [mapt(c['t']) for c in cues if c['name'] in ('approve', 'roi')]
chimes += [mapt(outro) + d for d in (3.9, 6.6, 10.3)]
subprocess.run(['python3', 'audio/score.py', 'audio/film-score.wav', f'{total + 0.2:.2f}', f'{mapt(live_start):.2f}', f'{mapt(outro):.2f}', *[f'{x:.2f}' for x in chimes]], check=True)
subprocess.run(['ffmpeg', '-y', '-v', 'error', '-i', RAW, '-i', 'audio/film-score.wav', '-filter_complex', f"[0:v]{open('dist/film-select.txt').read()}[v]",
                '-map', '[v]', '-map', '1:a', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '21', '-preset', 'slow', '-c:a', 'aac', '-b:a', '192k', '-shortest', '-movflags', '+faststart', OUT], check=True)
json.dump({'pieces': merged, 'film_s': total, 'live_start': mapt(live_start), 'outro': mapt(outro)}, open('dist/film-edit.json', 'w'))
print('wrote', OUT)
