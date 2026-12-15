(() => {
  "use strict";

  const BAYER_4X4 = [
    -7, 1, -5, 3,
    5, -3, 7, -1,
    -4, 4, -6, 2,
    8, -2, 6, -4,
  ];

  function lerp(a, b, t) {
    return Math.round(a + (b - a) * t);
  }

  function buildPosterizarrPalette() {
    const pal = new Uint8Array(256 * 3);
    let idx = 0;
    const push = (r, g, b) => {
      if (idx >= 256) return;
      pal[idx * 3] = Math.max(0, Math.min(255, r));
      pal[idx * 3 + 1] = Math.max(0, Math.min(255, g));
      pal[idx * 3 + 2] = Math.max(0, Math.min(255, b));
      idx += 1;
    };

    // 1. 32 warm dark obsidian/charcoal tones (#050505 -> #3a2d24)
    for (let i = 0; i < 32; i += 1) {
      const t = i / 31;
      push(lerp(5, 58, t), lerp(5, 45, t), lerp(5, 36, t));
    }

    // 2. 48 Posterizarr orange/amber/gold/cream ramp
    for (let i = 0; i < 16; i += 1) {
      const t = i / 15;
      push(lerp(66, 255, t), lerp(24, 136, t), lerp(6, 13, t));
    }
    for (let i = 0; i < 16; i += 1) {
      const t = i / 15;
      push(255, lerp(136, 212, t), lerp(13, 88, t));
    }
    for (let i = 0; i < 16; i += 1) {
      const t = i / 15;
      push(255, lerp(215, 250, t), lerp(96, 232, t));
    }

    // 3. 32 celebration crimson/coral/magenta/violet burst tones
    for (let i = 0; i < 16; i += 1) {
      const t = i / 15;
      push(lerp(130, 255, t), lerp(20, 108, t), lerp(55, 148, t));
    }
    for (let i = 0; i < 16; i += 1) {
      const t = i / 15;
      push(lerp(110, 224, t), lerp(40, 140, t), lerp(160, 255, t));
    }

    // 4. 24 emerald/mint/cyan/sky celebration tones
    for (let i = 0; i < 12; i += 1) {
      const t = i / 11;
      push(lerp(24, 134, t), lerp(130, 239, t), lerp(72, 172, t));
    }
    for (let i = 0; i < 12; i += 1) {
      const t = i / 11;
      push(lerp(18, 125, t), lerp(110, 211, t), lerp(165, 252, t));
    }

    // 5. 100 balanced 5x5x4 RGB cube
    const rSteps = [0, 64, 128, 192, 255];
    const gSteps = [0, 64, 128, 192, 255];
    const bSteps = [0, 85, 170, 255];
    for (const r of rSteps) {
      for (const g of gSteps) {
        for (const b of bSteps) {
          push(r, g, b);
        }
      }
    }

    // 6. 20 neutral greys & crisp white
    for (let i = 0; i < 20; i += 1) {
      const v = lerp(42, 255, i / 19);
      push(v, v, v);
    }

    return pal;
  }

  const GLOBAL_PALETTE = buildPosterizarrPalette();

  function createPaletteMapper(palette) {
    const cache = new Int16Array(32768);
    cache.fill(-1);

    function nearestIndex(r, g, b) {
      const rc = r < 0 ? 0 : r > 255 ? 255 : r;
      const gc = g < 0 ? 0 : g > 255 ? 255 : g;
      const bc = b < 0 ? 0 : b > 255 ? 255 : b;
      const key = ((rc >> 3) << 10) | ((gc >> 3) << 5) | (bc >> 3);
      const cached = cache[key];
      if (cached >= 0) return cached;

      let bestIdx = 0;
      let bestDist = 0x7fffffff;
      for (let i = 0; i < 256; i += 1) {
        const off = i * 3;
        const dr = rc - palette[off];
        const dg = gc - palette[off + 1];
        const db = bc - palette[off + 2];
        const dist = dr * dr * 2 + dg * dg * 4 + db * db;
        if (dist < bestDist) {
          bestDist = dist;
          bestIdx = i;
          if (dist === 0) break;
        }
      }
      cache[key] = bestIdx;
      return bestIdx;
    }

    return function mapRgbaToIndexed(rgba, width, height, outIndexed) {
      let p = 0;
      for (let y = 0; y < height; y += 1) {
        const rowShift = (y & 3) << 2;
        for (let x = 0; x < width; x += 1) {
          const dither = BAYER_4X4[rowShift | (x & 3)];
          const off = p << 2;
          outIndexed[p] = nearestIndex(
            rgba[off] + dither,
            rgba[off + 1] + dither,
            rgba[off + 2] + dither
          );
          p += 1;
        }
      }
    };
  }

  class ByteStream {
    constructor(initialCap = 65536) {
      this.buf = new Uint8Array(initialCap);
      this.len = 0;
    }

    ensure(extra) {
      if (this.len + extra <= this.buf.length) return;
      let nextLen = this.buf.length * 2;
      while (nextLen < this.len + extra) nextLen *= 2;
      const next = new Uint8Array(nextLen);
      next.set(this.buf.subarray(0, this.len));
      this.buf = next;
    }

    pushByte(b) {
      this.ensure(1);
      this.buf[this.len++] = b & 0xff;
    }

    pushU16(v) {
      this.ensure(2);
      this.buf[this.len++] = v & 0xff;
      this.buf[this.len++] = (v >> 8) & 0xff;
    }

    pushBytes(arr) {
      this.ensure(arr.length);
      this.buf.set(arr, this.len);
      this.len += arr.length;
    }

    pushAscii(str) {
      this.ensure(str.length);
      for (let i = 0; i < str.length; i += 1) {
        this.buf[this.len++] = str.charCodeAt(i) & 0xff;
      }
    }

    toUint8Array() {
      return this.buf.slice(0, this.len);
    }
  }

  // Reusable hash table for fast GC-free LZW compression
  const HASH_SIZE = 16384;
  const HASH_MASK = HASH_SIZE - 1;

  function writeLzwImageData(stream, indexedPixels) {
    const minCodeSize = 8;
    const clearCode = 1 << minCodeSize; // 256
    const eoiCode = clearCode + 1;      // 257

    stream.pushByte(minCodeSize);

    const subBlock = new Uint8Array(256);
    let subLen = 0;
    let bitAcc = 0;
    let bitCount = 0;

    const flushSubBlock = () => {
      if (subLen === 0) return;
      stream.pushByte(subLen);
      stream.pushBytes(subBlock.subarray(0, subLen));
      subLen = 0;
    };

    const emitCode = (code, bits) => {
      bitAcc |= code << bitCount;
      bitCount += bits;
      while (bitCount >= 8) {
        subBlock[subLen++] = bitAcc & 0xff;
        if (subLen === 255) flushSubBlock();
        bitAcc >>= 8;
        bitCount -= 8;
      }
    };

    const hashKeys = new Int32Array(HASH_SIZE);
    const hashVals = new Int16Array(HASH_SIZE);
    hashKeys.fill(-1);

    let codeSize = minCodeSize + 1; // 9
    let nextCode = eoiCode + 1;     // 258
    let maxCode = 1 << codeSize;    // 512

    const resetDict = () => {
      hashKeys.fill(-1);
      codeSize = minCodeSize + 1;
      nextCode = eoiCode + 1;
      maxCode = 1 << codeSize;
    };

    emitCode(clearCode, codeSize);

    if (indexedPixels.length === 0) {
      emitCode(eoiCode, codeSize);
      if (bitCount > 0) {
        subBlock[subLen++] = bitAcc & 0xff;
      }
      flushSubBlock();
      stream.pushByte(0);
      return;
    }

    let prefix = indexedPixels[0];

    for (let i = 1; i < indexedPixels.length; i += 1) {
      const k = indexedPixels[i];
      const fkey = (prefix << 8) | k;
      let h = ((fkey * 2654435761) >>> 18) & HASH_MASK;
      let found = -1;

      while (true) {
        const existingKey = hashKeys[h];
        if (existingKey === -1) break;
        if (existingKey === fkey) {
          found = hashVals[h];
          break;
        }
        h = (h + 1) & HASH_MASK;
      }

      if (found !== -1) {
        prefix = found;
      } else {
        emitCode(prefix, codeSize);
        if (nextCode < 4096) {
          hashKeys[h] = fkey;
          hashVals[h] = nextCode;
          nextCode += 1;
          if (nextCode > maxCode && codeSize < 12) {
            codeSize += 1;
            maxCode = 1 << codeSize;
          }
        } else {
          emitCode(clearCode, codeSize);
          resetDict();
        }
        prefix = k;
      }
    }

    emitCode(prefix, codeSize);
    emitCode(eoiCode, codeSize);
    if (bitCount > 0) {
      subBlock[subLen++] = bitAcc & 0xff;
    }
    flushSubBlock();
    stream.pushByte(0);
  }

  function createGifEncoder(width, height, options = {}) {
    const loop = options.loop ?? 0;
    const defaultDelayCs = options.delayCs ?? 8;
    const palette = GLOBAL_PALETTE;
    const mapFrame = createPaletteMapper(palette);
    const indexedBuf = new Uint8Array(width * height);

    const stream = new ByteStream(262144);
    // Header
    stream.pushAscii("GIF89a");
    // Logical Screen Descriptor
    stream.pushU16(width);
    stream.pushU16(height);
    stream.pushByte(0xf7); // GCT=1, color res=7 (8-bit), sort=0, size=7 (256 colors)
    stream.pushByte(0x00); // background color index
    stream.pushByte(0x00); // pixel aspect ratio
    // Global Color Table (768 bytes)
    stream.pushBytes(palette);

    // NETSCAPE2.0 looping application extension
    stream.pushByte(0x21);
    stream.pushByte(0xff);
    stream.pushByte(0x0b);
    stream.pushAscii("NETSCAPE2.0");
    stream.pushByte(0x03);
    stream.pushByte(0x01);
    stream.pushU16(loop);
    stream.pushByte(0x00);

    return {
      addFrame(rgba, frameDelayCs = defaultDelayCs) {
        mapFrame(rgba, width, height, indexedBuf);

        // Graphic Control Extension
        stream.pushByte(0x21);
        stream.pushByte(0xf9);
        stream.pushByte(0x04);
        stream.pushByte(0x04); // disposal method = 1 (do not dispose), no transparency
        stream.pushU16(frameDelayCs);
        stream.pushByte(0x00);
        stream.pushByte(0x00);

        // Image Descriptor
        stream.pushByte(0x2c);
        stream.pushU16(0);
        stream.pushU16(0);
        stream.pushU16(width);
        stream.pushU16(height);
        stream.pushByte(0x00); // no local color table

        writeLzwImageData(stream, indexedBuf);
      },

      finish() {
        stream.pushByte(0x3b);
        return stream.toUint8Array();
      },
    };
  }

  const api = { createGifEncoder, GLOBAL_PALETTE };
  if (typeof window !== "undefined") {
    window.PosterizarrGifEncoder = api;
  }
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})();
