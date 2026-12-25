import { randomUUID, createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';

// Only the installed distribution supplies release notes, never the next draft.
function releaseLetter(base) {
  if (base) {
    let data;
    try { data = JSON.parse(readFileSync(path.join(base, 'app-release.json'), 'utf8')); }
    catch { /* A missing or incomplete manifest must not prevent registration. */ }
    const notes = data?.notes?.zh;
    if (data?.schemaVersion === 1 && /^v\d+\.\d+$/.test(data.version) &&
        data.android?.available === true && data.android.buildType === 'release' &&
        Array.isArray(notes) && notes.length > 0 && notes.length <= 8 &&
        notes.every(line => typeof line === 'string' && line.trim() && line.length <= 300)) {
      return {
        title: '近期更新｜黑石电台 ' + data.version,
        body: notes.join('\n\n') + '\n\n使用安卓 App？在「个人中心」的设置里点「检查更新」，就能查看可用版本。',
      };
    }
  }
  return {
    title: '近期更新｜黑石电台 v1.48',
    body: '社区现在以图片为主。点开感兴趣的照片，就能读到背后的故事。想看新帖，在列表顶部往下拉就好。\n\n安卓 App 支持在非计费网络下提前下载更新，下次启动时切换。遇到需要安装新包的版本，仍会先请你确认。你也可以在「个人中心」的设置里点「检查更新」。',
  };
}

export const welcomeSender = 'station:welcome';

export function welcomeLetters(base) {
  return [
    {
      title: '新人报到｜欢迎来到黑石电台',
      body: '你好，欢迎来听。第一次打开电台，不妨从「黑石精选」挑一期。想换个心情，就去爵士、电子嘻哈、复古流行或纯音乐频道转转。\n\n在「个人中心」可以改昵称。想认识一起听歌的人，可以去「社区」聊聊最近单曲循环的那首歌。只想安静听一会儿，也很好。\n\n这里是「消息」。以后想再看入门指南或主持人申请办法，回来翻信就好。',
    },
    releaseLetter(base),
    {
      title: '如何成为独立电台主持人',
      body: '如果给你十分钟，你会用哪首歌开场？可以从这段开场白开始，做一期有你自己声音的试播节目。\n\n1. 登录网页版，在「个人中心」点「申请主持人」。使用 App 的听众，请点「前往网页申请」。\n\n2. 选择开放申请的频道，填写主持人名、节目名、简介、音乐风格、每期时长、更新频率和自我介绍。申请文字合计不超过 200 字。\n\n3. 上传一段 10–30 分钟的 MP3，最大 100 MB。要有你的主持、选曲和基本编排。音乐和资料须有播出授权，请勿加入未经许可的广告或付费推广。\n\n提交后，申请和音频会通过站内信私下送达暗地。审核通过、频道开通后，原入口会变为「发布电台」，接下来是三期试播。',
    },
    {
      title: '社区发帖｜从一张照片聊起',
      body: '第一条帖子可以很简单。比如拍下窗外的夜色，写一句：「末班车上，你最想听哪首歌？」\n\n普通帖子至少需要一张图片。选好有权分享的照片，写下标题和想说的话，选好版块再发布。发出前，看看照片里有没有地址、票据或别人的联系方式。\n\n喜欢不同的音乐很正常。聊聊你听到了什么，也给不同的听法留点空间。',
    },
    {
      title: '账号安全｜忘记密码怎么办',
      body: '登录时请用注册邮箱。想不起密码，在登录页点「忘记密码？」，填写注册邮箱，再按提示输入邮件里的 6 位验证码，设置新密码。\n\n没收到邮件？先核对邮箱拼写，再看一眼垃圾邮件箱。验证码只在重设密码的页面填写，不要发给任何人。\n\n如果有人自称电台工作人员，向你索要密码或验证码，请不要提供，也不要把含有这些信息的截图发到社区。',
    },
  ];
}

// The account, its private messages and unread receipts commit together.
export async function deliverWelcome(db, account, letters) {
  for (const [index, {title, body}] of letters.entries()) {
    const id = randomUUID();
    const digest = createHash('sha256').update(JSON.stringify([account.id, title, body])).digest('hex');
    // The inbox sorts newest first. Keep the greeting first even within one millisecond.
    await db.prepare('INSERT INTO station_messages VALUES (?,?,?,?,?,?,?,?)')
      .run(id, welcomeSender, account.id, title, body, account.created_at - index, 1, digest);
    await db.prepare('INSERT INTO message_receipts VALUES (?,?,?)').run(id, account.id, 0);
  }
}
