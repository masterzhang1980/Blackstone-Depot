# -*- coding: utf-8 -*-
"""Build both clients' catalog from the user's archived selections. No audio is fetched."""
from pathlib import Path
import json

root = Path(__file__).resolve().parents[1]
archive = root / 'docs' / 'source' if (root / 'docs' / 'source').is_dir() else root.parent

def table(name):
    rows = []
    for line in (archive / name).read_text().splitlines():
        if not line.startswith('| '):
            continue
        cells = [cell.strip() for cell in line.strip('|').split('|')]
        if cells[0].isdigit():
            rows.append(cells)
    return rows

rock = [dict(id='rock-'+r[0], title=r[1], artist=r[2], note=r[3], duration=0) for r in table('黑石电台-曲目档案.md')]
retro = [dict(id='retro-'+r[0], title=r[1], artist=r[2], note=r[3], duration=0) for r in table('复古流行频道-曲目档案.md')]
jazz = []
for r in table('爵士频道-选曲档案.md'):
    minutes, seconds = map(int, r[4].split(':'))
    jazz.append(dict(id='jazz-'+r[0], title=r[2], artist=r[1], album=r[3], note='候选版本已核对；最终排播待定', duration=minutes*60+seconds))
assert (len(rock),len(retro),len(jazz)) == (28,51,21)

channels = [
    dict(id='blackstone',name='黑石电台',en='BLACKSTONE RADIO',number='01',mood='秋夜自有回声',title='从秋天开始回忆',description='秋天的凉意渗进夜里，忧伤由低回渐渐浓烈。那些没有说出口的情绪，在音乐里有了回声。',color='#d7a563',face='#2a2c2a',paper='#d8d5c0',ink='#30382f',bg='#191b1b',line='#454840',episode='第001期',status='第一期草单 · 首尾已定，中段待编排',tracks=rock,picks=[t['id'] for t in rock[:6]]+[t['id'] for t in rock[7:10]]+[rock[6]['id']]),
    dict(id='jazz',name='爵士频道',en='JAZZ AFTER DARK',number='02',mood='把夜色听慢',title='把夜色听慢',description='琴键与呼吸之间，留一点空白。让这一夜慢一些，让旋律替你说完。',color='#e5e5e2',face='#292929',paper='#dededb',ink='#292929',bg='#191919',line='#4b4b4b',episode='第001期',status='21位音乐家 · 每人一首候选',tracks=jazz,picks=[t['id'] for t in jazz]),
    dict(id='hiphop',name='电子嘻哈频道',en='ELECTRONIC / HIP-HOP',number='03',mood='夜有自己的节拍',title='夜有自己的节拍',description='城市的灯还亮着。留一点低频，接住夜里游走的念头。',color='#b5bcec',face='#2c3045',paper='#dce0f2',ink='#303852',bg='#1b1d29',line='#494f6c',episode='筹备中',status='选曲待补充',tracks=[],picks=[]),
    dict(id='retro',name='复古流行频道',en='RETRO / AFTER HOURS',number='04',mood='旧旋律新夜晚',title='旧旋律，新夜晚',description='熟悉又陌生的旋律，在今晚重新亮起。有些记忆不必说清，音乐会替我们记得。',color='#e1b3bd',face='#403038',paper='#edd9dc',ink='#513841',bg='#251c22',line='#654b56',episode='第001期',status='51首曲目池 · 分期与顺序待编排',tracks=retro,picks=[t['id'] for t in retro]),
]
# Apply the editorial episode plan while retaining every source track in its pool.
plan = json.loads((root/'docs/source/节目分期方案.json').read_text())
notes = {}
for channel in channels:
    editorial = plan['channels'][channel['id']]
    pool = {track['id']: track for track in channel['tracks']}
    selected = [tid for episode in editorial['episodes'] for tid in episode['trackIds']]
    reserve = editorial['reserveIds']
    assert len(selected) == len(set(selected)), channel['id']
    assert len(selected + reserve) == len(set(selected + reserve)), channel['id']
    assert set(selected + reserve) == set(pool), channel['id']
    for order, planned in enumerate(editorial['episodes'], 1):
        assert planned['id'] == str(order).zfill(3), channel['id']
        planned['label'] = '第'+str(order).zfill(3)+'期'
    channel['episodes'] = editorial['episodes']
    channel['reserveIds'] = reserve
    channel['currentEpisodeId'] = editorial['episodes'][0]['id'] if editorial['episodes'] else None
    if editorial['episodes']:
        episode = editorial['episodes'][0]
        channel.update(title=episode['title'], mood=episode['title'], description=episode['description'],
                       episode=episode['label'], picks=episode['trackIds'],
                       status=str(len(episode['trackIds']))+'首 · 分期草案，音频待制作')
        notes[channel['id']] = episode['opening']
        for item in editorial['episodes']:
            assert 13 <= len(item['trackIds']) <= 15
            assert len(item['opening']) <= 100
            for position, tid in enumerate(item['trackIds'], 1):
                # Keep version clues; replace stale first-episode / unsequenced annotations.
                old_note = pool[tid].get('note','')
                clue = old_note if any(word in old_note for word in ('版本','录音','黑胶','Live in London')) else ''
                pool[tid]['note'] = item['label']+' · 第'+str(position)+'首'+('；'+clue if clue else '')
    else:
        channel.update(mood='夜有自己的节拍',title='夜有自己的节拍',
                       description='城市的灯还亮着，低频与夜色接住游走的念头。第一期节目正在准备。', status='选曲待补充')
        notes[channel['id']] = '夜里还有灯没熄，心事也还在游走。让低频留住一点温度，让节拍陪念头慢慢经过。属于这一夜的声音正在准备，等你再来，一起听。'
# Keep phone-only channel metadata and covers when rebuilding the catalog.
mobile_config=json.loads((archive/'手机频道配置.json').read_text())
desktop_notes=dict(notes)
channels.extend(mobile_config['additionalChannels'])
for channel in channels:
    channel['cover'] = mobile_config['covers'][channel['id']]
    for client in ('web', 'miniprogram'):
        assert (root / client / 'assets' / channel['cover']).is_file(), channel['cover']
notes.update(mobile_config['additionalNotes'])
notes_wrapper="(function(root,factory){if(typeof module==='object'&&module.exports){module.exports=factory();}else{root.BlackstoneEpisodeNotes=factory();}})(typeof globalThis!=='undefined'?globalThis:this,function(){return "+json.dumps(notes,ensure_ascii=False)+";});\n"
(root/'web/episode-notes.js').write_text(notes_wrapper)
(root/'miniprogram/data/episode-notes.js').write_text(notes_wrapper)
(root/'web/desktop-episode-notes.js').write_text('window.BlackstoneDesktopEpisodeNotes='+json.dumps(desktop_notes,ensure_ascii=False)+';\n')
catalog=dict(version='2.1',updated='2026-11-15',slogan='至少还有音乐。',timezone='Asia/Shanghai',openHour=22,closeHour=14,warningMinute=50,storeUrl='',channels=channels)
encoded=json.dumps(catalog,ensure_ascii=False,indent=2)
wrapper="(function(root,factory){if(typeof module==='object'&&module.exports){module.exports=factory();}else{root.BlackstoneCatalog=factory();}})(typeof globalThis!=='undefined'?globalThis:this,function(){return "+encoded+";});\n"
(root/'web/catalog.js').write_text(wrapper)
(root/'miniprogram/data/catalog.js').write_text(wrapper)
print('Built identical catalogs and openings: blackstone 15+13; jazz 15 + 6 reserves; retro 15+15+15 + 6 reserves; electronic/hip-hop awaiting songs.')
