'use client';

import { useCallback, useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { useVaultStore } from '@/stores/vault-store';
import { useEditorStore } from '@/stores/editor-store';
import { useGraphStore } from '@/stores/graph-store';
import { useUIStore } from '@/stores/ui-store';
import { useForceGraph } from './useForceGraph';
import { NeuralNode } from './NeuralNode';
import { Synapse } from './Synapse';
import type { GraphNode } from '@/types';
import * as THREE from 'three';
import type { GraphControlsRef } from './graph-controls';
import { followCameraTarget } from './camera-follow';

const _nodeTarget = new THREE.Vector3();
const _camOffset = new THREE.Vector3(0, 0, 40);
const _camGoal = new THREE.Vector3();

export function GraphScene({ controlsRef }: { controlsRef?: GraphControlsRef }) {
  const graphData = useVaultStore((s) => s.graphData);
  const setActiveFile = useVaultStore((s) => s.setActiveFile);
  const openFile = useEditorStore((s) => s.openFile);
  const hoveredNode = useGraphStore((s) => s.hoveredNode);
  const selectedNode = useGraphStore((s) => s.selectedNode);
  const setSelectedNode = useGraphStore((s) => s.setSelectedNode);
  const nodeSize = useGraphStore((s) => s.settings.nodeSize);
  const showLabels = useGraphStore((s) => s.settings.showLabels);
  const lineThickness = useGraphStore((s) => s.settings.lineThickness);
  const lineColor = useGraphStore((s) => s.settings.lineColor);
  const { getPositions } = useForceGraph(graphData.nodes, graphData.edges);
  const cameraTargetPosRef = useRef<THREE.Vector3 | null>(null);
  const cameraLerpFrames = useRef(0);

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

  // Camera animation only; graph positions update via refs (no per-frame setState).
  useFrame((state) => {
    const { camera } = state;

    // Immediately stop active fly-to when deselected
    if (!selectedNode) {
      cameraTargetPosRef.current = null;
      return;
    }

    const pos = getPositions().get(selectedNode);
    if (pos) {
      _nodeTarget.set(pos.x, pos.y, pos.z);
      cameraTargetPosRef.current = followCameraTarget(
        cameraTargetPosRef.current,
        _nodeTarget,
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

        // Optionally move camera closer, but let OrbitControls handle rotation
        _camGoal.copy(cameraTargetPosRef.current).add(_camOffset);
        camera.position.lerp(_camGoal, eased * 0.05);
        controlsRef.current.update();
      }
    }
  });

  return (
    <>
      {/* Synapses first (behind nodes) */}
      {graphData.edges.map((edge, i) => {
        const highlighted =
          hoveredNode === edge.source ||
          hoveredNode === edge.target;

        return (
          <Synapse
            key={`edge-${i}`}
            edge={edge}
            getPositions={getPositions}
            sourceCategory={categoryMap.get(edge.source) || 'archive'}
            highlighted={highlighted}
            lineThickness={lineThickness}
            lineColor={lineColor}
          />
        );
      })}

      {/* Neural nodes */}
      {graphData.nodes.map((node) => (
        <NeuralNode
          key={node.id}
          node={node}
          getPositions={getPositions}
          isConnected={connectedToHovered(node.id)}
          onSelect={handleSelect}
          nodeSize={nodeSize}
          showLabels={showLabels}
        />
      ))}
    </>
  );
}
