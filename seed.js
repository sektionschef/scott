// Seeded randomness and token metadata in plain JavaScript.
//
// The same code runs locally, on ABX and on the classic Art Blocks generator.
// The seed is a 32-byte hex string ("0x" + 64 hex chars), looked up in order:
// 1. ABX: `seed` in the ABX token data. The ABX resolver injects
//    `window.abxTokenData`; vendor/abx/abx.js also reads the `?abx=` fallback
//    and exposes the result as `window.abx.tokenData`.
// 2. Classic Art Blocks: `tokenData.hash`, injected before the script runs.
// 3. Locally: `?hash=0x...` in the URL. Without one, a fresh random hash is
//    generated and written to `window.tokenData`.
// Features (traits) are published on `window.$features` and, when the ABX
// helper is loaded, through `abx.traits()`.
//
// Exposes a single global `Seed` with: hash, tokenId, rand(), setFeatures(),
// renderPreview(). Works as a classic <script> and as a side-effect ES module
// import, because it only writes to `window`.
(function (global) {
  "use strict";

  const HASH_PATTERN = /^0x[0-9a-fA-F]{64}$/;

  // Use the native generator before any sketch replaces Math.random.
  function createRandomHash() {
    const bytes = new Uint8Array(32);
    if (global.crypto && typeof global.crypto.getRandomValues === "function") {
      global.crypto.getRandomValues(bytes);
    } else {
      for (let i = 0; i < bytes.length; i += 1) {
        bytes[i] = Math.floor(Math.random() * 256);
      }
    }
    return "0x" + Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  }

  // ABX token data, or null when the page does not run under ABX. A bare
  // gateway URL (contract + tokenId only) carries no seed and falls through.
  function readAbxTokenData() {
    const abxData = (global.abx && global.abx.tokenData) || global.abxTokenData || null;
    if (!abxData || typeof abxData.seed !== "string") {
      return null;
    }
    if (!HASH_PATTERN.test(abxData.seed)) {
      throw new Error(`ABX tokenData.seed must be "0x" followed by 64 hex characters, got "${abxData.seed}".`);
    }
    return { hash: abxData.seed.toLowerCase(), tokenId: abxData.tokenId ?? "0" };
  }

  function resolveTokenData() {
    const abxData = readAbxTokenData();
    if (abxData) {
      return abxData;
    }

    const injected = global.tokenData;
    if (injected && typeof injected.hash === "string") {
      if (!HASH_PATTERN.test(injected.hash)) {
        throw new Error(`tokenData.hash must be "0x" followed by 64 hex characters, got "${injected.hash}".`);
      }
      return injected;
    }

    const params = new URLSearchParams(global.location ? global.location.search : "");
    const urlHash = params.get("hash");
    if (urlHash !== null && !HASH_PATTERN.test(urlHash)) {
      console.warn(`Ignoring ?hash="${urlHash}": expected "0x" followed by 64 hex characters. Using a random hash.`);
    }
    const hash = urlHash !== null && HASH_PATTERN.test(urlHash) ? urlHash.toLowerCase() : createRandomHash();
    const tokenId = params.get("tokenId") || "0";
    const data = { hash, tokenId };
    global.tokenData = data;
    return data;
  }

  // sfc32 (Small Fast Counter) seeded with 128 bits given as 32 hex chars.
  function sfc32(uint128Hex) {
    let a = parseInt(uint128Hex.substring(0, 8), 16);
    let b = parseInt(uint128Hex.substring(8, 16), 16);
    let c = parseInt(uint128Hex.substring(16, 24), 16);
    let d = parseInt(uint128Hex.substring(24, 32), 16);
    return function () {
      a |= 0; b |= 0; c |= 0; d |= 0;
      const t = (((a + b) | 0) + d) | 0;
      d = (d + 1) | 0;
      a = b ^ (b >>> 9);
      b = (c + (c << 3)) | 0;
      c = (c << 21) | (c >>> 11);
      c = (c + t) | 0;
      return (t >>> 0) / 4294967296;
    };
  }

  // Two generators, one per hash half, used alternately so all 256 bits of
  // the hash influence the sequence. Same scheme as the Art Blocks sample
  // Random class, including the warm-up that decorrelates similar seeds.
  function createHashRandom(hash) {
    const prngA = sfc32(hash.substring(2, 34));
    const prngB = sfc32(hash.substring(34, 66));
    for (let i = 0; i < 1e6; i += 2) {
      prngA();
      prngB();
    }
    let useA = false;
    return function rand() {
      useA = !useA;
      return useA ? prngA() : prngB();
    };
  }

  const tokenData = resolveTokenData();

  const Seed = {
    hash: tokenData.hash,
    tokenId: String(tokenData.tokenId),
    // Uniform float in [0, 1), deterministic for a given hash.
    rand: createHashRandom(tokenData.hash),
    // Such a generator for any hash. For debug pages that show several hashes.
    createRandom: createHashRandom,
    // Publishes traits. Classic Art Blocks reads window.$features, which must
    // be set synchronously during the first script run; ABX reads the value
    // passed to abx.traits() when it captures the still.
    setFeatures(features) {
      global.$features = { ...features };
      if (global.abx && typeof global.abx.traits === "function") {
        global.abx.traits({ ...features });
      }
      return global.$features;
    },
    // Signals that the final frame is on screen: abx.done() is the ABX
    // capture point; $renderPreview() only has an effect on classic Art Blocks
    // when the script set window.$useRenderPreview = true.
    renderPreview() {
      if (global.abx && typeof global.abx.done === "function") {
        global.abx.done();
      }
      if (typeof global.$renderPreview === "function") {
        global.$renderPreview();
      }
    },
  };

  global.Seed = Seed;
})(typeof window !== "undefined" ? window : globalThis);
