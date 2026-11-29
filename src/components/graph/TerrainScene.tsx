// @ts-nocheck — R3F JSX intrinsics not typed with React 19
'use client';

import { useCallback, useEffect, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { useVaultStore } from '@/stores/vault-store';
import { useEditorStore } from '@/stores/editor-store';
import { useGraphStore } from '@/stores/graph-store';
import { useUIStore } from '@/stores/ui-store';
import { useTerrainLayout } from './useTerrainLayout';
import { TerrainNode } from './TerrainNode';
import { TerrainMesh } from './TerrainMesh';
import type { GraphNode } from '@/types';
import * as THREE from 'three';
import type { GraphControlsRef } from './graph-controls';
import { followCameraTarget } from './camera-follow';

const _terrainNodeTarget = new THREE.Vector3();
const _terrainCamOffset = new THREE.Vector3(0, 20, 40);
const _terrainCamGoal = new THREE.Vector3();

export function TerrainScene({ controlsRef }: { controlsRef?: GraphControlsRef }) {
  const graphData = useVaultStore((s) => s.graphData);
  const setActiveFile = useVaultStore((s) => s.setActiveFile);
  const openFile = useEditorStore((s) => s.openFile);
  const selectedNode = useGraphStore((s) => s.selectedNode);
  const setSelectedNode = useGraphStore((s) => s.setSelectedNode);
  const nodeSize = useGraphStore((s) => s.settings.nodeSize);
  const showLabels = useGraphStore((s) => s.settings.showLabels);
  const { camera } = useThree();
  const { getPositions, config } = useTerrainLayout(graphData.nodes, graphData.edges);
  const cameraTargetPosRef = useRef<THREE.Vector3 | null>(null);
  const cameraLerpFrames = useRef(0);
  const hasFramedRef = useRef(false);

  // Elevated 3/4 initial framing so the mountain peak and nodes sit cleanly inside the viewport
  useEffect(() => {
    if (hasFramedRef.current || graphData.nodes.length === 0) return;
    hasFramedRef.current = true;
    const lookY = config.peakHeight * 0.35;
    const camY = config.peakHeight * 1.15 + 32;
    const camZ = Math.max(135, config.maxRadius * 1.45);
    camera.position.set(0, camY, camZ);
    if (controlsRef?.current) {
      controlsRef.current.target.set(0, lookY, 0);
      controlsRef.current.update();
    } else {
      camera.lookAt(0, lookY, 0);
    }
    const dist = Math.hypot(camY - lookY, camZ);
    useGraphStore.setState({ zoomDistance: dist });
  }, [camera, config.maxRadius, config.peakHeight, controlsRef, graphData.nodes.length]);

  useEffect(() => {
    if (!selectedNode) {
      cameraTargetPosRef.current = null;
      cameraLerpFrames.current = 0;
    }
  }, [selectedNode]);

  const handleSelect = useCallback(
    (node: GraphNode) => {
      setActiveFile(node.path);
      openFile(node.path);
      setSelectedNode(node.id);
      const { editorCollapsed, setEditorCollapsed } = useUIStore.getState();
      if (editorCollapsed) setEditorCollapsed(false);
    },
    [openFile, setActiveFile, setSelectedNode]
  );

  // Smooth camera animation toward selected node (elevated view offset)
  useFrame((state) => {
    const { camera: frameCamera } = state;
    if (!selectedNode) {
      cameraTargetPosRef.current = null;
      return;
    }

    const pos = getPositions().get(selectedNode);
    if (pos) {
      _terrainNodeTarget.set(pos.x, pos.y, pos.z);
      cameraTargetPosRef.current = followCameraTarget(
        cameraTargetPosRef.current,
        _terrainNodeTarget,
        cameraLerpFrames
      );
    }

    if (cameraTargetPosRef.current && cameraLerpFrames.current < 60) {
      cameraLerpFrames.current++;
      const t = cameraLerpFrames.current / 60;
      const eased = 1 - Math.pow(1 - t, 3);

      if (controlsRef?.current) {
        // Move OrbitControls target to node
        controlsRef.current.target.lerp(cameraTargetPosRef.current, eased * 0.1);

        // Elevate camera slightly to look down at terrain
        _terrainCamGoal.copy(cameraTargetPosRef.current).add(_terrainCamOffset);
        frameCamera.position.lerp(_terrainCamGoal, eased * 0.05);
        controlsRef.current.update();
      }
    }
  });

  const positions = getPositions();

  return (
    <>
      <hemisphereLight args={['#c7d2fe', '#09091a', 0.65]} />
      <directionalLight position={[40, 120, 60]} color="#e0e7ff" intensity={0.75} />

      <TerrainMesh config={config} />

      {graphData.nodes.map((node) => {
        const pos = positions.get(node.id);
        if (!pos) return null;

        return (
          <TerrainNode
            key={node.id}
            node={node}
            position={[pos.x, pos.y, pos.z]}
            onSelect={handleSelect}
            nodeSize={nodeSize}
            showLabels={showLabels}
          />
        );
      })}
    </>
  );
}
