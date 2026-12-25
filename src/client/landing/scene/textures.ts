import {
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  OrthographicCamera,
  PlaneGeometry,
  RepeatWrapping,
  Scene,
  ShaderMaterial,
  SRGBColorSpace,
  WebGLRenderTarget,
  type IUniform,
  type WebGLRenderer,
} from "three";

// Every picture on the pot is made here, no image files. The graphics card paints each one a single
// time with a small shader, which takes milliseconds where JavaScript would need seconds.
// at.x runs once around the pot, at.y upwards. The noise repeats itself, so no picture has a seam.

const TOOLS = /* glsl */ `
  precision highp int;
  varying vec2 at;

  // A fixed random number from 0 to 1 for every cell of a grid. It looks the same on every visit.
  float random(ivec2 cell, int seed) {
    uvec3 h = uvec3(cell.x, cell.y, seed) * uvec3(1597334677u, 3812015801u, 2798796415u);
    uint n = (h.x ^ h.y ^ h.z) * 1597334677u;
    n = (n ^ (n >> 15)) * 2246822519u;
    return float((n ^ (n >> 13)) >> 8) / 16777215.0;
  }

  // Soft random hills from 0 to 1. "cells": how many fit across and up before they repeat.
  float noise(vec2 p, ivec2 cells, int seed) {
    p *= vec2(cells);
    vec2 t = fract(p);
    t = t * t * (3.0 - 2.0 * t);
    ivec2 a = ivec2(mod(floor(p), vec2(cells)));
    ivec2 b = ivec2(mod(floor(p) + 1.0, vec2(cells)));
    return mix(
      mix(random(a, seed), random(ivec2(b.x, a.y), seed), t.x),
      mix(random(ivec2(a.x, b.y), seed), random(b, seed), t.x),
      t.y
    );
  }

  // Hills on hills: four sizes on top of each other.
  float clouds(vec2 p, ivec2 cells, int seed) {
    float sum = 0.0;
    float share = 0.5;
    for (int i = 0; i < 4; i++) {
      sum += share * noise(p, cells, seed + i);
      cells *= 2;
      share *= 0.5;
    }
    return sum / 0.9375;
  }
`;

function shaderMaterial(shader: string, uniforms: Record<string, IUniform> = {}): ShaderMaterial {
  return new ShaderMaterial({
    uniforms,
    vertexShader: "varying vec2 at; void main() { at = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }",
    fragmentShader: TOOLS + shader,
    depthTest: false,
  });
}

/** Paints one picture and keeps it on the graphics card. The caller gives it back with dispose(). */
function paint(
  gl: WebGLRenderer,
  size: [width: number, height: number],
  shader: string,
  options: { uniforms?: Record<string, IUniform>; isColour?: boolean } = {},
): WebGLRenderTarget {
  const target = new WebGLRenderTarget(...size, {
    depthBuffer: false,
    generateMipmaps: true,
    minFilter: LinearMipmapLinearFilter,
    magFilter: LinearFilter,
    wrapS: RepeatWrapping,
    wrapT: RepeatWrapping,
    anisotropy: 8,
    ...(options.isColour && { colorSpace: SRGBColorSpace }),
  });
  const material = shaderMaterial(shader, options.uniforms);
  const paper = new Mesh(new PlaneGeometry(2, 2), material);
  const scene = new Scene();
  scene.add(paper);

  const before = gl.getRenderTarget();
  gl.setRenderTarget(target);
  gl.render(scene, new OrthographicCamera());
  gl.setRenderTarget(before);
  paper.geometry.dispose();
  material.dispose();
  return target;
}

type Shade = [height: number, width: number, strength: number];

/** How one clay piece looks. Heights are at.y, 0 to 1. */
export type ClayLook = {
  /** Length from at.y 0 to 1, divided by the way once around. Keeps the marks in shape. */
  aspect: number;
  /** Two rows of marks, painted by hand with cream clay: short leaves, and twice as many dots. */
  leavesAt: number;
  dotsAt: number;
  leaves: number;
  /** How far the marks of the fire climb. 0: none. */
  sootUpTo: number;
  /** Two places where another part touches the clay and it is darker: height, width, strength. */
  shades: [Shade, Shade];
};

