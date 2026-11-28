"""Offline Episode 001 drafts and opening auditions. Default dry-run.

No download, approval inference, app integration, upload or publication.
Paths in the JSON manifest are relative to the project root, never URLs.
"""
import argparse
from datetime import datetime
import hashlib
import json
import math
from pathlib import Path
import re
import subprocess
import sys
import tempfile

OUT = Path(__file__).resolve().parents[1]
ROOT = OUT.parents[1]
FFMPEG = ROOT / 'blackstone-v2/native-app/.toolchain/audio-python/imageio_ffmpeg/binaries/ffmpeg-macos-x86_64-v9.0.2'
TRACKS = ['rock-1', 'rock-2', 'rock-3', 'rock-4', 'rock-5', 'rock-8', 'rock-9',
          'rock-10', 'rock-6', 'rock-12', 'rock-19', 'rock-11', 'rock-13', 'rock-7']
NARRATIONS = ['n-opening', 'n-satie-intro', 'n-closing']
RATE = 48000
EXTENSIONS = {'.wav', '.mp3', '.m4a', '.flac', '.aif', '.aiff', '.ogg', '.opus', '.aac'}


def sha(path):
    h = hashlib.sha256()
    with path.open('rb') as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b''):
            h.update(chunk)
    return h.hexdigest()


def save(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2, allow_nan=False) + '\n')


def local_path(value, base=ROOT):
    if not isinstance(value, str) or not value or Path(value).is_absolute():
        raise ValueError('Expected a nonempty project-relative path')
    path = (base / value).resolve()
    if not path.is_relative_to(base.resolve()):
        raise ValueError('Path escapes its allowed directory')
    return path


def number(value, minimum=0, maximum=86400):
    return type(value) in (int, float) and math.isfinite(value) and minimum <= value <= maximum


def issue(errors, code, subject, detail):
    errors.append({'code': code, 'subject': subject, 'detail': detail})


def evidence(entries, errors, subject):
    """Verify supplied provenance files; never require new editorial receipts."""
    if not entries:
        return
    if not isinstance(entries, list):
        issue(errors, 'source_evidence_invalid', subject, 'Source evidence must be a list.')
        return
    for item in entries:
        try:
            path = local_path(item.get('path'))
            if not path.is_file() or sha(path) != item.get('sha256'):
                raise ValueError('Evidence missing or hash mismatch')
        except (ValueError, AttributeError, OSError) as exc:
            issue(errors, 'source_evidence_invalid', subject, str(exc))


def check_structure(manifest, errors):
    if manifest.get('schema_version') != 1:
        issue(errors, 'schema_version', 'manifest', 'Expected schema_version 1.')
    programme = manifest.get('programme', {})
    audition = manifest.get('scope') == 'opening_audition'
    if manifest.get('scope', 'programme') not in ('programme', 'opening_audition'):
        issue(errors, 'invalid_scope', 'manifest', 'Expected programme or opening_audition.')
    tracks = ['rock-1'] if audition else TRACKS
    narrations = ['n-noir-opening'] if audition else NARRATIONS
    if programme.get('id') != 'blackstone-001' or programme.get('track_ids') != tracks:
        issue(errors, 'programme_sequence', 'programme', 'Exactly the confirmed 14-track sequence is required: Satie first; rock-15 removed.')
    if programme.get('required_narration_asset_ids') != narrations:
        issue(errors, 'required_narration', 'programme', 'Opening, Satie intro and closing slots must remain required.')
    assets = manifest.get('assets')
    if not isinstance(assets, dict):
        raise ValueError('assets must be an object keyed by asset id')
    for key, asset in assets.items():
        if not re.fullmatch(r'[a-zA-Z][a-zA-Z0-9_-]{0,63}', key) or not isinstance(asset, dict):
            raise ValueError('Invalid asset id or asset object')
        if asset.get('kind') not in ('music', 'narration', 'reference'):
            issue(errors, 'asset_kind', key, 'Expected music, narration or reference.')
    for key in tracks + narrations:
        expected = 'music' if key in tracks else 'narration'
        if key not in assets or assets[key].get('kind') != expected:
            issue(errors, 'required_asset_slot', key, 'Required asset slot missing or wrong kind.')
    cues = manifest.get('cues')
    if not isinstance(cues, list) or not all(isinstance(c, dict) for c in cues):
        raise ValueError('cues must be a list of objects')
    ids = [c.get('id') for c in cues]
    if not all(isinstance(x, str) and re.fullmatch(r'[a-zA-Z][a-zA-Z0-9_-]{0,63}', x) for x in ids) or len(set(ids)) != len(ids):
        raise ValueError('Cue ids must be valid and unique')
    refs = [c.get('asset_id') for c in cues]
    for key in tracks + narrations:
        if refs.count(key) != 1:
            issue(errors, 'required_cue_count', key, 'Exactly one cue is required for this programme asset.')
    for c in cues:
        asset = assets.get(c.get('asset_id'), {})
        if not asset or asset.get('kind') == 'reference':
            issue(errors, 'invalid_cue_asset', c['id'], 'Unknown or reference-only asset cannot be rendered.')
        if asset.get('kind') == 'music' and c.get('asset_id') not in tracks:
            issue(errors, 'unexpected_music', c['id'], 'Substitute or additional music is not permitted.')
    return assets, cues


