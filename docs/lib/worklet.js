// src/dsp/power.js
function binPower(codec, samples, first) {
  let total = 0;
  for (const [cos, sin] of codec.tables) {
    let a = 0, b = 0, p = first;
    for (let i = 0; i < codec.size; i++) {
      a += samples[p] * cos[i];
      b += samples[p] * sin[i];
      if (++p === samples.length) p = 0;
    }
    total += a * a + b * b;
  }
  return total;
}
function snrDb(total, noise) {
  if (!(noise > 0 && total > noise)) return null;
  return 10 * Math.log10((total - noise) / noise);
}
function highPass() {
  let previous = 0;
  return function filter(x) {
    const y = (x - previous) * 0.5;
    previous = x;
    return y;
  };
}

// src/dsp/filters.js
var sections = {
  44100: [
    [
      0.0019517616745793362,
      0.0021787552833483063,
      0.0019517616745793357,
      1,
      1.7842567981665904,
      0.8010149926874472
    ],
    [1, 1.835449473780827, 0.9999999999999998, 1, 1.84304642875909, 0.8810861294693397],
    [1, 1.9037101373590644, 0.9999999999999998, 1, 1.893908927708197, 0.9495579036226609],
    [1, 1.918616747137764, 0.9999999999999997, 1, 1.9234964292318066, 0.9869161162770679]
  ],
  48e3: [
    [0.002643638496832656, -0.002643638496832656, 0, 1, 0.7932316600625404, 0],
    [1, 1.08863159290949, 1, 1, 1.6246834201962999, 0.7143028234927691],
    [1, 1.601334921231958, 0.9999999999999996, 1, 1.6879364444069507, 0.854357211553621],
    [1, 1.7040271239644433, 1.0000000000000002, 1, 1.7289331580243539, 0.9422699837670766],
    [1, 1.7309529722977781, 0.9999999999999999, 1, 1.7528387935005345, 0.985355895528468]
  ]
};
var audibleFilter = {
  44100: [
    [
      0.36266553520486167,
      0.7221361467531558,
      0.36266553520486156,
      1,
      0.7500754468882412,
      0.23361094988378986
    ],
    [1, 1.9417021718404404, 1.0000000000000002, 1, 1.4321420067497341, 0.7234967898303964],
    [1, 1.9027395965260674, 1.0000000000000002, 1, 1.7056696500915536, 0.9343339723637288]
  ],
  48e3: [
    [0.20198301979210803, 0.3878109028824225, 0.20198301979210803, 1, 0.0347810113236596, 0],
    [1, 1, 0, 1, 0.6806715988035771, 0.3994528622852522],
    [1, 1.7879251625592176, 1.0000000000000002, 1, 1.2499963007085733, 0.7760224910198642],
    [1, 1.7144860613685216, 0.9999999999999999, 1, 1.4770387971748864, 0.9437288554649005]
  ]
};

// src/transport/bands.js
var BANDS = Object.freeze([20600, 20400, 20300]);
var TIMEOUTS = Object.freeze([0.46, 0.65, 1.05]);
var PRESETS = Object.freeze(
  Array.from(
    { length: 27 },
    (_, i) => Object.freeze({
      bandHz: BANDS[i % 3],
      replyBandHz: BANDS[(i + Math.floor(i / 9)) % 3],
      profile: Math.floor(i / 3) % 3
    })
  )
);

// src/transport/frame.js
function checksum(bytes) {
  let c = 65535;
  for (const byte of bytes) {
    c ^= byte << 8;
    for (let i = 0; i < 8; i++) c = (c << 1 ^ (c & 32768 ? 4129 : 0)) & 65535;
  }
  return c;
}
var CAPACITY = 10;
var FRAME_SIZE = 15;
var tags = { state: [10, 1, 2, 3], messages: [11, 4, 5, 6], diagnostics: [12] };
function pack(side, profile, id, seq, mode, payload2, replyHz) {
  if (!(payload2 instanceof Uint8Array) || payload2.length > CAPACITY)
    throw new RangeError("Expected at most 10 bytes");
  const frame = new Uint8Array(FRAME_SIZE);
  frame[0] = side << 7 | profile << 5 | seq;
  frame[1] = id;
  const code = replyHz === void 0 ? 0 : BANDS.indexOf(replyHz) + 1;
  if (replyHz !== void 0 && (!code || side || mode === "diagnostics"))
    throw new RangeError("Invalid reply band");
  frame[2] = tags[mode][code] << 4 | payload2.length;
  frame.set(payload2, 3);
  const c = checksum(frame.subarray(0, 13));
  frame[13] = c >> 8;
  frame[14] = c;
  return frame;
}
function unpack(bytes, side, profile, mode) {
  const [header, id, tag] = bytes, len = tag & 15, code = tags[mode].indexOf(tag >> 4);
  if (bytes.length !== FRAME_SIZE || !id || header >> 7 === side || (header >> 5 & 3) !== profile || len > CAPACITY || code < 0 || code > 0 && side !== 1)
    return null;
  if (checksum(bytes.subarray(0, 13)) !== (bytes[13] << 8 | bytes[14])) return null;
  return {
    ...code ? { replyHz: BANDS[code - 1] } : {},
    id,
    seq: header & 31,
    input: bytes.slice(3, 3 + len),
    m: profile
  };
}

