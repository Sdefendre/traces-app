import { useMemo } from 'react';
import * as THREE from 'three';
import type { GraphNode } from '@/types';

function unitFromId(id: string): number {
  let hash = 2166136261;
  for (let index = 0; index < id.length; index += 1) {
    hash ^= id.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) / 4294967295;
}

export function useClusterLayout(nodes: GraphNode[]) {
  const layout = useMemo(() => {
    const positions = new Map<string, THREE.Vector3>();
    const categoryCenters = new Map<string, THREE.Vector3>();
    const categoryRadii = new Map<string, number>();

    // Group nodes by category
    const categories = new Map<string, GraphNode[]>();
    for (const node of nodes) {
      if (!categories.has(node.category)) {
        categories.set(node.category, []);
      }
      categories.get(node.category)!.push(node);
    }

    const categoryKeys = Array.from(categories.keys());
    const numCategories = categoryKeys.length;
    const ringRadius =
      numCategories <= 1
        ? 0
        : Math.min(160, Math.max(85, numCategories * 36));

    // Position categories in a ring (single-category vaults center at origin)
    categoryKeys.forEach((key, i) => {
      const angle = numCategories <= 1 ? 0 : (i / numCategories) * Math.PI * 2;
      const x = Math.cos(angle) * ringRadius;
      const z = Math.sin(angle) * ringRadius;
      const center = new THREE.Vector3(x, 0, z);
      categoryCenters.set(key, center);
    });

    let maxSphereRadius = 0;

    // Position nodes within their category's sphere
    categories.forEach((catNodes, key) => {
      const center = categoryCenters.get(key)!;
      const numNodes = catNodes.length;
      // Scale sphere radius based on number of nodes (volume ~ N)
      const baseRadius = 12;
      const sphereRadius = numNodes <= 1 ? 0 : baseRadius * Math.pow(numNodes, 1 / 3);
      categoryRadii.set(key, sphereRadius);
      maxSphereRadius = Math.max(maxSphereRadius, sphereRadius);

      catNodes.forEach((node, i) => {
        if (numNodes === 1) {
          positions.set(node.id, center.clone());
          return;
        }

        // Fibonacci sphere distribution for even spacing on surface
        const phi = Math.acos(1 - (2 * (i + 0.5)) / numNodes);
        const theta = Math.PI * (1 + Math.sqrt(5)) * i;

        // Stable radius from the note id, so a save does not reshuffle the ball.
        const r = sphereRadius * (0.5 + 0.5 * Math.pow(unitFromId(node.id), 1 / 3));

        const x = r * Math.sin(phi) * Math.cos(theta);
        const y = r * Math.sin(phi) * Math.sin(theta);
        const z = r * Math.cos(phi);

        const pos = new THREE.Vector3(
          center.x + x,
          center.y + y,
          center.z + z
        );
        positions.set(node.id, pos);
      });
    });

    return { positions, categoryCenters, categoryRadii, ringRadius, maxSphereRadius };
  }, [nodes]);

  return layout;
}
