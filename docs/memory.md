# What a game holds on the card

`SGPU_MEMORY=N` writes into the log, at picture N, every buffer and image that is alive, the largest first, and at the
first picture and every 50th what the driver says the program holds in all ("memory held"). The difference between the two
is the driver's own, and most of that is rarely the programs: it is **scratch memory**.

## Scratch: one program can cost a gigabyte

A card runs thousands of lanes at once. A program that needs working memory beside its registers gets it in every lane,
and the driver sets it aside once, for all lanes, as large as the **neediest** program wants it. On an RX 9070 XT that is
128 KB of the card for each byte a lane. A single screen of a game wanted 6,608 bytes: 826 MB, more than all its buffers
and images. A program that runs as one thread costs as much as one that fills the picture.

`SGPU_SHADER_STATS=file` writes what the driver says of every program (AMD: `scratchMemUsageInBytes`, `numUsedVgprs`).

Two things make it:

1. **An array indexed by a variable**, inside a function or as a private variable. It cannot lie in registers, and an array
   that is a parameter lies there once for every place its function is called from. Read elements by constant indices and
   choose between the values, or keep the array in a buffer. GPU#'s texts do the former (`sgTextWord`, `SG_TEXT_OR` in
   `sgpu_ui.glsl`). Constant tables are no problem: the driver keeps those beside the program.
2. **More values alive at once than there are registers** (256 a lane on AMD). The rest spills over. Fewer texts and styles
   kept at the same time help, and so does `glslang -O`, which keeps the plain module only when it is smaller. A project
   names the components whose programs shall keep the optimised module whatever its size; the driver then takes up to
   twice as long for them at a first start:

```json
"sgpu": { "optimised": ["NoticeScreen", "ShopScreen"] }
```

   Both modules lie in the cache and in a shipped game, and the engine takes the optimised one on AMD cards only, where it is
   measured (`SGPU_OPTIMISED=1` or `0` for any card).