// src/dsp/codec.js
var tau = 2 * Math.PI;
var ramp = (x) => 0.5 - 0.5 * Math.cos(Math.PI * Math.min(1, Math.max(0, x)));
var Codec = class {
  constructor(r, side, mode = "state", bandHz = 20400) {
    if (!sections[r]) throw new RangeError("Expected 44100 or 48000 Hz");
    this.mode = mode;
    this.blocks = FRAME_SIZE / 3;
    this.r = r;
    this.side = side;
    this.L = Math.round(0.014 * r);
    this.stride = Math.round(r / 6e3);
    this.start = Math.round(2e-3 * r);
    this.size = Math.round(0.01 * r);
    this.tables = [];
    this.drift = [];
    for (let k = 0; k < 12; k++) {
      let c = new Float32Array(this.L), s = new Float32Array(this.L);
      for (let i = 0; i < this.L; i++) {
        let z = tau * (bandHz + k * 100) * i / r;
        c[i] = Math.cos(z);
        s[i] = Math.sin(z);
      }
      this.tables.push([c, s]);
      this.drift.push(tau * (bandHz + k * 100) * (this.L / r - 0.014));
    }
    this.window = Float32Array.from(
      { length: this.L },
      (_, i) => 0.026 * ramp(Math.min(i, this.L - 1 - i) / (19e-4 * r))
    );
    this.out = new Float32Array(21 * this.L);
    this.history = new Float32Array(24 * this.L);
    this.time = 0;
    this.end = 0;
    this.pos = 0;
    this.coeff = sections[r].map((s) => [...s, 0, 0]);
    this.a = new Float64Array(12);
    this.b = new Float64Array(12);
    this.val = new Float64Array(FRAME_SIZE * 8);
    this.waiting = [];
    this.lock = 0;
    const d = this.stride;
    this.c = Float64Array.from({ length: d }, (_, j) => Math.cos(tau * (bandHz + 550) * j / r));
    this.s = Float64Array.from({ length: d }, (_, j) => -Math.sin(tau * (bandHz + 550) * j / r));
    const n = this.N = Math.floor(this.L / d);
    this.re = new Float64Array(n);
    this.im = new Float64Array(n);
    this.refR = new Float64Array(n);
    this.refI = new Float64Array(n);
    this.refEnergy = 0;
    this.idx = 0;
    this.u = 0;
    this.v = 0;
    this.symbol(0, side ^ 1, 0, 0);
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < d; j++) {
        this.refR[i] += this.c[j] * this.out[i * d + j];
        this.refI[i] += this.s[j] * this.out[i * d + j];
      }
      this.refEnergy += this.refR[i] ** 2 + this.refI[i] ** 2;
    }
    this.top = 0;
    this.when = -1;
    this.energy = 0;
  }
  symbol(j, side, mode, bits, phases = null) {
    const n = this.L, offset = j * n;
    this.out.fill(0, offset, offset + n);
    for (let k = 0; k < 12; k++) {
      let shift = 0;
      if (j) {
        if (mode === 0) shift = bits >>> 2 * k & 3;
        else {
          let index = (j - 1) % 2 * 12 + (mode === 2 && (j - 1) % 4 >= 2 ? (k + 5) % 12 : k);
          shift = (bits >>> index & 1) * 2;
        }
      }
      if (phases) shift = phases[k] = phases[k] + shift & 3;
      const a = (side ? -1 : 1) * Math.PI * k * k / 12 + shift * Math.PI / 2 + j * this.drift[k];
      const c = Math.cos(a), s = Math.sin(a), [u, v] = this.tables[k];
      for (let i = 0; i < n; i++) this.out[offset + i] += c * u[i] - s * v[i];
    }
    for (let i = 0; i < n; i++) this.out[offset + i] *= this.window[i];
  }
  send(id, seq, input, m, replyHz) {
    const bytes = pack(this.side, m, id, seq, this.mode, input, replyHz);
    const phases = new Uint8Array(12), per = 1 << m;
    this.symbol(0, this.side, m, 0);
    let j = 1;
    for (let i = 0; i < bytes.length; i += 3) {
      const bits = bytes[i] * 65536 + bytes[i + 1] * 256 + bytes[i + 2];
      for (let a = 0; a < per; a++) this.symbol(j++, this.side, m, bits, phases);
    }
    this.pos = 0;
    this.end = j * this.L;
  }
  unpack(m) {
    let bytes = [];
    for (let o = 0; o < this.blocks * 24; o += 24) {
      let word = 0;
      for (let i = 0; i < 24; i++) if (this.val[o + i] < 0) word |= 1 << i;
      bytes.push(word >> 16, word >> 8 & 255, word & 255);
    }
    return unpack(Uint8Array.from(bytes), this.side, m, this.mode);
  }
  output() {
    let x = this.pos < this.end ? this.out[this.pos++] : 0;
    for (let j = 0; j < this.coeff.length; j++) {
      let f = this.coeff[j], y = f[0] * x + f[6];
      f[6] = f[1] * x - f[4] * y + f[7];
      f[7] = f[2] * x - f[5] * y;
      x = y;
    }
    return x;
  }
  // Correlate the downsampled complex envelope with the opposite role’s reference.
  match() {
    const n = this.N, d = this.stride, i = this.idx;
    this.energy += this.u * this.u + this.v * this.v - this.re[i] ** 2 - this.im[i] ** 2;
    this.re[i] = this.u;
    this.im[i] = this.v;
    this.u = this.v = 0;
    this.idx = (i + 1) % n;
    if (this.time < this.lock || this.energy < 1e-10) return;
    let a = 0, b = 0, k = this.idx;
    for (let j = 0; j < n; j++) {
      a += this.re[k] * this.refR[j] + this.im[k] * this.refI[j];
      b += this.im[k] * this.refR[j] - this.re[k] * this.refI[j];
      if (++k === n) k = 0;
    }
    let corr = (a * a + b * b) / (this.energy * this.refEnergy);
    if (corr > 0.31 && corr > this.top) {
      this.top = corr;
      this.when = this.time;
    }
    if (this.top && this.time - this.when > 16e-4 * this.r) {
      let start = this.when - n * d;
      if (start >= 0 && this.waiting.length < 10) this.waiting.push({ start, m: 0 });
      this.top = 0;
    }
  }
  // Compare adjacent symbols to remove fixed channel phase. Compensate for
  // fractional symbol rounding across 44.1/48 kHz devices.
  decode(start, m) {
    const L = this.L, h = this.history, H = h.length;
    this.val.fill(0);
    const cnt = this.blocks, per = 1 << m;
    for (let j = 0; j <= cnt * per; j++) {
      const off = Math.floor((j - 1) / per) * 24;
      let first = (start + j * L + this.start) % H;
      for (let k = 0; k < 12; k++) {
        let [u, v] = this.tables[k], a = 0, b = 0, p = first;
        for (let i = this.start; i < this.start + this.size; i++) {
          a += h[p] * u[i];
          b -= h[p] * v[i];
          if (++p === H) p = 0;
        }
        if (!j) {
          this.a[k] = a;
          this.b[k] = b;
          continue;
        }
        const u0 = a * this.a[k] + b * this.b[k], v0 = b * this.a[k] - a * this.b[k], angle = this.drift[k];
        this.a[k] = a;
        this.b[k] = b;
        const re = u0 * Math.cos(angle) + v0 * Math.sin(angle), im = v0 * Math.cos(angle) - u0 * Math.sin(angle);
        if (!m) {
          let q = Math.abs(re) > Math.abs(im) ? re < 0 ? 2 : 0 : im < 0 ? 3 : 1;
          this.val[off + k * 2] = q & 1 ? -1 : 1;
          this.val[off + k * 2 + 1] = q & 2 ? -1 : 1;
        } else this.val[off + (j - 1) % 2 * 12 + ((j - 1) % per >= 2 ? (k + 5) % 12 : k)] += re;
      }
    }
    return this.unpack(m);
  }
  input(x) {
    const i = this.time % this.stride;
    this.u += x * this.c[i];
    this.v += x * this.s[i];
    this.history[this.time % this.history.length] = x;
    this.time++;
    if (i + 1 !== this.stride) return;
    this.match();
    for (let j = this.waiting.length - 1; j >= 0; j--) {
      let w = this.waiting[j];
      if (this.time < w.start + (1 + this.blocks * (1 << w.m)) * this.L) continue;
      let msg = this.decode(w.start, w.m);
      if (++w.m > 2) this.waiting.splice(j, 1);
      if (msg) {
        if (this.mode === "diagnostics") {
          const count = 1 + this.blocks * (1 << msg.m);
          let power = 0;
          for (let j2 = 0; j2 < count; j2++)
            power += binPower(
              this,
              this.history,
              (w.start + j2 * this.L + this.start) % this.history.length
            );
          msg.power = power / count;
        }
        this.waiting.length = 0;
        this.top = 0;
        this.lock = this.time + 5e-3 * this.r;
        return msg;
      }
    }
  }
};

