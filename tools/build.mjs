// Builds every package into its folder dist:
//   index.js            for import, one file
//   index.cjs           for require, one file
//   <name>.global.js    a plain script that defines one global, for pages without a module loader
//   *.d.ts, *.d.cts     the types, for import and for require
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const types = join(root, 'build', 'types');
rmSync(join(root, 'build'), { recursive: true, force: true });

const tsc = join(dirname(createRequire(import.meta.url).resolve('typescript/package.json')), 'bin', 'tsc');
const made = spawnSync(process.execPath, [tsc, '-p', join(root, 'tsconfig.types.json')], { stdio: 'inherit' });
if (made.status !== 0) process.exit(made.status ?? 1);

for (const name of readdirSync(join(root, 'packages'))) {
    const folder = join(root, 'packages', name);
    const dist = join(folder, 'dist');
    const { version, license } = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8'));
    rmSync(dist, { recursive: true, force: true });
    mkdirSync(dist);

    const common = {
        entryPoints: [join(folder, 'src', 'index.ts')],
        bundle: true,
        target: 'es2022',
        banner: { js: `/*! @cpmf/${name} ${version}, ${license} */` },
    };
    const globalName = `Cpmf${name[0].toUpperCase()}${name.slice(1)}`;
    await build({ ...common, format: 'esm', outfile: join(dist, 'index.js') });
    await build({ ...common, format: 'cjs', outfile: join(dist, 'index.cjs') });
    await build({ ...common, format: 'iife', globalName, outfile: join(dist, `${name}.global.js`) });

    for (const file of readdirSync(join(types, name, 'src'))) {
        const text = readFileSync(join(types, name, 'src', file), 'utf8');
        writeFileSync(join(dist, file), text);
        writeFileSync(join(dist, file.replace(/\.d\.ts$/, '.d.cts')), text.replace(/(from '\.\/[^']+)\.js'/g, "$1.cjs'"));
    }
    console.log(`@cpmf/${name} ${version}: ${readdirSync(dist).join(', ')}`);
}
