const episodePattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// A single native player owns the sound; the WebView only renders its state.
export class NativeAudio extends EventTarget {
  constructor({plugin, session, metadata, now = Date.now}) {
    super();
    Object.assign(this, {plugin, session, metadata, now});
    this._src = ''; this._volume = .6; this._position = 0; this.duration = NaN;
    this.paused = true; this.ended = false; this.error = null; this.buffering = false;
    this._generation = 0; this._playVersion = 0;
    this._serial = Promise.resolve(); this._loading = Promise.resolve();
    this._pausing = Promise.resolve(); this._inflightPlay = null;
    this._expires = 0; this._episodeId = ''; this._nativeLoaded = false; this._positionKnown = false;
    this._sourceOwned = false; this._restorePromise = null;
    this._sleepDeadline = 0; this._sleepKnown = false;
    this._eventVersion = 0; this._latestState = null;
    this.ready = plugin.addListener('playbackState', state => {
      this._eventVersion++; this._latestState = state; this.apply(state);
    });
  }
  emit(name) { this.dispatchEvent(new Event(name)); }
  command(run) {
    const result = this._serial.then(run);
    this._serial = result.catch(() => {});
    return result;
  }
  get src() { return this._src; }
  set src(value) {
    this._src = String(value || '');
    if (this._src) this._sourceOwned = true;
  }
  get episodeId() { return this._episodeId; }
  get sleepDeadline() { return this._sleepKnown ? this._sleepDeadline : null; }
  get currentTime() { return this._position; }
  set currentTime(value) {
    if (!Number.isFinite(Number(value))) return;
    this._position = Math.max(0, Number(value)); this._positionKnown = true;
    const position = this._position, generation = this._generation;
    this._loading.then(() => this.command(() =>
      generation === this._generation && this._episodeId ? this.plugin.seek({position}) : undefined
    )).catch(() => {});
  }
  get volume() { return this._volume; }
  set volume(value) {
    this._volume = Math.min(1, Math.max(0, Number(value) || 0));
    this.command(() => this.plugin.setVolume({volume: this._volume})).catch(() => {});
  }
  get muted() { return this._volume === 0; }
  removeAttribute(name) {
    // An initial WebView detach must not erase the service's restored episode.
    if (name === 'src' && this._sourceOwned) this._src = '';
  }
  restore() {
    if (this._restorePromise) return this._restorePromise;
    const generation = this._generation, version = this._playVersion;
    this._restorePromise = (async () => {
      await this.ready;
      const eventVersion = this._eventVersion;
      const snapshot = await this.plugin.getState();
      if (generation !== this._generation || version !== this._playVersion || this._sourceOwned) return null;
      const state = eventVersion === this._eventVersion ? snapshot : this._latestState;
      if (!state || !episodePattern.test(state.episodeId || '')) return null;
      this._episodeId = state.episodeId;
      this._src = '/api/radio/episode/' + state.episodeId;
      this._nativeLoaded = state.loaded !== false;
      // Tokens never cross back from native state. Renew only on explicit resume.
      this._expires = 0;
      this.apply(state);
      return {...state};
    })();
    this._restorePromise.catch(() => { this._restorePromise = null; });
    return this._restorePromise;
  }
  load() {
    if (!this._sourceOwned) return this._loading;
    ++this._playVersion;
    if (!this._src) return this.stop();
    return this._load();
  }
  _load({renewal = false, request} = {}) {
    const generation = ++this._generation;
    const urlString = this._src;
    const current = () => generation === this._generation && (!renewal || request === this._playVersion);
    this.error = null;
    this._loading = (async () => {
      const url = new URL(urlString, 'https://blkstone.net');
      const match = /^\/api\/radio\/episode\/([0-9a-f-]{36})$/.exec(url.pathname);
      if (url.origin !== 'https://blkstone.net' || url.search || url.hash || !match || !episodePattern.test(match[1])) {
        throw new Error('Only published Blackstone programmes can play in the App.');
      }
      const episodeId = match[1], details = this.metadata(episodeId);
      if (!details) throw new Error('Programme is no longer published.');
      const sameEpisode = episodeId === this._episodeId;
      if (!sameEpisode) {
        this._episodeId = episodeId; this._position = 0; this._positionKnown = false; this.duration = NaN;
        this.paused = true; this.ended = false;
      }
      this._expires = 0;
      const ticket = await this.session(episodeId);
      if (!current()) return;
      await this.command(async () => {
        await this.ready;
        if (!current()) return;
        // Omission lets native restore its bookmark. Never write a transient zero
        // checkpoint before restoring a known position during retry/renewal.
        const position = this._positionKnown ? {position: this._position} : {};
        let state = await this.plugin.load({
          url: ticket.url, authorization: ticket.authorization, episodeId,
          title: details.title, channel: details.channel, ...position, volume: this._volume,
        });
        if (!current()) return;
        this._nativeLoaded = true;
        this._expires = ticket.expiresAt;
        if (this._sleepKnown) {
          const timerState = await this.plugin.setSleepTimer({deadline: this._sleepDeadline});
          if (!current()) return;
          state = timerState || (state && {...state, sleepDeadline: this._sleepDeadline});
        }
        if (state) this.apply(state);
      });
    })().catch(error => {
      if (current()) { this.error = error; this.emit('error'); }
      throw error;
    });
    this._loading.catch(() => {});
    return this._loading;
  }
  async play() {
    const request = ++this._playVersion;
    try { await this._loading; }
    catch (error) {
      if (!this._nativeLoaded || !this._episodeId || request !== this._playVersion) throw error;
      // A failed renewal must remain retryable without requiring the UI to load
      // the episode again (which could overwrite the native bookmark).
    }
    if (!this._episodeId || request !== this._playVersion) return;
    this._sourceOwned = true;
    if (!this.paused && this._nativeLoaded && !this.error) return;
    if (!this._nativeLoaded || this.now() >= this._expires - 30000 || this.error) {
      await this._load({renewal: true, request});
      if (request !== this._playVersion) return;
    }
    const generation = this._generation;
    await this.command(async () => {
      // Pause bypasses the serial queue; a subsequent play must still wait for it.
      await this._pausing;
      if (request !== this._playVersion || generation !== this._generation) return;
      this._inflightPlay = request;
      try {
        const state = await this.plugin.play();
        if (request !== this._playVersion || generation !== this._generation) {
          await this.plugin.pause();
          return;
        }
        if (state) this.apply(state);
      } finally {
        if (this._inflightPlay === request) this._inflightPlay = null;
      }
    });
  }
  pause() {
    const version = ++this._playVersion, generation = this._generation;
    if (!this.paused) { this.paused = true; this.emit('pause'); }
    if (!this._episodeId && !this._sourceOwned) return this._pausing;
    // A seek waiting for network bytes must never delay the user's pause.
    const previous = this._pausing;
    const operation = this.plugin.pause().then(state => {
      if (generation === this._generation && version === this._playVersion && state) this.apply(state);
    }).catch(() => {});
    this._pausing = Promise.all([previous, operation]).then(() => {});
    return this._pausing;
  }
  stop() {
    const wasPlaying = !this.paused;
    ++this._generation; ++this._playVersion;
    this._sourceOwned = true; this._src = ''; this._episodeId = '';
    this._position = 0; this._positionKnown = false; this.duration = NaN; this.paused = true; this.ended = false;
    this.error = null; this.buffering = false; this._expires = 0; this._nativeLoaded = false;
    // Both native stop implementations cancel their timer. Keep the adapter in
    // sync so a subsequent load cannot re-arm the deadline that was just cleared.
    this._sleepDeadline = 0; this._sleepKnown = true;
    this._loading = this.plugin.stop();
    this._loading.catch(() => {});
    if (wasPlaying) this.emit('pause');
    // Native emits an empty episode after stop, which apply() deliberately ignores.
    // Notify route-independent controls immediately, even if stop is still pending.
    this.emit('timeupdate');
    return this._loading;
  }
  async refresh() {
    if (!this._sourceOwned && !this._episodeId) return this.restore();
    const generation = this._generation, version = this._playVersion;
    await this.ready;
    const eventVersion = this._eventVersion;
    const state = await this.plugin.getState();
    if (generation === this._generation && version === this._playVersion && eventVersion === this._eventVersion && state) this.apply(state);
    return state;
  }
  async setSleepTimer(deadline) {
    this._sleepDeadline = Number(deadline) || 0; this._sleepKnown = true;
    await this.plugin.setSleepTimer({deadline: this._sleepDeadline});
  }
  apply(state) {
    if (!state || state.episodeId !== this._episodeId || !this._episodeId) return;
    const oldPaused = this.paused, oldEnded = this.ended, oldDuration = this.duration;
    if (Number.isFinite(state.position)) {
      this._position = Math.max(0, state.position); this._positionKnown = true;
    }
    this.duration = Number.isFinite(state.duration) && state.duration > 0 ? state.duration : NaN;
    const cancelledPlay = this._inflightPlay !== null && this._inflightPlay !== this._playVersion;
    this.paused = cancelledPlay || state.paused !== false;
    this.ended = state.ended === true; this.buffering = state.buffering === true;
    this.error = state.error ? new Error(state.error) : null;
    if (typeof state.loaded === 'boolean') this._nativeLoaded = state.loaded;
    if (Number.isFinite(state.volume)) this._volume = Math.min(1, Math.max(0, state.volume));
    if (Number.isFinite(state.sleepDeadline) && state.sleepDeadline >= 0) {
      this._sleepDeadline = state.sleepDeadline; this._sleepKnown = true;
    }
    if (this.duration !== oldDuration && Number.isFinite(this.duration)) this.emit('loadedmetadata');
    if (oldPaused !== this.paused) this.emit(this.paused ? 'pause' : 'play');
    if (this.ended && !oldEnded) this.emit('ended');
    if (this.error) this.emit('error');
    this.emit('timeupdate');
  }
}
