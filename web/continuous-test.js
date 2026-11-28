(() => {
  const audio = document.getElementById('segment');
  const playButton = document.getElementById('play');
  const playIcon = document.getElementById('play-icon');
  const stateLabel = document.getElementById('state-label');
  const stateIcon = document.getElementById('state-icon');
  const progress = document.getElementById('progress');
  const currentTime = document.getElementById('current-time');
  const totalTime = document.getElementById('total-time');
  const controlNote = document.getElementById('control-note');
  const queueLabel = document.getElementById('queue-label');

  // Keep labels generic: no track name, artist, or visible playlist in the player.
  const queue = [
    { type: 'voice', src: 'assets/continuous-test/voice.wav', local: true },
    { type: 'music', src: 'assets/continuous-test/first-song.mp3', local: true },
    { type: 'music', src: 'https://archive.org/download/EmilieLund-EmilieLundEpaaahh.007/03_Emilie_Lund_-_Getting_Late.mp3' },
    { type: 'voice', src: 'assets/continuous-test/voice.wav', local: true },
    { type: 'music', src: 'https://archive.org/download/TheWindWhistlesWindowSills_aaahh001/01-Gold_Fever.mp3' }
  ];
  let index = 0;
  const fmt = n => Number.isFinite(n) ? `${Math.floor(n / 60)}:${String(Math.floor(n % 60)).padStart(2, '0')}` : '--:--';
  const setState = playing => {
    playIcon.textContent = playing ? 'Ⅱ' : '▶';
    playButton.setAttribute('aria-label', playing ? '暂停节目' : '播放节目');
    stateLabel.textContent = playing ? '正在播放' : '已暂停';
    stateIcon.textContent = playing ? ')))' : '◖';
    controlNote.textContent = playing ? '音乐与人声会自然接续' : '点一下，继续这段声音';
  };
  function loadSegment(next, autoplay = true) {
    if (next >= queue.length) {
      index = 0;
      audio.src = queue[0].src;
      queueLabel.textContent = '声音节目';
      stateLabel.textContent = '这一段听完了';
      controlNote.textContent = '从开场重新听一遍';
      playIcon.textContent = '▶';
      totalTime.textContent = '--:--';
      progress.value = 0;
      progress.style.setProperty('--pct', '0%');
      return;
    }
    index = next;
    const item = queue[index];
    audio.src = item.src;
    queueLabel.textContent = item.type === 'voice' ? '主持人声音' : '声音节目';
    stateLabel.textContent = item.type === 'voice' ? '人声衔接' : '音乐继续';
    audio.load();
    if (autoplay) audio.play().catch(() => {
      stateLabel.textContent = '点播放继续';
      controlNote.textContent = '浏览器需要你先点一下播放';
      playIcon.textContent = '▶';
    });
  }
  playButton.addEventListener('click', () => {
    if (audio.paused) {
      if (!audio.src) loadSegment(index, true);
      else audio.play().catch(() => {});
    } else audio.pause();
  });
  document.getElementById('restart').addEventListener('click', () => {
    loadSegment(0, true);
  });
  audio.addEventListener('play', () => setState(true));
  audio.addEventListener('pause', () => { if (audio.currentTime > 0 && !audio.ended) setState(false); });
  audio.addEventListener('loadedmetadata', () => {
    totalTime.textContent = fmt(audio.duration);
  });
  audio.addEventListener('timeupdate', () => {
    const duration = audio.duration || 0;
    currentTime.textContent = fmt(audio.currentTime);
    const value = duration ? audio.currentTime / duration * 1000 : 0;
    progress.value = value;
    progress.style.setProperty('--pct', `${value / 10}%`);
  });
  progress.addEventListener('input', () => {
    if (Number.isFinite(audio.duration)) audio.currentTime = Number(progress.value) / 1000 * audio.duration;
  });
  audio.addEventListener('ended', () => {
    loadSegment(index + 1, true);
  });
  audio.addEventListener('error', () => {
    stateLabel.textContent = '此在线音源暂不可用';
    controlNote.textContent = '正在尝试接上后面的声音';
    setTimeout(() => { if (audio.error) loadSegment(index + 1, true); }, 1800);
  });
  loadSegment(0, false);
  audio.pause();
  stateLabel.textContent = '准备好了';
  controlNote.textContent = '点一下，从开场开始听';
})();