def measure(path, binary, log_dir, key):
    """Entire source decode to streaming PCM; loudnorm input measurements only."""
    prefix = [str(binary), '-hide_banner', '-nostdin', '-xerror', '-err_detect', 'explode',
              '-protocol_whitelist', 'file,pipe', '-i', str(path), '-map', '0:a:0', '-vn', '-sn', '-dn']
    decode = prefix + ['-ar', str(RATE), '-ac', '2', '-c:a', 'pcm_s16le', '-f', 's16le', 'pipe:1']
    h, byte_count = hashlib.sha256(), 0
    log_dir.mkdir(parents=True, exist_ok=True)
    with (log_dir / (key + '-decode.log')).open('wb') as log:
        process = subprocess.Popen(decode, stdout=subprocess.PIPE, stderr=log)
        try:
            for chunk in iter(lambda: process.stdout.read(1024 * 1024), b''):
                h.update(chunk)
                byte_count += len(chunk)
        finally:
            process.stdout.close()
            code = process.wait()
    if code or byte_count == 0 or byte_count % 4:
        raise ValueError(f'Complete PCM decode failed (exit {code}); see {key}-decode.log')
    command = prefix + ['-af', 'loudnorm=I=-16:TP=-1.5:LRA=11:print_format=json', '-f', 'null', '-']
    result = subprocess.run(command, capture_output=True, text=True, timeout=900)
    (log_dir / (key + '-loudnorm.log')).write_text(result.stderr)
    if result.returncode:
        raise ValueError(f'Loudness analysis failed (exit {result.returncode}).')
    raw = json.loads(result.stderr[result.stderr.rfind('{'):result.stderr.rfind('}') + 1])
    def finite(field):
        value = float(raw[field])
        return value if math.isfinite(value) else None
    return {'decode_complete': True, 'decode_exit_code': code, 'decode_command': decode,
            'analysis_pcm_rate_hz': RATE, 'analysis_pcm_channels': 2, 'decoded_frames': byte_count // 4,
            'decoded_duration_seconds': byte_count / (4 * RATE), 'decoded_pcm_sha256': h.hexdigest(),
            'pcm_saved': False, 'integrated_lufs': finite('input_i'), 'true_peak_dbtp': finite('input_tp'),
            'loudness_range_lu': finite('input_lra'), 'loudnorm_command': command,
            'loudnorm_input': {k: v for k, v in raw.items() if k.startswith('input_')},
            'scope': 'Complete independent source; resampled decode frame count; no exported normalization.'}


