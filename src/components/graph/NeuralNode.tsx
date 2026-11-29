// @ts-nocheck — R3F JSX intrinsics not typed with React 19
'use client';

import { useRef, useState, useMemo, useEffect } from 'react';
import { useFrame } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import * as THREE from 'three';
import type { GraphNode } from '@/types';
import type { NodePosition } from './useForceGraph';
import { getCategoryColor } from '@/types';
import { useGraphStore } from '@/stores/graph-store';

const SHARED_SPHERE_GEOMETRY = new THREE.SphereGeometry(1, 32, 32);
const SHARED_RING_GEOMETRY = new THREE.RingGeometry(1.3, 1.5, 32);
const WHITE = new THREE.Color('#ffffff');

interface NeuralNodeProps {
  node: GraphNode;
  getPositions: () => Map<string, NodePosition>;
  isConnected: boolean;
  onSelect: (node: GraphNode) => void;
  nodeSize: number;
  showLabels: boolean;
}

export function NeuralNode({ node, getPositions, isConnected, onSelect, nodeSize, showLabels }: NeuralNodeProps) {
  const groupRef = useRef<THREE.Group>(null);
  const meshRef = useRef<THREE.Mesh>(null);
  const ringRef = useRef<THREE.Mesh>(null);
  const scaleRef = useRef(1);
  const [hovered, setHovered] = useState(false);
  const isHoveredNode = useGraphStore((s) => s.hoveredNode === node.id);
  const setHoveredNode = useGraphStore((s) => s.setHoveredNode);

  const categoryColor = getCategoryColor(node.category);
  const catColor = useMemo(() => new THREE.Color(categoryColor), [categoryColor]);
  // Slightly lighter version for the ring
  const ringColor = useMemo(() => new THREE.Color(categoryColor).lerp(WHITE, 0.3), [categoryColor]);

  const isHighlighted = isHoveredNode || isConnected;

  const targetScale = hovered ? 1.3 : isHighlighted ? 1.1 : 1;
  const radius = nodeSize;

  useEffect(() => () => {
    document.body.style.cursor = '';
    if (useGraphStore.getState().hoveredNode === node.id) {
      useGraphStore.getState().setHoveredNode(null);
    }
  }, [node.id]);

  // Mesh position/scale driven in useFrame via refs — avoids per-frame React updates.
  useFrame(({ clock }) => {
    if (!meshRef.current) return;

    const pos = getPositions().get(node.id);
    if (!pos) return;

    const t = clock.getElapsedTime();

    // Smooth scale transition + gentle breathing pulse
    scaleRef.current += (targetScale - scaleRef.current) * 0.1;
    const breathe = 1 + Math.sin(t * 1.5 + pos.x) * 0.03;
    const finalScale = radius * scaleRef.current * breathe;
    meshRef.current.scale.setScalar(finalScale);

    // Emissive intensity
    const mat = meshRef.current.material as THREE.MeshStandardMaterial;
    const targetEmissive = hovered ? 1.0 : isHighlighted ? 0.6 : 0.3;
    mat.emissiveIntensity += (targetEmissive - mat.emissiveIntensity) * 0.1;

    // Position update from simulation ref (no parent re-render)
    if (groupRef.current) {
      groupRef.current.position.set(pos.x, pos.y, pos.z);
    }

    // Ring
    if (ringRef.current) {
      ringRef.current.scale.setScalar(finalScale);
      const ringMat = ringRef.current.material as THREE.MeshBasicMaterial;
      const targetRingOpacity = hovered ? 0.5 : isHighlighted ? 0.3 : 0.15;
      ringMat.opacity += (targetRingOpacity - ringMat.opacity) * 0.1;
    }
  });

  return (
    <group ref={groupRef}>
      {/* Core node — shared unit sphere scaled by radius */}
      <mesh
        ref={meshRef}
        geometry={SHARED_SPHERE_GEOMETRY}
        scale={radius}
        onPointerOver={(e) => {
          e.stopPropagation();
          setHovered(true);
          setHoveredNode(node.id);
          document.body.style.cursor = 'pointer';
        }}
        onPointerOut={() => {
          setHovered(false);
          setHoveredNode(null);
          document.body.style.cursor = '';
        }}
        onClick={(e) => {
          e.stopPropagation();
          if (e.button === 0 && e.delta <= 4) onSelect(node);
        }}
      >
        <meshStandardMaterial
          color={catColor}
          emissive={catColor}
          emissiveIntensity={0.3}
          roughness={0.5}
          metalness={0.2}
        />
      </mesh>

      {/* Subtle ring outline — shared unit ring scaled by radius */}
      <mesh ref={ringRef} geometry={SHARED_RING_GEOMETRY} scale={radius}>
        <meshBasicMaterial
          color={ringColor}
          transparent
          opacity={0.15}
          side={THREE.DoubleSide}
          depthWrite={false}
        />
      </mesh>

      {/* Label */}
      {showLabels && (
        <Html center style={{ pointerEvents: 'none' }}>
          <div
            style={{
              color: '#e5e5e5',
              fontFamily: "'Inter', -apple-system, BlinkMacSystemFont, sans-serif",
              fontSize: '10px',
              fontWeight: hovered ? 600 : 400,
              letterSpacing: '0.02em',
              maxWidth: '160px',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
              transform: `translateY(-${radius * 8 + 14}px)`,
              textAlign: 'center',
              opacity: hovered ? 1 : 0.7,
              textShadow: '0 1px 3px rgba(0,0,0,0.5)',
            }}
          >
            {node.label}
          </div>
        </Html>
      )}
    </group>
  );
}
