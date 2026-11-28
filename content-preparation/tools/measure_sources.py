"""Measure complete existing source files; never mix, normalize or save audio."""
from pathlib import Path
from datetime import datetime
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
import subprocess

OUT = Path(__file__).resolve().parents[1]
ROOT = OUT.parents[1]
BIN = ROOT/'blackstone-v2/native-app/.toolchain/audio-python/imageio_ffmpeg/binaries/ffmpeg-macos-x86_64-v9.0.2'
SOURCES = {
    'satie-complete': '试听台/outputs/黑石试听台/第一期音源/已下载/01_Gymnopedie_No_1_Kevin_MacLeod_CC-BY-4.0.mp3',
    'noir-dry-complete': '节目制作/outputs/暗地试播_20261124/暗地_纯人声.mp3',
}

def measure(item):
    key, rel = item
    source = ROOT/rel
    before = hashlib.sha256(source.read_bytes()).hexdigest()
    prefix = [str(BIN), '-hide_banner', '-nostdin', '-xerror', '-err_detect', 'explode', '-i', str(source), '-map', '0:a:0', '-vn', '-sn', '-dn']
    decode = prefix+['-c:a','pcm_s16le','-f','s16le','pipe:1']
    d = subprocess.run(decode, capture_output=True, check=True)
    (OUT/'measurements'/f'{key}-decode.log').write_bytes(d.stderr)
    # Both sources have independently measured 44.1 kHz stereo native streams;
    # no -ar/-ac conversion is requested. Verify the reported output stream.
    assert b'44100 Hz, stereo, s16' in d.stderr, d.stderr
    assert len(d.stdout) % 4 == 0
    samples = len(d.stdout)//4
    pcm_hash = hashlib.sha256(d.stdout).hexdigest()
    loudness = prefix+['-af','loudnorm=I=-16:TP=-1.5:LRA=11:print_format=json','-f','null','-']
    m = subprocess.run(loudness, capture_output=True, text=True, check=True)
    (OUT/'measurements'/f'{key}-loudnorm.log').write_text(m.stderr)
    raw = json.loads(m.stderr[m.stderr.rfind('{'):m.stderr.rfind('}')+1])
    after = hashlib.sha256(source.read_bytes()).hexdigest()
    assert before == after
    return {'key':key,'source':rel,'source_sha256':before,'source_bytes':source.stat().st_size,
            'scope':'Entire source file, no trim or concatenation; not a full programme',
            'decode':{'command':decode,'exit_code':d.returncode,'error_policy':'-xerror -err_detect explode',
                      'sample_rate_hz':44100,'channels':2,'pcm_encoding':'signed little-endian 16-bit',
                      'pcm_bytes':len(d.stdout),'decoded_frames':samples,'decoded_duration_seconds':samples/44100,
                      'decoded_pcm_sha256':pcm_hash,'pcm_saved':False,'log':f'{key}-decode.log'},
            'loudness':{'command':loudness,'exit_code':m.returncode,
                        'integrated_lufs':float(raw['input_i']), 'true_peak_dbtp':float(raw['input_tp']),
                        'loudness_range_lu':float(raw['input_lra']), 'threshold_lufs':float(raw['input_thresh']),
                        'raw_filter_result':raw,'log':f'{key}-loudnorm.log',
                        'method':'FFmpeg loudnorm input_* measurements over complete native stereo source; true peak uses loudnorm oversampling.',
                        'interpretation':'Input measurements only. Output/target values in raw log describe a discarded null-sink analysis pass, not an exported normalized file.'},
            'source_unchanged':before==after}

def main():
    v = subprocess.run([str(BIN),'-version'],capture_output=True,text=True,check=True)
    (OUT/'measurements/ffmpeg-version.log').write_text(v.stdout+v.stderr)
    with ThreadPoolExecutor(max_workers=2) as pool:
        results=list(pool.map(measure,SOURCES.items()))
    data={'measured_at':datetime.now().astimezone().isoformat(),
          'binary':str(BIN),'binary_sha256':hashlib.sha256(BIN.read_bytes()).hexdigest(),
          'version':v.stdout.splitlines()[0],'ffprobe_used':False,'assets':results,
          'formal_episode_complete':False,'programme_loudness_lufs':None,
          'voice_wording_or_delivery_approved':False,'audio_exported':False}
    (OUT/'measurements/source-audio-measurements.json').write_text(json.dumps(data,ensure_ascii=False,indent=2)+'\n')
    print(json.dumps([{'key':r['key'],'seconds':r['decode']['decoded_duration_seconds'],
                       'integrated_lufs':r['loudness']['integrated_lufs'],
                       'true_peak_dbtp':r['loudness']['true_peak_dbtp']} for r in results],indent=2))

if __name__=='__main__':main()
