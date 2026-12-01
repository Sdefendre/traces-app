// @ts-nocheck — R3F JSX intrinsics not typed with React 19
'use client';

import { useEffect, useRef, useState, useMemo } from 'react';
import { useFrame } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import * as THREE from 'three';
import type { GraphNode } from '@/types';
import { getCategoryColor } from '@/types';
import { useGraphStore } from '@/stores/graph-store';

const SHARED_TERRAIN_SPHERE = new THREE.SphereGeometry(1, 24, 24);

interface TerrainNodeProps {
  node: GraphNode;
  position: [number, number, number];
  onSelect: (node: GraphNode) => void;
  nodeSize: number;
  showLabels: boolean;
}

export function TerrainNode({ node, position, onSelect, nodeSize, showLabels }: TerrainNodeProps) {
  const meshRef = useRef<THREE.Mesh>(null);
  const scaleRef = useRef(1);
  const [hovered, setHovered] = useState(false);
  const isHoveredNode = useGraphStore((s) => s.hoveredNode === node.id);
  const isSelected = useGraphStore((s) => s.selectedNode === node.id);
  const setHoveredNode = useGraphStore((s) => s.setHoveredNode);

  const categoryColor = getCategoryColor(node.category);
  const catColor = useMemo(() => new THREE.Color(categoryColor), [categoryColor]);

  const isHighlighted = isHoveredNode || isSelected;
  const radius = nodeSize * 0.85;
  // Lift node cleanly above the dark terrain surface so it is never half-buried
  const liftedPosition: [number, number, number] = [
    position[0],
    position[1] + radius + 0.6,
    position[2],
  ];

  useEffect(() => () => {
    document.body.style.cursor = '';
    if (useGraphStore.getState().hoveredNode === node.id) {
      useGraphStore.getState().setHoveredNode(null);
    }
  }, [node.id]);

  const targetScale = hovered ? 1.4 : isHighlighted ? 1.2 : 1;

  useFrame(({ clock }) => {
    if (!meshRef.current) return;

    const t = clock.getElapsedTime();

    // Smooth scale transition + subtle breathing animation
    scaleRef.current += (targetScale - scaleRef.current) * 0.1;
    const breathe = 1 + Math.sin(t * 1.5 + position[0]) * 0.015;
    meshRef.current.scale.setScalar(radius * scaleRef.current * breathe);

    // Emissive intensity — bright enough to pop cleanly against dark terrain
    const mat = meshRef.current.material as THREE.MeshStandardMaterial;
    const targetEmissive = hovered ? 1.3 : isHighlighted ? 0.95 : 0.65;
    mat.emissiveIntensity += (targetEmissive - mat.emissiveIntensity) * 0.1;

    meshRef.current.position.set(liftedPosition[0], liftedPosition[1], liftedPosition[2]);
  });

  const shouldShowLabel = showLabels || hovered || isSelected;

  return (
    <>
      {/* Core dot — shared unit sphere scaled by radius */}
      <mesh
        ref={meshRef}
        geometry={SHARED_TERRAIN_SPHERE}
        position={liftedPosition}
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
          emissiveIntensity={0.65}
          roughness={0.35}
          metalness={0.15}
        />
      </mesh>

      {/* Label — honors showLabels setting, always shown when hovered or selected */}
      {shouldShowLabel && (
        <Html position={liftedPosition} center style={{ pointerEvents: 'none' }}>
          <div
            style={{
              color: '#e5e5e5',
              fontFamily: "'Inter', -apple-system, BlinkMacSystemFont, sans-serif",
              fontSize: hovered || isSelected ? '11px' : '10px',
              fontWeight: hovered || isSelected ? 600 : 400,
              letterSpacing: '0.02em',
              maxWidth: '160px',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
              transform: `translateY(-${radius * 8 + 14}px)`,
              textAlign: 'center',
              opacity: hovered || isSelected ? 1 : 0.75,
              textShadow: '0 1px 4px rgba(0,0,0,0.75)',
            }}
          >
            {node.label}
          </div>
        </Html>
      )}
    </>
  );
}
