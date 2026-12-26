/** Points of the middle line of a veil, sent to the shader in every frame. */
export const PATH_POINTS = 40;

// A veil of steam is one thin, see-through cloth with the same amount of steam everywhere. Where the
// cloth is wide we see little of it, where it is narrow or folded we look through more steam at once
// and it shines. So the shader only moves a cloth, and the bright silk lines come by themselves.

export const STEAM_VERTEX = /* glsl */ `
  uniform vec3 path[${PATH_POINTS}];
  uniform float time;     // seconds, runs slower when there is little steam
  uniform float seed;     // makes every veil move differently
  uniform float width;    // half width at the widest place
  uniform float loose;    // 0 calm, 1 free
  uniform float ceiling;  // lower edge of the header, -1 to 1
  uniform float silk;     // 1 a cloth with folds, 0 a flat, soft mist

  varying vec2 at;        // x: 0 at the pot, 1 at the end. y: -1 to 1 across the cloth
  varying float spread;   // how much the cloth is stretched on the screen here
  varying float below;    // how far below the header, in halves of the screen height

  // A smooth line through the path (cubic B-spline).
  vec3 middle(float s) {
    float place = clamp(s, 0.0, 1.0) * float(${PATH_POINTS - 3});
    int i = min(int(place), ${PATH_POINTS - 4});
    float t = place - float(i);
    float r = 1.0 - t;
    return (path[i] * r * r * r
      + path[i + 1] * (3.0 * t * t * t - 6.0 * t * t + 4.0)
      + path[i + 2] * (3.0 * r * r * r - 6.0 * r * r + 4.0)
      + path[i + 3] * t * t * t) / 6.0;
  }

  vec3 cloth(vec2 p) {
    float s = p.x;
    vec3 along = middle(s + 0.012) - middle(s - 0.012);
    vec3 side = normalize(vec3(-along.y, along.x, 0.0001));
    vec3 front = vec3(0.0, 0.0, 1.0);

    // First a thread, then a veil that is fullest in the curl and thin again at its end.
    float open = smoothstep(0.1, 0.58, s);
    float wide = 0.014 + 0.05 * loose + width * open * open * (1.0 - 0.82 * smoothstep(0.55, 0.95, s));

    // The cloth turns around its middle line and has soft pleats. Both travel upwards.
    float turn = silk * (seed + s * 7.0 - time * 0.22 + 0.7 * sin(s * 6.0 - time * 0.35 + seed * 2.0));
    float pleats = silk * (0.6 * sin(p.y * 2.6 + s * 10.0 - time * 0.6 + seed) + 0.3 * sin(p.y * 5.5 - s * 16.0 + time * 0.45 + seed * 3.0));
    vec3 across = side * cos(turn) + front * sin(turn);
    vec3 out_ = front * cos(turn) - side * sin(turn);
    // Small eddies, so that no edge is a clean arc.
    float eddy = sin(p.y * 1.7 + s * 19.0 - time * 0.7 + seed) + 0.6 * sin(p.y * 2.3 - s * 33.0 + time * 0.5 + seed * 2.0);
    vec3 sway = side * (0.03 + 0.02 * loose) * open * silk * eddy;
    return middle(s) + (across * p.y + out_ * pleats * open) * wide + sway;
  }

  void main() {
    at = vec2(uv.x, uv.y * 2.0 - 1.0);
    vec3 here = cloth(at);
    vec2 alongStep = (cloth(at + vec2(0.004, 0.0)) - here).xy / 0.004;
    vec2 acrossStep = (cloth(at + vec2(0.0, 0.02)) - here).xy / 0.02;
    spread = alongStep.x * acrossStep.y - alongStep.y * acrossStep.x; // 0 exactly on a fold
    gl_Position = projectionMatrix * modelViewMatrix * vec4(here, 1.0);
    below = ceiling - gl_Position.y / gl_Position.w;
  }
`;

export const STEAM_FRAGMENT = /* glsl */ `
  uniform float time, seed, strength, reach, silk;
  uniform vec3 cream, brass;
  varying vec2 at;
  varying float spread;
  varying float below;

  float random(vec2 cell) {
    return fract(sin(dot(cell, vec2(127.1, 311.7)) + seed * 17.0) * 43758.5453);
  }
  float noise(vec2 p) {
    vec2 cell = floor(p);
    vec2 t = fract(p);
    t = t * t * (3.0 - 2.0 * t);
    return mix(
      mix(random(cell), random(cell + vec2(1.0, 0.0)), t.x),
      mix(random(cell + vec2(0.0, 1.0)), random(cell + 1.0), t.x),
      t.y
    );
  }

  void main() {
    float s = at.x;
    // Nothing to see here: behind the end of the veil, or up in the header. The clouds move the end by
    // 0.35 at most.
    if ((reach - s) / 0.45 < -0.35 || below < 0.0) discard;

    // Fine threads in the cloth, pulled long by the movement, and slow clouds. They drift upwards.
    float threads = noise(vec2(at.y * 7.0, s * 5.0 - time * 0.35)) * 0.6 + noise(vec2(at.y * 17.0, s * 8.0 - time * 0.4)) * 0.4;
    float clouds = noise(vec2(at.y * 1.6 + seed, s * 7.0 - time * 0.3));
    float open = smoothstep(0.1, 0.5, s);
    float steam = mix(1.0, 0.25 + 1.1 * threads, open * 0.8 * silk) * mix(1.0, 0.2 + 1.6 * clouds, open);

    // Soft at both sides, at the pot, and at the end, where it breaks up into wisps.
    float edge = 1.0 - at.y * at.y;
    steam *= edge * edge * smoothstep(0.0, 0.11, s);
    float end = (reach - s) / 0.45 + (clouds - 0.5) * 0.7;
    steam *= smoothstep(0.0, 1.0, end) * (1.0 - smoothstep(0.93, 1.0, s)) * smoothstep(0.0, 0.09, below);

    float thickness = strength * steam * (0.2 + 0.07 * open) / (abs(spread) + 0.07 + 0.25 * open);
    float cover = 1.0 - exp(-thickness);
    vec3 colour = mix(brass, cream, smoothstep(0.05, 0.6, cover));
    // A little light is added on top (alpha below cover), because steam scatters the light.
    gl_FragColor = vec4(colour * cover, cover * 0.8);
  }
`;
