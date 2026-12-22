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

// src/transport/messages.js
var MAX_TEXT_BYTES = 160;
var SIZE = 5;
var Messages = class {
  constructor(write, deliver) {
    this.write = write;
    this.deliver = deliver;
    this.out = null;
    this.id = 0;
    this.ack = 0;
    this.index = 0;
    this.parts = [];
  }
  send(text) {
    if (this.out) return Promise.reject(new Error("Wait for the previous message to arrive."));
    if (typeof text !== "string") return Promise.reject(new TypeError("Expected a string."));
    const bytes = new TextEncoder().encode(text);
    if (!bytes.length || bytes.length > MAX_TEXT_BYTES)
      return Promise.reject(new RangeError("Send 1\u2013160 UTF-8 bytes."));
    this.id = this.id % 255 + 1;
    return new Promise((resolve, reject) => {
      this.out = { bytes, offset: 0, resolve, reject };
      this.flush();
    });
  }
  flush() {
    const packet = new Uint8Array(10);
    packet[0] = this.ack;
    packet[1] = this.index;
    if (this.out) {
      const { bytes, offset } = this.out;
      packet[2] = this.id;
      packet[3] = offset / SIZE;
      packet[4] = bytes.length;
      packet.set(bytes.subarray(offset, offset + SIZE), 5);
    }
    this.write(packet);
  }
  receive(packet) {
    if (packet.length !== 10) return;
    const [receipt, step, id, index, length] = packet;
    let dirty = false;
    if (this.out && receipt === this.id && step === this.out.offset / SIZE) {
      this.out.offset += SIZE;
      dirty = true;
      if (this.out.offset >= this.out.bytes.length) {
        this.out.resolve();
        this.out = null;
      }
    }
    if (id && length && length <= MAX_TEXT_BYTES && index * SIZE < length) {
      const fresh = id !== this.ack && index === 0;
      if (fresh || id === this.ack && index === this.index + 1 && this.length === length) {
        if (fresh) {
          this.parts = [];
          this.length = length;
        }
        this.ack = id;
        this.index = index;
        this.parts.push(...packet.slice(5, 5 + Math.min(SIZE, length - SIZE * index)));
        this.flush();
        if (this.parts.length === length)
          this.deliver(new TextDecoder().decode(Uint8Array.from(this.parts)));
        return;
      }
    }
    if (dirty) this.flush();
  }
  close() {
    this.out?.reject(new Error("Link closed before confirmation."));
    this.out = null;
  }
};

// src/transport/frame.js
var CAPACITY = 10;

