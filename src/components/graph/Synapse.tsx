// @ts-nocheck — R3F JSX intrinsics not typed with React 19
'use client';

import { useRef, useMemo } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type { GraphEdge } from '@/types';
import type { NodePosition } from './useForceGraph';

interface SynapseProps {
  edge: GraphEdge;
  getPositions?: () => Map<string, NodePosition>;
  sourcePos?: [number, number, number];
  targetPos?: [number, number, number];
  sourceCategory: string;
  highlighted: boolean;
  lineThickness: number;
  lineColor: string;
  variant?: 'default' | 'holographic';
}

const _start = new THREE.Vector3();
const _end = new THREE.Vector3();
const _mid = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
const _quat = new THREE.Quaternion();
const _holoScratch = new THREE.Color();
const HOLO_CYAN = new THREE.Color('#06b6d4');
const HOLO_PURPLE = new THREE.Color('#a855f7');
const HOLO_MAGENTA = new THREE.Color('#d946ef');
const SHARED_CYLINDER_GEOMETRY = new THREE.CylinderGeometry(1, 1, 1, 6, 1);

export function Synapse({ edge, getPositions, sourcePos, targetPos, highlighted, lineThickness, lineColor: lineColorProp, variant = 'default' }: SynapseProps) {
  const meshRef = useRef<THREE.Mesh>(null);
  const defaultColor = useMemo(() => new THREE.Color(lineColorProp), [lineColorProp]);

  const baseRadius = edge.type === 'wiki-link' ? 0.25 : edge.type === 'folder-sibling' ? 0.18 : 0.12;
  const radius = baseRadius * lineThickness * (variant === 'holographic' ? 1.5 : 1);

  useFrame(() => {
    const mesh = meshRef.current;
    if (!mesh) return;

    // Positions from simulation ref each frame — no React setState in useFrame.
    if (getPositions) {
      const s = getPositions().get(edge.source);
      const t = getPositions().get(edge.target);
      if (!s || !t) {
        mesh.visible = false;
        return;
      }
      _start.set(s.x, s.y, s.z);
      _end.set(t.x, t.y, t.z);
    } else if (sourcePos && targetPos) {
      _start.set(sourcePos[0], sourcePos[1], sourcePos[2]);
      _end.set(targetPos[0], targetPos[1], targetPos[2]);
    } else {
      mesh.visible = false;
      return;
    }

    const dist = _start.distanceTo(_end);
    if (dist < 1e-4) {
      mesh.visible = false;
      return;
    }
    mesh.visible = true;

    _mid.copy(_start).add(_end).multiplyScalar(0.5);
    mesh.position.copy(_mid);
    mesh.scale.set(radius, dist, radius);

    _dir.copy(_end).sub(_start).divideScalar(dist);
    _quat.setFromUnitVectors(_up, _dir);
    mesh.quaternion.copy(_quat);

    const mat = mesh.material as THREE.MeshBasicMaterial;
    if (variant === 'holographic') {
      const percent = Math.max(0, Math.min(1, dist / 400));
      if (percent < 0.5) {
        _holoScratch.copy(HOLO_CYAN).lerp(HOLO_PURPLE, percent * 2);
      } else {
        _holoScratch.copy(HOLO_PURPLE).lerp(HOLO_MAGENTA, (percent - 0.5) * 2);
      }
      mat.color.copy(_holoScratch);
    } else {
      mat.color.copy(defaultColor);
    }

    const targetOpacity = highlighted ? 0.8 : (variant === 'holographic' ? 0.4 : 0.5);
    mat.opacity += (targetOpacity - mat.opacity) * 0.1;
  });

  return (
    <mesh ref={meshRef} geometry={SHARED_CYLINDER_GEOMETRY}>
      <meshBasicMaterial
        color={defaultColor}
        transparent
        opacity={variant === 'holographic' ? 0.4 : 0.5}
        depthWrite={false}
        blending={variant === 'holographic' ? THREE.AdditiveBlending : THREE.NormalBlending}
      />
    </mesh>
  );
}
