# Dependencies

Every other package that reaches your machine with vortex 0.1.1: all levels, what npm installs and
what is built into the files, 64-bit Linux. Both counted in the same way on 1 January 2027:

| | packages besides itself |
|---|---:|
| vortex 0.1.1 | 2 or more |
| piscina 5.3.2 | 2 or more |

The same two packages in both. What is compiled into the second one is not published, so both numbers are lower bounds.
vortex's own WebAssembly holds no other package.

| Package | What it does here | Contains | Published by |
|---|---|---|---|
| `@napi-rs/nice` 1.1.1 | Sets a worker thread's priority, for the option `niceIncrement` | JavaScript that loads the next one | napi-rs |
| `@napi-rs/nice-linux-x64-gnu` 1.1.1 | The same, compiled for this system; npm picks one per system | a compiled Rust library | napi-rs |

Both are optional: without them every other option works, as in piscina.

An exact pin (`"@avarok/vortex": "0.1.1"`) means that no later version reaches you before you choose it. It does not fix
vortex's own dependencies; your lock file does, and vortex itself pins `@napi-rs/nice` exactly.
