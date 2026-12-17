// WebAudio manager: random looping music per run, ambience and one-shot effects.
export class AudioManager {
  constructor(settings) {
    this.ctx = null; this.buffers = {}; this.settings = settings; this.music = null; this.ambient = null;
  }
  async init() {
    if (this.ctx) return;
    this.ctx = new (window.AudioContext || window.webkitAudioContext)();
    this.master = this.ctx.createGain(); this.master.connect(this.ctx.destination);
    this.musicGain = this.ctx.createGain(); this.musicGain.connect(this.master);
    this.sfxGain = this.ctx.createGain(); this.sfxGain.connect(this.master);
    this.applyVolumes();
  }
  applyVolumes() {
    if (!this.ctx) return;
    this.musicGain.gain.value = this.settings.music * 0.55;
    this.sfxGain.gain.value = this.settings.sfx;
  }
  async load(name, url) {
    try {
      const r = await fetch(url); if (!r.ok) throw new Error(r.status);
      const data = await r.arrayBuffer();
      this.buffers[name] = await this.ctx.decodeAudioData(data);
    } catch (e) { console.warn('audio missing', url, e); }
  }
  async loadAll(sfxNames, musicList) {
    await this.init();
    await Promise.all([...sfxNames.map(n => this.load(n, `assets/audio/${n}.ogg`)),
      ...musicList.map((u, i) => this.load('music' + i, u))]);
    this.musicCount = musicList.length;
  }
  play(name, { volume = 1, rate = 1, detune = 0 } = {}) {
    const b = this.buffers[name]; if (!b || !this.ctx) return null;
    const s = this.ctx.createBufferSource(); s.buffer = b; s.playbackRate.value = rate; s.detune.value = detune;
    const g = this.ctx.createGain(); g.gain.value = volume; s.connect(g); g.connect(this.sfxGain); s.start();
    return s;
  }
  // Your own tracks from the /music folder (track1.mp3, track2.mp3 …). They are decoded only when picked.
  async findUserTracks() {
    let list = [];
    try { const r = await fetch('api/music'); if (r.ok) list = (await r.json()).files || []; } catch { /* no launcher API */ }
    if (!list.length) {                       // opened without the launcher: probe the usual names
      const names = [];
      for (let i = 1; i <= 12; i++) for (const b of ['track', 'trak']) for (const e of ['mp3', 'ogg', 'm4a']) names.push(`${b}${i}.${e}`);
      const ok = await Promise.all(names.map(n => fetch('music/' + n, { method: 'HEAD' }).then(r => r.ok && n).catch(() => false)));
      list = ok.filter(Boolean);
    }
    this.userTracks = list.filter(f => /\.(mp3|ogg|m4a|wav|aac|flac)$/i.test(f)).map(f => 'music/' + encodeURIComponent(f));
    return this.userTracks;
  }
  async startMusic() {
    this.stopMusic(); const token = this.musicToken = (this.musicToken || 0) + 1;
    let buf = null;
    const user = this.userTracks || [];
    if (user.length) {
      let i = Math.floor(Math.random() * user.length);
      if (user.length > 1 && i === this.lastUser) i = (i + 1) % user.length;
      this.lastUser = i; const key = 'user:' + user[i];
      if (!this.buffers[key]) await this.load(key, user[i]);
      buf = this.buffers[key];
      if (token !== this.musicToken) return;   // run ended while decoding
    }
    if (!buf) {
      const ids = [...Array(this.musicCount).keys()].filter(i => this.buffers['music' + i]);
      if (!ids.length) return;
      let pick = ids[Math.floor(Math.random() * ids.length)];
      if (ids.length > 1 && pick === this.lastPick) pick = ids[(ids.indexOf(pick) + 1) % ids.length];
      this.lastPick = pick; buf = this.buffers['music' + pick];
    }
    const s = this.ctx.createBufferSource(); s.buffer = buf; s.loop = true;
    const g = this.ctx.createGain(); g.gain.setValueAtTime(0, this.ctx.currentTime); g.gain.linearRampToValueAtTime(1, this.ctx.currentTime + 1.2);
    s.connect(g); g.connect(this.musicGain); s.start(); this.music = { s, g };
    if (!this.ambient && this.buffers.ambient) {
      const a = this.ctx.createBufferSource(); a.buffer = this.buffers.ambient; a.loop = true;
      const ag = this.ctx.createGain(); ag.gain.value = 0.35; a.connect(ag); ag.connect(this.sfxGain); a.start(); this.ambient = a;
    }
  }
  stopMusic(fade = 0.6) {
    this.musicToken = (this.musicToken || 0) + 1;
    if (!this.music) return; const { s, g } = this.music; const t = this.ctx.currentTime;
    g.gain.cancelScheduledValues(t); g.gain.setValueAtTime(g.gain.value, t); g.gain.linearRampToValueAtTime(0, t + fade);
    s.stop(t + fade + 0.05); this.music = null;
  }
  duckMusic(on) { if (this.musicGain) this.musicGain.gain.setTargetAtTime(this.settings.music * (on ? 0.18 : 0.55), this.ctx.currentTime, 0.2); }
  suspend() { this.ctx && this.ctx.suspend(); }
  resume() { this.ctx && this.ctx.resume(); }
}