/** Colour of a clay piece, once around the whole of it. */
export function clayColour(gl: WebGLRenderer, size: [number, number], look: ClayLook): WebGLRenderTarget {
  const uniforms = Object.fromEntries(Object.entries(look).map(([name, value]) => [name, { value: value as unknown }]));
  return paint(gl, size, CLAY_COLOUR, { uniforms: { ...uniforms, shades: { value: look.shades.flat() } }, isColour: true });
}

const CLAY_COLOUR = /* glsl */ `
  uniform float aspect, leavesAt, dotsAt, leaves, sootUpTo, shades[6];

  // How much paint covers this place. Every mark sits a little off its place, as by hand.
  float marks(float middle, float count, float size, float slant, vec2 shape, int seed) {
    float place = at.x * count;
    ivec2 mark = ivec2(int(place), 0);
    vec2 off = vec2(random(mark, seed), random(mark, seed + 1)) - 0.5;
    vec2 p = vec2((fract(place) - 0.5) / count, (at.y - middle) * aspect) / size + off * 0.4;
    p.x -= p.y * slant;
    float distance = length(p * shape);
    float soft = fwidth(p.y * shape.y);
    return 1.0 - smoothstep(1.0 - soft - 0.12, 1.0 + soft, distance);
  }

  void main() {
    // The potter's fingers leave rings around the pot, never perfectly level.
    float level = at.y + (noise(at, ivec2(5, 4), 1) - 0.5) * 0.012;
    float rings = noise(vec2(0.5, level), ivec2(1, 64), 2);
    float cloud = clouds(at, ivec2(5, 3), 10);
    float stains = clouds(at, ivec2(24, 12), 20);

    vec3 clay = mix(vec3(0.3, 0.075, 0.027), vec3(0.43, 0.14, 0.055), smoothstep(0.25, 0.75, cloud * 0.7 + rings * 0.3));
    clay = mix(clay, vec3(0.58, 0.27, 0.13), smoothstep(0.52, 0.8, stains * 0.65 + cloud * 0.35) * 0.65);
    clay = mix(clay, vec3(0.14, 0.032, 0.018), (1.0 - smoothstep(0.25, 0.46, stains * 0.6 + rings * 0.4)) * 0.55);

    float paint = max(
      marks(leavesAt, leaves, 0.0042, 0.4, vec2(2.4, 0.8), 31),
      marks(dotsAt, leaves * 2.0, 0.0015, 0.0, vec2(1.0), 41)
    );
    paint *= 0.72 + 0.28 * smoothstep(0.35, 0.6, clouds(at, ivec2(120, 40), 50)); // worn and thin
    clay = mix(clay, vec3(0.78, 0.55, 0.33), paint * 0.92);

    // The fire blackens the base and licks up the sides.
    float flames = noise(vec2(at.x, 0.3), ivec2(11, 2), 60) * 0.6 + noise(at, ivec2(30, 8), 61) * 0.3;
    float edge = sootUpTo * (0.65 + flames * 0.75);
    float soot = sqrt(1.0 - smoothstep(edge * 0.6, edge + 0.001, at.y)) * step(0.001, sootUpTo);
    clay = mix(clay, vec3(0.03, 0.013, 0.009), soot * 0.88);

    // Grains of sand: fine light and dark dust, and now and then a dark speck.
    vec2 pixel = gl_FragCoord.xy;
    clay *= 0.9 + 0.2 * random(ivec2(pixel), 70);
    clay *= 1.0 - 0.55 * step(0.988, random(ivec2(pixel * 0.5), 71));

    for (int i = 0; i < 2; i++) {
      float away = (at.y - shades[i * 3]) / shades[i * 3 + 1];
      clay *= 1.0 - shades[i * 3 + 2] * exp(-away * away);
    }
    gl_FragColor = vec4(clay, 1.0);
  }
`;

