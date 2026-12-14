import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { IS_TOUCH } from './input.js';

// Qualidade gráfica: 'low' | 'medium' | 'high' (auto pelo aparelho, pode trocar no menu)
const KEY = 'arena_quality';
export function detectQuality() {
  try { const q = localStorage.getItem(KEY); if (q && q !== 'auto') return q; } catch {}
  const mem = navigator.deviceMemory || 4;
  const cores = navigator.hardwareConcurrency || 4;
  if (!IS_TOUCH) return 'high';
  if (mem <= 3 || cores <= 4) return 'low';
  return 'medium';
}
export function savedQuality() { try { return localStorage.getItem(KEY) || 'auto'; } catch { return 'auto'; } }
export function saveQuality(q) { try { localStorage.setItem(KEY, q); } catch {} }

const PRESETS = {
  low: { dpr: 1.0, shadows: true, shadowSize: 1024, soft: false, bloom: false, aniso: 2 },
  medium: { dpr: 1.35, shadows: true, shadowSize: 1024, soft: true, bloom: false, aniso: 4 },
  high: { dpr: 2.0, shadows: true, shadowSize: 2048, soft: true, bloom: true, aniso: 8 },
};

export class Graphics {
  constructor(canvas) {
    this.quality = detectQuality();
    const P = (this.p = PRESETS[this.quality]);
    this.renderer = new THREE.WebGLRenderer({
      canvas, antialias: this.quality !== 'low', powerPreference: 'high-performance', stencil: false,
    });
    const r = this.renderer;
    r.setPixelRatio(Math.min(devicePixelRatio, P.dpr));
    r.shadowMap.enabled = P.shadows;
    r.shadowMap.type = P.soft ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;
    r.toneMapping = THREE.ACESFilmicToneMapping;   // mais saturado/contrastado (estilo cartoon)
    r.toneMappingExposure = 1.15;
    r.outputColorSpace = THREE.SRGBColorSpace;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(76, 1, 0.05, 600);
    this.buildSky();
    this.buildLights();
    this.loadHDR();

    if (P.bloom) {
      this.composer = new EffectComposer(r);
      this.renderPass = new RenderPass(this.scene, this.camera);
      this.composer.addPass(this.renderPass);
      this.loadAO();
      this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.22, 0.25, 0.98);
      this.composer.addPass(this.bloom);
      this.composer.addPass(new OutputPass());
    }
    document.body.dataset.quality = this.quality;
  }

  get maxAniso() { return Math.min(this.p.aniso, this.renderer.capabilities.getMaxAnisotropy()); }

  buildSky() {
    // céu físico (fim de tarde dourado) + mesmo céu como luz ambiente (reflexos PBR)
    const sky = new Sky();
    sky.scale.setScalar(450);
    const u = sky.material.uniforms;
    u.turbidity.value = 6.5;
    u.rayleigh.value = 1.6;
    u.mieCoefficient.value = 0.006;
    u.mieDirectionalG.value = 0.82;
    const elevation = 24, azimuth = 215;
    this.sunDir = new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(90 - elevation), THREE.MathUtils.degToRad(azimuth));
    u.sunPosition.value.copy(this.sunDir);
    this.scene.add(sky);
    this.sky = sky;

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const envScene = new THREE.Scene();
    const sky2 = new Sky();
    sky2.scale.setScalar(450);
    for (const k in u) sky2.material.uniforms[k].value = u[k].value;
    envScene.add(sky2);
    // chão neutro no env para o reflexo de baixo não ficar preto
    const ground = new THREE.Mesh(new THREE.CircleGeometry(400, 16), new THREE.MeshBasicMaterial({ color: 0x6d6457 }));
    ground.rotation.x = -Math.PI / 2; ground.position.y = -1;
    envScene.add(ground);
    this.scene.environment = pmrem.fromScene(envScene, 0, 0.1, 1000).texture;
    this.scene.environmentIntensity = 0.75;
    pmrem.dispose();

    // névoa leve na cor do horizonte
    this.scene.fog = new THREE.Fog(0xd8c7b0, 60, 220);
  }

  buildLights() {
    const sun = new THREE.DirectionalLight(0xffe2b8, 2.6);
    sun.position.copy(this.sunDir).multiplyScalar(60);
    sun.castShadow = this.p.shadows;
    sun.shadow.mapSize.set(this.p.shadowSize, this.p.shadowSize);
    Object.assign(sun.shadow.camera, { left: -30, right: 30, top: 30, bottom: -30, near: 10, far: 140 });
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.04;
    sun.shadow.radius = 3;
    this.scene.add(sun, sun.target);
    this.sun = sun;
    // céu azulado por cima, chão quente por baixo
    this.hemi = new THREE.HemisphereLight(0xbcd2ee, 0x7a6a55, 0.55);
    this.scene.add(this.hemi);
  }

  // céu fotográfico (Poly Haven "Quarry 01", CC0): fundo + luz ambiente + reflexos
  loadHDR() {
    const ROT = THREE.MathUtils.degToRad(36);      // gira o céu para o sol ficar a leste (+X)
    new RGBELoader().load('./assets/textures/sky.hdr', (hdr) => {
      hdr.mapping = THREE.EquirectangularReflectionMapping;
      const pmrem = new THREE.PMREMGenerator(this.renderer);
      const env = pmrem.fromEquirectangular(hdr).texture;
      pmrem.dispose();
      this.scene.background = hdr;
      this.scene.backgroundRotation.set(0, ROT, 0);
      this.scene.environmentRotation.set(0, ROT, 0);
      this.scene.backgroundIntensity = 0.9;
      this.scene.environment = env;
      this.scene.environmentIntensity = 1.1;
      this.sky.visible = false;
      // sol na mesma direção do sol da foto (um pouco mais alto, para sombras jogáveis)
      const d = new THREE.Vector3(0.796, 0, 0.579).applyEuler(new THREE.Euler(0, ROT, 0)).normalize();
      this.sunDir.set(d.x * Math.cos(0.56), Math.sin(0.56), d.z * Math.cos(0.56)).normalize();
      this.sun.position.copy(this.sunDir).multiplyScalar(60);
      this.sun.color.setHex(0xffe4c0);
      this.sun.intensity = 3.0;
      this.hemi.intensity = 0.35;
      this.scene.fog.color.setHex(0xcdbf9f);
      this.onSky?.();
    }, undefined, () => {});
  }

  // oclusão de ambiente (sombra nos cantos e encostos) — só no gráfico Alto
  async loadAO() {
    try {
      const { N8AOPass } = await import('../vendor/N8AO.js');
      const w = innerWidth, h = innerHeight;
      const ao = new N8AOPass(this.scene, this.camera, w, h);
      ao.configuration.aoRadius = 1.6;
      ao.configuration.distanceFalloff = 0.8;
      ao.configuration.intensity = 2.2;
      ao.configuration.halfRes = true;
      ao.configuration.gammaCorrection = false;
      ao.setQualityMode('Performance');
      this.composer.passes[0] = ao;   // substitui o RenderPass (o N8AO já desenha a cena)
      this.ao = ao;
      this.resize();
    } catch (e) { console.warn('AO indisponível', e); }
  }

  resize() {
    const w = innerWidth, h = innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    if (this.composer) {
      this.composer.setSize(w, h);
      this.composer.setPixelRatio(this.renderer.getPixelRatio());
      this.bloom.resolution.set(w / 2, h / 2);
      this.ao?.setSize(w, h);
    }
  }

  render() {
    if (this.composer) this.composer.render();
    else this.renderer.render(this.scene, this.camera);
  }
}
