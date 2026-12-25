import { useThree } from "@react-three/fiber";
import { useEffect } from "react";
import { BackSide, Color, DoubleSide, Mesh, MeshBasicMaterial, PlaneGeometry, PMREMGenerator, Scene, SphereGeometry } from "three";
import type { Quality } from "./materials";

// What the brass reflects: a dark studio with a few light panels, like a product photographer uses.
// Position and size in metres around the pot. Strength above 1 is brighter than white paper.
const PANELS: { at: [number, number, number]; size: [number, number]; colour: string; strength: number }[] = [
  { at: [-5, 4.5, 4], size: [3.2, 5], colour: "#ffe9cf", strength: 13 }, // key: large softbox, left front
  { at: [5.5, 1.5, 3.5], size: [1.2, 6], colour: "#ffe0c0", strength: 5 }, // fill: tall strip, right
  { at: [5, 3, -5], size: [2, 6], colour: "#dbe5ff", strength: 10 }, // cool rim, right behind
  { at: [-5, 2, -5], size: [1.2, 6], colour: "#ffcb9a", strength: 5 }, // warm rim, left behind
  { at: [0, 7, 0], size: [5, 3], colour: "#fff0dc", strength: 3 }, // top
  { at: [0, -5, 3], size: [8, 5], colour: "#7a3a1a", strength: 2.6 }, // warm bounce from the table
];

/** Draws the studio once and keeps the picture as the surroundings of the scene. */
export function Studio() {
  const get = useThree((state) => state.get);

  useEffect(() => {
    const { gl, scene } = get();
    const studio = new Scene();
    const room = new Mesh(new SphereGeometry(12), new MeshBasicMaterial({ color: new Color("#1a0e08"), side: BackSide }));
    const panels = PANELS.map(({ at, size, colour, strength }) => {
      const material = new MeshBasicMaterial({ color: new Color(colour).multiplyScalar(strength), side: DoubleSide });
      const panel = new Mesh(new PlaneGeometry(...size), material);
      panel.position.set(...at);
      panel.lookAt(0, 0, 0);
      return panel;
    });
    studio.add(room, ...panels);

    const generator = new PMREMGenerator(gl);
    const target = generator.fromScene(studio, 0.015);
    scene.environment = target.texture;
    generator.dispose();
    [room, ...panels].forEach((mesh) => {
      mesh.geometry.dispose();
      mesh.material.dispose();
    });
    return () => {
      scene.environment = null;
      target.dispose();
    };
  }, [get]);

  return null;
}

/** The lamps. They travel with the pot, so it is lit the same way at every place on the page. */
export function Lamps({ quality }: { quality: Quality }) {
  return (
    <>
      <directionalLight
        position={[-4.6, 4.2, 3.2]}
        color="#fff0dc"
        intensity={3.4}
        castShadow={quality === "full"}
        shadow-mapSize={[1024, 1024]}
        shadow-radius={5}
        shadow-bias={-0.0004}
        shadow-normalBias={0.02}
        shadow-camera-left={-2.2}
        shadow-camera-right={2.2}
        shadow-camera-top={2.2}
        shadow-camera-bottom={-2.2}
        shadow-camera-far={14}
      />
      <directionalLight position={[4.5, 1.8, -1.6]} color="#e4ebff" intensity={3.6} />
    </>
  );
}
