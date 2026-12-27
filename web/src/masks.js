/** Collision masks for precise sprites: pixels more opaque than the sprite's tolerance. */
export function buildMasks(sprites, images) {
  const masks = {};
  for (const [name, sprite] of Object.entries(sprites)) {
    if (!sprite.precise) continue;
    masks[name] = images[name].map((image) => {
      const surface = new OffscreenCanvas(sprite.width, sprite.height);
      const surfaceContext = surface.getContext('2d', { willReadFrequently: true });
      surfaceContext.drawImage(image, 0, 0);
      const pixels = surfaceContext.getImageData(0, 0, sprite.width, sprite.height).data;
      const bits = new Uint8Array(sprite.width * sprite.height);
      for (let i = 0; i < bits.length; i++) bits[i] = pixels[i * 4 + 3] > sprite.tolerance ? 1 : 0;
      return { width: sprite.width, bits };
    });
    if (!sprite.separateMasks) {
      const merged = masks[name][0].bits.map((_, i) => Number(masks[name].some((mask) => mask.bits[i])));
      masks[name] = [{ width: sprite.width, bits: merged }];
    }
  }
  return masks;
}
