# Somnio in the browser

A port of the GameMaker: Studio 1 project in `../Somnia.gmx`. `build.mjs` reads
the rooms, sprites, backgrounds and sounds straight from the `.gmx` files, and
`src/engine.js` reimplements the character code from `obj_controls` and
`obj_character`.

    node web/build.mjs                  # writes web/dist, no dependencies
    npx serve web/dist                  # or any static file server

If you change GML code in GameMaker, make the same change in `src/engine.js`.
Room, sprite and sound changes only need a rebuild.
