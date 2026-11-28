"""Offline, read-only source audit; writes only into content-preparation.

Run with the bundled Python runtime (numpy required for signal comparisons).
No downloads, synthesis, uploads, application changes, or source edits.
"""
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
import csv
import hashlib
import io
import json
import re
import subprocess
import tempfile
import wave
import numpy as np

OUT = Path(__file__).resolve().parents[1]
ROOT = OUT.parents[1]
MEASURE = OUT / 'measurements'
EXT = {'.wav', '.mp3', '.m4a', '.aif', '.aiff', '.flac', '.ogg', '.aac', '.mp4'}
SCOPE = ['试听台', '音频制作', '节目制作']

def sha(p):
    h = hashlib.sha256()
    with p.open('rb') as f:
        for b in iter(lambda: f.read(1024 * 1024), b''):
            h.update(b)
    return h.hexdigest()

def dump(p, data):
    p.write_text(json.dumps(data, ensure_ascii=False, indent=2) + '\n')

def probe(p):
    r = subprocess.run(['/usr/bin/afinfo', str(p)], capture_output=True, text=True)
    raw = r.stdout + r.stderr
    entry = {'path': str(p.relative_to(ROOT)), 'bytes': p.stat().st_size,
             'sha256': sha(p), 'duration_seconds': None, 'duration_method': None,
             'sample_rate': None, 'channels': None, 'codec': None,
             'measurement_status': 'failed' if r.returncode else 'measured',
             'ffprobe_status': 'unavailable_runtime_failure', 'afinfo_exit': r.returncode,
             'afinfo_output': raw}
    m = re.search(r'estimated duration:\s*([\d.]+) sec', raw)
    if m:
        entry.update(duration_seconds=float(m[1]), duration_method='afinfo estimated duration')
    m = re.search(r'Data format:\s*(\d+) ch,\s*([\d.]+) Hz,\s*(.+)', raw)
    if m:
        entry.update(channels=int(m[1]), sample_rate=float(m[2]), codec=m[3].strip())
    if p.suffix.lower() == '.wav':
        try:
            with wave.open(str(p), 'rb') as w:
                entry.update(duration_seconds=w.getnframes() / w.getframerate(),
                             duration_method='PCM WAV frame count / sample rate',
                             pcm_frames=w.getnframes(), sample_rate=w.getframerate(),
                             channels=w.getnchannels(), pcm_bits=w.getsampwidth() * 8)
        except (wave.Error, EOFError) as e:
            entry['wav_frame_note'] = str(e)
    return entry

