import esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';

const args = new Set(process.argv.slice(2));
const isWatch = args.has('--watch');
const isTests = args.has('--tests');
const outDir = path.resolve('dist');

function copyFile(src, dest) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
}

function copyStaticAssets() {
  copyFile('manifest.json', path.join(outDir, 'manifest.json'));
  copyFile('src/sidepanel/sidepanel.html', path.join(outDir, 'sidepanel.html'));
  copyFile('src/sidepanel/sidepanel.css', path.join(outDir, 'sidepanel.css'));
  copyFile('src/options/options.html', path.join(outDir, 'options.html'));
  copyFile('src/options/options.css', path.join(outDir, 'options.css'));
  copyFile('src/workflows/workflows.html', path.join(outDir, 'workflows.html'));
  copyFile('src/workflows/workflows.css', path.join(outDir, 'workflows.css'));
  copyFile('src/offscreen/offscreen.html', path.join(outDir, 'offscreen.html'));
  copyFile('src/offscreen/pcm-worklet.js', path.join(outDir, 'pcm-worklet.js'));
  copyFile('src/permissions/mic.html', path.join(outDir, 'mic.html'));
  copyFile('src/permissions/camera.html', path.join(outDir, 'camera.html'));

  const iconsDir = path.resolve('icons');
  if (fs.existsSync(iconsDir)) {
    const destIcons = path.join(outDir, 'icons');
    fs.mkdirSync(destIcons, { recursive: true });
    for (const file of fs.readdirSync(iconsDir)) {
      if (file.endsWith('.png') || file.endsWith('.svg')) {
        copyFile(path.join(iconsDir, file), path.join(destIcons, file));
      }
    }
  }

  // Copy local MediaPipe Hands / GestureRecognizer WASM & model (100% offline, 0 CDN, 0 API calls)
  const mpWasmDir = path.resolve('node_modules/@mediapipe/tasks-vision/wasm');
  const mpModelPath = path.resolve('assets/mediapipe/gesture_recognizer.task');
  if (fs.existsSync(mpWasmDir) && fs.existsSync(mpModelPath)) {
    const destMp = path.join(outDir, 'mediapipe');
    fs.mkdirSync(destMp, { recursive: true });
    for (const file of ['vision_wasm_internal.js', 'vision_wasm_internal.wasm']) {
      const src = path.join(mpWasmDir, file);
      if (fs.existsSync(src)) copyFile(src, path.join(destMp, file));
    }
    copyFile(mpModelPath, path.join(destMp, 'gesture_recognizer.task'));
  }
}

async function buildTests() {
  const testOut = path.resolve('tests-dist');
  fs.rmSync(testOut, { recursive: true, force: true });
  fs.mkdirSync(testOut, { recursive: true });
  const testFiles = fs
    .readdirSync('tests')
    .filter((f) => f.endsWith('.test.ts'))
    .map((f) => path.join('tests', f));

  if (testFiles.length === 0) return;

  await esbuild.build({
    entryPoints: testFiles,
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    outdir: testOut,
    outExtension: { '.js': '.mjs' },
    sourcemap: 'inline',
  });
  console.log(`Built ${testFiles.length} test file(s) -> tests-dist/`);
}

async function buildExtension() {
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });
  copyStaticAssets();

  // Separate configs because MV3 content scripts must be IIFE (no ES module imports),
  // while service worker & UI pages can use ESM/IIFE cleanly.
  const common = {
    bundle: true,
    target: 'chrome120',
    sourcemap: true,
    minify: false,
    logLevel: 'info',
  };

  const entryConfigs = [
    {
      ...common,
      entryPoints: ['src/background/index.ts'],
      outfile: path.join(outDir, 'background.js'),
      format: 'esm',
    },
    {
      ...common,
      entryPoints: ['src/content/index.ts'],
      outfile: path.join(outDir, 'content.js'),
      format: 'iife',
    },
    {
      ...common,
      entryPoints: ['src/sidepanel/sidepanel.ts'],
      outfile: path.join(outDir, 'sidepanel.js'),
      format: 'esm',
    },
    {
      ...common,
      entryPoints: ['src/options/options.ts'],
      outfile: path.join(outDir, 'options.js'),
      format: 'esm',
    },
    {
      ...common,
      entryPoints: ['src/workflows/workflows.ts'],
      outfile: path.join(outDir, 'workflows.js'),
      format: 'esm',
    },
    {
      ...common,
      entryPoints: ['src/offscreen/offscreen.ts'],
      outfile: path.join(outDir, 'offscreen.js'),
      format: 'esm',
    },
    {
      ...common,
      entryPoints: ['src/permissions/mic.ts'],
      outfile: path.join(outDir, 'mic.js'),
      format: 'esm',
    },
    {
      ...common,
      entryPoints: ['src/permissions/camera.ts'],
      outfile: path.join(outDir, 'camera.js'),
      format: 'esm',
    },
  ];

  if (isWatch) {
    const contexts = await Promise.all(entryConfigs.map((cfg) => esbuild.context(cfg)));
    await Promise.all(contexts.map((ctx) => ctx.watch()));
    console.log('Watching VECTRA extension sources...');
    fs.watch('src', { recursive: true }, (_event, filename) => {
      if (filename && (filename.endsWith('.html') || filename.endsWith('.css') || filename.endsWith('pcm-worklet.js'))) {
        copyStaticAssets();
      }
    });
    fs.watch('manifest.json', () => copyStaticAssets());
    return;
  }

  await Promise.all(entryConfigs.map((cfg) => esbuild.build(cfg)));
  console.log('Built VECTRA extension -> dist/');
}

if (isTests) {
  await buildTests();
} else {
  await buildExtension();
}
