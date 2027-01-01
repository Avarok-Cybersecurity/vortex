# Dependencies

vortex installs no other package. This counts everything that reaches your machine with it: all levels, what npm installs
and what is built into the files, 64-bit Linux, counted in the same way on 31 December 2026:

| | packages besides itself |
|---|---:|
| vortex 0.2.0 | 0 |
| vortex 0.1.1 | 2 or more |
| piscina 5.3.2 | 2 or more |

The two packages are `@napi-rs/nice` and its compiled library. What is compiled into that library is not published, so
both numbers above 0 are lower bounds. vortex's own WebAssembly holds no other package.

## If you use `niceIncrement`

That option sets the priority of the worker threads, which Node.js cannot do by itself. `@napi-rs/nice`, published by
napi-rs, does it, and you install it yourself:

```sh
npm install --save-exact @napi-rs/nice@1.1.1
```

Without it, `new Piscina({ niceIncrement: 5 })` throws an error that names the package and this command. Every other
option works without it. vortex is tested with the version above. `package.json` names the package as an optional peer
without a version range (`peerDependenciesMeta`), so that pnpm and Yarn let vortex load it, and so that npm does not
refuse a project that has another version for its own use. CI installs the packed package with npm 10 and 11, pnpm, Yarn 1
and Yarn 4, and fails if another package comes with it or if one of them prints a warning (`scripts/check-install.mjs`).

## The pin

An exact pin (`"@avarok/vortex": "0.2.0"`) means that no later version reaches you before you choose it.
