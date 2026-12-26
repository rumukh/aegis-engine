import { Transform } from '@aegis/core';
import { defineGraphics, disposeTree, syncFpsCamera } from '@aegis/render-three/graphics';
import * as THREE from 'three';
import { Reflector } from 'three/addons/objects/Reflector.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

// Eclipse causeway: no mode geometry, lights or postprocessing are created for this view.
export default defineGraphics(({ renderer }) => {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera();
  scene.name = 'eclipse-causeway';
  scene.fog = new THREE.FogExp2(0xcb817f, 0.021);
  scene.add(new THREE.HemisphereLight(0xb6d8ff, 0x6d3549, 1.25));
  const sun = new THREE.DirectionalLight(0xffb36c, 3);
  sun.position.set(4, 5, 12);
  scene.add(sun);

  const dawn = { value: 0 };
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(300, 48, 24),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: { dawn },
      vertexShader: `
        varying vec3 ray;
        void main() {
          ray = (modelMatrix * vec4(position, 1.)).xyz - cameraPosition;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
        }`,
      fragmentShader: `
        varying vec3 ray;
        uniform float dawn;
        void main() {
          vec3 d = normalize(ray);
          float h = max(d.y, 0.);
          vec3 sky = mix(vec3(.009,.016,.065), vec3(.26,.15,.32), exp(-4.5*h));
          sky += vec3(1.,.33,.09) * exp(-9.*h);
          float a = atan(d.x, d.z);
          vec2 star = vec2(a, asin(d.y)) * 270.;
          float seed = fract(sin(dot(floor(star),vec2(41.7,19.1))) * 7351.4);
          sky += step(.988, seed) * smoothstep(.1,.6,h) * (1.-smoothstep(.05,.38,length(fract(star)-.5)));
          vec3 sun = vec3(.29,.39,1.);
          float r = length(d - normalize(sun)) - .177;
          float moon = length(d - normalize(sun + dawn * vec3(-.49,.12,0.))) - .177;
          vec3 fire = vec3(1.,.46,.13);
          sky += dawn * vec3(.22,.27,.37);
          sky += fire * (.32 * exp(-8.*abs(r)) + 1.7 * exp(-65.*abs(r)));
          sky = mix(vec3(2.,1.45,.82), sky, smoothstep(-.002,.002,r));
          sky = mix(vec3(.013,.01,.035), sky, smoothstep(-.003,.002,moon));
          sky += 3. * fire * exp(-420.*abs(r));
          float ridge = .043 + .032*sin(13.*a) + .012*sin(37.*a) + .006*sin(93.*a);
          sky = mix(vec3(.19,.085,.16), sky, smoothstep(ridge-.002,ridge,d.y));
          sky = mix(vec3(.012,.012,.043), sky, smoothstep(-.15,.03,d.y));
          gl_FragColor = vec4(sky,1.);
          #include <colorspace_fragment>
        }`,
    }),
  );
  sky.renderOrder = -1;
  scene.add(sky);

  const stone = new THREE.MeshStandardMaterial({ color: 0x282840, roughness: 0.58 });
  const cyan = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.08, 1.9, 2.5) });
  const gold = new THREE.MeshBasicMaterial({ color: new THREE.Color(4, 1.2, 0.23) });
  const cube = new THREE.BoxGeometry();
  function bar(material: THREE.Material, size: THREE.Vector3Tuple, at: THREE.Vector3Tuple) {
    const mesh = new THREE.Mesh(cube, material);
    mesh.scale.fromArray(size);
    mesh.position.fromArray(at);
    scene.add(mesh);
    return mesh;
  }

  // The starter's open tiles run from x=-3.5..3.5 and z=0.5..18.5.
  bar(stone, [7, 0.5, 18], [0, -0.25, 9.5]);
  const glass = new Reflector(new THREE.PlaneGeometry(5.9, 18), {
    color: 0x62587e,
    textureWidth: 1024,
    textureHeight: 576,
    multisample: 2,
  });
  glass.rotation.x = -Math.PI / 2;
  glass.position.set(0, 0.003, 9.5);
  scene.add(glass);
  for (const side of [-1, 1]) {
    bar(stone, [0.28, 0.75, 18], [side * 3.64, 0.15, 9.5]);
    bar(cyan, [0.035, 0.03, 18], [side * 2.95, 0.01, 9.5]);
    for (let i = 0; i < 7; i++) {
      const z = 0.75 + i * 2.9;
      const height = 2.3 + 0.8 * Math.cos(i * 1.8);
      bar(stone, [0.45, height, 0.55], [side * 3.75, height / 2, z]);
      bar(gold, [0.036, height * 0.6, 0.12], [side * 3.52, height * 0.61, z]);
      bar(cyan, [0.05, 0.015, 0.65], [side * 0.84, 0.01, z]);
    }
    for (let i = 0; i < 24; i++) {
      const height = 5 + 14 * Math.pow(Math.cos(i * 8.7 + side), 6);
      const x = side * (7 + ((i * 13) % 22));
      bar(stone, [2, height + 24, 2], [x, height / 2 - 16, 2.4 * i]).rotation.z = side * 0.12;
    }
  }
  for (const z of [0.35, 18.65]) bar(stone, [7, 0.6, 0.3], [0, 0, z]);
  const gate = new THREE.Mesh(new THREE.TorusGeometry(1.5, 0.065, 10, 96), gold);
  scene.add(gate);

  const composer = new EffectComposer(renderer);
  composer.renderTarget1.samples = composer.renderTarget2.samples = 2;
  const bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.52, 0.4, 0.95);
  composer.addPass(new RenderPass(scene, camera));
  composer.addPass(bloom);
  composer.addPass(new OutputPass());
  return {
    view: { scene, camera },
    sync(world) {
      if (!syncFpsCamera(world, camera)) throw new Error('Expected an FPS camera rig.');
      const goal = world
        .query({ has: ['Goal', Transform] })
        .one()
        .get(Transform).position;
      gate.position.set(goal.x, goal.y + 1.5, goal.z);
      const distance = Math.hypot(
        camera.position.x - goal.x,
        Math.max(0, goal.z - camera.position.z),
      );
      dawn.value = 1 - THREE.MathUtils.smoothstep(distance, 0.75, 4);
      sun.intensity = 3 + 5 * dawn.value;
    },
    frame({ tick, tickRate, quality, reducedMotion }) {
      glass.visible = bloom.enabled = quality !== 'low';
      gate.scale.setScalar(reducedMotion ? 1 : 1 + 0.025 * Math.sin((3 * tick) / tickRate));
    },
    resize(width, height) {
      composer.setPixelRatio(renderer.getPixelRatio());
      composer.setSize(width, height);
    },
    render(drawDefault) {
      if (bloom.enabled) composer.render(0);
      else drawDefault();
    },
    dispose() {
      for (const pass of composer.passes) pass.dispose();
      composer.dispose();
      glass.removeFromParent();
      glass.dispose();
      glass.geometry.dispose();
      disposeTree(scene);
    },
  };
});
