// Turns the GameMaker: Studio project in ../Somnia.gmx into a static site in ./dist.
// Rooms, sprites and sounds are read from the .gmx files, so editing the
// GameMaker project and rebuilding is enough to change the browser version.
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync, copyFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const project = join(here, '..', 'Somnia.gmx');
const dist = join(here, 'dist');

const read = (...path) => readFileSync(join(project, ...path), 'utf8');

function unescapeXml(text) {
  return text
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

/** Text of the first <tag> element. */
function text(xml, tag) {
  const match = xml.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`));
  return match ? unescapeXml(match[1]) : '';
}

/** Attributes of every <tag .../> element, numbers converted. */
function elements(xml, tag) {
  return [...xml.matchAll(new RegExp(`<${tag} ([^>]*?)/?>`, 'g'))].map(([, attributes]) => {
    const result = {};
    for (const [, key, raw] of attributes.matchAll(/(\w+)="([^"]*)"/g)) {
      const value = unescapeXml(raw);
      result[key] = value !== '' && !Number.isNaN(Number(value)) ? Number(value) : value;
    }
    return result;
  });
}

const projectXml = read('Somnia.project.gmx');
const listed = (tag, folder) =>
  [...projectXml.matchAll(new RegExp(`<${tag}>${folder}\\\\([^<]+)</${tag}>`, 'g'))].map((m) => m[1]);

rmSync(dist, { recursive: true, force: true });
for (const folder of ['sprites', 'backgrounds', 'sounds']) mkdirSync(join(dist, folder), { recursive: true });
cpSync(join(here, 'src'), dist, { recursive: true });

const sprites = {};
for (const name of listed('sprite', 'sprites')) {
  const xml = read('sprites', `${name}.sprite.gmx`);
  const number = (tag) => Number(text(xml, tag));
  const frames = [...xml.matchAll(/<frame [^>]*>images\\([^<]+)<\/frame>/g)].map((m) => m[1]);
  if (frames.length === 0) continue;
  for (const frame of frames) copyFileSync(join(project, 'sprites', 'images', frame), join(dist, 'sprites', frame));
  sprites[name] = {
    frames,
    originX: number('xorig'),
    originY: number('yorigin'),
    precise: number('colkind') === 0,
    tolerance: number('coltolerance'),
    separateMasks: number('sepmasks') !== 0,
    box: [number('bbox_left'), number('bbox_top'), number('bbox_right') + 1, number('bbox_bottom') + 1],
    width: number('width'),
    height: number('height'),
  };
}

const backgrounds = {};
for (const name of listed('background', 'background')) {
  const file = text(read('background', `${name}.background.gmx`), 'data').replace('images\\', '');
  copyFileSync(join(project, 'background', 'images', file), join(dist, 'backgrounds', file));
  backgrounds[name] = file;
}

const sounds = {};
for (const name of ['snd_menu', 'snd_levelLoop', 'snd_finishlevel', 'snd_killcharacter']) {
  const file = text(read('sound', `${name}.sound.gmx`), 'data');
  copyFileSync(join(project, 'sound', 'audio', file), join(dist, 'sounds', file));
  sounds[name] = file;
}

const objects = {};
for (const name of listed('object', 'objects')) {
  const xml = read('objects', `${name}.object.gmx`);
  const optional = (tag) => (text(xml, tag) === '<undefined>' ? null : text(xml, tag));
  objects[name] = {
    sprite: optional('spriteName'),
    parent: optional('parentName'),
    visible: text(xml, 'visible') !== '0',
  };
}

const spriteOrder = listed('sprite', 'sprites');
const rooms = listed('room', 'rooms').map((name) => {
  const xml = read('rooms', `${name}.room.gmx`);
  // Creation code is the first <code> of the room, and only ever sets a few globals.
  const code = text(xml, 'code');
  const assigned = (variable) => {
    const match = code.match(new RegExp(`\\b${variable}\\s*=\\s*(-?[\\d.]+)`));
    return match ? Number(match[1]) : null;
  };
  const view = elements(xml, 'view').find((v) => v.visible);
  return {
    name,
    width: Number(text(xml, 'width')),
    height: Number(text(xml, 'height')),
    hp: assigned('hp'),
    gravity: assigned('gravity_check'),
    disabledKeys: [...code.matchAll(/keyboard_set_map\(ord\("(\w)"\)/g)].map((m) => m[1]),
    background: elements(xml, 'background').find((b) => b.visible && b.name)?.name ?? null,
    view: view && { width: view.wview, height: view.hview, borderX: view.hborder, borderY: view.vborder },
    instances: elements(xml, 'instance').map((instance) => {
      const speed = instance.code.match(/image_speed = ([\d.]+)/);
      const sprite = instance.code.match(/sprite_index = (\d+)/);
      return {
        object: instance.objName,
        x: instance.x,
        y: instance.y,
        scaleX: instance.scaleX,
        scaleY: instance.scaleY,
        angle: instance.rotation,
        ...(speed && { imageSpeed: Number(speed[1]) }),
        ...(sprite && { sprite: spriteOrder[Number(sprite[1])] }),
      };
    }),
    tiles: elements(xml, 'tile')
      .sort((a, b) => b.depth - a.depth)
      .map((t) => [t.bgName, t.xo, t.yo, t.w, t.h, t.x, t.y, t.scaleX, t.scaleY]),
  };
});

writeFileSync(join(dist, 'game.json'), JSON.stringify({ sprites, backgrounds, sounds, objects, rooms }));
console.log(`Built ${rooms.length} rooms, ${Object.keys(sprites).length} sprites into web/dist`);
