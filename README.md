# ts-packages

Small TypeScript packages without dependencies. Each has its own version and can be used alone.

| Package | What it does |
|---|---|
| [@cpmf/filter](packages/filter/README.md) | A filter language such as `kind == Screen and name ~ login`, for records of any kind |
| [@cpmf/annotations](packages/annotations/README.md) | Finds `@name value` lines in free text |
| [@cpmf/gift](packages/gift/README.md) | Reads quiz questions in the text format GIFT, and judges answers |

Test versions are attached to the [releases](https://github.com/cpmf/ts-packages/releases) and can be installed from there
without signing in: `npm install --allow-remote=root <address of the .tgz file>`. They are also in GitHub Packages, which asks for a GitHub token. They are not on npm yet.

## Work on them

```
npm ci
npm run check
```

`check` looks at the types, runs the tests, builds, and loads each package in the three ways it can be used: `import`,
`require`, and a plain script for pages without a module loader.

Raise the version of a package with every change that is published. A tag carries the name of the package:
`filter-v0.1.1-alpha.1`. Pushing the tag publishes the package.

Licence: Apache-2.0
