import {
  DEMO_AUDIO_BITRATE,
  DEMO_KEY_FRAME_SECONDS,
  demoCheck,
  demoFits,
  demoFrameRate,
  demoSize,
  demoVideoBitrate,
  type DemoRefusal,
} from '@/shared/demoVideo';

/**
 * A practice's demo video, made in the coach's browser (DECISIONS 2026-12-29): whatever clip they
 * choose (a phone's MOV or MP4, landscape or portrait) becomes an H.264 + AAC MP4 at most 720 px on
 * the short side, about 1 Mbps, 30 frames a second at most, a key frame every 2 seconds, and no
 * metadata tags (a phone clip's location stays on the phone). The original never leaves the
 * device. WebCodecs does the work, through Mediabunny (MPL-2.0), which is loaded only here, when
 * the coach chooses a clip: never in the client's bundle.
 *
 * Sound: AAC at 96 kbps where the browser can encode it (Chrome and Edge on a Mac or Windows,
 * Safari); elsewhere a clip whose sound is already AAC (any phone's) keeps it as it is; anything
 * else is refused, because a demo must be heard.
 */
export type Encoded = { blob: Blob; seconds: number; width: number; height: number };

export type EncodeProblem =
  | DemoRefusal
  /** This browser can't make (or read) the video: WebCodecs, H.264 or the clip's own format. */
  | 'unsupported'
  /** An HEVC (H.265) clip, as an iPhone records by default, that this browser can't read. */
  | 'hevc'
  /** Not a video at all, or one with no picture. */
  | 'unreadable'
  /** Something went wrong on the way. */
  | 'failed'
  | 'cancelled';

export interface EncodeOptions {
  /** Bytes left in the coach's room, or null while unknown. */
  room: number | null;
  /** 0 to 1, as the clip is worked through. */
  onProgress: (share: number) => void;
  signal: AbortSignal;
}

/** Whether this browser has what encoding needs at all (checked again, codec by codec, on a clip). */
export function canEncodeHere(): boolean {
  return typeof VideoEncoder !== 'undefined' && typeof VideoDecoder !== 'undefined';
}

/** Why a clip's picture can't be read here: named when it is HEVC, which has a way round. */
export function unreadableKind(codec: string | null): 'hevc' | 'unsupported' {
  return codec === 'hevc' ? 'hevc' : 'unsupported';
}

export async function encodeDemoVideo(
  file: Blob,
  opts: EncodeOptions,
): Promise<Encoded | { problem: EncodeProblem }> {
  if (!canEncodeHere()) return { problem: 'unsupported' };
  // Read afresh each time: Stop can come at any await.
  const stopped = () => opts.signal.aborted;
  const mb = await import('mediabunny');
  if (stopped()) return { problem: 'cancelled' };
  const input = new mb.Input({ source: new mb.BlobSource(file), formats: mb.ALL_FORMATS });
  try {
    let track;
    try {
      await input.getFormat();
      track = await input.getPrimaryVideoTrack();
    } catch {
      return { problem: 'unreadable' };
    }
    if (!track) return { problem: 'unreadable' };
    const seconds = await input.computeDuration();
    const width = await track.getDisplayWidth();
    const height = await track.getDisplayHeight();
    const refused = demoCheck(seconds, width, height, opts.room);
    if (refused) return { problem: refused };
    if (!(await track.canDecode())) return { problem: unreadableKind(await track.getCodec()) };

    const size = demoSize(width, height);
    const quality = new mb.Quality({ bitrate: demoVideoBitrate(size.width, size.height) });
    if (!(await mb.canEncodeVideo('avc', { ...size, quality }))) return { problem: 'unsupported' };

    const sound = await input.getPrimaryAudioTrack();
    let audio: Parameters<typeof mb.Conversion.init>[0]['audio'] = { discard: true };
    if (sound) {
      const numberOfChannels = Math.min(2, Math.max(1, await sound.getNumberOfChannels()));
      const aac = {
        numberOfChannels,
        sampleRate: 48_000,
        quality: new mb.Quality({ bitrate: DEMO_AUDIO_BITRATE }),
      };
      if ((await sound.canDecode()) && (await mb.canEncodeAudio('aac', aac))) {
        audio = { codec: 'aac', ...aac, forceTranscode: true };
      } else if ((await sound.getCodec()) === 'aac') {
        audio = { codec: 'aac' }; // copied as it is
      } else {
        return { problem: 'unsupported' };
      }
    }

    const stats = await track.computePacketStats(120).catch(() => null);
    const frameRate = demoFrameRate(stats?.averagePacketRate ?? null);
    const target = new mb.BufferTarget();
    const output = new mb.Output({ format: new mb.Mp4OutputFormat({ fastStart: 'in-memory' }), target });
    const conversion = await mb.Conversion.init({
      input,
      output,
      tracks: 'primary',
      video: {
        codec: 'avc',
        ...size,
        fit: 'fill',
        quality,
        keyFrameInterval: DEMO_KEY_FRAME_SECONDS,
        ...(frameRate === null ? {} : { frameRate }),
        allowTransformationMetadata: false,
        forceTranscode: true,
      },
      audio,
      tags: {},
      showWarnings: false,
    });
    if (!conversion.isValid) return { problem: 'unsupported' };
    conversion.onProgress = (share) => {
      opts.onProgress(Math.max(0, Math.min(1, share)));
    };
    const cancel = () => void conversion.cancel();
    opts.signal.addEventListener('abort', cancel);
    try {
      if (stopped()) return { problem: 'cancelled' };
      await conversion.execute();
    } catch (e) {
      if (stopped() || e instanceof mb.ConversionCanceledError) return { problem: 'cancelled' };
      return { problem: 'failed' };
    } finally {
      opts.signal.removeEventListener('abort', cancel);
    }
    if (!target.buffer) return { problem: 'failed' };
    const blob = new Blob([target.buffer], { type: 'video/mp4' });
    const fits = demoFits(blob.size, opts.room);
    if (fits) return { problem: fits };
    return { blob, seconds, width: size.width, height: size.height };
  } catch {
    return { problem: stopped() ? 'cancelled' : 'failed' };
  } finally {
    input.dispose();
  }
}
