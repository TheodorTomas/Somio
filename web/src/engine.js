// Game rules: a port of obj_controls / obj_character and the parts of the
// GameMaker: Studio 1 step (motion, masks, collision order) they rely on.
// Nothing here touches the page, so the same code can be driven by tests.

const GRAVITY = 0.5;
const MAX_FALL = 12;
const WALK = 3.2;
const JUMP = 8;
const FLASH_DISTANCE = 100;

const round = (value) => Math.floor(value + 0.5);

/** A placed object. GameMaker's image_* and speed variables, shortened. */
class Instance {
  constructor(data, placed) {
    this.object = placed.object;
    this.sprite = placed.sprite ?? data.objects[placed.object].sprite;
    this.x = placed.x;
    this.y = placed.y;
    this.scaleX = placed.scaleX;
    this.scaleY = placed.scaleY;
    this.angle = placed.angle;
    this.frame = 0;
    this.imageSpeed = placed.imageSpeed ?? 1;
    this.active = true;
  }
}

export class Game {
  /**
   * @param data  game.json
   * @param masks sprite name -> array of { width, bits } per frame, for precise sprites
   * @param hooks { sound(name), pitch(value), effect(kind, x, y), room(room), finished() }
   */
  constructor(data, masks, hooks) {
    this.data = data;
    this.masks = masks;
    this.hooks = hooks;
    this.levels = data.rooms.slice(1);
    this.hp = 100;
    this.deaths = [];
    this.deathCount = 0;
  }

  isA(object, ancestor) {
    for (let name = object; name; name = this.data.objects[name]?.parent) if (name === ancestor) return true;
    return false;
  }

  start(level) {
    this.hp = 100;
    this.clearDeaths();
    this.enter(level);
  }

  clearDeaths() {
    this.deaths = [];
    this.deathCount = 0;
  }

  enter(level) {
    this.level = level;
    this.room = this.levels[level];
    if (this.room.hp !== null) this.hp = this.room.hp;
    this.gravityDown = this.room.gravity !== 0;
    this.instances = this.room.instances.map((placed) => new Instance(this.data, placed));
    const all = (object) => this.instances.filter((i) => this.isA(i.object, object));
    this.player = all('obj_character')[0];
    this.blocks = all('obj_block');
    this.hazards = all('obj_death');
    this.traps = all('obj_parenttrap');
    this.exits = all('obj_levelexit');
    this.powerUps = all('obj_powerUp');
    this.hspeed = 0;
    this.vspeed = 0;
    this.direction = 0;
    this.gravity = 0;
    this.flashDrain = 0;
    this.gravityDrain = 0;
    this.left = false; // a room change ends the current step
    this.view = { x: 0, y: 0 };
    this.moveView();
    this.hooks.room(this.room);
  }

  restart() {
    this.enter(this.level);
    this.left = true;
  }

  // --- Collision masks -----------------------------------------------------

  bounds(instance, x = instance.x, y = instance.y) {
    const sprite = this.data.sprites[instance.sprite];
    const [left, top, right, bottom] = sprite.box;
    const xs = [(left - sprite.originX) * instance.scaleX, (right - sprite.originX) * instance.scaleX];
    const ys = [(top - sprite.originY) * instance.scaleY, (bottom - sprite.originY) * instance.scaleY];
    if (instance.angle === 0) {
      return [
        round(x + Math.min(...xs)),
        round(y + Math.min(...ys)),
        round(x + Math.max(...xs)),
        round(y + Math.max(...ys)),
      ];
    }
    const angle = (instance.angle * Math.PI) / 180;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const cornersX = xs.flatMap((cx) => ys.map((cy) => cx * cos + cy * sin));
    const cornersY = xs.flatMap((cx) => ys.map((cy) => cy * cos - cx * sin));
    return [
      round(x + Math.min(...cornersX)),
      round(y + Math.min(...cornersY)),
      round(x + Math.max(...cornersX)),
      round(y + Math.max(...cornersY)),
    ];
  }

  /** Returns a test for whether a room pixel is solid in the instance's mask. */
  pixelTest(instance, x, y) {
    const sprite = this.data.sprites[instance.sprite];
    if (!sprite.precise && instance.angle === 0) return () => true; // the bounds are the mask
    const frames = this.masks[instance.sprite];
    const mask = frames?.[Math.floor(instance.frame) % frames.length];
    const angle = (instance.angle * Math.PI) / 180;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const originX = round(x);
    const originY = round(y);
    const [left, top, right, bottom] = sprite.box;
    return (px, py) => {
      const dx = px + 0.5 - originX;
      const dy = py + 0.5 - originY;
      const sx = Math.floor((dx * cos - dy * sin) / instance.scaleX + sprite.originX);
      const sy = Math.floor((dx * sin + dy * cos) / instance.scaleY + sprite.originY);
      if (sx < left || sx >= right || sy < top || sy >= bottom) return false;
      return !sprite.precise || mask.bits[sy * mask.width + sx] === 1;
    };
  }

