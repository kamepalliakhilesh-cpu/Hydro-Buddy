import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { OverlayStatePayload } from '../electron/shared';

type AnimClipKey = 'EmptyDropLand' | 'DropAndLand' | 'IdleStay' | 'LiftExit';

interface SpeedStreak {
  mesh: THREE.Mesh;
  baseX: number;
  baseZ: number;
  speed: number;
  phase: number;
  maxOpacity: number;
}

interface PourCrownDrop {
  mesh: THREE.Mesh;
  angle: number;
  radialSpeed: number;
  peakHeight: number;
  phase: number;
  speed: number;
  scale: number;
}

interface IceDropAnim {
  bone: THREE.Object3D | null;
  meshes: THREE.Mesh[];
  restPos: THREE.Vector3;
  dropStartSec: number;
  plungeSplashDone: boolean;
}

const FALL_DURATION_SEC = 0.44;
const POUR_DURATION_SEC = 3.00;
const TARGET_GLASS_HEIGHT_PX = 134;
const WATER_BOT_M = 0.0160;
const WATER_H_M = 0.1045;

export class WaterGlassScene {
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private rafId: number | null = null;
  private clock = new THREE.Clock();

  private glassAnchor = new THREE.Group();
  private floorShadowGroup = new THREE.Group();
  private glassModel: THREE.Object3D | null = null;
  private mixer: THREE.AnimationMixer | null = null;
  private actions: Partial<Record<AnimClipKey, THREE.AnimationAction>> = {};
  private activeAction: THREE.AnimationAction | null = null;
  private activeClip: AnimClipKey | null = null;

  // Sub-objects & bone refs inside water_glass.glb
  private waterMeshes: THREE.Mesh[] = [];
  private condensationMeshes: THREE.Mesh[] = [];
  private bubbleMeshes: THREE.Mesh[] = [];
  private splashMeshes: THREE.Mesh[] = [];
  private bubblesBone: THREE.Object3D | null = null;
  private glassScaleBone: THREE.Object3D | null = null;
  private glassTiltBone: THREE.Object3D | null = null;
  private rootBone: THREE.Object3D | null = null;
  private iceDrops: IceDropAnim[] = [
    { bone: null, meshes: [], restPos: new THREE.Vector3(-0.011, 0.004, 0.098), dropStartSec: 1.05, plungeSplashDone: false },
    { bone: null, meshes: [], restPos: new THREE.Vector3(0.012, -0.006, 0.097), dropStartSec: 1.55, plungeSplashDone: false },
    { bone: null, meshes: [], restPos: new THREE.Vector3(0.0, 0.012, 0.094), dropStartSec: 2.05, plungeSplashDone: false },
  ];

  // Floor realistic shadow + optical caustic rig
  private shadowCatcher: THREE.Mesh;
  private glassBaseAmbient: THREE.Mesh;
  private glassCausticGlow: THREE.Mesh;
  private impactRing: THREE.Mesh;

  // Dynamic FX groups
  private glintSprite: THREE.Sprite;
  private speedStreaksGroup = new THREE.Group();
  private speedStreaks: SpeedStreak[] = [];
  private pourStreamGroup = new THREE.Group();
  private pourOuterMesh!: THREE.Mesh;
  private pourCoreMesh!: THREE.Mesh;
  private pourCrownGroup = new THREE.Group();
  private pourCrownDrops: PourCrownDrop[] = [];

  private keyLight: THREE.DirectionalLight;
  private fadeUniform = { value: 0.0 };
  private waterFadeUniform = { value: 0.0 };
  private condenseFadeUniform = { value: 0.0 };
  private bubbleFadeUniform = { value: 0.0 };
  private streamTimeUniform = { value: 0.0 };
  private streamAlphaUniform = { value: 1.0 };
  private targetFade = 0.0;

  private payload: OverlayStatePayload | null = null;
  private currentPhase: 'hidden' | 'falling' | 'emptyImpact' | 'pouring' | 'staying' | 'exiting' = 'hidden';
  private modelLoaded = false;
  private modelStatusCallback?: (status: 'loading' | 'ready' | 'error') => void;
  private envRenderTarget: THREE.WebGLRenderTarget | null = null;
  private disposed = false;
  private pendingStartRemind = false;
  private baseModelScale = 1.0;

  private fallElapsed = 0;
  private impactElapsed = 0;
  private pourElapsed = 0;
  private fillProgress = 0;
  private iceSplashBoost = 0;
  private glintElapsed = 0;
  private topStartWorldY = 0.8;
  private landWorldPos = new THREE.Vector3(0.6, -0.4, 0);