// src/dsp/guard.js
var difference = (power, reference) => 10 * Math.log10((power + 1e-14) / (reference + 1e-14));
var SoundGuard = class {
  constructor(rate) {
    this.filter = audibleFilter[rate].map((s) => [...s, 0, 0]);
    this.period = rate / 5;
    this.fadeLength = Math.round(rate * 4e-3);
    this.sum = this.samples = this.windows = this.baseline = this.high = 0;
    this.paused = false;
    this.rechecks = [];
    this.floor = [];
    this.rise = 0;
    this.held = false;
    this.gain = 1;
  }
  get warning() {
    return "Sound repeatedly rose during transmission. Audio stopped. Check speaker volume and stop both devices if you heard tones.";
  }
  mute(codec) {
    if (!codec) return 0;
    if (this.fade > 0) return codec.output() * (--this.fade / this.fadeLength);
    codec.pos = codec.end;
    return 0;
  }
  resume() {
    if (!this.held) return;
    this.held = false;
    this.gain *= 0.5;
    this.rechecks.length = this.floor.length = this.high = 0;
    this.pauseStart = this.windows;
    this.samples = this.sum = 0;
  }
  unsafe(sample, active) {
    if (this.held) return false;
    for (const f of this.filter) {
      const y = f[0] * sample + f[6];
      f[6] = f[1] * sample - f[4] * y + f[7];
      f[7] = f[2] * sample - f[5] * y;
      sample = y;
    }
    this.sum += sample * sample;
    if (++this.samples < this.period) return false;
    const p = this.sum / this.period;
    this.samples = this.sum = 0;
    if (++this.windows <= 3) {
      this.baseline += p / 3;
      return false;
    }
    this.rise = difference(p, this.baseline);
    if (this.paused) {
      if (this.windows - this.pauseStart <= 2) return false;
      this.floor.push(p);
      if (this.floor.length < 5) return false;
      const sorted = this.floor.slice().sort((a, b) => a - b);
      this.floor.shift();
      if (difference(sorted[3], sorted[1]) > 4) return false;
      const ambient = sorted[2];
      if (difference(ambient, this.baseline) < 3) {
        this.rechecks = this.rechecks.filter((t) => this.windows - t < 75);
        this.rechecks.push(this.windows);
        if (this.rechecks.length >= 3) {
          this.held = true;
          return true;
        }
      }
      this.baseline = ambient;
      this.high = 0;
      this.paused = false;
      return false;
    }
    if (!active) {
      this.baseline += 0.18 * (p - this.baseline);
      this.high = 0;
      return false;
    }
    this.high = this.rise >= 6 ? this.high + 1 : 0;
    if (!this.high) this.baseline += 0.06 * (p - this.baseline);
    if (this.high >= 2) {
      this.paused = true;
      this.fade = this.fadeLength;
      this.pauseStart = this.windows;
      this.floor.length = 0;
    }
    return false;
  }
};