// src/index.js
function isSupported() {
  return !!(globalThis.isSecureContext && globalThis.AudioContext && globalThis.AudioWorkletNode && globalThis.navigator?.mediaDevices?.getUserMedia);
}
function createChirp(options = {}) {
  const {
    role,
    bandHz = 20400,
    replyBandHz,
    profile = 0,
    onDiagnostic,
    mode = "messages",
    workletUrl = new URL("./worklet.js", import.meta.url),
    onStatus,
    onMessage,
    onState,
    onStats,
    onSearch,
    onQuality,
    onGuard,
    onListening
  } = options;
  if (!["host", "guest"].includes(role)) throw new TypeError("Set role to host or guest.");
  if (!["messages", "state", "diagnostics"].includes(mode))
    throw new TypeError("Unknown link mode.");
  if (replyBandHz !== void 0 && (!BANDS.includes(replyBandHz) || options.bandHz === void 0) || !BANDS.includes(bandHz) || ![0, 1, 2].includes(profile))
    throw new RangeError("Unsupported band or profile.");
  let status = "idle", ctx, stream, source, node, latestQuality, interruption, deadline;
  const change = (next, reason) => {
    status = next;
    onStatus?.(next, reason);
  };
  const inbox = new Messages(
    (bytes) => node.port.postMessage(bytes),
    (text) => onMessage?.(text)
  );
  const hide = () => {
    if (document.hidden) close("Page hidden.");
  };
  const leave = () => close("Page closed.");
  function close(reason = "Closed.") {
    if (status === "closed") return;
    clearTimeout(deadline);
    clearTimeout(interruption);
    if (ctx) {
      ctx.onstatechange = null;
      document.removeEventListener("visibilitychange", hide);
      window.removeEventListener("pagehide", leave);
      if (node) {
        node.port.onmessage = null;
        node.onprocessorerror = null;
        node.port.close();
        node.disconnect();
      }
      source?.disconnect();
      stream?.getTracks().forEach((track) => track.stop());
      ctx.close().catch(() => {
      });
    }
    inbox.close();
    change("closed", reason);
  }
  function receive({ data }) {
    if (status === "closed") return;
    if (data.kind === "end") return close(data.reason);
    if (data.kind === "ready") {
      clearTimeout(deadline);
      change("ready");
      return;
    }
    if (data.kind === "quality") {
      latestQuality = data.value;
      onQuality?.(data.value);
      return;
    }
    if (data.kind === "guard") {
      onGuard?.(data.paused);
      return;
    }
    if (data.kind === "listening") {
      if (status === "ready") onListening?.(data.seconds);
      return;
    }
    if (data.kind === "search") {
      onSearch?.(data.bandHz, data.replyBandHz);
      return;
    }
    if (mode === "diagnostics") {
      if (data.kind === "peer" || data.result?.replies) {
        if (status !== "connected") change("connected");
      }
      onDiagnostic?.(data);
      return;
    }
    if (data.verified === false) {
      onStats?.(data.stats);
      return;
    }
    if (status !== "connected") change("connected");
    if (status === "closed") return;
    if (mode === "messages") inbox.receive(data.bytes);
    else if (data.bytes.length) onState?.(data.bytes, data.stats);
    onStats?.(data.stats);
  }
  function checkOpen() {
    if (status === "closed") throw new Error("Link closed during startup.");
  }
  async function resumeAudio() {
    let timer;
    try {
      await Promise.race([
        ctx.resume(),
        new Promise((_, reject) => {
          timer = setTimeout(
            () => reject(new Error("Audio is paused. Close other audio apps and tap Retry.")),
            3e3
          );
        })
      ]);
    } finally {
      clearTimeout(timer);
    }
  }
  async function start() {
    if (status !== "idle") throw new Error("Create a fresh link for each session.");
    try {
      if (!isSupported())
        throw new Error("Use HTTPS or localhost in a browser with Web Audio and microphone access.");
      change("starting");
      checkOpen();
      ctx = new AudioContext({ latencyHint: "interactive" });
      document.addEventListener("visibilitychange", hide);
      window.addEventListener("pagehide", leave);
      await resumeAudio();
      checkOpen();
      const mic = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          autoGainControl: false,
          noiseSuppression: false,
          echoCancellation: false
        }
      });
      if (status === "closed") mic.getTracks().forEach((t) => t.stop());
      checkOpen();
      stream = mic;
      if (![44100, 48e3].includes(ctx.sampleRate))
        throw new Error("Use a 44.1 or 48 kHz audio route. Disconnect headphones.");
      try {
        await ctx.audioWorklet.addModule(workletUrl);
      } catch {
        throw new Error("Audio processor failed to load. Reopen this page online and retry.");
      }
      checkOpen();
      if (ctx.state !== "running") await resumeAudio();
      checkOpen();
      if (ctx.state !== "running") throw new Error("Audio interrupted. Tap to start again.");
      const id = 1 + Math.floor(Math.random() * 255);
      source = ctx.createMediaStreamSource(stream);
      node = new AudioWorkletNode(ctx, "chirp-v1", {
        outputChannelCount: [1],
        processorOptions: { role, id, mode, bandHz: options.bandHz, replyBandHz, profile }
      });
      node.port.onmessage = receive;
      node.onprocessorerror = () => close("Audio processing failed.");
      ctx.onstatechange = () => {
        if (ctx.state === "running") {
          clearTimeout(interruption);
          interruption = void 0;
        } else if (ctx.state === "closed") {
          close("Audio interrupted.");
        } else if (!interruption) {
          if (latestQuality) onQuality?.({ ...latestQuality, state: "interrupted" });
          interruption = setTimeout(() => {
            if (ctx.state !== "running")
              close("Audio stayed paused. Check the microphone and tap Retry.");
          }, 8e3);
          ctx.resume().catch(() => {
          });
        }
      };
      stream.getAudioTracks()[0].onended = () => close("Microphone disconnected.");
      deadline = setTimeout(
        () => close("No live microphone input. Check mute and the selected microphone, then retry."),
        5e3
      );
      source.connect(node);
      node.connect(ctx.destination);
    } catch (err) {
      close(
        err.name === "NotAllowedError" ? "Microphone blocked. Allow microphone access in browser and system settings, then retry." : err.message || err.name || "Audio could not start."
      );
      throw err;
    }
  }
  return {
    get status() {
      return status;
    },
    start,
    close,
    resumeAfterCheck() {
      if (status !== "closed" && latestQuality?.state === "held")
        node.port.postMessage({ kind: "resume" });
    },
    async send(text) {
      if (mode !== "messages" || status !== "connected")
        throw new Error("Wait for a connected messages link.");
      return inbox.send(text);
    },
    setState(bytes) {
      if (mode !== "state" || !node || status === "closed")
        throw new Error("Start a state link first.");
      if (!(bytes instanceof Uint8Array) || !bytes.length || bytes.length > CAPACITY)
        throw new RangeError("Expected 1\u201310 bytes in a Uint8Array.");
      node.port.postMessage(bytes);
    }
  };
}
export {
  CAPACITY,
  MAX_TEXT_BYTES,
  PRESETS,
  createChirp,
  isSupported
};
