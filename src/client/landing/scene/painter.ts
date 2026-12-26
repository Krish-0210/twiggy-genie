import {
  LinearFilter, LinearMipmapLinearFilter, Mesh, OrthographicCamera, PlaneGeometry, RepeatWrapping, Scene,
  ShaderMaterial, SRGBColorSpace, WebGLRenderTarget, type IUniform, type WebGLRenderer,
} from "three";

type Order = { target: WebGLRenderTarget; paper: Mesh<PlaneGeometry, ShaderMaterial> };
type Options = { uniforms?: Record<string, IUniform>; isColour?: boolean };

/**
 * Paints pictures on the graphics card, each one a single time with a small shader. That takes
 * milliseconds where JavaScript would need seconds. First order all pictures, then call finish().
 */
export class Painter {
  private orders: Order[] = [];
  private paper = new PlaneGeometry(2, 2);
  private camera = new OrthographicCamera();
  private disposed = false;

  constructor(private gl: WebGLRenderer) {}

  /** The picture stays empty until finish(). A shader reads its place in `at`, 0..1 to the right and up. */
  order(size: [width: number, height: number], shader: string, { uniforms = {}, isColour }: Options = {}) {
    const target = new WebGLRenderTarget(...size, {
      depthBuffer: false,
      generateMipmaps: true,
      minFilter: LinearMipmapLinearFilter,
      magFilter: LinearFilter,
      wrapS: RepeatWrapping,
      wrapT: RepeatWrapping,
      anisotropy: 8,
      ...(isColour && { colorSpace: SRGBColorSpace }),
    });
    const material = new ShaderMaterial({
      uniforms,
      vertexShader: "varying vec2 at; void main() { at = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }",
      fragmentShader: shader,
      depthTest: false,
    });
    this.orders.push({ target, paper: new Mesh(this.paper, material) });
    return target;
  }

  /**
   * The driver prepares the shaders in the background, because doing it at the first use would freeze
   * the page. Then every picture is painted.
   */
  async finish() {
    const { gl, orders, camera } = this;
    const all = new Scene().add(...orders.map(({ paper }) => paper));
    const before = gl.getRenderTarget();
    gl.setRenderTarget(orders[0].target); // a shader for a picture differs from one for the screen
    const compiled = gl.compileAsync(all, camera);
    gl.setRenderTarget(before);
    await compiled;
    if (this.disposed) return;

    for (const { target, paper } of orders) {
      gl.setRenderTarget(target);
      gl.render(paper, camera);
    }
    gl.setRenderTarget(before);
    orders.forEach(({ paper }) => paper.material.dispose());
    this.paper.dispose();
  }

  dispose() {
    this.disposed = true;
    this.paper.dispose();
    this.orders.forEach(({ target, paper }) => {
      target.dispose();
      paper.material.dispose();
    });
  }
}