def audit_assets(assets, cues, binary, log_dir, errors):
    used = {c.get('asset_id') for c in cues}
    results, cache = {}, {}
    for key, asset in assets.items():
        required = key in used
        row = {'required_for_render': required, 'path': asset.get('path'),
               'expected_sha256': asset.get('sha256'),
               'rights_status': asset.get('rights_status', 'not_recorded'),
               'local_use': asset.get('local_use', 'supplied_project_asset'), 'measurement': None}
        results[key] = row
        # Rights/publication review is recorded separately from authorized local work.
        try:
            path = local_path(asset.get('path'))
            if not path.is_file() or path.suffix.lower() not in EXTENSIONS:
                raise ValueError('Source file missing or unsupported audio extension')
        except (ValueError, OSError) as exc:
            if required:
                issue(errors, 'asset_missing', key, str(exc))
            row['status'] = 'missing'
            continue
        before = sha(path)
        row.update(actual_sha256=before, bytes=path.stat().st_size)
        if not re.fullmatch(r'[0-9a-f]{64}', str(asset.get('sha256', ''))) or before != asset.get('sha256'):
            issue(errors, 'asset_hash_mismatch', key, 'Source SHA-256 is absent or does not match; never update it automatically as approval.')
        # Preserve and verify existing source documentation when supplied.
        if asset.get('source_evidence'):
            evidence(asset['source_evidence'], errors, key + '.source_evidence')
        try:
            cache_key = (str(path), before)
            if cache_key not in cache:
                cache[cache_key] = measure(path, binary, log_dir, key)
            row['measurement'] = cache[cache_key]
            row['status'] = 'measured'
            if required and row['measurement']['integrated_lufs'] is None:
                issue(errors, 'unmeasurable_loudness', key, 'Silent/invalid input loudness cannot pass formal render.')
        except (ValueError, OSError, subprocess.SubprocessError, KeyError) as exc:
            row['status'] = 'measurement_failed'
            issue(errors, 'measurement_failed', key, str(exc))
        if sha(path) != before:
            issue(errors, 'source_changed', key, 'Source changed while measuring.')
    return results


