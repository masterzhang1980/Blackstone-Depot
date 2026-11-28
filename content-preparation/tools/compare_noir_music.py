"""Compare exposed music tails of existing Noir pilots to the local Satie source."""
from pathlib import Path
import json
import subprocess
import tempfile
import wave
import numpy as np

OUT = Path(__file__).resolve().parents[1]
ROOT = OUT.parents[1]
SOURCE = '试听台/outputs/黑石试听台/第一期音源/已下载/01_Gymnopedie_No_1_Kevin_MacLeod_CC-BY-4.0.mp3'
PILOTS = ['节目制作/outputs/暗地试播_20261124/暗地_钢琴自动避让版.mp3',
          '节目制作/outputs/暗地试播_20261124/暗地_钢琴试播.mp3']

def main():
    results = []
    with tempfile.TemporaryDirectory(prefix='.music-compare-', dir=OUT/'measurements') as td:
        def decode(rel, label):
            dst = Path(td)/(label+'.wav')
            subprocess.run(['/usr/bin/afconvert',str(ROOT/rel),str(dst),'-f','WAVE','-d','LEI16'],
                           check=True, capture_output=True, timeout=15)
            with wave.open(str(dst),'rb') as w:
                sr, ch = w.getframerate(), w.getnchannels()
                a = np.frombuffer(w.readframes(w.getnframes()),dtype='<i2').astype(float).reshape(-1,ch).mean(axis=1)
            return np.interp(np.arange(int(len(a)*8000/sr))*sr/8000, np.arange(len(a)),a)
        x = decode(SOURCE,'source')
        for j,rel in enumerate(PILOTS):
            a = decode(rel,str(j))
            # The common dry voice starts at 1.85s and ends around 17.68s.
            # Compare four seconds after it, rather than a speech-covered piano template.
            t = a[18*8000:22*8000].copy();t-=t.mean()
            n=1<<(len(x)+len(t)-2).bit_length()
            c=np.fft.irfft(np.fft.rfft(x,n)*np.fft.rfft(t[::-1],n),n)[len(t)-1:len(x)]
            cs=np.r_[0,np.cumsum(x)];sq=np.r_[0,np.cumsum(x*x)]
            e=sq[len(t):]-sq[:-len(t)]-(cs[len(t):]-cs[:-len(t)])**2/len(t)
            d=np.sqrt(np.maximum(e,0)*np.dot(t,t))
            k=np.divide(c,d,out=np.zeros_like(c),where=d>1e-9);i=int(np.argmax(np.abs(k)))
            results.append({'pilot':rel,'reference':SOURCE,'pilot_template_seconds':[18,22],
                            'reference_match_start_seconds':i/8000,'correlation':float(k[i]),
                            'strong_waveform_match':bool(abs(k[i])>=.5)})
    (OUT/'measurements/noir-satie-tail-comparisons.json').write_text(json.dumps({
        'method':'afconvert PCM decode; mono 8000 Hz interpolation; normalized sliding FFT correlation',
        'scope':'Shared recorded material only; not speech transcription, voice consent or formal listening acceptance.',
        'results':results},ensure_ascii=False,indent=2)+'\n')
    print(json.dumps(results,ensure_ascii=False))

if __name__=='__main__':main()