  constructor(
    canvas: HTMLCanvasElement,
    onModelStatus?: (status: 'loading' | 'ready' | 'error') => void,
  ) {
    this.modelStatusCallback = onModelStatus;
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      alpha: true,
      antialias: true,
      powerPreference: 'low-power',
      premultipliedAlpha: true,
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.scene = new THREE.Scene();
    this.scene.environment = this.buildAnimeStudioEnvironment();

    this.camera = new THREE.PerspectiveCamera(26, window.innerWidth / window.innerHeight, 0.1, 40);
    this.camera.position.set(0, 0.25, 3.0);
    this.camera.lookAt(0, 0.0, 0);
    this.camera.updateMatrixWorld();

    const hemi = new THREE.HemisphereLight('#eef9ff', '#0f3c66', 0.95);
    this.scene.add(hemi);

    this.keyLight = new THREE.DirectionalLight('#ffffff', 2.6);
    this.keyLight.position.set(-2.2, 3.8, 2.6);
    this.keyLight.castShadow = true;
    this.keyLight.shadow.mapSize.set(1024, 1024);
    this.keyLight.shadow.camera.near = 0.5;
    this.keyLight.shadow.camera.far = 10;
    const d = 0.5;
    this.keyLight.shadow.camera.left = -d;
    this.keyLight.shadow.camera.right = d;
    this.keyLight.shadow.camera.top = d;
    this.keyLight.shadow.camera.bottom = -d;
    this.keyLight.shadow.bias = -0.0004;
    this.keyLight.shadow.radius = 3.2;
    this.scene.add(this.keyLight);
    this.scene.add(this.keyLight.target);

    const rimLight = new THREE.DirectionalLight('#7dd3fc', 2.8);
    rimLight.position.set(2.4, 2.0, -1.6);
    this.scene.add(rimLight);

    // 1. Realistic Floor Shadow Rig anchored to desk surface (ordered -3 -> 0 cleanly)
    const catcherGeo = new THREE.PlaneGeometry(0.95, 0.95);
    const catcherMat = new THREE.ShadowMaterial({ opacity: 0.18 });
    this.shadowCatcher = new THREE.Mesh(catcherGeo, catcherMat);
    this.shadowCatcher.rotation.x = -Math.PI / 2;
    this.shadowCatcher.receiveShadow = true;
    this.shadowCatcher.renderOrder = -3;

    // Multi-stop optical crystal foot ring + soft ambient occlusion shadow
    const baseAmbGeo = new THREE.PlaneGeometry(0.28, 0.28);
    const baseAmbMat = new THREE.MeshBasicMaterial({
      map: this.createOpticalGlassShadowTexture(),
      transparent: true,
      depthWrite: false,
      opacity: 0.0,
    });
    this.glassBaseAmbient = new THREE.Mesh(baseAmbGeo, baseAmbMat);
    this.glassBaseAmbient.rotation.x = -Math.PI / 2;
    this.glassBaseAmbient.position.set(0.008, 0.001, -0.005);
    this.glassBaseAmbient.renderOrder = -2;

    // Optical refractive caustic crescent cast inside the shadow (NormalBlending for crisp Electron alpha!)
    const causticGeo = new THREE.PlaneGeometry(0.26, 0.26);
    const causticMat = new THREE.MeshBasicMaterial({
      map: this.createGlassCausticTexture(),
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
      opacity: 0.0,
    });
    this.glassCausticGlow = new THREE.Mesh(causticGeo, causticMat);
    this.glassCausticGlow.rotation.x = -Math.PI / 2;
    this.glassCausticGlow.position.set(0.024, 0.0016, -0.014);
    this.glassCausticGlow.renderOrder = -1;

    const ringGeo = new THREE.RingGeometry(0.055, 0.088, 48);
    const ringMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color('#c7f3ff'),
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      opacity: 0.0,
    });
    this.impactRing = new THREE.Mesh(ringGeo, ringMat);
    this.impactRing.rotation.x = -Math.PI / 2;
    this.impactRing.position.y = 0.0022;
    this.impactRing.renderOrder = 0;
    this.impactRing.visible = false;

    this.floorShadowGroup.add(this.shadowCatcher);
    this.floorShadowGroup.add(this.glassBaseAmbient);
    this.floorShadowGroup.add(this.glassCausticGlow);
    this.floorShadowGroup.add(this.impactRing);
    this.floorShadowGroup.visible = false;
    this.scene.add(this.floorShadowGroup);

    // 2. Glint sparkle, speed streaks, pouring stream & pour splash crown
    const glintMat = new THREE.SpriteMaterial({
      map: this.createStarGlintTexture(),
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
      opacity: 0.0,
    });
    this.glintSprite = new THREE.Sprite(glintMat);
    this.glintSprite.scale.set(0.085, 0.085, 1);

    this.buildSpeedStreaks();
    this.buildPourStream();
    this.buildPourCrownDrops();

    this.glassAnchor.add(this.speedStreaksGroup);
    this.glassAnchor.add(this.pourStreamGroup);
    this.glassAnchor.add(this.pourCrownGroup);
    this.glassAnchor.add(this.glintSprite);
    this.glassAnchor.visible = false;
    this.scene.add(this.glassAnchor);

    window.addEventListener('resize', this.handleResize);
    this.renderer.domElement.addEventListener('webglcontextlost', this.handleContextLost);
    this.renderer.domElement.addEventListener('webglcontextrestored', this.handleContextRestored);
    this.loadWaterGlassGlb();
    this.renderer.render(this.scene, this.camera);
  }

  private buildAnimeStudioEnvironment(): THREE.Texture {
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    pmrem.compileEquirectangularShader();

    const envScene = new THREE.Scene();
    envScene.background = new THREE.Color('#09223c');

    const topPanel = new THREE.Mesh(
      new THREE.PlaneGeometry(12, 12),
      new THREE.MeshBasicMaterial({ color: '#e0f6ff', side: THREE.DoubleSide }),
    );
    topPanel.position.set(0, 6.5, 0);
    topPanel.rotation.x = Math.PI / 2;
    envScene.add(topPanel);

    const leftStrip = new THREE.Mesh(
      new THREE.PlaneGeometry(1.1, 11.5),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(2.9, 3.0, 3.1), side: THREE.DoubleSide }),
    );
    leftStrip.position.set(-5.2, 1.2, 3.4);
    leftStrip.lookAt(0, 0, 0);
    envScene.add(leftStrip);

    const rightStrip = new THREE.Mesh(
      new THREE.PlaneGeometry(0.85, 11.0),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(2.1, 2.75, 3.1), side: THREE.DoubleSide }),
    );
    rightStrip.position.set(5.5, 1.3, 2.0);
    rightStrip.lookAt(0, 0, 0);
    envScene.add(rightStrip);

    const rt = pmrem.fromScene(envScene, 0.012);
    this.envRenderTarget = rt;
    for (const obj of envScene.children) {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        (obj.material as THREE.Material).dispose();
      }
    }
    pmrem.dispose();
    return rt.texture;
  }

  /** Multi-stop real crystal glass base shadow (darker foot edge + brighter glass center + soft tail). */
  private createOpticalGlassShadowTexture(): THREE.CanvasTexture {
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    const cx = size * 0.48;
    const cy = size * 0.50;

    // Soft elongated ambient floor shadow behind/right of base
    ctx.save();
    ctx.translate(cx + 12, cy + 4);
    ctx.scale(1.38, 0.88);
    const tailGrad = ctx.createRadialGradient(0, 0, 12, 0, 0, size * 0.34);
    tailGrad.addColorStop(0, 'rgba(3, 14, 28, 0.44)');
    tailGrad.addColorStop(0.55, 'rgba(5, 20, 38, 0.24)');
    tailGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = tailGrad;
    ctx.beginPath();
    ctx.arc(0, 0, size * 0.34, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Crisp crystal glass foot contact ring (dark rim around lighter glass center)
    const rimGrad = ctx.createRadialGradient(cx, cy, 10, cx, cy, 56);
    rimGrad.addColorStop(0.0, 'rgba(3, 16, 32, 0.16)');
    rimGrad.addColorStop(0.52, 'rgba(3, 16, 34, 0.48)');
    rimGrad.addColorStop(0.70, 'rgba(2, 12, 26, 0.62)');
    rimGrad.addColorStop(0.84, 'rgba(4, 18, 36, 0.26)');
    rimGrad.addColorStop(1.0, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = rimGrad;
    ctx.beginPath();
    ctx.arc(cx, cy, 56, 0, Math.PI * 2);
    ctx.fill();

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  /** Focused refractive sky-aqua caustic arc + lens core cast inside the glass shadow. */
  private createGlassCausticTexture(): THREE.CanvasTexture {
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    const cx = size * 0.56;
    const cy = size * 0.48;

    // Wide soft aqua-tinted transmitted light inside the glass shadow
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(1.30, 0.86);
    const lens = ctx.createRadialGradient(0, 0, 2, 0, 0, 60);
    lens.addColorStop(0.0, 'rgba(235, 250, 255, 0.92)');
    lens.addColorStop(0.26, 'rgba(130, 224, 255, 0.58)');
    lens.addColorStop(0.58, 'rgba(56, 189, 248, 0.18)');
    lens.addColorStop(1.0, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = lens;
    ctx.beginPath();
    ctx.arc(0, 0, 60, 0, Math.PI * 2);
    ctx.fill();

    // Bright curved refractive caustic arc focused by the curved glass wall
    ctx.strokeStyle = 'rgba(225, 249, 255, 0.72)';
    ctx.lineWidth = 7;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(6, 0, 32, -0.75, 0.75);
    ctx.stroke();
    ctx.restore();

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private buildSpeedStreaks(): void {
    const tex = this.createVerticalGradientTexture();
    const defs = [
      { x: -0.095, z: -0.02, w: 0.006, h: 0.20, speed: 1.5, phase: 0.0, op: 0.85 },
      { x: 0.098, z: -0.01, w: 0.005, h: 0.17, speed: 1.8, phase: 0.3, op: 0.80 },
      { x: -0.055, z: 0.03, w: 0.004, h: 0.14, speed: 1.3, phase: 0.6, op: 0.65 },
      { x: 0.058, z: 0.02, w: 0.005, h: 0.22, speed: 1.6, phase: 0.15, op: 0.78 },
      { x: -0.125, z: -0.03, w: 0.0035, h: 0.12, speed: 2.0, phase: 0.45, op: 0.60 },
      { x: 0.122, z: -0.02, w: 0.004, h: 0.15, speed: 1.9, phase: 0.8, op: 0.65 },
    ];
    for (const def of defs) {
      const mat = new THREE.MeshBasicMaterial({
        map: tex,
        color: new THREE.Color('#d6f6ff'),
        transparent: true,
        depthWrite: false,
        blending: THREE.NormalBlending,
        side: THREE.DoubleSide,
        opacity: 0.0,
      });
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(def.w, def.h), mat);
      mesh.position.set(def.x, 0.14, def.z);
      this.speedStreaksGroup.add(mesh);
      this.speedStreaks.push({
        mesh,
        baseX: def.x,
        baseZ: def.z,
        speed: def.speed,
        phase: def.phase,
        maxOpacity: def.op,
      });
    }
    this.speedStreaksGroup.visible = false;
  }

  /** Continuous pouring anime water column with animated downward highlight bands. */
  private buildPourStream(): void {
    const outerGeo = new THREE.CylinderGeometry(0.0072, 0.0046, 1.0, 24, 24, true);
    const posAttr = outerGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < posAttr.count; i++) {
      const y = posAttr.getY(i);
      const twist = y * 14.0;
      posAttr.setX(i, posAttr.getX(i) + Math.sin(twist) * 0.00055);
      posAttr.setZ(i, posAttr.getZ(i) + Math.cos(twist * 0.9) * 0.00055);
    }
    outerGeo.computeVertexNormals();

    const timeRef = this.streamTimeUniform;
    const alphaRef = this.streamAlphaUniform;
    const fadeRef = this.fadeUniform;

    const outerMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: timeRef,
        uAlpha: alphaRef,
        uFade: fadeRef,
      },
      vertexShader: `
        varying vec2 vUv;
        varying vec3 vNormalV;
        varying vec3 vViewPos;
        void main() {
          vUv = uv;
          vNormalV = normalize(normalMatrix * normal);
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vViewPos = -mv.xyz;
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform float uAlpha;
        uniform float uFade;
        varying vec2 vUv;
        varying vec3 vNormalV;
        varying vec3 vViewPos;
        void main() {
          float ndotv = abs(dot(normalize(vNormalV), normalize(vViewPos)));
          float rim = smoothstep(0.45, 0.72, 1.0 - ndotv);
          // Scrolling anime white/cyan flow streaks racing downward along stream
          float scroll = fract(vUv.y * 5.0 + uTime * 5.2);
          float streakA = smoothstep(0.18, 0.25, scroll) * (1.0 - smoothstep(0.32, 0.42, scroll));
          float rib = smoothstep(0.70, 0.85, sin(vUv.x * 18.8495 + vUv.y * 10.0 + uTime * 7.0) * 0.5 + 0.5);
          vec3 deepAqua = vec3(0.06, 0.65, 0.96);
          vec3 skyAqua = vec3(0.49, 0.83, 0.99);
          vec3 whiteCore = vec3(0.95, 0.99, 1.00);
          vec3 col = mix(deepAqua, skyAqua, rim * 0.85 + 0.25);
          col = mix(col, whiteCore, clamp(streakA * 0.75 + rib * 0.65 + rim * 0.45, 0.0, 1.0));
          float endFade = smoothstep(0.0, 0.05, vUv.y);
          float alpha = clamp(0.44 + rim * 0.42 + streakA * 0.22 + rib * 0.18, 0.0, 0.92) * endFade * uAlpha * uFade;
          gl_FragColor = vec4(col, alpha);
        }
      `,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    this.pourOuterMesh = new THREE.Mesh(outerGeo, outerMat);
    this.pourOuterMesh.renderOrder = 6;

    const coreGeo = new THREE.CylinderGeometry(0.0026, 0.0018, 1.0, 12, 1, false);
    const coreMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color('#e8faff'),
      transparent: true,
      depthWrite: false,
      opacity: 0.75,
    });
    this.pourCoreMesh = new THREE.Mesh(coreGeo, coreMat);
    this.pourCoreMesh.renderOrder = 6;

    this.pourStreamGroup.add(this.pourOuterMesh);
    this.pourStreamGroup.add(this.pourCoreMesh);
    this.pourStreamGroup.visible = false;
  }

  private buildPourCrownDrops(): void {
    const geo = new THREE.SphereGeometry(0.0024, 10, 8);
    for (let i = 0; i < 10; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(i % 2 === 0 ? '#ffffff' : '#8be3ff'),
        transparent: true,
        depthWrite: false,
        opacity: 0.0,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.renderOrder = 6;
      this.pourCrownGroup.add(mesh);
      this.pourCrownDrops.push({
        mesh,
        angle: (i / 10) * Math.PI * 2 + (i % 3) * 0.25,
        radialSpeed: 0.012 + (i % 4) * 0.004,
        peakHeight: 0.016 + (i % 3) * 0.007,
        phase: (i * 0.17) % 1.0,
        speed: 2.3 + (i % 3) * 0.55,
        scale: 0.65 + (i % 4) * 0.22,
      });
    }
    this.pourCrownGroup.visible = false;
  }

  private createVerticalGradientTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 16;
    canvas.height = 128;
    const ctx = canvas.getContext('2d')!;
    const grad = ctx.createLinearGradient(0, 0, 0, 128);
    grad.addColorStop(0, 'rgba(255,255,255,0)');
    grad.addColorStop(0.25, 'rgba(186,230,253,0.95)');
    grad.addColorStop(0.6, 'rgba(255,255,255,1.0)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 16, 128);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private createStarGlintTexture(): THREE.CanvasTexture {
    const size = 128;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    const c = size / 2;

    const glow = ctx.createRadialGradient(c, c, 2, c, c, c);
    glow.addColorStop(0, 'rgba(255, 255, 255, 1)');
    glow.addColorStop(0.22, 'rgba(186, 230, 253, 0.75)');
    glow.addColorStop(1, 'rgba(56, 189, 248, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, size, size);

    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(c, 6);
    ctx.lineTo(c + 5, c - 5);
    ctx.lineTo(size - 6, c);
    ctx.lineTo(c + 5, c + 5);
    ctx.lineTo(c, size - 6);
    ctx.lineTo(c - 5, c + 5);
    ctx.lineTo(6, c);
    ctx.lineTo(c - 5, c - 5);
    ctx.closePath();
    ctx.fill();

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private injectAnimeGlassShader(
    mat: THREE.MeshPhysicalMaterial,
    centerAlpha: number,
    rimAlpha: number,
    specThreshold: number,
  ): void {
    const fadeRef = this.fadeUniform;
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uFade = fadeRef;
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\nuniform float uFade;`)
        .replace(
          '#include <opaque_fragment>',
          `
          vec3 pureSpec = totalSpecular;
          #ifdef USE_CLEARCOAT
            pureSpec += clearcoatSpecularDirect + clearcoatSpecularIndirect;
          #endif
          float ndotvGlass = abs(dot(normalize(normal), normalize(vViewPosition)));
          float rawRim = 1.0 - ndotvGlass;
          float rimBand = smoothstep(0.68, 0.89, rawRim);
          float specPeak = max(pureSpec.r, max(pureSpec.g, pureSpec.b));
          float animeHi = smoothstep(${specThreshold.toFixed(3)}, ${(specThreshold + 0.25).toFixed(3)}, specPeak);
          // Zero diffuse chalky white on crystal glass — pure clear transparency + crisp specular gleams & rim!
          outgoingLight = pureSpec * 1.15 + vec3(0.80, 0.95, 1.0) * rimBand * 0.72;
          diffuseColor.a = clamp(${centerAlpha.toFixed(3)} + rimBand * ${rimAlpha.toFixed(3)} + animeHi * 0.58, 0.01, 0.90) * uFade;
          #include <opaque_fragment>
          `,
        );
    };
    mat.customProgramCacheKey = () => `hydro-anime-glass-${centerAlpha}-${rimAlpha}-${specThreshold}`;
  }

  private injectAnimeCelShader(
    mat: THREE.MeshPhysicalMaterial,
    shadowTint: THREE.Color,
    highlightTint: THREE.Color,
    baseAlpha: number,
    rimAlphaBoost: number,
    partFadeRef: { value: number },
    cacheTag: string,
  ): void {
    const fadeRef = this.fadeUniform;
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uFade = fadeRef;
      shader.uniforms.uPartFade = partFadeRef;
      shader.uniforms.uShadowTint = { value: shadowTint };
      shader.uniforms.uHighlightTint = { value: highlightTint };
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>\nuniform float uFade;\nuniform float uPartFade;\nuniform vec3 uShadowTint;\nuniform vec3 uHighlightTint;`,
        )
        .replace(
          '#include <opaque_fragment>',
          `
          vec3 lightDir = normalize(vec3(-0.45, 0.78, 0.42));
          float ndotlCel = dot(normalize(normal), lightDir);
          float ndotvCel = abs(dot(normalize(normal), normalize(vViewPosition)));
          float bandMid = smoothstep(-0.14, -0.02, ndotlCel);
          float bandHi = smoothstep(0.56, 0.65, ndotlCel);
          float rimCel = smoothstep(0.68, 0.80, 1.0 - ndotvCel);
          vec3 baseCol = diffuseColor.rgb;
          vec3 celCol = mix(uShadowTint, baseCol, bandMid);
          celCol = mix(celCol, uHighlightTint, bandHi * 0.28);
          celCol += vec3(0.35, 0.78, 1.00) * rimCel;
          float specVal = max(totalSpecular.r, max(totalSpecular.g, totalSpecular.b));
          celCol += vec3(0.98, 1.0, 1.0) * smoothstep(0.38, 0.48, specVal) * 0.68;
          outgoingLight = mix(outgoingLight * 0.25, celCol, 0.92);
          diffuseColor.a = clamp(${baseAlpha.toFixed(3)} + rimCel * ${rimAlphaBoost.toFixed(3)}, 0.0, 0.98) * uFade * uPartFade;
          #include <opaque_fragment>
          `,
        );
    };
    mat.customProgramCacheKey = () =>
      `hydro-anime-cel-${cacheTag}-${shadowTint.getHexString()}-${baseAlpha}`;
  }

  private tuneAnimeGlassMaterials(root: THREE.Object3D): void {
    this.waterMeshes = [];
    this.condensationMeshes = [];
    this.bubbleMeshes = [];
    this.splashMeshes = [];
    this.iceDrops.forEach((d) => {
      d.meshes = [];
    });

    const frontGlassCopies: THREE.SkinnedMesh[] = [];

    root.traverse((child) => {
      // Grab skeleton bones in GLTF Z-up hierarchy
      if (child.name === 'Root') this.rootBone = child;
      else if (child.name === 'GlassScale') this.glassScaleBone = child;
      else if (child.name === 'GlassTilt') this.glassTiltBone = child;
      else if (child.name === 'BubblesRoot') this.bubblesBone = child;
      else if (child.name === 'Ice_0') {
        this.iceDrops[0].bone = child;
        this.iceDrops[0].restPos.copy(child.position);
      } else if (child.name === 'Ice_1') {
        this.iceDrops[1].bone = child;
        this.iceDrops[1].restPos.copy(child.position);
      } else if (child.name === 'Ice_2') {
        this.iceDrops[2].bone = child;
        this.iceDrops[2].restPos.copy(child.position);
      }

      if (!(child instanceof THREE.Mesh)) return;

      child.castShadow = true;
      child.receiveShadow = false;
      child.frustumCulled = false;

      if (child.name.startsWith('SM_Glass_Water')) this.waterMeshes.push(child);
      else if (child.name === 'SM_Condensation') this.condensationMeshes.push(child);
      else if (child.name === 'SM_Bubbles') this.bubbleMeshes.push(child);
      else if (child.name.startsWith('SM_Splash_')) this.splashMeshes.push(child);
      else if (child.name === 'SM_Ice_0') this.iceDrops[0].meshes.push(child);
      else if (child.name === 'SM_Ice_1') this.iceDrops[1].meshes.push(child);
      else if (child.name === 'SM_Ice_2') this.iceDrops[2].meshes.push(child);

      const srcMats = Array.isArray(child.material) ? child.material : [child.material];
      const tuned = srcMats.map((m) => {
        if (m.name === 'M_CrystalGlass' || child.name === 'SM_Glass_Body') {
          child.renderOrder = 5;
          const crystal = new THREE.MeshPhysicalMaterial({
            color: new THREE.Color('#eef9ff'),
            roughness: 0.015,
            metalness: 0.0,
            clearcoat: 1.0,
            clearcoatRoughness: 0.008,
            ior: 1.52,
            envMapIntensity: 2.9,
            transparent: true,
            depthWrite: false,
            side: THREE.FrontSide,
          });
          this.injectAnimeGlassShader(crystal, 0.015, 0.72, 0.62);
          if (child instanceof THREE.SkinnedMesh) {
            frontGlassCopies.push(child);
          }
          return crystal;
        }

        if (m.name === 'M_WaterSurface') {
          child.renderOrder = 4;
          const surface = new THREE.MeshPhysicalMaterial({
            color: new THREE.Color('#7dd3fc'),
            roughness: 0.01,
            metalness: 0.0,
            clearcoat: 1.0,
            clearcoatRoughness: 0.008,
            ior: 1.333,
            envMapIntensity: 2.6,
            transparent: true,
            depthWrite: false,
            side: THREE.DoubleSide,
          });
          this.injectAnimeCelShader(
            surface,
            new THREE.Color('#0ea5e9'),
            new THREE.Color('#e0f2fe'),
            0.82,
            0.15,
            this.waterFadeUniform,
            'water-surf',
          );
          return surface;
        }

        if (m.name === 'M_PureWater' || child.name.startsWith('SM_Glass_Water')) {
          child.renderOrder = 2;
          const body = new THREE.MeshPhysicalMaterial({
            color: new THREE.Color('#38bdf8'),
            roughness: 0.02,
            metalness: 0.0,
            clearcoat: 1.0,
            clearcoatRoughness: 0.01,
            ior: 1.333,
            envMapIntensity: 1.7,
            transparent: true,
            depthWrite: false,
            side: THREE.FrontSide,
          });
          this.injectAnimeCelShader(
            body,
            new THREE.Color('#0284c7'),
            new THREE.Color('#bae6fd'),
            0.78,
            0.16,
            this.waterFadeUniform,
            'water-body',
          );
          return body;
        }

        if (m.name === 'M_CrystalIce' || child.name.startsWith('SM_Ice_')) {
          child.renderOrder = 3;
          const ice = new THREE.MeshPhysicalMaterial({
            color: new THREE.Color('#bae6fd'),
            roughness: 0.04,
            metalness: 0.0,
            clearcoat: 1.0,
            clearcoatRoughness: 0.02,
            ior: 1.31,
            envMapIntensity: 2.3,
            transparent: true,
            depthWrite: false,
          });
          this.injectAnimeCelShader(
            ice,
            new THREE.Color('#38bdf8'),
            new THREE.Color('#ffffff'),
            0.58,
            0.28,
            { value: 1.0 },
            'ice',
          );
          return ice;
        }

        if (m.name === 'M_SplashDrops' || child.name.startsWith('SM_Splash_')) {
          child.renderOrder = 6;
          const splash = new THREE.MeshPhysicalMaterial({
            color: new THREE.Color('#7dd3fc'),
            roughness: 0.015,
            clearcoat: 1.0,
            envMapIntensity: 2.8,
            transparent: true,
            depthWrite: false,
          });
          this.injectAnimeCelShader(
            splash,
            new THREE.Color('#0284c7'),
            new THREE.Color('#ffffff'),
            0.78,
            0.18,
            { value: 1.0 },
            'splash',
          );
          return splash;
        }

        if (m.name === 'M_DewDrops' || child.name === 'SM_Condensation') {
          child.renderOrder = 5;
          const dew = new THREE.MeshPhysicalMaterial({
            color: new THREE.Color('#e0f6ff'),
            roughness: 0.01,
            clearcoat: 1.0,
            clearcoatRoughness: 0.01,
            envMapIntensity: 3.1,
            transparent: true,
            depthWrite: false,
          });
          this.injectAnimeCelShader(
            dew,
            new THREE.Color('#0ea5e9'),
            new THREE.Color('#ffffff'),
            0.66,
            0.24,
            this.condenseFadeUniform,
            'dew',
          );
          return dew;
        }

        if (m.name === 'M_MicroBubbles' || child.name === 'SM_Bubbles') {
          child.renderOrder = 1;
          const bubbles = new THREE.MeshPhysicalMaterial({
            color: new THREE.Color('#ffffff'),
            emissive: new THREE.Color('#bae6fd'),
            emissiveIntensity: 0.45,
            roughness: 0.015,
            clearcoat: 1.0,
            transparent: true,
            depthWrite: false,
          });
          this.injectAnimeCelShader(
            bubbles,
            new THREE.Color('#7dd3fc'),
            new THREE.Color('#ffffff'),
            0.84,
            0.15,
            this.bubbleFadeUniform,
            'bubbles',
          );
          return bubbles;
        }

        return m;
      });
      child.material = tuned.length === 1 ? tuned[0] : tuned;
      for (let i = 0; i < srcMats.length; i++) {
        if (srcMats[i] && tuned[i] !== srcMats[i]) {
          this.disposeMaterial(srcMats[i]);
        }
      }
    });

    // Add back-side glass pass behind the water so rear crystal rim gleams without fogging water
    for (const orig of frontGlassCopies) {
      const backCrystal = new THREE.MeshPhysicalMaterial({
        color: new THREE.Color('#cceeff'),
        roughness: 0.02,
        metalness: 0.0,
        clearcoat: 0.9,
        clearcoatRoughness: 0.015,
        ior: 1.52,
        envMapIntensity: 2.0,
        transparent: true,
        depthWrite: false,
        side: THREE.BackSide,
      });
      this.injectAnimeGlassShader(backCrystal, 0.015, 0.48, 0.72);
      const backMesh = new THREE.SkinnedMesh(orig.geometry, backCrystal);
      backMesh.name = 'SM_Glass_Body_Back';
      backMesh.renderOrder = 0;
      backMesh.castShadow = false;
      backMesh.receiveShadow = false;
      backMesh.frustumCulled = false;
      backMesh.bind(orig.skeleton, orig.bindMatrix);
      orig.parent?.add(backMesh);
    }
  }

  private handleMixerFinished = (e: { action: THREE.AnimationAction }): void => {
    if (e.action === this.actions.EmptyDropLand && this.currentPhase === 'emptyImpact') {
      this.beginWaterPourPhase();
    }
  };

  private loadWaterGlassGlb(): void {
    this.modelStatusCallback?.('loading');
    const loader = new GLTFLoader();
    loader.load(
      './models/water_glass.glb',
      (gltf) => {
        if (this.disposed) {
          this.disposeObjectTree(gltf.scene);
          return;
        }
        const model = gltf.scene;
        this.tuneAnimeGlassMaterials(model);

        model.rotation.y = -0.26;
        this.glassModel = model;
        this.glassAnchor.add(model);

        this.mixer = new THREE.AnimationMixer(model);
        this.mixer.addEventListener('finished', this.handleMixerFinished);

        for (const clip of gltf.animations) {
          if (
            clip.name === 'EmptyDropLand' ||
            clip.name === 'DropAndLand' ||
            clip.name === 'IdleStay' ||
            clip.name === 'LiftExit'
          ) {
            this.actions[clip.name] = this.mixer.clipAction(clip);
          }
        }

        this.modelLoaded = true;
        this.modelStatusCallback?.('ready');
        this.updatePlacement();

        if (this.pendingStartRemind) {
          this.pendingStartRemind = false;
          this.startDropReminder();
        }
      },
      undefined,
      (err) => {
        console.error('Failed to load water_glass.glb:', err);
        this.modelStatusCallback?.('error');
      },
    );
  }

  private setMorphWeight(targetName: string, weight: number): void {
    for (const mesh of this.waterMeshes) {
      const idx = mesh.morphTargetDictionary?.[targetName];
      if (idx !== undefined && mesh.morphTargetInfluences) {
        mesh.morphTargetInfluences[idx] = weight;
      }
    }
  }

  private setMeshesVisible(meshes: THREE.Mesh[], visible: boolean): void {
    for (const m of meshes) {
      m.visible = visible;
    }
  }

  private resetGlassRigToNeutral(): void {
    this.rootBone?.position.set(0, 0, 0);
    this.glassScaleBone?.scale.set(1, 1, 1);
    this.glassTiltBone?.rotation.set(0, 0, 0);
    this.bubblesBone?.position.set(0, 0, 0.055);
    this.bubblesBone?.rotation.set(0, 0, 0);
    for (const d of this.iceDrops) {
      d.bone?.position.copy(d.restPos);
      d.bone?.rotation.set(0, 0, 0);
      d.bone?.scale.set(1, 1, 1);
    }
  }

  private crossFadeTo(clipKey: AnimClipKey, duration: number, loop: boolean, timeScale = 1.0): void {
    const nextAction = this.actions[clipKey];
    if (!nextAction) return;

    nextAction.enabled = true;
    nextAction.paused = false;
    nextAction.timeScale = timeScale;
    nextAction.reset();
    nextAction.setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, loop ? Infinity : 1);
    nextAction.clampWhenFinished = !loop;

    if (this.activeAction && this.activeAction !== nextAction) {
      this.activeAction.crossFadeTo(nextAction, duration, true);
    }
    nextAction.play();
    this.activeAction = nextAction;
    this.activeClip = clipKey;
  }

  private screenPointToWorldAtZeroZ(screenX: number, screenY: number): THREE.Vector3 {
    const sb = this.payload?.screenBounds;
    const wb = this.payload?.windowBounds;
    const localX = sb && wb ? screenX - (wb.x - sb.x) : screenX;
    const localY = sb && wb ? screenY - (wb.y - sb.y) : screenY;
    const w = wb?.width ?? window.innerWidth;
    const h = wb?.height ?? window.innerHeight;
    const ndcX = (localX / Math.max(1, w)) * 2 - 1;
    const ndcY = -(localY / Math.max(1, h)) * 2 + 1;
    const vec = new THREE.Vector3(ndcX, ndcY, 0.5).unproject(this.camera);
    const dir = vec.sub(this.camera.position).normalize();
    const t = -this.camera.position.z / dir.z;
    return this.camera.position.clone().add(dir.multiplyScalar(t));
  }

  private updatePlacement(): void {
    const wa = this.payload?.workArea ?? {
      x: 0,
      y: 0,
      width: window.innerWidth,
      height: window.innerHeight - 48,
    };
    const sb = this.payload?.screenBounds ?? {
      x: 0,
      y: 0,
      width: window.innerWidth,
      height: window.innerHeight,
    };
    const wb = this.payload?.windowBounds ?? sb;
    this.camera.aspect = sb.width / Math.max(1, sb.height);
    if (wb.width !== sb.width || wb.height !== sb.height || wb.x !== sb.x || wb.y !== sb.y) {
      this.camera.setViewOffset(sb.width, sb.height, wb.x - sb.x, wb.y - sb.y, wb.width, wb.height);
    } else {
      this.camera.clearViewOffset();
    }
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld();

    const anchorScreenX = wa.x - sb.x + wa.width - 78;
    const anchorScreenY = wa.y - sb.y + wa.height - 14;

    const baseWorld = this.screenPointToWorldAtZeroZ(anchorScreenX, anchorScreenY);
    const topTargetWorld = this.screenPointToWorldAtZeroZ(
      anchorScreenX,
      anchorScreenY - TARGET_GLASS_HEIGHT_PX,
    );
    const screenTopWorld = this.screenPointToWorldAtZeroZ(anchorScreenX, wa.y - sb.y - 75);

    this.landWorldPos.copy(baseWorld);
    this.topStartWorldY = screenTopWorld.y;

    const desiredHeightWorld = Math.max(0.14, topTargetWorld.y - baseWorld.y);
    this.baseModelScale = desiredHeightWorld / 0.138;

    this.floorShadowGroup.position.copy(baseWorld);
    this.shadowCatcher.scale.setScalar(this.baseModelScale * 0.62);
    this.glassBaseAmbient.position.set(
      0.008 * this.baseModelScale,
      0.001,
      -0.005 * this.baseModelScale,
    );
    this.glassCausticGlow.position.set(
      0.022 * this.baseModelScale,
      0.0016,
      -0.013 * this.baseModelScale,
    );
    this.glassCausticGlow.scale.setScalar(this.baseModelScale * 0.56);

    if (this.glassModel && this.currentPhase !== 'falling') {
      this.glassModel.scale.setScalar(this.baseModelScale);
      this.glassAnchor.position.set(baseWorld.x, baseWorld.y, 0);
    }

    this.glintSprite.position.set(
      0.036 * this.baseModelScale,
      0.132 * this.baseModelScale,
      0.035 * this.baseModelScale,
    );
    this.glintSprite.scale.setScalar(0.068 * this.baseModelScale);

    this.keyLight.position.set(baseWorld.x - 1.6, baseWorld.y + 3.0, 2.2);
    this.keyLight.target.position.copy(baseWorld);
  }

  private startDropReminder(): void {
    if (!this.modelLoaded) {
      this.pendingStartRemind = true;
      return;
    }

    this.updatePlacement();
    this.glassAnchor.visible = true;
    this.floorShadowGroup.visible = true;
    this.glassAnchor.position.set(this.landWorldPos.x, this.topStartWorldY, 0);

    // Stage 1: Completely EMPTY glass (no water, ice, dew, bubbles, splash!)
    this.setMeshesVisible(this.waterMeshes, false);
    this.setMeshesVisible(this.condensationMeshes, false);
    this.setMeshesVisible(this.bubbleMeshes, false);
    this.setMeshesVisible(this.splashMeshes, false);
    for (const d of this.iceDrops) {
      d.plungeSplashDone = false;
      this.setMeshesVisible(d.meshes, false);
    }

    this.fadeUniform.value = 1.0;
    this.targetFade = 1.0;
    this.waterFadeUniform.value = 0.0;
    this.condenseFadeUniform.value = 0.0;
    this.bubbleFadeUniform.value = 0.0;
    this.fillProgress = 0.0;
    this.iceSplashBoost = 0.0;

    const emptyAction = this.actions.EmptyDropLand;
    if (emptyAction) {
      this.activeAction?.stop();
      emptyAction.enabled = true;
      emptyAction.reset();
      emptyAction.setLoop(THREE.LoopOnce, 1);
      emptyAction.clampWhenFinished = true;
      emptyAction.time = 0;
      emptyAction.paused = true;
      emptyAction.play();
      this.mixer?.update(0);
      this.activeAction = emptyAction;
      this.activeClip = 'EmptyDropLand';
    }

    this.currentPhase = 'falling';
    this.fallElapsed = 0;
    this.impactElapsed = 0;
    this.pourElapsed = 0;
    this.glintElapsed = 0;
    this.impactRing.visible = false;
    this.pourStreamGroup.visible = false;
    this.pourCrownGroup.visible = false;
    this.speedStreaksGroup.visible = true;
    (this.glintSprite.material as THREE.SpriteMaterial).opacity = 0;
    this.ensureAnimating();
  }

  private triggerEmptyFloorImpact(): void {
    this.currentPhase = 'emptyImpact';
    this.impactElapsed = 0;
    this.glassAnchor.position.copy(this.landWorldPos);
    if (this.glassModel) {
      this.glassModel.scale.setScalar(this.baseModelScale);
    }

    const emptyAction = this.actions.EmptyDropLand;
    if (emptyAction) {
      emptyAction.paused = false;
      emptyAction.timeScale = 1.25;
      emptyAction.time = 0.03;
      emptyAction.play();
    } else {
      this.beginWaterPourPhase();
    }

    // Crisp dry-glass floor shockwave ring
    this.impactRing.visible = true;
    this.impactRing.scale.setScalar(0.35 * this.baseModelScale);
    (this.impactRing.material as THREE.MeshBasicMaterial).opacity = 0.72;
  }

  private beginWaterPourPhase(): void {
    this.currentPhase = 'pouring';
    this.pourElapsed = 0;
    this.fillProgress = 0;
    this.iceSplashBoost = 0;

    // Release mixer lock so procedural 3s fill & ice plunge runs cleanly
    this.activeAction?.stop();
    this.activeAction = null;
    this.activeClip = null;
    this.resetGlassRigToNeutral();

    this.setMeshesVisible(this.waterMeshes, true);
    this.setMorphWeight('FillEmpty', 1.0);
    this.setMorphWeight('SloshX', 0.0);
    this.setMorphWeight('SloshY', 0.0);
    this.setMorphWeight('ImpactSurge', 0.0);
    this.setMorphWeight('MeniscusWave', 0.25);
    this.waterFadeUniform.value = 1.0;

    this.pourStreamGroup.visible = true;
    this.pourCrownGroup.visible = true;
    this.streamAlphaUniform.value = 1.0;
  }

  private finishPourEnterIdleStay(): void {
    this.currentPhase = 'staying';
    this.fillProgress = 1.0;
    this.pourStreamGroup.visible = false;
    this.pourCrownGroup.visible = false;

    this.setMeshesVisible(this.waterMeshes, true);
    this.setMeshesVisible(this.condensationMeshes, true);
    this.setMeshesVisible(this.bubbleMeshes, true);
    for (const d of this.iceDrops) {
      this.setMeshesVisible(d.meshes, true);
    }

    this.waterFadeUniform.value = 1.0;
    this.condenseFadeUniform.value = 1.0;
    this.bubbleFadeUniform.value = 1.0;

    this.setMorphWeight('FillEmpty', 0.0);
    this.setMorphWeight('SloshX', 0.0);
    this.setMorphWeight('SloshY', 0.0);
    this.setMorphWeight('ImpactSurge', 0.0);
    this.setMorphWeight('MeniscusWave', 0.35);

    this.resetGlassRigToNeutral();
    this.crossFadeTo('IdleStay', 0.0, true, 1.0);
  }

  private startExitAnimation(): void {
    this.pendingStartRemind = false;
    if (this.currentPhase === 'hidden' || this.currentPhase === 'exiting') return;
    this.currentPhase = 'exiting';
    this.targetFade = 0.0;
    this.speedStreaksGroup.visible = false;
    this.pourStreamGroup.visible = false;
    this.pourCrownGroup.visible = false;
    if (this.glassModel) {
      this.glassModel.scale.setScalar(this.baseModelScale);
    }
    this.setMorphWeight('FillEmpty', 0.0);
    if (this.activeClip !== 'LiftExit') {
      this.crossFadeTo('LiftExit', 0.14, false, 1.0);
    }
    this.ensureAnimating();
  }

  private hideImmediately(): void {
    const wasHidden = this.currentPhase === 'hidden' && !this.pendingStartRemind;
    this.pendingStartRemind = false;
    this.currentPhase = 'hidden';
    this.targetFade = 0.0;
    this.fadeUniform.value = 0.0;
    this.glassAnchor.visible = false;
    this.floorShadowGroup.visible = false;
    this.speedStreaksGroup.visible = false;
    this.pourStreamGroup.visible = false;
    this.pourCrownGroup.visible = false;
    this.impactRing.visible = false;
    this.activeAction?.stop();
    this.activeAction = null;
    this.activeClip = null;
    this.stopAnimating();
    if (!wasHidden) {
      this.renderer.render(this.scene, this.camera);
    }
  }

  public setState(payload: OverlayStatePayload): void {
    this.payload = payload;

    if (payload.state === 'idle') {
      if (this.currentPhase !== 'hidden' || this.pendingStartRemind) {
        this.hideImmediately();
      }
      return;
    }

    this.updatePlacement();

    if (payload.isExiting) {
      this.startExitAnimation();
      return;
    }

    if (this.currentPhase === 'hidden' || this.currentPhase === 'exiting') {
      this.startDropReminder();
    }
  }

  private ensureAnimating(): void {
    if (this.rafId === null) {
      this.clock.getDelta();
      this.rafId = requestAnimationFrame(this.animate);
    }
  }

  private stopAnimating(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  private handleContextLost = (e: Event): void => {
    e.preventDefault();
    this.stopAnimating();
  };

  private handleContextRestored = (): void => {
    if (this.currentPhase !== 'hidden') {
      this.ensureAnimating();
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  };

  private handleResize = (): void => {
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.updatePlacement();
    if (this.currentPhase === 'hidden') {
      this.renderer.render(this.scene, this.camera);
    }
  };

  private updateSpeedStreaks(dt: number, activeFall: boolean): void {
    if (!this.speedStreaksGroup.visible) return;
    let maxOp = 0;
    for (const s of this.speedStreaks) {
      const mat = s.mesh.material as THREE.MeshBasicMaterial;
      if (activeFall) {
        s.phase = (s.phase + dt * s.speed * 3.8) % 1.0;
        s.mesh.position.set(
          s.baseX * this.baseModelScale,
          (-0.04 + s.phase * 0.42) * this.baseModelScale,
          s.baseZ * this.baseModelScale,
        );
        s.mesh.scale.setScalar(this.baseModelScale);
        mat.opacity = s.maxOpacity * Math.sin(s.phase * Math.PI);
      } else {
        mat.opacity = Math.max(0, mat.opacity - dt * 5.2);
      }
      if (mat.opacity > maxOp) maxOp = mat.opacity;
    }
    if (!activeFall && maxOp <= 0.005) {
      this.speedStreaksGroup.visible = false;
    }
  }

  private updatePourSequence(dt: number): void {
    this.pourElapsed += dt;
    this.streamTimeUniform.value += dt;
    const t = this.pourElapsed;

    // Synchronized pour timeline across exactly 3.00s:
    // - 0.00s -> 0.22s : falling water head races from monitor top down to glass bottom
    // - 0.22s -> 2.92s : water rises strictly in sync with stream flow & pinches off smoothly
    // - 2.64s -> 2.92s : top stream shuts off cleanly as final tail hits the full meniscus
    // - 2.92s -> 3.00s : final 80ms ripple settle cleanly hands off to IdleStay
    const streamHitTime = 0.22;
    const tailStartTime = 2.64;
    const tailEndTime = 2.92;

    const rawFill = Math.max(
      0.0,
      Math.min(1.0, (t - streamHitTime) / (tailEndTime - streamHitTime)),
    );
    // Smooth tapered-glass fill rate: slightly faster at narrow base, steady into wider top
    const easedFill = 1.0 - Math.pow(1.0 - rawFill, 1.18);
    this.fillProgress = easedFill;

    const surfaceHeightModel = WATER_BOT_M + (WATER_H_M - WATER_BOT_M) * easedFill;
    const surfaceWorldOffset = surfaceHeightModel * this.baseModelScale;
    const topWorldOffset = Math.max(0.35, this.topStartWorldY - this.landWorldPos.y + 0.08);
    const botWorldOffset = WATER_BOT_M * this.baseModelScale;

    // 1. Stream span from screen top -> exact glass water surface
    const streamHead =
      t < streamHitTime
        ? THREE.MathUtils.lerp(
            topWorldOffset,
            botWorldOffset,
            Math.pow(t / streamHitTime, 1.55),
          )
        : surfaceWorldOffset;
    const streamTail =
      t > tailStartTime
        ? THREE.MathUtils.lerp(
            topWorldOffset,
            surfaceWorldOffset,
            Math.pow(Math.min(1.0, (t - tailStartTime) / (tailEndTime - tailStartTime)), 1.55),
          )
        : topWorldOffset;

    const streamActive = t >= streamHitTime && t < tailEndTime;
    const flowEnergy =
      t < streamHitTime
        ? 0.0
        : t <= tailStartTime
          ? 1.0
          : Math.max(0.0, 1.0 - (t - tailStartTime) / (tailEndTime - tailStartTime));

    const span = Math.max(0.001, streamTail - streamHead);
    if (!this.pourStreamGroup || t >= tailEndTime || streamTail <= streamHead + 0.004) {
      this.pourStreamGroup.visible = false;
    } else {
      this.pourStreamGroup.visible = true;
      const midY = (streamHead + streamTail) * 0.5;
      // Gently taper stream diameter smoothly when tail pinches off
      const pinchScale = (0.45 + 0.55 * Math.sqrt(flowEnergy)) * this.baseModelScale;
      const radialScale = t < streamHitTime ? this.baseModelScale : pinchScale;
      this.pourOuterMesh.position.set(0, midY, 0);
      this.pourOuterMesh.scale.set(radialScale, span, radialScale);
      this.pourCoreMesh.position.set(0, midY, 0);
      this.pourCoreMesh.scale.set(radialScale, span, radialScale);
    }

    // 2. Rising water strictly synced to stream arrival at t = 0.22s
    const fillMorphVisible = t >= streamHitTime;
    this.setMeshesVisible(this.waterMeshes, fillMorphVisible);
    if (fillMorphVisible) {
      const waveScale = 0.22 + 0.78 * easedFill;
      const tailDamp = t > tailEndTime ? Math.max(0, 1.0 - (t - tailEndTime) / 0.08) : 1.0;

      this.iceSplashBoost = Math.max(0, this.iceSplashBoost - dt * 3.8);
      this.setMorphWeight('FillEmpty', Math.max(0.0, 1.0 - easedFill));
      this.setMorphWeight(
        'SloshX',
        Math.sin(t * 9.5) * 0.36 * waveScale * (0.25 + 0.75 * flowEnergy) * tailDamp,
      );
      this.setMorphWeight(
        'SloshY',
        Math.cos(t * 8.1) * 0.32 * waveScale * (0.25 + 0.75 * flowEnergy) * tailDamp,
      );
      this.setMorphWeight(
        'ImpactSurge',
        (Math.sin(t * 16.0) * 0.44 * flowEnergy + this.iceSplashBoost) * waveScale * tailDamp,
      );
      this.setMorphWeight(
        'MeniscusWave',
        0.35 + 0.65 * flowEnergy * (Math.sin(t * 11.0) * 0.5 + 0.5),
      );
      this.waterFadeUniform.value = Math.min(1.0, (t - streamHitTime) / 0.08);
    }

    // 3. Crown splash beads popping around stream impact while stream feeds surface
    this.pourCrownGroup.position.set(0, surfaceWorldOffset, 0);
    for (const cd of this.pourCrownDrops) {
      const mat = cd.mesh.material as THREE.MeshBasicMaterial;
      if (streamActive) {
        cd.phase = (cd.phase + dt * cd.speed) % 1.0;
        const arcH = 4.0 * cd.phase * (1.0 - cd.phase) * cd.peakHeight * (0.4 + 0.6 * flowEnergy);
        const r = (0.005 + cd.radialSpeed * cd.phase) * this.baseModelScale;
        cd.mesh.position.set(
          Math.cos(cd.angle) * r,
          arcH * this.baseModelScale,
          Math.sin(cd.angle) * r,
        );
        const sc = cd.scale * this.baseModelScale * (1.0 - 0.4 * cd.phase);
        cd.mesh.scale.set(sc, sc * 1.25, sc);
        mat.opacity = 0.90 * flowEnergy * (1.0 - Math.pow(cd.phase, 2.0)) * this.fadeUniform.value;
      } else {
        mat.opacity = Math.max(0, mat.opacity - dt * 8.0);
      }
    }

    // 4. Sequential 3 ice cubes plummeting down the top stream -> splash plunge -> buoyant ride
    const topDropModelZ = topWorldOffset / this.baseModelScale;
    for (let k = 0; k < this.iceDrops.length; k++) {
      const item = this.iceDrops[k];
      if (!item.bone) continue;
      if (t < item.dropStartSec) {
        this.setMeshesVisible(item.meshes, false);
        continue;
      }
      this.setMeshesVisible(item.meshes, true);
      const localT = t - item.dropStartSec;
      const fallDur = 0.24;
      const targetFloatZ = Math.max(WATER_BOT_M + 0.008, surfaceHeightModel - 0.009 + k * 0.001);

      let curZ: number;
      if (localT < fallDur) {
        // Accelerating drop down from top of screen along center stream
        const p = localT / fallDur;
        const e = Math.pow(p, 1.9);
        const startX = 0;
        const startY = 0;
        const curX = THREE.MathUtils.lerp(startX, item.restPos.x, e);
        const curY = THREE.MathUtils.lerp(startY, item.restPos.y, e);
        curZ = THREE.MathUtils.lerp(topDropModelZ, targetFloatZ - 0.012, e);
        item.bone.position.set(curX, curY, curZ);
        item.bone.rotation.set(localT * 6.5, localT * 4.8, localT * 3.5);
      } else {
        if (!item.plungeSplashDone) {
          item.plungeSplashDone = true;
          this.iceSplashBoost = Math.min(0.95, this.iceSplashBoost + 0.55);
        }
        // Damped buoyant overshoot bob rising cleanly with water surface up to restPos!
        const settleT = localT - fallDur;
        const bob = -0.014 * Math.exp(-settleT * 5.8) * Math.cos(settleT * 13.0);
        const alignFactor = Math.min(1.0, settleT / 0.7);
        curZ = targetFloatZ + bob;
        const finalZ = THREE.MathUtils.lerp(curZ, item.restPos.z, Math.pow(easedFill, 3.0) * alignFactor);
        item.bone.position.set(item.restPos.x, item.restPos.y, finalZ);
        const rotDecay = Math.exp(-settleT * 4.2);
        item.bone.rotation.set(
          Math.sin(settleT * 8.0) * 0.24 * rotDecay,
          Math.cos(settleT * 6.5) * 0.22 * rotDecay,
          0,
        );
      }
    }

    // 5. Effervescent bubbles & cold condensation gradually build in
    const showBubbles = t > 0.35;
    this.setMeshesVisible(this.bubbleMeshes, showBubbles);
    if (showBubbles) {
      this.bubbleFadeUniform.value = Math.min(1.0, (t - 0.35) / 1.1);
      if (this.bubblesBone) {
        this.bubblesBone.position.z = 0.025 + 0.030 * easedFill;
        this.bubblesBone.rotation.z = t * 0.9;
      }
    }

    const showDew = t > 1.35;
    this.setMeshesVisible(this.condensationMeshes, showDew);
    if (showDew) {
      this.condenseFadeUniform.value = Math.min(1.0, (t - 1.35) / 1.55);
    }

    // Subtle glass tremor while water hammers into bottom early in pour
    if (this.glassScaleBone && this.glassTiltBone) {
      const rimImpactShake = Math.exp(-t * 1.4) * Math.sin(t * 28.0) * 0.012;
      this.glassTiltBone.rotation.set(rimImpactShake * 0.5, rimImpactShake, 0);
    }

    if (this.pourElapsed >= POUR_DURATION_SEC) {
      this.finishPourEnterIdleStay();
    }
  }

  private animate = (): void => {
    this.rafId = requestAnimationFrame(this.animate);
    const dt = Math.min(0.05, this.clock.getDelta());

    if (this.currentPhase === 'falling') {
      this.fallElapsed += dt;
      const p = Math.min(1.0, this.fallElapsed / FALL_DURATION_SEC);
      const gravityEase = Math.pow(p, 2.05);

      this.glassAnchor.position.x = this.landWorldPos.x;
      this.glassAnchor.position.y = THREE.MathUtils.lerp(
        this.topStartWorldY,
        this.landWorldPos.y,
        gravityEase,
      );

      if (this.glassModel) {
        const stretch = 1.0 + 0.14 * p;
        const xz = this.baseModelScale / Math.sqrt(stretch);
        this.glassModel.scale.set(xz, this.baseModelScale * stretch, xz);
      }

      this.updateSpeedStreaks(dt, true);

      if (p >= 1.0) {
        this.triggerEmptyFloorImpact();
      }
    } else if (this.currentPhase === 'pouring') {
      this.updateSpeedStreaks(dt, false);
      this.updatePourSequence(dt);
    } else {
      this.updateSpeedStreaks(dt, false);

      if (this.mixer && this.currentPhase !== 'hidden') {
        this.mixer.update(dt);
      }
      if (this.currentPhase === 'staying' || this.currentPhase === 'exiting') {
        this.waterFadeUniform.value = 1.0;
        this.setMeshesVisible(this.waterMeshes, true);
        this.setMorphWeight('FillEmpty', 0.0);
      }
    }

    // Impact floor shockwave ring
    if (this.impactRing.visible) {
      this.impactElapsed += dt;
      const rp = Math.min(1.0, this.impactElapsed / 0.42);
      const ringScale = (0.45 + 1.75 * Math.pow(rp, 0.55)) * this.baseModelScale;
      this.impactRing.scale.setScalar(ringScale);
      const ringMat = this.impactRing.material as THREE.MeshBasicMaterial;
      ringMat.opacity = 0.72 * (1.0 - rp) * this.fadeUniform.value;
      if (rp >= 1.0) {
        this.impactRing.visible = false;
      }
    }

    // Periodic anime star-sparkle glint once water is filled
    if (this.currentPhase === 'staying') {
      this.glintElapsed += dt;
      const cycle = this.glintElapsed % 5.5;
      const glintMat = this.glintSprite.material as THREE.SpriteMaterial;
      if (cycle < 0.55) {
        const gp = cycle / 0.55;
        glintMat.opacity = Math.sin(gp * Math.PI) * 0.92 * this.fadeUniform.value;
        this.glintSprite.material.rotation = gp * 0.8;
      } else {
        glintMat.opacity = 0;
      }
    } else {
      (this.glintSprite.material as THREE.SpriteMaterial).opacity = 0;
    }

    const fadeSpeed = this.targetFade > this.fadeUniform.value ? 12.0 : 2.5;
    this.fadeUniform.value += (this.targetFade - this.fadeUniform.value) * Math.min(1, dt * fadeSpeed);

    // Realistic Optical Glass Shadow + Refractive Water Caustic on taskbar floor
    if (this.floorShadowGroup.visible) {
      const heightAboveFloor = Math.max(0, this.glassAnchor.position.y - this.landWorldPos.y);
      const heightAtten = Math.exp(-heightAboveFloor * 2.8);
      const scaleSpread = 1.0 + heightAboveFloor * 1.15;

      const baseMat = this.glassBaseAmbient.material as THREE.MeshBasicMaterial;
      const massShadowBoost = 0.62 + 0.24 * this.fillProgress;
      baseMat.opacity = massShadowBoost * heightAtten * this.fadeUniform.value;
      this.glassBaseAmbient.scale.setScalar(this.baseModelScale * 0.68 * scaleSpread);

      // Optical water caustic brightens dynamically as water fills 0 -> 100%
      const causticMat = this.glassCausticGlow.material as THREE.MeshBasicMaterial;
      const causticShimmer = this.currentPhase === 'pouring'
        ? 0.92 + 0.08 * Math.sin(this.pourElapsed * 14.0)
        : 0.96 + 0.04 * Math.sin(this.glintElapsed * 2.4);
      const causticStrength = (0.14 + 0.72 * this.fillProgress) * causticShimmer;
      causticMat.opacity = causticStrength * heightAtten * this.fadeUniform.value;

      const catcherMat = this.shadowCatcher.material as THREE.ShadowMaterial;
      catcherMat.opacity = (0.16 + 0.11 * this.fillProgress) * heightAtten * this.fadeUniform.value;
    }

    if (this.currentPhase === 'exiting' && this.fadeUniform.value <= 0.015) {
      this.hideImmediately();
      return;
    }

    this.renderer.render(this.scene, this.camera);
  };

  private disposeMaterial(mat: THREE.Material): void {
    const record = mat as unknown as Record<string, unknown>;
    for (const val of Object.values(record)) {
      if (val instanceof THREE.Texture) {
        val.dispose();
      }
    }
    mat.dispose();
  }

  private disposeObjectTree(root: THREE.Object3D): void {
    root.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.Sprite) {
        if ('geometry' in obj && obj.geometry) {
          obj.geometry.dispose();
        }
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          if (m) this.disposeMaterial(m);
        }
      }
    });
  }

  public dispose(): void {
    this.disposed = true;
    this.stopAnimating();
    window.removeEventListener('resize', this.handleResize);
    this.renderer.domElement.removeEventListener('webglcontextlost', this.handleContextLost);
    this.renderer.domElement.removeEventListener('webglcontextrestored', this.handleContextRestored);

    if (this.mixer) {
      this.mixer.removeEventListener('finished', this.handleMixerFinished);
      this.mixer.stopAllAction();
      if (this.glassModel) {
        this.mixer.uncacheRoot(this.glassModel);
      }
      this.mixer = null;
    }

    this.disposeObjectTree(this.scene);
    this.scene.environment = null;
    if (this.envRenderTarget) {
      this.envRenderTarget.dispose();
      this.envRenderTarget = null;
    }
    this.renderer.dispose();
  }
}