def resolve_timeline(manifest, assets, audits, errors):
    resolved = []
    for cue in manifest['cues']:
        key, cid = cue.get('asset_id'), cue['id']
        asset = assets.get(key, {})
        measured = audits.get(key, {}).get('measurement') or {}
        source_length = measured.get('decoded_duration_seconds')
        start, source_in = cue.get('timeline_start_seconds'), cue.get('source_in_seconds')
        full = cue.get('play_full_source')
        duration = source_length if full is True else cue.get('duration_seconds')
        if full is True and cue.get('duration_seconds') is not None:
            issue(errors, 'ambiguous_duration', cid, 'Full-source cue must leave duration_seconds null.')
        if manifest.get('scope', 'programme') == 'programme' and asset.get('kind') == 'music' and (full is not True or source_in != 0):
            issue(errors, 'music_truncated', cid, 'The confirmed programme requires complete songs from source start.')
        if not number(start) or not number(source_in) or not number(duration, .001):
            issue(errors, 'cue_timing_unresolved', cid, 'Start, source-in and actual duration must be finite nonnegative numbers; no duration is invented.')
            continue
        if source_length is None or source_in + duration > source_length + 1 / RATE:
            issue(errors, 'cue_out_of_bounds', cid, 'Cue exceeds the measured source or source measurement is missing.')
            continue
        gain = cue.get('gain_db')
        fade_in, fade_out = cue.get('fade_in_seconds'), cue.get('fade_out_seconds')
        if not number(gain, -60, 12) or not number(fade_in) or not number(fade_out) or fade_in + fade_out > duration:
            issue(errors, 'cue_gain_or_fade', cid, 'Gain/fades are invalid or fades exceed cue duration.')
            continue
        resolved.append(dict(cue, kind=asset.get('kind'), resolved_duration_seconds=duration,
                             end_seconds=start + duration, ducks=[]))
    music = sorted((c for c in resolved if c['kind'] == 'music'), key=lambda c: c['timeline_start_seconds'])
    expected_tracks = ['rock-1'] if manifest.get('scope') == 'opening_audition' else TRACKS
    if [c['asset_id'] for c in music] != expected_tracks:
        issue(errors, 'timeline_music_order', 'timeline', 'Actual resolved music timing must preserve all 14 tracks in the approved order.')
    openings = [c for c in resolved if c['asset_id'] == 'n-opening']
    closings = [c for c in resolved if c['asset_id'] == 'n-closing']
    intros = [c for c in resolved if c['asset_id'] == 'n-satie-intro']
    if music and openings and openings[0]['timeline_start_seconds'] > music[0]['timeline_start_seconds']:
        issue(errors, 'opening_after_music', 'n-opening', 'Opening must begin before or at first music cue.')
    if music and intros and intros[0]['timeline_start_seconds'] >= music[0]['end_seconds']:
        issue(errors, 'intro_after_first_song', 'n-satie-intro', 'Satie introduction must occur before first song ends.')
    if music and closings and closings[0]['timeline_start_seconds'] < music[-1]['end_seconds']:
        issue(errors, 'closing_before_music_end', 'n-closing', 'Closing follows the final song and its tail.')
    approvals = manifest.get('overlaps', [])
    if not isinstance(approvals, list) or not all(isinstance(a, dict) for a in approvals):
        raise ValueError('overlaps must be a list of objects')
    cue_ids, by_pair = {c['id'] for c in manifest['cues']}, {}
    for a in approvals:
        pair = a.get('cue_ids', [])
        if not isinstance(pair, list) or len(pair) != 2 or len(set(pair)) != 2 or not set(pair) <= cue_ids:
            issue(errors, 'invalid_overlap_pair', 'overlaps', 'Overlap must name two distinct existing cue ids.')
            continue
        key = frozenset(pair)
        if key in by_pair:
            issue(errors, 'duplicate_overlap_pair', 'overlaps', 'Duplicate pair settings are ambiguous.')
        by_pair[key] = a
    overlaps = []
    for i, left in enumerate(resolved):
        for right in resolved[i + 1:]:
            start = max(left['timeline_start_seconds'], right['timeline_start_seconds'])
            end = min(left['end_seconds'], right['end_seconds'])
            if end - start <= .5 / RATE:
                continue
            pair = [left['id'], right['id']]
            overlap = {'cue_ids': pair, 'start_seconds': start, 'end_seconds': end, 'configured': False}
            overlaps.append(overlap)
            if {left['kind'], right['kind']} != {'music', 'narration'}:
                issue(errors, 'forbidden_overlap', '/'.join(pair), 'Music/music and narration/narration overlaps are refused; no implicit crossfade.')
                continue
            a = by_pair.get(frozenset(pair), {})
            duration = end - start
            if (not number(a.get('music_duck_db'), -60, -.01)
                    or not number(a.get('attack_seconds', .6), 0, 10)
                    or not number(a.get('release_seconds', 1.6), 0, 10)):
                issue(errors, 'overlap_unconfigured', '/'.join(pair), 'Set negative music_duck_db and valid attack/release seconds for narration/music overlap.')
                continue
            overlap['configured'] = True
            music_cue = left if left['kind'] == 'music' else right
            music_cue['ducks'].append({'start': start - music_cue['timeline_start_seconds'],
                                     'end': end - music_cue['timeline_start_seconds'], 'db': a['music_duck_db'],
                                     'attack': a.get('attack_seconds', .6), 'release': a.get('release_seconds', 1.6)})
    return resolved, overlaps


def build_graph(cues):
    """All values are validated numbers; no paths or user filter expressions."""
    parts = []
    for i, c in enumerate(cues):
        start = round(c['source_in_seconds'] * RATE)
        count = round(c['resolved_duration_seconds'] * RATE)
        chain = [f'[{i}:a:0]aresample={RATE}', 'aformat=sample_fmts=fltp:channel_layouts=stereo',
                 f'atrim=start_sample={start}:end_sample={start + count}', 'asetpts=PTS-STARTPTS',
                 f'volume={c["gain_db"]:.9f}dB']
        if c['fade_in_seconds']:
            chain.append(f'afade=t=in:st=0:d={c["fade_in_seconds"]:.9f}')
        if c['fade_out_seconds']:
            chain.append(f'afade=t=out:st={c["resolved_duration_seconds"]-c["fade_out_seconds"]:.9f}:d={c["fade_out_seconds"]:.9f}')
        for duck in c['ducks']:
            s, e = duck['start'], duck['end']
            level = 10**(duck['db']/20)
            a = min(s, duck.get('attack', .6))
            r = duck.get('release', 1.6)
            attack = f'{1-level:.9f}*(1+cos(PI*(t-{s-a:.9f})/{a:.9f}))/2+{level:.9f}' if a else str(level)
            release = f'{level:.9f}+{1-level:.9f}*(1-cos(PI*(t-{e:.9f})/{r:.9f}))/2' if r else '1'
            env = f'if(lt(t,{s-a:.9f}),1,if(lt(t,{s:.9f}),{attack},if(lte(t,{e:.9f}),{level:.9f},if(lt(t,{e+r:.9f}),{release},1))))'
            chain.append(f"volume='{env}':eval=frame")
        chain.append(f'adelay={round(c["timeline_start_seconds"] * RATE)}S:all=1[a{i}]')
        parts.append(','.join(chain))
    labels = ''.join(f'[a{i}]' for i in range(len(cues)))
    total_frames = max(round(c['end_seconds'] * RATE) for c in cues)
    parts.append(f'{labels}amix=inputs={len(cues)}:duration=longest:dropout_transition=0:normalize=0,atrim=end_sample={total_frames},asetpts=PTS-STARTPTS[mix]')
    return ';\n'.join(parts)


