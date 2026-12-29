---
trigger: glob
globs: "src/game/engine3d/**,src/game/entities/*3D*.ts"
---

# Custom WebGL 3D Engine & Mobile 60 FPS

## 1. Engine Architecture
- All 3D rendering runs through the custom `Phaser.GameObjects.Extern` pipeline (`ArcadeWorld3D.ts`, `Node3D`, `IWorld3D`, `Geometry3D.ts`) with three shader programs: `SKY_MESH`, `OCEAN`, and `MESH`.
- Geometry is 100% procedural, low-poly, and flat-shaded.

## 2. Mobile Landscape 60 FPS Constraints
- Avoid unnecessary dynamic branching in fragment shaders.
- Minimize draw calls and WebGL state switches.
- Enforce hierarchical culling (`maxDrawDist`, `cullRadius`) on scene subtrees.
- Freeze static geometry subtrees with `freezeStaticSubtree`.
- Disable sky and clouds rendering when submerged (`PERISCOPE` / `DEEP`).

## 3. Zero External Assets & Libraries
- Never suggest or introduce external 3D/2D assets (GLTF, OBJ, PNG, spritesheets).
- Never suggest or introduce third-party 3D libraries (Three.js, Babylon.js).
