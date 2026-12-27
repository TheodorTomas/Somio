// Sound effects and looping music on Web Audio, with GameMaker's music pitch.
export class Audio {
  constructor(files) {
    this.context = new AudioContext();
    this.muted = false;
    this.output = this.context.createGain();
    this.output.connect(this.context.destination);
    this.buffers = {};
    for (const [name, file] of Object.entries(files)) {
      this.buffers[name] = fetch(`sounds/${file}`)
        .then((response) => response.arrayBuffer())
        .then((bytes) => this.context.decodeAudioData(bytes));
      // A missing sound should not stop the game.
      this.buffers[name].catch((error) => console.warn(`Could not load ${name}`, error));
    }
  }

  /** Browsers keep audio off until the player first presses something. */
  unlock() {
    if (this.context.state !== 'running') this.context.resume();
  }

  toggleMute() {
    this.muted = !this.muted;
    this.output.gain.value = this.muted ? 0 : 1;
    return this.muted;
  }

  async source(name) {
    const source = this.context.createBufferSource();
    source.buffer = await this.buffers[name];
    source.connect(this.output);
    return source;
  }

  async play(name) {
    const source = await this.source(name);
    source.start();
  }

  async loop(name) {
    if (this.musicName === name) return;
    this.musicName = name;
    this.music?.stop();
    this.music = null;
    const source = await this.source(name);
    if (this.musicName !== name) return; // changed while loading
    source.loop = true;
    source.start();
    this.music = source;
  }

  pitch(value) {
    if (this.music) this.music.playbackRate.value = value;
  }
}