def render(manifest, cues, audits, binary, destination, report):
    """Local draft only. Atomic output folder, never overwrite."""
    if destination.exists():
        raise ValueError('Output directory exists; choose a fresh directory (no overwrite).')
    destination.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='.assembly-', dir=destination.parent) as tmp:
        work = Path(tmp)
        graph = work/'filtergraph.txt'
        graph.write_text(build_graph(cues) + '\n')
        command = [str(binary), '-hide_banner', '-nostdin', '-n', '-xerror']
        for c in cues:
            asset = manifest['assets'][c['asset_id']]
            path = local_path(asset['path'])
            if sha(path) != audits[c['asset_id']]['actual_sha256']:
                raise ValueError('Source hash changed before render.')
            command += ['-err_detect', 'explode', '-protocol_whitelist', 'file,pipe', '-i', str(path)]
        audition = manifest.get('scope') == 'opening_audition'
        stem = 'episode-001-satie-noir-INTERNAL-AUDITION' if audition else 'episode-001-production-candidate'
        master = work/(stem+'.wav')
        command += ['-filter_complex', graph.read_text(), '-map', '[mix]', '-map_metadata', '-1',
                    '-map_chapters', '-1', '-ar', str(RATE), '-ac', '2', '-c:a', 'pcm_s24le', str(master)]
        r = subprocess.run(command, capture_output=True, text=True, timeout=7200)
        (work/'render.log').write_text(r.stderr)
        if r.returncode:
            raise ValueError('FFmpeg mix failed: ' + r.stderr[-1500:])
        mp3 = work/(stem+'.mp3')
        encode = [str(binary), '-hide_banner', '-nostdin', '-n', '-xerror', '-i', str(master),
                  '-map_metadata', '-1', '-map_chapters', '-1', '-c:a', 'libmp3lame', '-b:a', '320k',
                  '-metadata', 'title=Episode 001 | INTERNAL AUDITION | NOT FORMAL' if audition else 'title=Episode 001 | LOCAL DRAFT | NOT PUBLISHED',
                  '-metadata', 'artist=Noir / Blackstone Radio',
                  '-metadata', 'comment=Internal local draft. Satie recording: Kevin MacLeod (incompetech.com), CC BY 4.0. See assembly-manifest-snapshot.json for provenance and edits.', str(mp3)]
        e = subprocess.run(encode, capture_output=True, text=True, timeout=7200)
        (work/'encode.log').write_text(e.stderr)
        if e.returncode:
            raise ValueError('MP3 encoding failed: ' + e.stderr[-1500:])
        outputs = []
        for key, path in [('master', master), ('mp3', mp3)]:
            measured = measure(path, binary, work/'measurements', key)
            outputs.append({'file': path.name, 'sha256': sha(path), 'bytes': path.stat().st_size, 'measurement': measured})
        for key, asset in manifest['assets'].items():
            if audits[key].get('actual_sha256') and sha(local_path(asset['path'])) != audits[key]['actual_sha256']:
                raise ValueError('Source hash changed during render; output discarded.')
        result = {'status': 'internal_opening_audition' if audition else 'local_programme_draft_requires_listening_review',
                  'scope': manifest.get('scope', 'programme'), 'official': False, 'published': False,
                  'formal_listening_approved': False, 'stage_ready': False,
                  'publication_review': manifest.get('publication_review', {'ready':False,'final_listening_review':'pending'}),
                  'manifest_sha256': report['manifest_sha256'], 'ffmpeg_sha256': report['ffmpeg_sha256'],
                  'commands': [command, encode], 'outputs': outputs,
                  'note': 'No automatic normalization, final listening sign-off, upload or app registration. WAV preserves assembly without further lossy encoding; lossy sources are not restored.'}
        save(work/'render-manifest.json', result)
        save(work/'assembly-manifest-snapshot.json', manifest)
        work.rename(destination)
    return result


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--manifest', type=Path, default=OUT/'assembly-manifest.json')
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument('--dry-run', action='store_true', help='Validate and measure; no audio output (default).')
    mode.add_argument('--render', action='store_true', help='Render a local draft after technical asset/hash/cue validation; never publish.')
    parser.add_argument('--report', type=Path, default=OUT/'reports/assembly-dry-run.json')
    parser.add_argument('--output-dir', type=Path, default=OUT/'renders/episode-001-candidate')
    args = parser.parse_args(argv)
    errors, report = [], {'mode': 'render' if args.render else 'dry-run', 'published': False,
                          'generated_at': datetime.now().astimezone().isoformat()}
    try:
        manifest_path, report_path, output = args.manifest.resolve(), args.report.resolve(), args.output_dir.resolve()
        if not manifest_path.is_relative_to(OUT) or not report_path.is_relative_to(OUT/'reports') or report_path.suffix != '.json':
            raise ValueError('Manifest must be inside content-preparation; report must be JSON inside content-preparation/reports.')
        if not output.is_relative_to(OUT/'renders') or output == (OUT/'renders').resolve():
            raise ValueError('Render output must be a new subdirectory of content-preparation/renders.')
        report.update(manifest=str(manifest_path), manifest_sha256=sha(manifest_path),
                      ffmpeg=str(FFMPEG), ffmpeg_sha256=sha(FFMPEG))
        manifest = json.loads(manifest_path.read_text())
        report['scope'] = manifest.get('scope', 'programme')
        report['publication_review'] = manifest.get('publication_review', {'ready':False,'final_listening_review':'pending'})
        assets, cues = check_structure(manifest, errors)
        version = subprocess.run([str(FFMPEG), '-version'], capture_output=True, text=True, check=True)
        report['ffmpeg_version'] = version.stdout.splitlines()[0]
        log_dir = report_path.parent/(report_path.stem+'.logs')
        audited = audit_assets(assets, cues, FFMPEG, log_dir, errors)
        resolved, overlaps = resolve_timeline(manifest, assets, audited, errors)
        report.update(assets=audited, resolved_cues=resolved, overlaps=overlaps,
                      planned_duration_seconds=max((c['end_seconds'] for c in resolved), default=None),
                      planned_duration_complete=len(resolved)==len(cues),
                      note='Authorized local drafts need no new editorial approval receipts. Technical validation is separate from publication rights and final listening review.')
        if not errors and args.render:
            report['render_result'] = render(manifest, resolved, audited, FFMPEG, output, report)
    except (ValueError, OSError, KeyError, TypeError, AttributeError, subprocess.SubprocessError) as exc:
        issue(errors, 'pipeline_error', 'pipeline', str(exc))
    report.update(validation_passed=not errors, render_allowed=not errors,
                  audio_rendered='render_result' in report, stage_ready=False, errors=errors)
    # Never write a report if its path failed the containment check.
    if args.report.resolve().is_relative_to(OUT/'reports') and args.report.suffix == '.json':
        save(args.report.resolve(), report)
    print(json.dumps({'status':'blocked' if errors else ('candidate_rendered' if args.render else 'validated'),
                      'error_count':len(errors), 'existing_sources_measured':sum(bool(a.get('measurement')) for a in report.get('assets',{}).values()),
                      'audio_rendered':report['audio_rendered'], 'stage_ready':False,
                      'report':str(args.report.resolve())}, ensure_ascii=False))
    return 2 if errors else 0


if __name__ == '__main__':
    sys.exit(main())
