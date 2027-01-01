# cpmf-packages

Small TypeScript packages without dependencies. Each has its own version and can be used alone.

| Package | What it does |
|---|---|
| [@cpmf/filter](packages/filter/README.md) | A filter language such as `kind == Screen and name ~ login`, for records of any kind |
| [@cpmf/annotations](packages/annotations/README.md) | Finds `@name value` lines in free text |

They are not on npm yet.

## Work on them

```
npm ci
npm run check
```

`check` looks at the types, runs the tests, builds, and loads each package in the three ways it can be used: `import`,
`require`, and a plain script for pages without a module loader.

Raise the version of a package with every change that is published. A tag carries the name of the package:
`filter-v0.2.0-alpha.1`.

Licence: Apache-2.0
