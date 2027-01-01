// Loads what was built in the three ways a user can load it, and checks that all three behave the same.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';

const root = join(import.meta.dirname, '..');
const require = createRequire(import.meta.url);

const checks = {
    filter(api) {
        const spec = { fields: { productName: (n) => [n.name] }, anyText: (n) => n.name };
        const { pred, error } = api.tryCompile('productName ~ lamp and not productName == "old lamp"', spec);
        assert.equal(error, '');
        assert.equal(pred({ name: 'New lamp' }), true);
        assert.equal(pred({ name: 'Old lamp' }), false);
        assert.match(api.tryCompile('productName ==', spec).error, /missing value/);
    },
    annotations(api) {
        const read = api.parseAnnotatedText('Text.\n@Owner: Finance');
        assert.equal(read.prose, 'Text.');
        assert.equal(api.annotationValue(read, 'owner'), 'Finance');
    },
    gift(api) {
        const { questions, errors } = api.parseGift('Which? {=a#Yes. ~b}\n\nEssay {}');
        assert.equal(questions.length, 1);
        assert.equal(errors[0].line, 3);
        const { right, feedback } = api.judge(questions[0], 0);
        assert.deepEqual([right, feedback], [true, 'Yes.']);
    },
};

for (const [name, check] of Object.entries(checks)) {
    const folder = join(root, 'packages', name);
    const script = readFileSync(join(folder, 'dist', `${name}.global.js`), 'utf8');
    assert.ok(!script.includes('</script'), 'the script can stand inside a page');
    const page = {};
    runInNewContext(script, page);
    const [globalName] = Object.keys(page);
    assert.equal(globalName.toLowerCase(), `cpmf${name}`);

    const imported = await import(`@cpmf/${name}`);
    const required = require(`@cpmf/${name}`);
    for (const api of [imported, required, page[globalName]]) check(api);
    assert.deepEqual(Object.keys(imported).sort(), Object.keys(page[globalName]).sort());

    // what would be published: nothing but the built files and the texts
    const npm = process.env.npm_execpath;
    assert.ok(npm, 'run this with npm: npm run check');
    const answer = JSON.parse(execFileSync(process.execPath, [npm, 'pack', '--dry-run', '--json'], { cwd: folder, encoding: 'utf8' }));
    const files = (Array.isArray(answer) ? answer[0] : Object.values(answer)[0]).files.map(({ path }) => path).sort();
    for (const path of files) assert.match(path, /^(dist\/[\w.-]+|LICENSE|README\.md|package\.json)$/);
    for (const path of ['LICENSE', 'README.md', 'dist/index.js', 'dist/index.cjs', 'dist/index.d.ts', 'dist/index.d.cts']) assert.ok(files.includes(path), path);
    console.log(`@cpmf/${name}: import, require and script behave the same; ${files.length} files in the package`);
}
