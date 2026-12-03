// Encodes the share card's frames into a looping GIF, off the main thread. Frames stream in as they are rendered:
// { type: 'start', width, height, delay, total }, then { type: 'frames', frames: [RGBA ArrayBuffer…] }, then { type: 'end' }.
// Every frame uses one palette (taken from the first batch) and a fixed ordered dither, so a pixel that didn't change
// keeps its index. After the first frame only pixels that changed visibly (lights, signs, traffic, rain) are stored;
// the rest is transparent over the previous frame. That keeps the file small and stops GIF color bands shimmering.
import { GIFEncoder, quantize, applyPalette } from 'https://cdn.jsdelivr.net/npm/gifenc@1.0.3/dist/gifenc.esm.js';

const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
const DITHER = 10; // ± color levels: enough to break up bands in the sky and fog
const THRESHOLD = 30; // summed RGB difference below which a pixel counts as unchanged

let job = null;

function start({ width, height, delay, total }) {
  const n = width * height;
  const offset = new Int8Array(n);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) offset[y * width + x] = Math.round((BAYER[(y & 3) * 4 + (x & 3)] / 15 - 0.5) * 2 * DITHER);
  }
  job = { width, height, delay, total, n, offset, palette: null, table: null, clear: 0, count: 0, shown: new Uint8Array(n), ref: new Uint8Array(n * 3), gif: GIFEncoder() };
}

function addFrames(frames) {
  const j = job;
  if (!j.palette) {
    const sample = new Uint8Array(j.n * 4 * frames.length);
    frames.forEach((f, k) => sample.set(new Uint8Array(f), k * j.n * 4));
    j.palette = quantize(sample, 255);
    j.clear = j.palette.length;
    j.table = [...j.palette, [0, 0, 0]];
  }
  for (const buffer of frames) {
    const first = j.count === 0;
    const rgba = new Uint8ClampedArray(buffer);
    const dithered = new Uint8ClampedArray(rgba);
    for (let p = 0, q = 0; p < j.n; p++, q += 4) {
      const d = j.offset[p];
      dithered[q] += d; dithered[q + 1] += d; dithered[q + 2] += d;
    }
    const index = applyPalette(dithered, j.palette);
    const { shown, ref, clear } = j;
    for (let p = 0, q = 0, r = 0; p < j.n; p++, q += 4, r += 3) {
      if (!first && Math.abs(rgba[q] - ref[r]) + Math.abs(rgba[q + 1] - ref[r + 1]) + Math.abs(rgba[q + 2] - ref[r + 2]) < THRESHOLD) {
        index[p] = clear;
        continue;
      }
      if (!first && index[p] === shown[p]) index[p] = clear;
      else shown[p] = index[p];
      ref[r] = rgba[q]; ref[r + 1] = rgba[q + 1]; ref[r + 2] = rgba[q + 2];
    }
    j.gif.writeFrame(index, j.width, j.height, { palette: first ? j.table : null, delay: j.delay, transparent: !first, transparentIndex: clear, dispose: 1 });
    j.count++;
    self.postMessage({ progress: j.count / j.total });
  }
}

self.onmessage = ({ data }) => {
  try {
    if (data.type === 'start') start(data);
    else if (data.type === 'frames') addFrames(data.frames);
    else if (data.type === 'end') {
      job.gif.finish();
      const bytes = job.gif.bytes();
      job = null;
      self.postMessage({ gif: bytes.buffer }, [bytes.buffer]);
    }
  } catch (error) {
    self.postMessage({ error: error.message });
  }
};