// src/transport/diagnostics.js
var trials = 20;
function median(values) {
  const v = values.filter(Number.isFinite).sort((a, b) => a - b);
  const mid = Math.floor(v.length / 2);
  return !v.length ? null : v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}
function summarize({
  bandHz,
  replyBandHz = bandHz,
  profile,
  attempts,
  elapsed,
  roundTrips,
  host,
  guest
}) {
  const replies = roundTrips.length;
  return {
    bandHz,
    replyBandHz,
    profile,
    attempts,
    replies,
    loss: 1 - replies / attempts,
    kbps: replies * 80 / elapsed,
    rttMs: median(roundTrips),
    hostDb: median(host),
    guestDb: median(guest),
    qualified: attempts === trials && replies >= trials - 1
  };
}
function winner(rows) {
  return rows.filter((r) => r.qualified).sort(
    (a, b) => b.replies - a.replies || b.kbps - a.kbps || a.rttMs - b.rttMs || b.bandHz - a.bandHz
  )[0] ?? null;
}
function payload(index, serial) {
  const data = Uint8Array.of(index, serial, 0, 0, 0, 0, 0, 0, 0, 0);
  data[3] = serial >>> 8;
  for (let i = 4; i < data.length; i++) data[i] = serial * 73 + i * 157 ^ serial >>> i;
  return data;
}
var Diagnostics = class {
  constructor(rate, { role, id }, emit) {
    this.rate = rate;
    this.emit = emit;
    this.guest = role === "guest";
    this.id = this.guest ? null : id;
    this.guard = new SoundGuard(rate);
    this.filter = highPass();
    this.codecs = BANDS.map((hz) => new Codec(rate, +this.guest, "diagnostics", hz));
    this.noise = BANDS.map(() => 0);
    this.window = new Float32Array(this.codecs[0].size);
    this.started = 0;
    this.frame = this.last = this.serial = this.index = 0;
    this.dead = false;
    this.rows = [];
  }
  finish(reason) {
    this.dead = true;
    this.emit({ kind: "end", reason });
    return 0;
  }
  send() {
    const { profile, bandHz, replyBandHz } = PRESETS[this.index];
    const band = BANDS.indexOf(bandHz);
    this.receiveBand = BANDS.indexOf(replyBandHz);
    this.row ??= {
      bandHz,
      replyBandHz,
      profile,
      attempts: 0,
      elapsed: 0,
      roundTrips: [],
      host: [],
      guest: []
    };
    this.sent = this.frame;
    this.active = this.codecs[band];
    this.serial++;
    this.active.send(this.id, this.serial % 32, payload(this.index, this.serial), profile);
    this.deadline = this.sent + this.rate * TIMEOUTS[profile];
  }
  record(msg) {
    const r = this.row;
    const ms = (this.frame - this.sent) * 1e3 / this.rate;
    r.elapsed += ms;
    r.attempts++;
    if (msg) {
      r.roundTrips.push(ms);
      r.host.push(snrDb(msg.power, this.noise[this.receiveBand]));
      r.guest.push(msg.input[2] ? msg.input[2] - 101 : null);
    }
    const result = summarize(r);
    this.emit({ kind: "probe", result });
    if (r.attempts === trials || r.attempts - r.roundTrips.length >= 2) {
      this.rows.push(result);
      this.row = null;
      if (++this.index === PRESETS.length) {
        const best = winner(this.rows);
        if (!best) {
          this.emit({ kind: "complete", best: null });
          return this.finish("Scan complete.");
        }
        this.best = best;
        this.active = this.codecs[BANDS.indexOf(best.bandHz)];
        this.repeats = 3;
        return this.announce();
      }
    }
    this.send();
  }
  announce() {
    const data = payload(255, 255);
    data[2] = BANDS.indexOf(this.best.replyBandHz);
    this.active.send(this.id, 31, data, this.best.profile);
    this.next = this.frame + this.active.end + Math.round(0.04 * this.rate);
    this.repeats--;
  }
  reply(msg, band) {
    if (this.id === msg.id && msg.input.length === 10 && msg.input[2] < 3 && msg.seq === 31 && msg.input[0] === 255 && msg.input[1] === 255) {
      this.emit({
        kind: "setting",
        bandHz: BANDS[band],
        replyBandHz: BANDS[msg.input[2]],
        profile: msg.m
      });
      return this.finish("Scan complete.");
    }
    const index = msg.input[0], serial = msg.input[1] + 256 * msg.input[3];
    const setting = PRESETS[index];
    if (msg.input.length !== 10 || !setting || setting.bandHz !== BANDS[band] || setting.profile !== msg.m || serial > trials * PRESETS.length || serial <= this.serial || msg.seq !== serial % 32 || this.id !== null && this.id !== msg.id)
      return;
    this.id = msg.id;
    this.serial = serial;
    if (!this.last) this.started = this.frame;
    this.last = this.frame;
    const db = snrDb(msg.power, this.noise[band]);
    const data = payload(index, serial);
    data[2] = db === null ? 0 : Math.min(255, Math.max(1, Math.round(db) + 101));
    this.active = this.codecs[BANDS.indexOf(setting.replyBandHz)];
    this.active.send(this.id, msg.seq, data, msg.m);
    this.emit({ kind: "peer", ...setting, guestDb: db });
  }
  step(sample) {
    if (this.dead) return 0;
    this.frame++;
    if (this.guard.unsafe(sample, this.serial > 0)) return this.finish(this.guard.warning);
    sample = this.filter(sample);
    if (this.frame <= this.rate * 0.6) {
      this.window[(this.frame - 1) % this.window.length] = sample;
      if (this.frame % this.window.length === 0)
        this.codecs.forEach((c, i) => {
          this.noise[i] += binPower(c, this.window, 0) / 60;
        });
      if (this.frame === this.rate * 0.6) this.emit({ kind: "ready" });
      return 0;
    }
    if (this.guest && !this.last) {
      if (this.frame >= this.rate * 420)
        return this.finish("Listening paused after seven minutes. Start the guest again.");
    } else if (this.frame - this.started > this.rate * 390)
      return this.finish("Scan time limit reached.");
    if (this.guard.paused) return this.guard.mute(this.active);
    if (this.best) {
      if (this.frame >= this.next) {
        if (this.repeats) this.announce();
        else {
          this.emit({ kind: "complete", best: this.best });
          return this.finish("Scan complete.");
        }
      }
      return this.active.output();
    }
    if (this.guest) {
      if (this.last && this.frame - this.last > this.rate * 35)
        return this.finish("Listening ended. Check the host results or restart both phones.");
      for (let i = 0; i < this.codecs.length; i++) {
        const msg = this.codecs[i].input(sample);
        if (msg) this.reply(msg, i);
      }
    } else {
      if (!this.row) this.send();
      const msg = this.codecs[this.receiveBand].input(sample);
      if (msg && msg.id === this.id && msg.seq === this.serial % 32 && msg.m === this.row.profile && msg.input.length === 10 && msg.input[0] === this.index && msg.input[1] + 256 * msg.input[3] === this.serial)
        this.record(msg);
      else if (this.frame >= this.deadline) this.record(null);
    }
    return this.dead ? 0 : this.active?.output() ?? 0;
  }
};

