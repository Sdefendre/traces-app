'use client';

import { useCallback, useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { useVaultStore } from '@/stores/vault-store';
import { useEditorStore } from '@/stores/editor-store';
import { useGraphStore } from '@/stores/graph-store';
import { useUIStore } from '@/stores/ui-store';
import { useClusterLayout } from './useClusterLayout';
import { ClusterCard } from './ClusterCard';
import { Synapse } from './Synapse';
import { createClusterHeaderTexture } from './canvas-text';
import { getCategoryColor, type GraphNode } from '@/types';
import * as THREE from 'three';
import type { GraphControlsRef } from './graph-controls';
import { followCameraTarget } from './camera-follow';

const _clusterNodeTarget = new THREE.Vector3();
const _clusterCamOffset = new THREE.Vector3(0, 0, 50);
const _clusterCamGoal = new THREE.Vector3();

function formatCategoryTitle(category: string): string {
  const cleaned = category.trim();
  if (!cleaned) return 'Notes';
  return cleaned
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(' ');
}

function ClusterCategoryHeader({
  category,
  position,
}: {
  category: string;
  position: [number, number, number];
}) {
  const title = useMemo(() => formatCategoryTitle(category), [category]);
  const accentColor = getCategoryColor(category);
  const { texture, aspect } = useMemo(
    () => createClusterHeaderTexture(title, accentColor),
    [title, accentColor]
  );

  useEffect(() => {
    return () => {
      texture.dispose();
    };
  }, [texture]);

  const height = 14;
  return (
    <sprite position={position} scale={[height * aspect, height, 1]}>
      <spriteMaterial map={texture} transparent depthWrite={false} toneMapped={false} />
    </sprite>
  );
}

export function ClusterScene({ controlsRef }: { controlsRef?: GraphControlsRef }) {
  const graphData = useVaultStore((s) => s.graphData);
  const setActiveFile = useVaultStore((s) => s.setActiveFile);
  const openFile = useEditorStore((s) => s.openFile);
  const hoveredNode = useGraphStore((s) => s.hoveredNode);
  const selectedNode = useGraphStore((s) => s.selectedNode);
  const setSelectedNode = useGraphStore((s) => s.setSelectedNode);
  const nodeSize = useGraphStore((s) => s.settings.nodeSize);
  const lineThickness = useGraphStore((s) => s.settings.lineThickness);
  const lineColor = useGraphStore((s) => s.settings.lineColor);
  const { positions, categoryCenters, categoryRadii, ringRadius, maxSphereRadius } =
    useClusterLayout(graphData.nodes);
  const { camera } = useThree();
  const cameraTargetPosRef = useRef<THREE.Vector3 | null>(null);
  const cameraLerpFrames = useRef(0);
  const hasFramedRef = useRef(false);

  // Frame both single-category and multi-category vaults cleanly on first open
  useEffect(() => {
    if (hasFramedRef.current || categoryCenters.size === 0) return;
    hasFramedRef.current = true;
    const isSingleCluster = categoryCenters.size <= 1;
    const extent = ringRadius + Math.max(24, maxSphereRadius);
    const camZ = isSingleCluster
      ? Math.max(115, extent * 3.1)
      : Math.max(190, extent * 2.1);
    const camY = isSingleCluster ? 14 : Math.round(camZ * 0.28);
    const lookY = isSingleCluster ? 4 : 8;

    camera.position.set(0, camY, camZ);
    if (controlsRef?.current) {
      controlsRef.current.target.set(0, lookY, 0);
      controlsRef.current.update();
    } else {
      camera.lookAt(0, lookY, 0);
    }
    const dist = Math.hypot(camY - lookY, camZ);
    useGraphStore.setState({ zoomDistance: dist });
  }, [camera, categoryCenters.size, controlsRef, maxSphereRadius, ringRadius]);

  useEffect(() => {
    if (!selectedNode) {
      cameraTargetPosRef.current = null;
      cameraLerpFrames.current = 0;
    }
  }, [selectedNode]);

  // Build adjacency map for connected-node highlighting
  const adjacencyMap = useMemo(() => {
    const map = new Map<string, Set<string>>();
    for (const edge of graphData.edges) {
      if (!map.has(edge.source)) map.set(edge.source, new Set());
      if (!map.has(edge.target)) map.set(edge.target, new Set());
      map.get(edge.source)!.add(edge.target);
      map.get(edge.target)!.add(edge.source);
    }
    return map;
  }, [graphData.edges]);

  // Node category lookup
  const categoryMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const node of graphData.nodes) {
      map.set(node.id, node.category);
    }
    return map;
  }, [graphData.nodes]);

  // Connected to hovered?
  const connectedToHovered = useCallback(
    (nodeId: string) => {
      if (!hoveredNode) return false;
      return adjacencyMap.get(hoveredNode)?.has(nodeId) || false;
    },
    [hoveredNode, adjacencyMap]
  );

  const handleSelect = useCallback(
    (node: GraphNode) => {
      setActiveFile(node.path);
      openFile(node.path);
      setSelectedNode(node.id);
      // Expand notes panel if collapsed so the selected note is visible
      const { editorCollapsed, setEditorCollapsed } = useUIStore.getState();
      if (editorCollapsed) setEditorCollapsed(false);
    },
    [openFile, setActiveFile, setSelectedNode]
  );

  useFrame(() => {
    // Immediately stop active fly-to when deselected
    if (!selectedNode) {
      cameraTargetPosRef.current = null;
      return;
    }

    const pos = positions.get(selectedNode);
    if (pos) {
      _clusterNodeTarget.set(pos.x, pos.y, pos.z);
      cameraTargetPosRef.current = followCameraTarget(
        cameraTargetPosRef.current,
        _clusterNodeTarget,
        cameraLerpFrames
      );
    }

    if (cameraTargetPosRef.current && cameraLerpFrames.current < 60) {
      cameraLerpFrames.current++;
      const t = cameraLerpFrames.current / 60;
      const eased = 1 - Math.pow(1 - t, 3); // cubic ease-out

      if (controlsRef?.current) {
        // Move OrbitControls target to node
        controlsRef.current.target.lerp(cameraTargetPosRef.current, eased * 0.1);

        // Move camera closer for cards, but let OrbitControls handle rotation
        _clusterCamGoal.copy(cameraTargetPosRef.current).add(_clusterCamOffset);
        camera.position.lerp(_clusterCamGoal, eased * 0.05);
        controlsRef.current.update();
      }
    }
  });

  return (
    <>
      {/* Render Category Titles above their clusters */}
      {Array.from(categoryCenters.entries()).map(([cat, center]) => {
        const radius = categoryRadii.get(cat) ?? 0;
        const headerOffsetY = radius + 12 * nodeSize + 10;
        return (
          <ClusterCategoryHeader
            key={`label-${cat}`}
            category={cat}
            position={[center.x, center.y + headerOffsetY, center.z]}
          />
        );
      })}

      {/* Edges */}
      {graphData.edges.map((edge, i) => {
        const sPos = positions.get(edge.source);
        const tPos = positions.get(edge.target);
        if (!sPos || !tPos) return null;

        const highlighted =
          hoveredNode === edge.source ||
          hoveredNode === edge.target;

        return (
          <Synapse
            key={`edge-${i}`}
            edge={edge}
            sourcePos={[sPos.x, sPos.y, sPos.z]}
            targetPos={[tPos.x, tPos.y, tPos.z]}
            sourceCategory={categoryMap.get(edge.source) || 'archive'}
            highlighted={highlighted}
            lineThickness={lineThickness}
            lineColor={lineColor}
            variant="holographic"
          />
        );
      })}

      {/* Cards */}
      {graphData.nodes.map((node) => {
        const pos = positions.get(node.id);
        if (!pos) return null;

        return (
          <ClusterCard
            key={node.id}
            node={node}
            position={[pos.x, pos.y, pos.z]}
            isConnected={connectedToHovered(node.id)}
            onSelect={handleSelect}
            nodeSize={nodeSize}
          />
        );
      })}
    </>
  );
}
