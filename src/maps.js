import * as THREE from 'three';
import { buildMap as buildRefinery } from './map.js';

// Registro de mapas. Cada builder recebe (grupo, tex, aniso, quality) e devolve
// { colliders, meshes, spawns: {orange:[[x,z,y]...], blue:[...]}, targetSpots, bounds }.
export const MAPS = {
  refinery: { label: 'Pátio da Refinaria', load: async () => buildRefinery },
  forest: { label: 'Floresta', load: async () => (await import('./maps/forest.js')).buildForest },
};

export const DEFAULT_MAP = 'refinery';

export async function loadMap(name, scene, tex, gfx) {
  const entry = MAPS[name] || MAPS[DEFAULT_MAP];
  let build;
  try { build = await entry.load(); } catch (e) { console.warn('Mapa não carregou', e); build = await MAPS[DEFAULT_MAP].load(); name = DEFAULT_MAP; }
  const group = new THREE.Group();
  group.name = 'map-' + name;
  const map = build(group, tex, gfx.maxAniso, gfx.quality);
  scene.add(group);
  map.name = name;
  map.group = group;
  map.dispose = () => {
    scene.remove(group);
    group.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      for (const m of [].concat(o.material || [])) {
        for (const k of ['map', 'normalMap', 'roughnessMap', 'aoMap', 'metalnessMap']) if (m[k] && m[k].isCanvasTexture) m[k].dispose();
        m.dispose();
      }
    });
  };
  // ambiente do mapa (céu/névoa/luz) — opcional
  map.env?.(gfx);
  return map;
}