// src/transport/routes.js
var Routes = class {
  constructor(bands) {
    this.pairs = bands.flatMap(
      (_, offset) => bands.map((_2, tx) => ({ tx, rx: (tx + offset) % bands.length }))
    );
    this.restart();
  }
  restart() {
    this.queue = [...this.pairs];
    this.scores = new Map(this.pairs.map((pair) => [pair, 0]));
    this.round = 1;
    this.current = this.queue.shift();
    this.locked = false;
  }
  record(ok) {
    if (this.locked) return;
    if (ok) this.scores.set(this.current, this.scores.get(this.current) + 1);
    if (!this.queue.length) {
      const ranked = this.pairs.slice().sort((a, b) => this.scores.get(b) - this.scores.get(a));
      const best = this.scores.get(ranked[0]);
      if (!best) {
        this.restart();
        return "empty";
      }
      if (this.round === 3) {
        this.current = ranked[0];
        this.locked = true;
        return;
      }
      this.queue = ranked.filter(
        (p) => this.scores.get(p) + 3 - this.round >= best && this.scores.get(p) > 0
      );
      this.round++;
    }
    this.current = this.queue.shift();
  }
};

// src/transport/quality.js
var Quality = class {
  constructor() {
    this.history = [];
    this.rttMs = null;
    this.gapMs = null;
  }
  record(ok) {
    this.history.push(ok);
    if (this.history.length > 16) this.history.shift();
  }
  snapshot(s) {
    const ageMs = s.last ? 1e3 * (s.frame - s.last) / s.rate : null;
    const delivery = this.history.length ? this.history.filter(Boolean).length / this.history.length : null;
    const late = ageMs !== null && ageMs > [1100, 1500, 2200][s.profile];
    let state;
    if (s.guard.held) state = "held";
    else if (s.guard.paused) state = "adapting";
    else if (!s.last) state = s.guest ? "listening" : "searching";
    else if (late || s.misses >= 2) state = "reconnecting";
    else if (s.verifying) state = "verifying";
    else if (delivery < 0.85 || s.misses) state = "weak";
    else state = "connected";
    return {
      state,
      ageMs,
      delivery,
      history: this.history.slice(),
      rttMs: this.rttMs,
      gapMs: this.gapMs,
      bandHz: s.bands[s.band],
      replyBandHz: s.bands[s.replyBand],
      scanning: !!s.routes && !s.routes.locked,
      profile: s.profile,
      received: s.received,
      noiseChangeDb: s.guard.rise
    };
  }
};

