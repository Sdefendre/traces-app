'use client';

import { useRef, useState, useEffect, useMemo } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { RoundedBox } from '@react-three/drei';
import * as THREE from 'three';
import type { GraphNode } from '@/types';
import { getCategoryColor } from '@/types';
import { useGraphStore } from '@/stores/graph-store';
import { createCardTitleTexture } from './canvas-text';

interface ClusterCardProps {
  node: GraphNode;
  position: [number, number, number];
  isConnected: boolean;
  onSelect: (node: GraphNode) => void;
  nodeSize: number;
}

const PLACEHOLDER_INDICES = [0, 1, 2, 3, 4] as const;

export function ClusterCard({ node, position, isConnected, onSelect, nodeSize }: ClusterCardProps) {
  const groupRef = useRef<THREE.Group>(null);
  const [hovered, setHovered] = useState(false);
  const setHoveredNode = useGraphStore((s) => s.setHoveredNode);
  const { camera } = useThree();

  const titleTexture = useMemo(() => createCardTitleTexture(node.label), [node.label]);

  useEffect(() => {
    return () => {
      titleTexture.dispose();
    };
  }, [titleTexture]);

  useEffect(() => () => {
    document.body.style.cursor = '';
    if (useGraphStore.getState().hoveredNode === node.id) {
      useGraphStore.getState().setHoveredNode(null);
    }
  }, [node.id]);

  useFrame(() => {
    if (groupRef.current) {
      // Billboard: face camera each frame without React state
      groupRef.current.quaternion.copy(camera.quaternion);
    }
  });

  const baseColor = getCategoryColor(node.category);
  const scale = hovered ? 1.15 : 1;
  const cardWidth = 10 * nodeSize;
  const cardHeight = 14 * nodeSize;
  const titleWidth = cardWidth - 1.2 * nodeSize;
  const titleHeight = titleWidth / 4;
  const barWidth = cardWidth - 3 * nodeSize;
  const barHeight = 0.36 * nodeSize;

  return (
    <group ref={groupRef} position={position} scale={[scale, scale, scale]}>
      <RoundedBox
        args={[cardWidth, cardHeight, 0.5]}
        radius={0.5}
        smoothness={4}
        onClick={(e) => {
          e.stopPropagation();
          if (e.button === 0 && e.delta <= 4) onSelect(node);
        }}
        onPointerOver={(e) => {
          e.stopPropagation();
          setHovered(true);
          setHoveredNode(node.id);
          document.body.style.cursor = 'pointer';
        }}
        onPointerOut={(e) => {
          e.stopPropagation();
          setHovered(false);
          setHoveredNode(null);
          document.body.style.cursor = '';
        }}
      >
        <meshStandardMaterial
          color={baseColor}
          emissive={baseColor}
          emissiveIntensity={hovered || isConnected ? 0.6 : 0.15}
          transparent
          opacity={0.85}
        />

        {/* Offline CanvasTexture title — clamped to 2 lines with ellipsis, never overlaps bars */}
        <mesh position={[0, cardHeight / 2 - 2.1 * nodeSize, 0.28]}>
          <planeGeometry args={[titleWidth, titleHeight]} />
          <meshBasicMaterial map={titleTexture} transparent depthWrite={false} toneMapped={false} />
        </mesh>

        {/* Placeholder content lines representing file contents */}
        <group position={[0, 0, 0.28]}>
          {PLACEHOLDER_INDICES.map((i) => {
            const width = i === PLACEHOLDER_INDICES.length - 1 ? barWidth * 0.65 : barWidth;
            const offsetX = i === PLACEHOLDER_INDICES.length - 1 ? -(barWidth - width) / 2 : 0;
            return (
              <mesh key={i} position={[offsetX, (2.0 - i * 1.4) * nodeSize, 0]}>
                <planeGeometry args={[width, barHeight]} />
                <meshBasicMaterial color="#ffffff" transparent opacity={0.2} depthWrite={false} />
              </mesh>
            );
          })}
        </group>
      </RoundedBox>
    </group>
  );
}