  overlaps(other, x = this.player.x, y = this.player.y) {
    const a = this.bounds(this.player, x, y);
    const b = (other.box ??= new Map()).get(other.sprite) ?? this.bounds(other);
    other.box.set(other.sprite, b); // nothing but the player ever moves
    const left = Math.max(a[0], b[0]);
    const top = Math.max(a[1], b[1]);
    const right = Math.min(a[2], b[2]);
    const bottom = Math.min(a[3], b[3]);
    if (left >= right || top >= bottom) return false;
    const inPlayer = this.pixelTest(this.player, x, y);
    const inOther = this.pixelTest(other, other.x, other.y);
    for (let py = top; py < bottom; py++) {
      for (let px = left; px < right; px++) if (inPlayer(px, py) && inOther(px, py)) return true;
    }
    return false;
  }

  hitsBlock(x, y) {
    return this.blocks.some((block) => this.overlaps(block, x, y));
  }

  // --- One step, in GameMaker's event order ---------------------------------

  /** @param held set of keys down; @param pressed / released keys changed since the last step */
  step(held, pressed, released) {
    this.left = false;
    const enabled = (keys) => new Set([...keys].filter((key) => !this.room.disabledKeys.includes(key)));
    held = enabled(held);
    pressed = enabled(pressed);
    released = enabled(released);
    const previous = { x: this.player.x, y: this.player.y };

    for (const instance of this.instances) this.animate(instance);
    this.drainPower();
    this.keysHeld(held);
    this.keysPressed(pressed);
    if (this.left) return;
    this.keysReleased(released);
    this.fall();

    this.vspeed += this.gravity * (this.gravityDown ? 1 : -1);
    if (this.vspeed !== 0) this.direction = this.vspeed > 0 ? 270 : 90;
    this.player.y += this.vspeed;

    this.leaveRoom();
    if (!this.left) this.collide(previous);
    if (!this.left) this.moveView();
  }

  animate(instance) {
    if (!instance.sprite) return;
    const count = this.data.sprites[instance.sprite].frames.length;
    instance.frame = (instance.frame + instance.imageSpeed) % count;
  }

  /** Alarms 1 and 2: teleport and gravity take their cost one point per step. */
  drainPower() {
    if (this.flashDrain > 0) {
      this.flashDrain -= 1;
      this.hp -= 1;
    }
    if (this.gravityDrain > 0) {
      this.gravityDrain -= 1;
      this.hp -= 1;
    }
  }

  setSprite(name, speed) {
    this.player.sprite = name;
    this.player.frame = 0;
    this.player.imageSpeed = speed;
  }

  setTrapSpeed(speed) {
    for (const trap of this.traps) trap.imageSpeed = speed;
  }

  walk(walkSprite, stopSprite, dx, insideRoom) {
    const { player } = this;
    if (player.sprite !== walkSprite) this.setSprite(walkSprite, 0.1);
    if (this.hitsBlock(player.x + dx, player.y)) this.setSprite(stopSprite, 1);
    else if (insideRoom) player.x += dx;
  }

  keysHeld(held) {
    if (held.has('Left')) this.walk('spr_left', 'spr_leftstop', -WALK, this.player.x > 3.2);
    if (held.has('Right')) {
      this.walk('spr_right', 'spr_rightstop', WALK, this.player.x < this.room.width - 12.8);
    }
    if (held.has('S')) {
      if (this.hp > 1) {
        if (this.hp < 100) {
          this.hooks.pitch(0.7);
          this.hp -= 0.1;
        }
      } else {
        this.hooks.pitch(1);
        this.setTrapSpeed(1);
      }
    }
  }

  keysPressed(pressed) {
    if (pressed.has('Left')) this.setSprite('spr_left', 0.1);
    if (pressed.has('Up') && this.vspeed === 0) {
      const down = this.gravityDown ? 1 : -1;
      if (this.hitsBlock(this.player.x, this.player.y + down)) this.vspeed = -JUMP * down;
    }
    if (pressed.has('Right')) this.setSprite('spr_right', 0.1);
    if (pressed.has('D') && this.hp > 4) this.flipGravity();
    if (pressed.has('F') && this.hp > 19) this.flash();
    if (pressed.has('S') && this.hp > 1) {
      this.hooks.pitch(0.7);
      this.setTrapSpeed(0.1);
      if (this.hp === 100) this.hp -= 0.0001;
    }
    if (pressed.has('R')) {
      this.hp = 100;
      this.clearDeaths();
      this.restart();
    } else if (pressed.has('B') && this.level + 1 < this.levels.length) {
      this.enter(this.level + 1);
      this.left = true;
    } else if (pressed.has('V') && this.level > 0) {
      this.enter(this.level - 1);
      this.left = true;
    }
  }