// src/transport/session.js
var Session = class {
  constructor(rate, { role, id, mode, bandHz, replyBandHz = bandHz, profile = 0 }, emit) {
    this.rate = rate;
    this.guest = role === "guest";
    this.id = id;
    this.messaging = mode === "messages";
    this.verifying = this.messaging && this.guest;
    this.emit = emit;
    this.filter = highPass();
    this.bands = [20400, 20300, 20600];
    this.fixed = bandHz !== void 0;
    if (!this.guest && !this.fixed) this.routes = new Routes(this.bands);
    this.codecs = this.bands.map((band) => new Codec(rate, +this.guest, mode, band));
    this.band = this.fixed ? this.bands.indexOf(bandHz) : 0;
    this.replyBand = this.fixed ? this.bands.indexOf(replyBandHz) : 0;
    this.codec = this.codecs[this.guest ? this.replyBand : this.band];
    this.guard = new SoundGuard(rate);
    this.local = new Uint8Array();
    this.seq = -1;
    this.frame = 0;
    this.last = 0;
    this.started = 0;
    this.profile = this.initialProfile = profile;
    this.quality = new Quality();
    this.misses = this.good = this.nextAttempt = 0;
    this.pending = false;
    this.dead = false;
    this.loss = 0;
    this.streak = 0;
    this.received = 0;
  }
  finish(reason) {
    this.dead = true;
    this.emit({ kind: "end", reason });
  }
  transmit() {
    if (this.routes) {
      const { tx, rx } = this.routes.current;
      this.band = tx;
      this.replyBand = rx;
      this.codec = this.codecs[tx];
      if (!this.routes.locked && !this.received)
        this.emit({ kind: "search", bandHz: this.bands[tx], replyBandHz: this.bands[rx] });
    }
    this.seq = (this.seq + 1) % 32;
    this.sent = this.frame;
    this.pending = true;
    const payload2 = this.messaging && this.received && !this.local.length ? Uint8Array.of(1) : this.local;
    this.codec.send(
      this.id,
      this.seq,
      payload2,
      this.profile,
      this.band === this.replyBand ? void 0 : this.bands[this.replyBand]
    );
  }
  receive(msg, band) {
    let rtt = null;
    if (this.guest) {
      const reply = msg.replyHz === void 0 ? band : this.bands.indexOf(msg.replyHz);
      if (reply < 0 || this.fixed && (band !== this.band || reply !== this.replyBand)) return;
      if (!this.last) {
        this.id = msg.id;
        this.started = this.frame;
      }
      if (this.id !== msg.id || msg.seq === this.seq) return;
      if (this.last) {
        this.quality.gapMs = (this.frame - this.last) * 1e3 / this.rate;
        const skipped = (msg.seq - this.seq + 31) % 32;
        for (let i = 0; i < Math.min(16, skipped); i++) this.quality.record(false);
      }
      if (msg.input.length === 10 || msg.input.length === 1 && msg.input[0] === 1)
        this.verifying = false;
      this.band = band;
      this.replyBand = reply;
      this.codec = this.codecs[reply];
      this.seq = msg.seq;
      this.profile = msg.m;
      this.codec.send(this.id, msg.seq, this.local, msg.m);
    } else {
      if (!this.pending || msg.seq !== this.seq || msg.id !== this.id || msg.m !== this.profile)
        return;
      this.routes?.record(true);
      this.pending = false;
      this.streak = this.misses = 0;
      if (++this.good >= 12 && this.profile > this.initialProfile) {
        this.profile--;
        this.good = 0;
      }
      rtt = 1e3 * (this.frame - this.sent) / this.rate;
    }
    this.quality.record(true);
    this.quality.rttMs = rtt;
    this.last = this.frame;
    this.received++;
    this.emit({
      kind: "data",
      verified: !this.verifying,
      bytes: msg.input,
      stats: {
        bandHz: this.bands[this.band],
        replyBandHz: this.bands[this.replyBand],
        profile: this.profile,
        rttMs: rtt,
        received: this.received,
        timeouts: this.guest ? null : this.loss
      }
    });
  }
  missedReply() {
    this.pending = false;
    this.loss++;
    this.misses++;
    this.good = 0;
    this.quality.record(false);
    if (this.misses >= 9) this.nextAttempt = this.frame + Math.round(0.8 * this.rate);
    if (this.routes && !this.routes.locked) {
      if (this.routes.record(false) === "empty")
        this.profile = this.profile === 2 ? this.initialProfile : this.profile + 1;
      return;
    }
    if (++this.streak < 3) return;
    this.routes?.restart();
    this.streak = 0;
    if (this.profile < 2) {
      this.profile++;
      return;
    }
    this.profile = this.initialProfile;
  }
  step(sample) {
    if (this.dead) return 0;
    this.frame++;
    if (this.frame - this.started >= this.rate * 420) {
      this.finish(
        this.guest && !this.last ? "Listening paused after seven minutes. Tap Retry to wait again." : "Seven-minute audio limit reached."
      );
      return 0;
    }
    if (this.guard.unsafe(sample, this.last > 0 || this.pending)) {
      return 0;
    }
    if (this.frame === this.rate * 0.6) this.emit({ kind: "ready" });
    if (this.frame < this.rate * 0.66) return 0;
    if (this.guard.paused) return this.guard.gain * this.guard.mute(this.codec);
    const x = this.filter(sample);
    if (this.guest) {
      for (let i = 0; i < this.codecs.length; i++) {
        const msg = this.codecs[i].input(x);
        if (msg) this.receive(msg, i);
      }
    } else {
      const msg = this.codecs[this.replyBand].input(x);
      if (msg) this.receive(msg, this.band);
    }
    if (!this.guest) {
      if (this.pending && this.frame - this.sent > this.rate * TIMEOUTS[this.profile])
        this.missedReply();
      if (!this.pending && this.frame >= this.nextAttempt) this.transmit();
    }
    return this.guard.gain * this.codec.output();
  }
};

