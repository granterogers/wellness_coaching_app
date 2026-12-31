/**
 * Record here (DECISIONS 2026-12-30) makes AAC with the browser's own encoder, which Chrome and Edge
 * on a Mac or Windows and Safari on a Mac have, and the Chromium the films are recorded in (Linux)
 * hasn't, so there the panel would only say which browsers can record. For the film, a stand-in
 * encoder answers for AAC at Record here's 64 kbps, mono: for each 1024 samples the microphone gives
 * (Chromium's own fake microphone), it hands back the next frame of a real AAC file made with ffmpeg
 * (the demo recording), so the take is a real M4A that plays, trims and uploads as on the coach's
 * computer. Anything else (other codecs, the demo video's 96 kbps, a browser with its own AAC) is the
 * browser's own encoder, untouched. Film only: never part of the app.
 */
import type { Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { BACKEND } from '../../../e2e/session';

/** The address the page reads the AAC frames from (answered by a route, never the network). */
const TAKE_URL = `${BACKEND}/film/take.aac`;

/** The demo recording as ADTS AAC frames, 48 kHz mono 64 kbps, made once next to it. */
function takeFrames(recording: string): Buffer {
  const file = join(dirname(recording), 'take-64k.aac');
  if (!existsSync(file))
    execFileSync('ffmpeg', [
      ...['-v', 'error', '-y', '-i', recording],
      ...['-ac', '1', '-ar', '48000', '-c:a', 'aac', '-b:a', '64k', '-f', 'adts', file],
    ]);
  return readFileSync(file);
}

export async function aacStandIn(page: Page, recording: string): Promise<void> {
  await page.route(TAKE_URL, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'audio/aac',
      headers: { 'access-control-allow-origin': '*' },
      body: takeFrames(recording),
    }),
  );
  // A string, not a function: tsx would wrap the inner functions and class in a helper the page
  // doesn't have.
  await page.addInitScript({
    content: `(() => {
      const Real = window.AudioEncoder;
      if (!Real) return;
      const url = ${JSON.stringify(TAKE_URL)};
      const standIn = (c) =>
        c.codec.startsWith('mp4a') && c.numberOfChannels === 1 && c.sampleRate === 48000 && c.bitrate === 64000;
      let realAac = false;
      let frames = null;
      // The ADTS file's frames without their headers: the raw AAC an encoder hands back.
      const load = () =>
        (frames ??= fetch(url)
          .then((r) => r.arrayBuffer())
          .then((buf) => {
            const b = new Uint8Array(buf);
            const out = [];
            for (let i = 0; i + 7 <= b.length; ) {
              const length = ((b[i + 3] & 3) << 11) | (b[i + 4] << 3) | (b[i + 5] >> 5);
              const head = b[i + 1] & 1 ? 7 : 9;
              if (length <= head) break;
              out.push(b.slice(i + head, i + length));
              i += length;
            }
            return out;
          }));
      class Encoder extends EventTarget {
        #init; #real = null; #config = null; #state = 'unconfigured'; #given = 0; #sent = 0;
        #queue = Promise.resolve();
        constructor(init) { super(); this.#init = init; }
        get state() { return this.#real ? this.#real.state : this.#state; }
        get encodeQueueSize() { return this.#real ? this.#real.encodeQueueSize : 0; }
        configure(config) {
          if (!config.codec.startsWith('mp4a') || realAac) {
            this.#real ??= new Real(this.#init);
            this.#real.configure(config);
            return;
          }
          this.#config = config;
          this.#state = 'configured';
          // Mediabunny's priming check (no bitrate given): the stand-in has no priming to find, so
          // it says so, and the recording goes on with none.
          if (!standIn(config))
            queueMicrotask(() => this.#init.error(new DOMException('Not the stand-in configuration', 'NotSupportedError')));
        }
        encode(data) {
          if (this.#real) return this.#real.encode(data);
          this.#given += data.numberOfFrames;
          data.close();
          this.#queue = this.#queue.then(() => this.#emit(false));
        }
        async #emit(all) {
          const config = this.#config;
          if (!config || !standIn(config)) return;
          const list = await load();
          const rate = config.sampleRate;
          while ((this.#sent + 1) * 1024 <= this.#given || (all && this.#sent * 1024 < this.#given)) {
            const chunk = new EncodedAudioChunk({
              type: 'key',
              timestamp: Math.round(((this.#sent * 1024) / rate) * 1e6),
              duration: Math.round((1024 / rate) * 1e6),
              data: list[this.#sent % list.length],
            });
            // AAC-LC, 48 kHz, mono: its AudioSpecificConfig.
            const meta = this.#sent === 0
              ? { decoderConfig: { codec: config.codec, sampleRate: rate, numberOfChannels: 1, description: new Uint8Array([0x11, 0x88]) } }
              : undefined;
            this.#sent += 1;
            this.#init.output(chunk, meta);
          }
        }
        flush() {
          if (this.#real) return this.#real.flush();
          this.#queue = this.#queue.then(() => this.#emit(true));
          return this.#queue;
        }
        reset() {
          if (this.#real) return this.#real.reset();
          this.#given = 0;
          this.#sent = 0;
          this.#state = 'unconfigured';
        }
        close() {
          if (this.#real) return this.#real.close();
          this.#state = 'closed';
        }
        static async isConfigSupported(config) {
          const real = await Real.isConfigSupported(config);
          if (config.codec.startsWith('mp4a') && real.supported) realAac = true;
          if (real.supported || !standIn(config)) return real;
          return { supported: true, config };
        }
      }
      window.AudioEncoder = Encoder;
    })();`,
  });
}
