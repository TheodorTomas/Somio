import { Audio } from './audio.js';
import { Game } from './engine.js';
import { buildMasks } from './masks.js';

const STEP = 1000 / 60;
const BLOOD = ['spr_blood1', 'spr_blood2', 'spr_blood3', 'spr_blood4'];
const KEYS = {
  ArrowLeft: 'Left', ArrowRight: 'Right', ArrowUp: 'Up',
  KeyS: 'S', KeyD: 'D', KeyF: 'F', KeyR: 'R', KeyB: 'B', KeyV: 'V',
};

const canvas = document.querySelector('#screen');
const context = canvas.getContext('2d');
const message = document.querySelector('#message');

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error(`Could not load ${url}`));
    image.src = url;
  });
}

async function loadAll(entries) {
  return Object.fromEntries(await Promise.all(entries.map(async ([name, load]) => [name, await load()])));
}

async function main() {
  const data = await (await fetch('game.json')).json();
  const [sprites, backgrounds] = await Promise.all([
    loadAll(Object.entries(data.sprites).map(([name, sprite]) => [
      name,
      () => Promise.all(sprite.frames.map((file) => loadImage(`sprites/${file}`))),
    ])),
    loadAll(Object.entries(data.backgrounds).map(([name, file]) => [name, () => loadImage(`backgrounds/${file}`)])),
  ]);
  const audio = new Audio(data.sounds);
  const title = data.rooms[0];

  let scene = 'title'; // title -> fading -> playing -> finished
  let fade = 0;
  let scenery = null;
  let particles = [];

  const game = new Game(data, buildMasks(data.sprites, sprites), {
    sound: (name) => audio.play(name),
    pitch: (value) => audio.pitch(value),
    effect: addEffect,
    room: (room) => {
      particles = [];
      if (scenery?.name !== room.name) scenery = { name: room.name, image: drawScenery(room) };
      for (const button of document.querySelectorAll('[data-key]')) {
        button.classList.toggle('locked', room.disabledKeys.includes(button.dataset.key));
      }
    },
    finished: () => {
      scene = 'finished';
      showMessage('Well done, you finished the game!');
    },
  });

  function showMessage(text) {
    message.textContent = text;
    message.hidden = text === '';
  }

  /** Background and tiles never change within a room, so they are drawn once. */
  function drawScenery(room) {
    const surface = new OffscreenCanvas(room.width, room.height);
    const surfaceContext = surface.getContext('2d');
    surfaceContext.imageSmoothingEnabled = false;
    surfaceContext.fillStyle = surfaceContext.createPattern(backgrounds[room.background], 'repeat');
    surfaceContext.fillRect(0, 0, room.width, room.height);
    for (const [name, sx, sy, w, h, x, y, scaleX, scaleY] of room.tiles) {
      surfaceContext.drawImage(backgrounds[name], sx, sy, w, h, x, y, w * scaleX, h * scaleY);
    }
    return surface;
  }

  function addEffect(kind, x, y) {
    const count = kind === 'smoke' ? 12 : 16;
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = kind === 'smoke' ? 0.2 : 0.4 + Math.random() * 0.6;
      particles.push({
        x: x + (Math.random() - 0.5) * 14,
        y: y + (Math.random() - 0.5) * 14,
        dx: Math.cos(angle) * speed,
        dy: Math.sin(angle) * speed,
        radius: kind === 'smoke' ? 5 : 3,
        life: 1,
        fade: kind === 'smoke' ? 0.035 : 0.06,
      });
    }
  }

  function drawInstance(instance) {
    const image = sprites[instance.sprite][Math.floor(instance.frame) % sprites[instance.sprite].length];
    const { originX, originY } = data.sprites[instance.sprite];
    context.save();
    context.translate(instance.x, instance.y);
    context.rotate((-instance.angle * Math.PI) / 180);
    context.scale(instance.scaleX, instance.scaleY);
    context.drawImage(image, -originX, -originY);
    context.restore();
  }

  function drawPowerBar(x, y) {
    const amount = Math.max(0, Math.min(100, game.hp)) / 100;
    context.fillStyle = '#000';
    context.fillRect(x, y, 100, 15);
    context.fillStyle = `rgb(${Math.round(255 * (1 - amount))}, ${Math.round(128 * amount)}, 0)`;
    context.fillRect(x + 1, y + 1, 98 * amount, 13);
  }

  function drawGame() {
    const { room, view } = game;
    const scale = canvas.width / room.view.width;
    context.setTransform(scale, 0, 0, scale, -view.x * scale, -view.y * scale);
    context.drawImage(scenery.image, 0, 0);
    for (const instance of game.instances) {
      if (instance.object === 'obj_deathsplatter') {
        for (const death of game.deaths) context.drawImage(sprites[BLOOD[death.type]][0], death.x, death.y);
      } else if (instance.active && instance.sprite && data.objects[instance.object].visible) {
        drawInstance(instance);
      }
    }
    for (const particle of particles) {
      context.globalAlpha = particle.life * 0.7;
      context.fillStyle = '#fff';
      context.beginPath();
      context.arc(particle.x, particle.y, particle.radius, 0, Math.PI * 2);
      context.fill();
    }
    context.globalAlpha = 1;
    drawPowerBar(view.x + 1, view.y + 1);
    context.fillStyle = '#fff';
    context.font = '12px Arial, sans-serif';
    context.textBaseline = 'top';
    context.fillText(`Death counter: ${game.deathCount}`, view.x + 120, view.y + 3);
    context.textAlign = 'right';
    context.fillText(`Level ${game.level + 1} of ${game.levels.length}`, view.x + room.view.width - 6, view.y + 3);
    context.textAlign = 'left';
  }

  function draw() {
    context.imageSmoothingEnabled = false;
    if (scene === 'title' || scene === 'fading') {
      const scale = canvas.width / title.width;
      context.setTransform(scale, 0, 0, scale, 0, 0);
      context.imageSmoothingEnabled = true;
      context.drawImage(backgrounds[title.background], 0, 0);
      context.fillStyle = `rgba(255, 255, 255, ${fade})`;
      context.fillRect(0, 0, title.width, title.height);
    } else {
      drawGame();
    }
  }

  // --- Input ---------------------------------------------------------------

  const held = new Set();
  let pressed = new Set();
  let released = new Set();

  function begin() {
    audio.unlock();
    if (scene === 'title') {
      scene = 'fading';
    } else if (scene === 'finished') {
      showMessage('');
      scene = 'title';
      fade = 0;
      audio.pitch(1);
      audio.loop('snd_menu');
    }
  }

  function press(key) {
    if (held.has(key)) return;
    held.add(key);
    pressed.add(key);
  }

  function release(key) {
    if (held.delete(key)) released.add(key);
  }

  addEventListener('keydown', (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.code.startsWith('Arrow') || event.code === 'Space') event.preventDefault();
    if (event.repeat) return;
    if (event.code === 'KeyM') return setMuted();
    if (scene === 'playing') {
      if (KEYS[event.code]) press(KEYS[event.code]);
    } else {
      begin();
    }
  });
  addEventListener('keyup', (event) => release(KEYS[event.code]));
  addEventListener('blur', () => [...held].forEach(release));
  document.querySelector('#stage').addEventListener('pointerdown', begin);

  for (const button of document.querySelectorAll('[data-key]')) {
    button.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      audio.unlock();
      if (scene === 'playing') press(button.dataset.key);
      else begin();
    });
    for (const type of ['pointerup', 'pointercancel', 'pointerleave']) {
      button.addEventListener(type, () => release(button.dataset.key));
    }
    button.addEventListener('contextmenu', (event) => event.preventDefault());
  }

  const muteButton = document.querySelector('#mute');
  function setMuted() {
    muteButton.textContent = audio.toggleMute() ? 'Sound: off' : 'Sound: on';
  }
  muteButton.addEventListener('click', () => {
    audio.unlock();
    setMuted();
    muteButton.blur();
  });

  // --- Main loop -----------------------------------------------------------

  function step() {
    if (scene === 'fading') {
      fade += 0.1;
      if (fade >= 1) {
        scene = 'playing';
        audio.loop('snd_levelLoop');
        game.start(0);
      }
    } else if (scene === 'playing') {
      const input = [new Set(held), pressed, released];
      pressed = new Set();
      released = new Set();
      game.step(...input);
      particles = particles.filter((particle) => {
        particle.x += particle.dx;
        particle.y += particle.dy;
        particle.life -= particle.fade;
        return particle.life > 0;
      });
    }
    if (scene !== 'playing') {
      pressed.clear();
      released.clear();
    }
  }

  let last = performance.now();
  let owed = 0;
  function frame(now) {
    owed = Math.min(owed + now - last, STEP * 5); // do not race to catch up after a pause
    last = now;
    while (owed >= STEP) {
      step();
      owed -= STEP;
    }
    draw();
    requestAnimationFrame(frame);
  }

  audio.loop('snd_menu');
  showMessage('');
  requestAnimationFrame(frame);
}

main().catch((error) => {
  console.error(error);
  message.textContent = 'Somnio could not load. Please reload the page.';
  message.hidden = false;
});
