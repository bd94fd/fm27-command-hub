import assert from 'node:assert/strict';
import test from 'node:test';
import { createDomTestEnv } from '../testUtils/hookTestHarness.ts';
import { compressImageFile } from './imageCompression.ts';

interface FakeCanvasConfig {
  returnNullCtx?: boolean;
  throwOnDraw?: boolean;
  toDataUrlOutput?: string;
}

function setupImageCompressionMocks(
  env: ReturnType<typeof createDomTestEnv>,
  options: {
    readerDataUrl?: string;
    readerShouldError?: boolean;
    imageWidth?: number;
    imageHeight?: number;
    imageNaturalWidth?: number;
    imageNaturalHeight?: number;
    imageShouldError?: boolean;
    canvas?: FakeCanvasConfig;
  },
) {
  const recorded: {
    width: number;
    height: number;
    drawCalls: Array<[number, number, number, number]>;
    toDataUrlCalls: Array<[string, number | undefined]>;
  } = {
    width: 0,
    height: 0,
    drawCalls: [],
    toDataUrlCalls: [],
  };

  class MockFileReader {
    result: string | null = null;
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    readAsDataURL(): void {
      queueMicrotask(() => {
        if (options.readerShouldError) {
          this.onerror?.();
          return;
        }
        this.result = options.readerDataUrl ?? 'data:image/png;base64,UkFXSU1BR0U=';
        this.onload?.();
      });
    }
  }

  class MockImage {
    naturalWidth = options.imageNaturalWidth ?? options.imageWidth ?? 800;
    naturalHeight = options.imageNaturalHeight ?? options.imageHeight ?? 600;
    width = options.imageWidth ?? 800;
    height = options.imageHeight ?? 600;
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    set src(_value: string) {
      queueMicrotask(() => {
        if (options.imageShouldError) {
          this.onerror?.();
          return;
        }
        this.onload?.();
      });
    }
  }

  Object.defineProperty(globalThis, 'FileReader', {
    value: MockFileReader,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, 'Image', {
    value: MockImage,
    configurable: true,
    writable: true,
  });

  const origCreateElement = env.document.createElement.bind(env.document);
  env.document.createElement = ((tagName: string) => {
    if (tagName.toLowerCase() === 'canvas') {
      const fakeCanvas = {
        get width() {
          return recorded.width;
        },
        set width(val: number) {
          recorded.width = val;
        },
        get height() {
          return recorded.height;
        },
        set height(val: number) {
          recorded.height = val;
        },
        getContext: (type: string) => {
          if (type !== '2d' || options.canvas?.returnNullCtx) return null;
          return {
            drawImage: (_img: unknown, x: number, y: number, w: number, h: number) => {
              if (options.canvas?.throwOnDraw) {
                throw new Error('canvas draw failed');
              }
              recorded.drawCalls.push([x, y, w, h]);
            },
          };
        },
        toDataURL: (mime: string, quality?: number) => {
          recorded.toDataUrlCalls.push([mime, quality]);
          return options.canvas?.toDataUrlOutput ?? 'data:image/jpeg;base64,Q09NUFJFU1NFRA==';
        },
      };
      return fakeCanvas as unknown as HTMLCanvasElement;
    }
    return origCreateElement(tagName);
  }) as typeof env.document.createElement;

  return recorded;
}

test('compressImageFile downscales landscape images and preserves aspect ratio', async (t) => {
  const env = createDomTestEnv();
  t.after(env.cleanup);

  const recorded = setupImageCompressionMocks(env, {
    imageWidth: 3200,
    imageHeight: 1600,
  });
  const file = new env.window.File(['img'], 'landscape.png', { type: 'image/png' });
  const result = await compressImageFile(file, 1600, 0.8);

  assert.equal(recorded.width, 1600);
  assert.equal(recorded.height, 800);
  assert.deepEqual(recorded.drawCalls, [[0, 0, 1600, 800]]);
  assert.deepEqual(recorded.toDataUrlCalls, [['image/jpeg', 0.8]]);
  assert.deepEqual(result, {
    base64: 'Q09NUFJFU1NFRA==',
    mimeType: 'image/jpeg',
    name: 'landscape.png',
  });
});

test('compressImageFile downscales portrait images and leaves small images unscaled', async (t) => {
  const env = createDomTestEnv();
  t.after(env.cleanup);

  const portrait = setupImageCompressionMocks(env, {
    imageWidth: 1200,
    imageHeight: 2400,
  });
  const portraitFile = new env.window.File(['img'], 'portrait.png', { type: 'image/png' });
  await compressImageFile(portraitFile, 1200, 0.75);
  assert.equal(portrait.width, 600);
  assert.equal(portrait.height, 1200);

  const small = setupImageCompressionMocks(env, {
    imageWidth: 640,
    imageHeight: 480,
  });
  const smallFile = new env.window.File(['img'], 'small.png', { type: 'image/png' });
  await compressImageFile(smallFile, 1600, 0.82);
  assert.equal(small.width, 640);
  assert.equal(small.height, 480);
});

test('compressImageFile rejects when FileReader fails', async (t) => {
  const env = createDomTestEnv();
  t.after(env.cleanup);

  setupImageCompressionMocks(env, { readerShouldError: true });
  const file = new env.window.File(['bad'], 'KVV Zelzate broken.png', { type: 'image/png' });
  await assert.rejects(
    () => compressImageFile(file),
    (err: unknown) => {
      assert.ok(err instanceof Error);
      assert.equal(err.message, 'Failed to read image file');
      assert.doesNotMatch(err.message, /KVV Zelzate|broken\.png/i);
      return true;
    },
  );
});

test('compressImageFile falls back to raw base64 on missing 2D context, draw exception, and Image decode error', async (t) => {
  const env = createDomTestEnv();
  t.after(env.cleanup);

  // 1. Missing 2D context
  setupImageCompressionMocks(env, {
    readerDataUrl: 'data:image/webp;base64,Tk9DVFg=',
    canvas: { returnNullCtx: true },
  });
  const fileNoCtx = new env.window.File(['img'], 'noctx.webp', { type: 'image/webp' });
  assert.deepEqual(await compressImageFile(fileNoCtx), {
    base64: 'Tk9DVFg=',
    mimeType: 'image/webp',
    name: 'noctx.webp',
  });

  // 2. drawImage throws
  setupImageCompressionMocks(env, {
    readerDataUrl: 'data:image/png;base64,RFJBV0VSUg==',
    canvas: { throwOnDraw: true },
  });
  const fileDrawErr = new env.window.File(['img'], 'drawerr.png', { type: '' });
  assert.deepEqual(await compressImageFile(fileDrawErr), {
    base64: 'RFJBV0VSUg==',
    mimeType: 'image/png',
    name: 'drawerr.png',
  });

  // 3. Image decode fails
  setupImageCompressionMocks(env, {
    readerDataUrl: 'data:image/png;base64,SU1HRVJS',
    imageShouldError: true,
  });
  const fileImgErr = new env.window.File(['img'], 'imgerr.png', { type: 'image/png' });
  assert.deepEqual(await compressImageFile(fileImgErr), {
    base64: 'SU1HRVJS',
    mimeType: 'image/png',
    name: 'imgerr.png',
  });
});

test('R723: compressImageFile covers img.width/height fallbacks, empty dataUrl splits, and default image/png MIME fallbacks', async (t) => {
  const env = createDomTestEnv();
  t.after(env.cleanup);

  // 1. naturalWidth/naturalHeight == 0 falls back to img.width/img.height; empty toDataURL split falls back to ''
  const recorded = setupImageCompressionMocks(env, {
    imageNaturalWidth: 0,
    imageNaturalHeight: 0,
    imageWidth: 900,
    imageHeight: 450,
    canvas: { toDataUrlOutput: 'no-comma-data-url' },
  });
  const fileFallbackDims = new env.window.File(['img'], 'dims.png', { type: 'image/png' });
  const dimsResult = await compressImageFile(fileFallbackDims, 1600, 0.8);
  assert.equal(recorded.width, 900);
  assert.equal(recorded.height, 450);
  assert.deepEqual(dimsResult, {
    base64: '',
    mimeType: 'image/jpeg',
    name: 'dims.png',
  });

  // 2. Null 2D context with empty file.type and comma-less dataUrl
  setupImageCompressionMocks(env, {
    readerDataUrl: 'malformed-no-comma',
    canvas: { returnNullCtx: true },
  });
  const fileNoCtxBlankType = new env.window.File(['img'], 'noctx-blank.png', { type: '' });
  assert.deepEqual(await compressImageFile(fileNoCtxBlankType), {
    base64: '',
    mimeType: 'image/png',
    name: 'noctx-blank.png',
  });

  // 3. drawImage throws with comma-less dataUrl and explicit MIME
  setupImageCompressionMocks(env, {
    readerDataUrl: 'malformed-draw-err',
    canvas: { throwOnDraw: true },
  });
  const fileDrawErr = new env.window.File(['img'], 'drawerr.webp', { type: 'image/webp' });
  assert.deepEqual(await compressImageFile(fileDrawErr), {
    base64: '',
    mimeType: 'image/webp',
    name: 'drawerr.webp',
  });

  // 4. Image decode error with empty file.type and comma-less dataUrl
  setupImageCompressionMocks(env, {
    readerDataUrl: 'malformed-img-err',
    imageShouldError: true,
  });
  const fileImgErrBlankType = new env.window.File(['img'], 'imgerr-blank.png', { type: '' });
  assert.deepEqual(await compressImageFile(fileImgErrBlankType), {
    base64: '',
    mimeType: 'image/png',
    name: 'imgerr-blank.png',
  });
});
