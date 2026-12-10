# Environment surfaces

All environment maps are Poly Haven scans distributed under [CC0](https://polyhaven.com/license).
Each surface is packed as a metric-tiled WebP triplet in `pbr/`:
`<surface>_diff.webp` (sRGB albedo), `<surface>_nor.webp` (OpenGL normal, linear),
`<surface>_rough.webp` (linear roughness). Tile sizes are encoded in
`js/04_textures.js` (`surfaceSet(name, tileMeters, ...)`), so masonry, planks and
ground keep a consistent physical scale across every map.

The overcast sky is a tonemapped preview of the
[Kloofendal Overcast Pure Sky](https://polyhaven.com/a/kloofendal_overcast_puresky)
HDRI, resized to a 2K equirectangular WebP. `road_paint_diff.webp` is a generated
worn yellow pigment layer over the Worn Asphalt scan (same CC0 source); it is
not a third-party texture.

| Surface | Source | Artist credits |
| --- | --- | --- |
| brick | [Worn Brick Wall](https://polyhaven.com/a/worn_brick_wall) | Amal Kumar |
| plaster | [Worn Plaster Wall](https://polyhaven.com/a/worn_plaster_wall) | Dimitrios Savva |
| stone | [Large Sandstone Blocks](https://polyhaven.com/a/large_sandstone_blocks) | Rob Tuytel |
| wood | [Wooden Planks](https://polyhaven.com/a/wooden_planks) | Dario Barresi, Charlotte Baglioni |
| rust | [Rusty Metal Sheet](https://polyhaven.com/a/rusty_metal_sheet) | Amal Kumar |
| concrete | [Concrete Wall 008](https://polyhaven.com/a/concrete_wall_008) | Dario Barresi, Charlotte Baglioni |
| corrugated | [Worn Corrugated Iron](https://polyhaven.com/a/worn_corrugated_iron) | Jenelle van Heerden, Dimitrios Savva |
| asphalt | [Worn Asphalt](https://polyhaven.com/a/worn_asphalt) | Amal Kumar |
| leavesGround | [Winter Leaves](https://polyhaven.com/a/winter_leaves) | Dimitrios Savva |
| grass | [Withered Grass](https://polyhaven.com/a/withered_grass) | Charlotte Baglioni |
| snow | [Snow 02](https://polyhaven.com/a/snow_02) | Rob Tuytel |
| dirt | [Brown Mud](https://polyhaven.com/a/brown_mud) | Rob Tuytel |
| sandbag | [Hessian 380](https://polyhaven.com/a/hessian_380) | colormass, Rico Cilliers |
| metal | [Metal Plate 02](https://polyhaven.com/a/metal_plate_02) | Rob Tuytel |
| bark | [Bark Brown 02](https://polyhaven.com/a/bark_brown_02) | Rob Tuytel |
| roof | [Clay Roof Tiles 02](https://polyhaven.com/a/clay_roof_tiles_02) | Amal Kumar |
| sky | [Kloofendal Overcast Pure Sky](https://polyhaven.com/a/kloofendal_overcast_puresky) | Greg Zaal |
