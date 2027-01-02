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
   that is a parameter lies there once for every place its function is called from. So let a program have ONE such array,
   copy what is to be read into it (copying a whole array needs no scratch) and index only that. GPU#'s texts do so
   (`_sgTextRead`, `_sgTextInto` in `sgpu_ui.glsl`). Naming every element and choosing between the values saves the last
   array, too, but makes the program a third larger, and some drivers take minutes over that. Constant tables are no
   problem: the driver keeps those beside the program.
2. **More values alive at once than there are registers** (256 a lane on AMD). The rest spills over. Fewer texts and styles
   kept at the same time help, and so does `glslang -O`, which keeps the plain module only when it is smaller. A project
   names the components whose programs shall keep the optimised module whatever its size; the driver then takes up to
   twice as long for them at a first start:

```json
"sgpu": { "optimised": ["NoticeScreen", "ShopScreen"] }
```

   Both modules lie in the cache and in a shipped game, and the engine takes the optimised one on AMD cards only, where it is
   measured (`SGPU_OPTIMISED=1` or `0` for any card).

## Pictures: BC7 beside the .png

A picture lies on the card as RGBA8 with its levels: a sheet of 4096 x 4096 is 85 MB. As BC7 it takes a quarter, and a start
unpacks no .png. `tools/bc7.c` makes one (the first lines say how to build it):

```
bc7 art/cards.png art/cards.dds
```

Nothing else changes: the project goes on naming `art/cards.png`, and the runtime takes the `.dds` of the same name beside it
where the device samples BC7. Else, and for a channel with `vflip`, it takes the .png: both belong into a shipped game. The
.dds knows which .png it was made from (the header carries the .png's size and last bytes); after a change of the .png the log
says that it was made from another picture, and the .png is shown until `bc7` has run again. `SGPU_RAW_SHEETS=1` takes the .png
in any case, for comparing. Phones and the web always take the .png.

The colour's error is counted as far as a point is visible, and invisible points stay so exactly. Levels weight the colour by
alpha, so edges get no seam from the colour of invisible points, which the card's own blits leave.