// src/worklet.js
var ChirpProcessor = class extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const Engine = options.processorOptions.mode === "diagnostics" ? Diagnostics : Session;
    this.session = new Engine(
      sampleRate,
      options.processorOptions,
      (msg) => this.port.postMessage(msg)
    );
    this.warmup = Math.round(sampleRate * 1.4);
    this.nextTick = sampleRate;
    this.nextReport = sampleRate * 0.6;
    this.port.onmessage = (e) => {
      if (e.data?.kind === "resume") {
        if (this.session instanceof Session) this.session.guard.resume();
      } else this.session.local = e.data;
    };
  }
  process(inputs, outputs) {
    const source = inputs[0][0], dest = outputs[0][0];
    if (source)
      for (let i = 0; i < dest.length; i++) {
        if (this.warmup > 0) {
          if (this.warmup < Math.round(sampleRate * 1.4) || source[i] !== 0) this.warmup--;
          continue;
        }
        dest[i] = this.session.step(source[i]);
      }
    const s = this.session;
    if (s.guest && !s.dead && !s.last && s.frame >= this.nextTick) {
      this.port.postMessage({ kind: "listening", seconds: this.nextTick / sampleRate });
      this.nextTick += sampleRate;
    }
    if (!s.dead && s.frame >= this.nextReport) {
      if (s.quality) this.port.postMessage({ kind: "quality", value: s.quality.snapshot(s) });
      if (this.paused !== s.guard.paused) {
        this.paused = s.guard.paused;
        this.port.postMessage({ kind: "guard", paused: this.paused });
      }
      this.nextReport += sampleRate / 4;
    }
    return !this.session.dead;
  }
};
registerProcessor("chirp-v1", ChirpProcessor);
