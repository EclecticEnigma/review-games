# Review Games: build brief

Ten 3D review games for a 6th-grade classroom. Each game is a real, fun video game first; the review questions are woven into the gameplay (they earn power, unlock progress, or are answered inside the 3D world). Static site, no build step, no server code. Served over http (GitHub Pages later). Teachers add question sets later in `editor.html`.

## Folder
```
index.html            hub: game cards
editor.html           teacher question-set editor (localStorage)
shared/engine.js      three.js world, models, input, particles, helpers
shared/quiz.js        question bank, question pop-up, in-world prompt, intro/results screens, HUD, toasts
shared/audio.js       synth sfx + music loops
shared/ui.css         shared look (loaded automatically by quiz.js)
shared/sample-questions.js   default set
vendor/three/         three.js r187 (+ addons/)
assets/models/<kit>/<name>.glb   Kenney CC0 kits; full list in assets/models/models.json
games/<slug>/index.html + game.js   one folder per game
games/kart/           REFERENCE GAME: copy its structure and quality bar
```

## Page template (games/<slug>/index.html)
Copy `games/kart/index.html`: importmap (`three` -> `../../vendor/three/three.module.js`, `three/addons/` -> `../../vendor/three/addons/`), a `.rg-loading` div, game-specific HUD elements, `<script type="module" src="game.js">`. Game-specific CSS goes in a `<style>` in that page. Do not edit anything in `shared/`; if you truly need a shared change, describe it in your final report instead.

## Shared API (read the source for details)
engine.js
- `createWorld({ sky:[top,bottom], fog:[color,near,far] | false, shadowSize, bloom:{strength,radius,threshold} | false, exposure, fov, far })` -> `{ scene, camera, renderer, sun, hemi, onUpdate(fn(dt,t)), start(), paused, followShadow(vec3), setSky(top,bottom), low }`. Set `world.paused` and onUpdate stops (render continues). `quiz.ask` pauses for you.
- `model(kit, name)` -> Promise<Object3D> (cached, cloned, shadows on). `fit(obj, size, axis)` scales to a size and returns a wrapper Group with base at y=0, centred. Kenney models are tiny and inconsistent: always `fit()`.
- `animate(obj, clipName)` plays a GLB clip and returns `{ mixer, action }`; call `mixer.update(dt)` every frame (it is also kept on `obj.userData.mixer`). Works on `fit()` wrappers. Characters (`mini-characters/character-*`, `platformer-kit/character-oo*`) have clips: static idle walk sprint jump fall crouch sit drive die pick-up emote-yes emote-no holding-* attack-melee-right attack-kick-right interact-right. Other kits have no clips: animate them in code.
- `createInput({ joystick, buttons:[{label, code}] })` -> `axis()`, `down(code)`, `pressed(code)`; touch joystick and buttons appear on touch screens.
- `createParticles(world)` -> `fx.burst(pos, { color, count, speed, size, life, gravity })`.
- `textTexture(text, opts)`, `textPlane(text, width, opts)`: answer labels on 3D objects (auto-wraps and shrinks long text).
- `follow(camera, pos, offset, lookAt, dt, rate)`, `shake(a)` + `shakeUpdate(camera, dt)`, `damp`, `lerp`, `clamp`, `rand`, `pick`, `el`.
quiz.js
- `createQuiz(world)` -> `quiz.next()` gives `{ q, choices[], answer }` (choices shuffled, 2-4 of them; missed ones come back). `await quiz.ask({ title, reward })` -> `{ correct }` pop-up (keys 1-4 work). For answers chosen in the 3D world (gates, lanes, targets): `quiz.prompt(question)` shows the question banner, `quiz.prompt(null)` hides it, `quiz.record(question, ok)` logs it. `quiz.stats`.
- `await showIntro({ title, tagline, howto[], controls[], music, color })` title card. `countdown()`. `showResults({ title, score, stats: quiz.stats, lines[], win })`. `hud(id, html)` pill in top-left. `toast(text, { size:'big'|'huge'|'small', color })`.
audio.js
- `sfx(name)`: correct wrong click coin jump land boost whoosh boom shoot hit power splash win lose tick stack. `music.start('race'|'adventure'|'space'|'calm'|'battle')`.

## Quality bar (this matters most)
- Real 3D: Kenney models + lighting + shadows + particles + camera motion. Juice everywhere: screen shake on hits, particle bursts, squash/stretch, smooth damped camera, FOV kick on speed, toasts, sounds on every action, music.
- Fill the world: scenery, sky colours that suit the theme, distant shapes so it never looks empty. Use `fit()` and check scale relative to the player.
- Game must be fun with zero questions answered, and questions must matter: right answers give a clear, satisfying reward; wrong answers a mild setback and the correct answer is shown (the pop-up does this; for in-world answers, show it with a toast).
- A full round lasts 5-10 minutes and asks roughly 10-20 questions, then `showResults`. Increase difficulty over time.
- Keyboard + touch. Desktop Chromebook performance: keep draw calls sane (clone protos, avoid thousands of meshes; InstancedMesh for big repeats), `world.low` is true on weak devices: cut particles/scenery there.
- Original game, original names. No copyrighted characters, names, or looks from existing games.
- Expose `window.DBG = { ... }` with key state (player, etc.) before the intro, so the game can be tested from the console.
- Intro: animate the camera around the scene while the intro card is up (see kart).

## Verify before you report
- `node --input-type=module --check < games/<slug>/game.js` must pass.
- Grep every model name you use against `assets/models/models.json`.
- Do not start servers or use a browser; the manager tests in the browser.
- Report: what the game is, how questions plug in, anything unsure.
