// Bundle the pi agent runner into a single ESM file for the Electron main
// process. Unused pi-ai providers (Anthropic/Google/Bedrock/Mistral/Responses)
// are stubbed so their SDKs never enter the asar; only openai-completions ships.
import esbuild from 'esbuild';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const UNUSED_PROVIDERS = /^\.\/(anthropic|google|google-vertex|amazon-bedrock|mistral|openai-responses|azure-openai-responses|openai-codex-responses)\.js$/;

const stubUnusedProviders = {
  name: 'stub-unused-providers',
  setup(build) {
    build.onResolve({ filter: UNUSED_PROVIDERS }, args => ({ path: args.path, namespace: 'pi-stub' }));
    build.onLoad({ filter: /.*/, namespace: 'pi-stub' }, () => ({
      contents: 'export const stream = () => { throw new Error("provider not bundled"); }; export const streamSimple = stream;',
      loader: 'js',
    }));
  },
};

await esbuild.build({
  entryPoints: [path.join(root, 'desktop', 'fuel-agent-runner.mjs')],
  outfile: path.join(root, 'desktop', 'fuel-agent-runner.bundle.mjs'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  plugins: [stubUnusedProviders],
  banner: { js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);" },
  logLevel: 'warning',
});
console.log('Built desktop/fuel-agent-runner.bundle.mjs');