import * as THREE from 'three';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { WATER_LEVEL_M } from '../config';
import type { GameMap } from '../map/gameMap';
import { normaliseMaterials } from './glbModels';
import {
  applyTextureBudget,
  collectMaterialTextures,
  disposeUnusedTextures,
  type TextureBudget,
} from './textureBudget';

export type BridgeState = 'intact' | 'damaged' | 'destroyed';

const BRIDGE_STATES: readonly BridgeState[] = ['intact', 'damaged', 'destroyed'];
const BRIDGE_MODEL_LENGTH_M = 50;
const BRIDGE_DECK_Y = WATER_LEVEL_M + 2.6;
const BASE = `${import.meta.env.BASE_URL}models/rts/`;

interface Sidecar {
  albedo?: number;
}

async function readSidecar(file: string): Promise<Sidecar> {
  try {
    const res = await fetch(BASE + file);
    if (!res.ok) return {};
    return (await res.json()) as Sidecar;
  } catch {
    return {};
  }
}

/**
 * Loads the bridge glTF model and its sidecar, normalises materials, and applies any texture budget.
 * Returns null if loading fails.
 */
export async function loadBridgeTemplate(
  budget?: TextureBudget,
  hasEnv?: boolean,
): Promise<THREE.Group | null> {
  try {
    const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
    const [gltf, side] = await Promise.all([
      loader.loadAsync(`${BASE}bridge.glb`),
      readSidecar('bridge.json'),
    ]);
    gltf.scene.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) {
        o.castShadow = true;
        o.receiveShadow = true;
      }
    });
    const before = budget?.dropDetailMaps ? collectMaterialTextures(gltf.scene, 'bridge.glb') : null;
    normaliseMaterials(gltf.scene, {
      albedo: side.albedo,
      hasEnv,
      dropDetailMaps: budget?.dropDetailMaps,
    });
    if (before) disposeUnusedTextures(before, gltf.scene);
    if (budget) {
      await applyTextureBudget(gltf.scene, budget, { label: 'bridge.glb' });
    }
    return gltf.scene;
  } catch (err) {
    console.warn('Bridge glTF model unavailable:', err);
    return null;
  }
}

type BridgeStateNodes = Record<BridgeState, THREE.Object3D | null>;

/** Renders all map bridges from a shared glTF template and toggles intact/damaged/destroyed nodes. */
export class BridgeView {
  readonly group = new THREE.Group();
  private readonly nodes: BridgeStateNodes[] = [];

  constructor(map: GameMap, template: THREE.Group) {
    for (let i = 0; i < map.bridges.length; i++) {
      const b = map.bridges[i]!;
      const len = Math.hypot(b.bx - b.ax, b.bz - b.az);
      const holder = new THREE.Group();
      holder.position.set((b.ax + b.bx) / 2, BRIDGE_DECK_Y, (b.az + b.bz) / 2);
      holder.rotation.y = Math.atan2(b.bx - b.ax, b.bz - b.az);
      holder.scale.set(1, 1, len / BRIDGE_MODEL_LENGTH_M);

      const model = template.clone(true);
      holder.add(model);
      this.group.add(holder);

      this.nodes.push({
        intact: model.getObjectByName('intact') ?? null,
        damaged: model.getObjectByName('damaged') ?? null,
        destroyed: model.getObjectByName('destroyed') ?? null,
      });
      this.setState(i, 'intact');
    }
  }

  /** Shows only the requested state node (`intact`, `damaged`, or `destroyed`) for bridge `index`. */
  setState(index: number, state: BridgeState): void {
    const entry = this.nodes[index];
    if (!entry) return;
    for (const s of BRIDGE_STATES) {
      const node = entry[s];
      if (node) node.visible = s === state;
    }
  }

  /** Toggles `castShadow` on all bridge meshes. */
  setShadows(on: boolean): void {
    this.group.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) o.castShadow = on;
    });
  }
}