  keysReleased(released) {
    if (released.has('Left')) this.setSprite('spr_leftstop', 1);
    if (released.has('Up') && (this.gravityDown ? this.vspeed < 0 : this.vspeed > 0)) this.vspeed = 0;
    if (released.has('Right')) this.setSprite('spr_rightstop', 1);
    if (released.has('S')) {
      this.hooks.pitch(1);
      this.setTrapSpeed(1);
    }
  }

  flipGravity() {
    this.gravityDrain = 5;
    this.gravityDown = !this.gravityDown;
    if (this.player.scaleY === 1) {
      this.player.y += 15;
      this.player.scaleY = -1;
    } else {
      this.player.y -= 15;
      this.player.scaleY = 1;
    }
  }

  flash() {
    const { player } = this;
    this.hooks.effect('smoke', player.x, player.y);
    this.flashDrain = 20;
    let distance = FLASH_DISTANCE;
    if (player.sprite === 'spr_right' || player.sprite === 'spr_rightstop') {
      if (this.hitsBlock(player.x + distance, player.y)) {
        while (distance > 0 && this.hitsBlock(player.x + distance, player.y)) distance -= 5;
      } else {
        while (player.x + distance > this.room.width) distance -= 5;
      }
      player.x += distance;
    } else if (this.hitsBlock(player.x - distance, player.y)) {
      while (distance > 0 && this.hitsBlock(player.x - distance, player.y)) distance -= 5;
      player.x -= distance;
    } else {
      player.x = player.x < distance ? 16 : player.x - distance;
    }
    this.vspeed = 0;
    this.hooks.effect('explosion', player.x, player.y);
  }

  fall() {
    const down = this.gravityDown ? 1 : -1;
    this.gravity = this.hitsBlock(this.player.x, this.player.y + down) ? 0 : GRAVITY;
    if (this.vspeed * down > MAX_FALL) this.vspeed = MAX_FALL * down;
  }

  leaveRoom() {
    const [left, top, right, bottom] = this.bounds(this.player);
    const outside = right < 0 || bottom < 0 || left > this.room.width || top > this.room.height;
    if (outside && (this.player.y > this.room.height || this.player.y < 0)) {
      this.hooks.sound('snd_killcharacter');
      this.deathCount += 1;
      this.restart();
    }
  }

  collide(previous) {
    const { player } = this;
    for (const block of this.blocks) {
      if (!this.overlaps(block)) continue;
      // Solid: back to where the step began, then as close as possible.
      player.x = previous.x;
      player.y = previous.y;
      const dy = this.direction === 270 ? 1 : this.direction === 90 ? -1 : 0;
      const dx = this.direction === 0 ? 1 : 0;
      for (let i = 0; i < 12 && !this.hitsBlock(player.x + dx, player.y + dy); i++) {
        player.x += dx;
        player.y += dy;
      }
      this.vspeed = 0;
    }

    if (this.exits.some((exit) => this.overlaps(exit))) {
      this.hp = 100;
      this.hooks.sound('snd_finishlevel');
      if (this.level + 1 < this.levels.length) {
        this.clearDeaths();
        this.hooks.pitch(1);
        this.enter(this.level + 1);
      } else {
        this.hooks.finished();
      }
      this.left = true;
      return;
    }

    if (this.hazards.some((hazard) => this.overlaps(hazard))) {
      this.hooks.sound('snd_killcharacter');
      this.deaths.push({ x: player.x, y: player.y, type: Math.round(Math.random() * 3) });
      this.deathCount += 1;
      this.hooks.pitch(1);
      this.restart();
      return;
    }

    if (this.powerUps.some((powerUp) => powerUp.active && this.overlaps(powerUp))) {
      this.hp = 100;
      for (const powerUp of this.powerUps) powerUp.active = false;
    }
  }

  moveView() {
    const { width, height, borderX, borderY } = this.room.view;
    const follow = (position, view, size, border, limit) => {
      if (2 * border >= size) view = position - size / 2;
      else if (position - border < view) view = position - border;
      else if (position + border > view + size) view = position + border - size;
      return Math.max(0, Math.min(limit - size, Math.floor(view)));
    };
    this.view.x = follow(this.player.x, this.view.x, width, borderX, this.room.width);
    this.view.y = follow(this.player.y, this.view.y, height, borderY, this.room.height);
  }
}
