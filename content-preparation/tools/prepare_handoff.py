"""Build a local editorial handoff using project evidence and completed inventory."""
from pathlib import Path
from datetime import datetime
import hashlib
import json
import shutil
from PIL import Image, ImageDraw, ImageFont

OUT = Path(__file__).resolve().parents[1]
ROOT = OUT.parents[1]

def read(rel):
    return json.loads((ROOT / rel).read_text())

def write(name, data):
    (OUT / name).write_text(json.dumps(data, ensure_ascii=False, indent=2) + '\n')

def sha(p):
    return hashlib.sha256(p.read_bytes()).hexdigest()

def main():
    evidence = [
        '试听台/outputs/黑石试听台/第一期试听交接.json',
        '试听台/outputs/黑石试听台/第一期合成清单.json',
        '试听台/outputs/黑石试听台/第一期音源/第一期音源取得清单.json',
        '试听台/outputs/黑石试听台/第一期音源/来源与使用署名.md',
        '试听台/work/incompetech-track.html',
        '试听台/work/incompetech-pieces.json',
        '音频制作/第001期-开场试剪/第一期主持人台本-审阅稿.md',
        '音频制作/第001期-开场试剪/分段制作单.md',
        '音频制作/第001期-开场试剪/黑石电台-口播声音标准-M候选.md',
        '音频制作/参考音色试配/试配.py',
        '音频制作/能力评估/2026-11-14/test_results.json',
        '节目制作/outputs/免费选曲试听/曲目与来源.md',
        '节目制作/outputs/免费选曲试听/人声穿插版/曲序与署名.md',
        '节目制作/outputs/暗地试播_20261124/个人电台上传指南.md',
        '节目制作/outputs/海外版口播/黑石电台_海外版_固定片头片尾.txt',
        '节目制作/outputs/海外版口播/暗地_三种情绪的双语片头片尾_录音稿.txt',
        '节目制作/outputs/海外版口播/夜里的另一面_海外版_十首录音台本.txt',
        'blackstone-v2/docs/source/节目分期方案.json',
        'blackstone-v2/docs/节目分期与歌单.md',
        'blackstone-v2/docs/封面素材来源.md',
        'blackstone-v2/docs/deployment/app-release-readiness.md',
    ]
    doc_index = []
    for rel in evidence:
        src = ROOT / rel
        dst = OUT / 'evidence' / 'documents' / rel
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(src, dst)
        doc_index.append({'source': rel, 'snapshot': str(dst.relative_to(OUT)),
                          'bytes': src.stat().st_size, 'sha256': sha(src)})
    write('evidence/document-index.json', doc_index)
    inv = read('blackstone-v2/content-preparation/audio-inventory.json')
    assets = {a['path']: a for a in inv['assets']}
    preserve = {'schema_version': 1, 'status': 'references_only_no_audio_transcoding',
                'meaning_zh': '保留原始字节、实际编码及哈希；未创建整期无损母带。MP3 转 WAV 不会恢复有损信息。',
                'meaning_en': 'References preserve original byte identity and codec. No episode lossless master exists; MP3 decoding is not restoration.',
                'audio_files_copied': 0, 'original_files': [
                    {k: a[k] for k in ['path', 'sha256', 'bytes', 'duration_seconds', 'codec']}
                    for a in inv['assets']]}
    write('source-preservation-manifest.json', preserve)
    assembly = read('试听台/outputs/黑石试听台/第一期合成清单.json')
    handoff = read('试听台/outputs/黑石试听台/第一期试听交接.json')
    plan = read('blackstone-v2/docs/source/节目分期方案.json')['channels']['blackstone']['episodes'][0]
    # Current explicit user instruction supersedes the retained historical plan.
    selected_ids = [tid for tid in plan['trackIds'] if tid != 'rock-15']
    assert selected_ids[0] == 'rock-1' and len(selected_ids) == 14
    measurements = read('blackstone-v2/content-preparation/measurements/source-audio-measurements.json')
    measured = {a['key']:a for a in measurements['assets']}
    source_table = read('试听台/outputs/黑石试听台/第一期音源/第一期音源取得清单.json')
    assembled_ids = [s['trackId'] for s in assembly['sequence'] if s['type'] == 'music']
    satie = '试听台/outputs/黑石试听台/第一期音源/已下载/01_Gymnopedie_No_1_Kevin_MacLeod_CC-BY-4.0.mp3'
    voice = '节目制作/outputs/暗地试播_20261124/暗地_纯人声.mp3'
    tracks = []
    for pos, tid in enumerate(selected_ids, 1):
        t = handoff['tracks'][tid]
        rows = [r for r in source_table if r['歌曲'].casefold() == t['title'].casefold()]
        tracks.append({
            'programme_position': pos, 'track_id': tid, 'title': t['title'], 'artist': t['artist'],
            'in_14_track_assembly': tid in assembled_ids,
            'local_audio': {k: assets[satie][k] for k in ['path','bytes','sha256','duration_seconds','duration_method','codec']} if tid == 'rock-1' else None,
            'recording_candidate': 'Kevin MacLeod / USUAN1100787' if tid == 'rock-1' else (rows[0]['候选专辑或版本'] if rows else t.get('source',{}).get('album')),
            'recording_status': 'user_supplied_for_local_edit' if tid == 'rock-1' else 'missing_source',
            'rights_evidence': 'Local attribution note + cached official page template + pieces metadata + matching source SHA-256' if tid == 'rock-1' else 'No redistribution evidence located in project files',
            'rights_status': 'documented_CC_BY_4_0_attribution_required' if tid == 'rock-1' else 'unresolved',
            'source_duration_seconds': assets[satie]['duration_seconds'] if tid == 'rock-1' else None,
            'complete_source_measurement': measured['satie-complete'] if tid == 'rock-1' else None,
            'catalog_duration_is_not_a_local_measurement': True,
        })
    write('track-readiness.json', {'status': 'user_confirmed_14_track_sequence', 'sequence_approved': True,
                                  'decision_source': 'Explicit user instruction: first Satie; remove later second Bob Dylan (Knockin on Heaven\'s Door).',
                                  'track_count':14, 'excluded_track_ids':['rock-15'], 'tracks': tracks})
    narrations = []
    for n, s in enumerate(assembly['sequence']):
        if s['type'] == 'narration':
            narrations.append({'source_sequence_index': n, 'role': s['role'], 'track_id': s.get('trackId'),
                               'text_zh_existing_draft': s['text'], 'recorded_file': None,
                               'editorial_status': 'existing_text_draft_not_yet_recorded_in_full', 'facts_and_recording_specific_claims': 'not reverified in this offline task'})
    write('narration-handoff.json', {
        'source': '试听台/outputs/黑石试听台/第一期合成清单.json',
        'host': {'zh': '暗地', 'en': 'Noir'},
        'voice_direction': {'zh': '像正常朋友聊天的男声，有情绪、有兴趣，正常音量；不播音、不刻意压嗓或耳语。',
                            'en': 'A natural male friend speaking with feeling and interest at normal volume. Conversational delivery; avoid an announcer cadence, forced low pitch or whispering.'},
        'existing_voice_reference': voice, 'voice_local_use_authorized': True, 'authorization_context': ['让小程序试一下把之前剪辑的暗地的录音放进去', '结合音乐衔接一下', '连起来听一下'],
        'speech_transcription_performed': False,
        'required_name_correction': 'Earlier English script says An Di. New English materials must use Noir; Existing Noir local recording use is authorized; full Episode 001 narration has not been transcribed/assembled.',
        'programme_track_count':14,
        'excluded_track_note': "rock-15 / Knockin' on Heaven's Door was explicitly removed by the user; no intro or audio is required for it.",
        'complete_dry_source_measurement': measured['noir-dry-complete'],
        'narrations': narrations})
    cover = OUT / 'covers/episode-001-number-draft.svg'
    cover.write_text('''<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="1600" viewBox="0 0 1600 1600">
<rect width="1600" height="1600" fill="#181817"/>
<rect x="96" y="96" width="1408" height="1408" rx="10" fill="none" stroke="#e6ded0" stroke-width="3"/>
<path d="M160 380H1440M160 1220H1440" stroke="#bd6c3b" stroke-width="5"/>
<g fill="#e6ded0" font-family="Arial, sans-serif"><text x="160" y="260" font-size="72" letter-spacing="8">BLACKSTONE RADIO</text>
<text x="800" y="1030" text-anchor="middle" font-size="560" font-weight="700">001</text>
<text x="160" y="1350" font-size="56" letter-spacing="6">EPISODE 001</text>
<text x="1440" y="1350" text-anchor="end" font-size="56" letter-spacing="6">NOIR</text></g></svg>\n''')
    # Raster counterpart uses system font rendering; no font file is distributed.
    im = Image.new('RGB', (1600,1600), '#181817'); d = ImageDraw.Draw(im)
    d.rounded_rectangle((96,96,1504,1504), radius=10, outline='#e6ded0', width=3)
    d.line((160,380,1440,380), fill='#bd6c3b', width=5)
    d.line((160,1220,1440,1220), fill='#bd6c3b', width=5)
    font = '/System/Library/Fonts/Supplemental/Arial.ttf'
    bold = '/System/Library/Fonts/Supplemental/Arial Bold.ttf'
    d.text((160,200), 'BLACKSTONE RADIO', font=ImageFont.truetype(font,72), fill='#e6ded0')
    d.text((800,820), '001', anchor='mm', font=ImageFont.truetype(bold,560), fill='#e6ded0')
    d.text((160,1310), 'EPISODE 001', font=ImageFont.truetype(font,56), fill='#e6ded0')
    d.text((1440,1310), 'NOIR', anchor='ra', font=ImageFont.truetype(font,56), fill='#e6ded0')
    im.save(OUT / 'covers/episode-001-number-draft.png')
    write('programme-handoff.json', {
        'schema_version': 1, 'prepared_at': datetime.now().astimezone().isoformat(),
        'episode_key': 'blackstone-001', 'episode_number': '001',
        'status': {'zh': '制作交接草稿；正式内容仍阻塞', 'en': 'Production handoff draft; episode not ready'},
        'official': False, 'published': False, 'uploaded': False, 'network_used': False,
        'host': {'zh': '暗地', 'en': 'Noir'},
        'metadata_draft': {
            'title': {'zh': '第001期｜秋夜的回声', 'en': 'Episode 001 | Echoes of an Autumn Night'},
            'description': {'zh': plan['description'], 'en': 'Autumn cools the night, and unspoken feelings still echo. There is no rush to sort them out. Let the music keep you company through this wakeful hour.'},
            'approval': 'English wording and final editorial copy remain draft; no alternative rejected title is offered'},
        'requirements': {'first_composition': 'Erik Satie — Gymnopédie No. 1',
                         'recording_choice': 'Existing requested Kevin MacLeod recording used for local Satie + Noir edits; CC BY 4.0 attribution retained',
                         'voice': 'normal conversational male friend with emotion; Noir / 暗地',
                         'cover': 'project-owned or episode-number design'},
        'local_first_track': {k: assets[satie][k] for k in ['path','sha256','duration_seconds','bytes']},
        'existing_dry_voice_reference': {k: assets[voice][k] for k in ['path','sha256','duration_seconds','bytes']},
        'final_sequence_approved': True,
        'programme_track_count':14,
        'user_decision_evidence': 'evidence/user-decisions.json',
        'assembly_pipeline': {'script':'tools/assemble_programme.py','manifest':'assembly-manifest.json',
                              'instructions':'ASSEMBLY.md','default_mode':'dry-run',
                              'dry_run_report':'reports/assembly-dry-run.json',
                              'formal_render_refusal_report':'reports/formal-render-refusal.json',
                              'audition_manifest':'opening-audition-manifest.json',
                              'audition_report':'reports/opening-audition-render.json',
                              'production_manifest_owned_separately':True,
                              'note':'Pipeline does not overwrite this handoff or register content; current full programme remains blocked.'},
        'confirmed_decisions': [
            {'id':'D01','decision':'Final sequence','resolved':True,'value':'14 tracks: Satie first; remove later second Bob Dylan, Knockin\' on Heaven\'s Door; retain Blowin\' in the Wind.'},
            {'id':'first-song','decision':'First composition','resolved':True,'value':'Erik Satie — Gymnopédie No. 1'}],
        'track_manifest': 'track-readiness.json', 'narration_manifest': 'narration-handoff.json',
        'audio_inventory': 'audio-inventory.json', 'preservation_manifest': 'source-preservation-manifest.json',
        'matching_complete_episode_found': False, 'official_duration_seconds': None,
        'internal_opening_audition': {'manifest':'opening-audition-manifest.json', 'report':'reports/opening-audition-render.json', 'directory':'renders/satie-noir-opening-internal-v1', 'official':False, 'sample_only':True, 'app_test_eligible':True, 'register_as_formal_episode':False},
        'publication_observation': {'date':'2026-11-28', 'source':'Parent task verification relayed in this chat; not independently fetched by this content task', 'content_api':'blkstone.net/api/content', 'http_status':200, 'observed_content_arrays':'empty', 'backend_build':'20261128-native1', 'conclusion':'No formal published content observed; not an offline-app claim'},
        'lossless_episode_master': None, 'mp3_episode_candidate': None, 'ffmpeg_loudness_lufs': None,
        'ffmpeg_loudness_lufs_scope': 'Full programme only; not yet produced. See source_measurement_summary for measured source values.',
        'source_audio_measurements': 'measurements/source-audio-measurements.json',
        'source_measurement_summary': [
            {'key':a['key'],'decoded_duration_seconds':a['decode']['decoded_duration_seconds'],
             'integrated_lufs':a['loudness']['integrated_lufs'],'true_peak_dbtp':a['loudness']['true_peak_dbtp'],
             'decode_complete':a['decode']['exit_code']==0} for a in measurements['assets']],
        'ffmpeg_available':True, 'ffprobe_used':False,
        'why_no_complete_episode_candidate': {'zh': '没有符合萨蒂首曲与第一期完整曲序、主持要求的现有整期混音。原创目录缺可追溯制作链，且替换选曲不符合当前节目要求。',
                                   'en': 'No existing complete mix matches Satie-first Episode 001 with host narration. Original-labelled assets lack a documented provenance chain and do not satisfy the current programme sequence.'},
        'cover_draft': [{'path': 'covers/'+p.name, 'sha256': sha(p), 'status': 'new number design, unapproved'} for p in sorted((OUT/'covers').glob('episode-001-number-draft.*'))],
        'blockers': [
            {'id':'audio-rights','zh':'已确定的 14 首中仅找到萨蒂一首本地完整源；其余 13 首完整录音和再分发依据未找到。','en':'Only Satie has a complete local recording among the confirmed 14 tracks; the other 13 recordings and redistribution evidence were not located.'},
            {'id':'voice','zh':'既有 Noir 录音已获用户授权用于本地衔接试听；尚无覆盖第一期完整台本的录音与编排，最终全程听审未完成。','en':'Existing Noir local use is authorized and an internal opening audition is available. Full Episode 001 script recordings/assembly and final listening review remain incomplete.'},
            {'id':'master-review','zh':'完整混音、完整时长和全程听审未完成；未执行真机或正式节目验收。','en':'No full mix, final duration or end-to-end listening sign-off; no device or formal episode acceptance was performed.'}],
        'source_document_index': 'evidence/document-index.json',
        'stage_ready': False,
        'stage_file': None,
        'staging_instruction': 'Do not register this handoff or the 22.935-second reference pilots as formal programme content. No stageable full episode file exists.',
        'required_decisions': [
            {'id':'D02','decision':'Local Satie source','value':'Requested existing Kevin MacLeod CC BY 4.0 recording; proceed with local edits','resolved':True},
            {'id':'D03','decision':'Noir local recording use','value':'Existing recording explicitly authorized for insertion, music transition and joined listening; full-script production still incomplete','resolved':True},
            {'id':'D04','decision':'Final bilingual editorial wording','current_title':'秋夜的回声 / Echoes of an Autumn Night','resolved':False},
            {'id':'D05','decision':'Programme cover','options':['Prepared numbered 001 cover draft','Existing project-owned visual'],'resolved':False}],
        'actual_audio_identity_evidence': {
            'main_comparisons': 'measurements/waveform-comparisons.json',
            'noir_satie_tail_comparisons': 'measurements/noir-satie-tail-comparisons.json',
            'result': 'Existing 22.935-second Noir pilots share the dry reference voice (~0.99 correlation) and local Satie source (~0.968 music-tail correlation). Both long auditions start with Moonlight (~1.0).',
            'limits': 'User explicitly authorized existing Noir local recording use. Waveform comparison is not speech transcription or final programme listening acceptance.'},
        'scope': {'source_audio_unchanged': True, 'app_backend_modified': False, 'threads_contacted': False},
    })
    print('Prepared bilingual manifests, narration extraction, evidence snapshots and draft numbered cover.')

if __name__ == '__main__':
    main()