def main():
    MEASURE.mkdir(exist_ok=True)
    # Capture runnable-tool evidence without assuming presence implies availability.
    checks = []
    for name in ['ffmpeg', 'ffprobe']:
        binary = Path('/Applications/VideoFusion-macOS.app/Contents/Resources') / name
        if name == 'ffmpeg':
            working = ROOT/'blackstone-v2/native-app/.toolchain/audio-python/imageio_ffmpeg/binaries/ffmpeg-macos-x86_64-v9.0.2'
            if working.exists():
                binary = working
        r = subprocess.run([str(binary), '-version'], capture_output=True, text=True)
        checks.append({'binary': str(binary), 'command': [str(binary), '-version'],
                       'returncode': r.returncode, 'stdout': r.stdout, 'stderr': r.stderr,
                       'available': r.returncode == 0})
    dump(MEASURE / 'tool-availability.json', {
        'scope': 'Offline local tools only; no installation attempted',
        'checked_locations': ['PATH', '/opt/homebrew/bin', '/usr/local/bin',
                              '/Applications', 'Codex bundled dependency runtime',
                              '~/.local', '~/.cache', 'project', 'Downloads'],
        'results': checks,
        'fallback': '/usr/bin/afinfo; PCM WAV frame counts; /usr/bin/afconvert for comparison only',
        'ffmpeg_loudness_lufs': None,
        'note': 'Located executables fail at startup. See actual return codes; no ffprobe or LUFS result is claimed.'})
    sources = sorted(p for folder in SCOPE for p in (ROOT / folder).rglob('*')
                     if p.is_file() and p.suffix.lower() in EXT)
    sources += sorted(p for p in (ROOT / 'blackstone-v2/web/assets/continuous-test').rglob('*')
                      if p.is_file() and p.suffix.lower() in EXT)
    with ThreadPoolExecutor(max_workers=4) as pool:
        records = list(pool.map(probe, sources))
    dump(OUT / 'audio-inventory.json', {
        'schema_version': 1, 'scope': SCOPE + ['blackstone-v2/web/assets/continuous-test'],
        'excluded_from_active_scope': ['历史备份', 'blackstone-releases', 'node_modules'],
        'source_count': len(records), 'assets': records,
        'caveat': 'Duration and file identity are measured; filenames do not authenticate speaker, rights, or approval.'})
    with (OUT / 'audio-inventory.csv').open('w', newline='') as f:
        fields = ['path', 'bytes', 'sha256', 'duration_seconds', 'duration_method',
                  'sample_rate', 'channels', 'codec', 'measurement_status', 'ffprobe_status']
        w = csv.DictWriter(f, fields, extrasaction='ignore'); w.writeheader(); w.writerows(records)
    groups = {}
    for item in records:
        groups.setdefault(item['sha256'], []).append(item['path'])
    dump(MEASURE / 'duplicate-audio.json', {h: paths for h, paths in groups.items() if len(paths) > 1})

    # Compare the actual waveforms against the two locally documented recordings
    # and the existing Noir-labelled dry voice. Correlation is not speech recognition.
    refs = {
        'satie_kevin_macleod': '试听台/outputs/黑石试听台/第一期音源/已下载/01_Gymnopedie_No_1_Kevin_MacLeod_CC-BY-4.0.mp3',
        'moonlight_legousia': '试听台/outputs/黑石试听台/第一期音源/已下载/LEGOUSIA HYBRIDA - Mondschein sonata (Ludwig van beethoven cover).wav',
        'noir_labelled_dry_voice': '节目制作/outputs/暗地试播_20261124/暗地_纯人声.mp3',
    }
    targets = [x['path'] for x in records if
               '第001期-开场试剪/' in x['path'] or '暗地试播_20261124/' in x['path']
               or x['path'].endswith('.m4a') or 'continuous-test/' in x['path']]
    results = []
    decode_errors = []
    with tempfile.TemporaryDirectory(prefix='.decode-', dir=MEASURE) as td:
        cache = {}
        def decode(rel):
            if rel not in cache:
                dest = ROOT / rel
                if dest.suffix.lower() != '.wav':
                    dest = Path(td) / (hashlib.sha256(rel.encode()).hexdigest() + '.wav')
                    cmd = ['/usr/bin/afconvert', '-f', 'WAVE', '-d', 'LEI16', str(ROOT / rel), str(dest)]
                    try:
                        r = subprocess.run(cmd, capture_output=True, text=True, timeout=10)
                    except subprocess.TimeoutExpired:
                        decode_errors.append({'path':rel, 'status':'decode_timeout', 'command':cmd})
                        cache[rel] = None
                        return None
                    if r.returncode:
                        decode_errors.append({'path':rel, 'status':'decode_failed', 'command':cmd,
                                              'exit_code':r.returncode, 'stderr':r.stderr})
                        cache[rel] = None
                        return None
                with wave.open(str(dest), 'rb') as w:
                    # First 150 seconds include opening plus first complete Moonlight.
                    sr, channels = w.getframerate(), w.getnchannels()
                    samples = np.frombuffer(w.readframes(sr * 150), dtype='<i2').astype(np.float64)
                    samples = samples.reshape(-1, channels).mean(axis=1)
                    cache[rel] = np.interp(np.arange(int(len(samples)*8000/sr))*sr/8000,
                                          np.arange(len(samples)), samples)
            return cache[rel]
        for rel in targets:
            x = decode(rel)
            if x is None:
                continue
            for key, ref in refs.items():
                y = decode(ref)
                if y is None:
                    continue
                # 6s template after recording start; avoids MP3 priming silence.
                start = 8000 if key == 'noir_labelled_dry_voice' else 4 * 8000
                t = y[start:start + 6 * 8000].copy(); t -= t.mean()
                if len(x) < len(t):
                    continue
                n = 1 << (len(x) + len(t) - 2).bit_length()
                corr = np.fft.irfft(np.fft.rfft(x, n) * np.fft.rfft(t[::-1], n), n)
                corr = corr[len(t)-1:len(x)]
                cs = np.concatenate(([0.0], np.cumsum(x)))
                sq = np.concatenate(([0.0], np.cumsum(x*x)))
                energy = sq[len(t):] - sq[:-len(t)] - (cs[len(t):]-cs[:-len(t)])**2/len(t)
                denom = np.sqrt(np.maximum(energy, 0) * np.dot(t,t))
                coef = np.divide(corr, denom, out=np.zeros_like(corr), where=denom > 1e-9)
                i = int(np.argmax(np.abs(coef)))
                results.append({'target': rel, 'reference_key': key, 'reference': ref,
                                'template_reference_start_seconds': start/8000,
                                'template_duration_seconds': len(t)/8000,
                                'target_template_start_seconds': i/8000,
                                'inferred_recording_start_seconds': (i-start)/8000,
                                'correlation': float(coef[i]),
                                'strong_waveform_match': bool(abs(coef[i]) >= .5)})
    dump(MEASURE / 'waveform-comparisons.json', {
        'method': 'afconvert to native-rate PCM16; numpy mono average and interpolation to 8000 Hz; normalized sliding FFT correlation of six-second templates over first 150 s',
        'interpretation': '>=0.5 is an audit heuristic for shared recorded material, not formal recognition or voice/rights approval. No match does not prove absence.',
        'speech_transcribed': False, 'subjective_voice_approved': False,
        'decode_failures': decode_errors, 'results': results})
    print(json.dumps({'audio_files': len(records), 'unique_hashes': len(groups),
                      'measured': sum(x['duration_seconds'] is not None for x in records),
                      'comparisons': len(results)}, ensure_ascii=False))

if __name__ == '__main__':
    main()