/** A normal map from a function "float surface(vec2 p)": the slope of the surface at every pixel. */
const normalShader = (surface: string) => /* glsl */ `
    uniform float size, strength;
    ${surface}
    void main() {
      float height = surface(at);
      vec2 slope = vec2(dFdx(height), dFdy(height)) * size;
      gl_FragColor = vec4(normalize(vec3(-slope * strength, 1.0)) * 0.5 + 0.5, 1.0);
    }
  `;

const CLAY_SURFACE = normalShader(/* glsl */ `
  float surface(vec2 p) {
    float level = p.y + (noise(p, ivec2(3, 3), 1) - 0.5) * 0.05;
    return noise(vec2(0.5, level), ivec2(1, 22), 2) * 1.6
      + noise(vec2(0.5, level), ivec2(1, 60), 3) * 0.4
      + noise(p, ivec2(14, 14), 4) * 1.3
      + noise(p, ivec2(60, 60), 5) * 0.35
      + noise(p, ivec2(128, 128), 6) * 0.3;
  }
`);

const HAMMERED = normalShader(/* glsl */ `
  const int DENTS = 8;
  float surface(vec2 p) {
    p *= float(DENTS);
    float sum = 0.0;
    for (int y = -1; y <= 1; y++) {
      for (int x = -1; x <= 1; x++) {
        vec2 near = floor(p) + vec2(x, y);
        ivec2 same = ivec2(mod(near, float(DENTS)));
        vec2 middle = near + 0.5 + (vec2(random(same, 1), random(same, 2)) - 0.5) * 0.6;
        vec2 way = p - middle;
        sum += exp(-7.0 * dot(way, way));
      }
    }
    return -log(sum + 0.0001) / 7.0; // dents meet in soft ridges
  }
`);

const POLISH = /* glsl */ `
  void main() {
    float rough = 0.5 + clouds(at, ivec2(5, 3), 1) * 0.35 + noise(at, ivec2(40, 3), 9) * 0.2;
    gl_FragColor = vec4(1.0, rough, 1.0, 1.0);
  }
`;

const SPOT = "void main() { gl_FragColor = vec4(vec3(0.0), pow(1.0 - smoothstep(0.1, 0.5, length(at - 0.5)), 1.5)); }";

const normals = (gl: WebGLRenderer, shader: string, size: number, strength: number) =>
  paint(gl, [size, size], shader, { uniforms: { size: { value: size }, strength: { value: strength } } });

/** Fine grain and finger rings of the clay surface. A tile that repeats. */
export const clayNormals = (gl: WebGLRenderer, size: number) => normals(gl, CLAY_SURFACE, size, 0.0042);

/** Round dents of a small hammer, side by side and never quite in line. A tile that repeats. */
export const hammerNormals = (gl: WebGLRenderer, size: number) => normals(gl, HAMMERED, size, 0.055);

/** Uneven polish of the brass. Green is the roughness, as three.js reads it. */
export const brassRoughness = (gl: WebGLRenderer, size: number) => paint(gl, [size, size], POLISH);

/** A soft round spot, for the shadow under the pot. */
export const softSpot = (gl: WebGLRenderer) => paint(gl, [128, 128], SPOT);

/**
 * Lets the driver compile the shaders above in the background, because compiling them at the first
 * use would freeze the page. Keeps them until the returned function is called.
 */
export async function preparePaint(gl: WebGLRenderer): Promise<() => void> {
  const scene = new Scene();
  const paper = new PlaneGeometry(2, 2);
  const materials = [CLAY_COLOUR, CLAY_SURFACE, HAMMERED, POLISH, SPOT].map((shader) => shaderMaterial(shader));
  materials.forEach((material) => scene.add(new Mesh(paper, material)));

  // A shader for a picture differs from one for the screen, so a picture must be the target here.
  const target = new WebGLRenderTarget(1, 1);
  gl.setRenderTarget(target);
  const compiled = gl.compileAsync(scene, new OrthographicCamera());
  gl.setRenderTarget(null);
  await compiled;
  return () => [...materials, paper, target].forEach((item) => item.dispose());
}
