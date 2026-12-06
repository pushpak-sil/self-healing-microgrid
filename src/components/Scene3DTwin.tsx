import { OrbitControls } from '@react-three/drei';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from 'react';
import * as THREE from 'three';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import { describeCircuit, lcdLines } from '../services/monitor.ts';
import { thermalWireColor, type SolvedCircuitPhysics } from '../services/mnaSolver.ts';
import type { Connection, GridTelemetry } from '../types/grid.ts';
import type { InspectorData } from './CircuitStage.tsx';

type CameraPreset = 'iso' | 'top' | 'relays';
type DragMode = 'orbit' | 'pan';

interface Scene3DProps {
  telemetry: GridTelemetry | null;
  connection: Connection;
  physics: SolvedCircuitPhysics;
  probeMode: boolean;
  activeData: InspectorData | null;
  sparkKeys: [number, number];
  hoverComp: (id: string) => {
    onPointerEnter: (e: ReactPointerEvent) => void;
    onPointerLeave: () => void;
    onFocus: () => void;
    onClick: (e: React.MouseEvent) => void;
    onKeyDown: (e: ReactKeyboardEvent) => void;
  };
  inspect: (data: InspectorData, isPin: boolean) => void;
  scheduleLeave: () => void;
}

const CAMERA_PRESETS: Record<CameraPreset, { pos: [number, number, number]; target: [number, number, number] }> = {
  iso: { pos: [0, 5.45, 5.85], target: [0, 0.08, 0.14] },
  top: { pos: [0, 8.2, 0.32], target: [0, 0, 0.08] },
  relays: { pos: [2.55, 2.45, 3.45], target: [2.55, 0.18, 1.05] },
};

// Spacious 8.8 x 5.6 Composite Board Coordinates
const BOARD_W = 8.8;
const BOARD_D = 5.6;

const BT1_X = -3.32;
const BT1_Z = -1.65;
const SW1_X = -2.06;
const SW1_Z = -1.96;
const U1_X = -1.16;
const U1_Z = -1.26;
const U2_X = 0.54;
const U2_Z = -1.36;
const RV1_X = 2.28;
const RV2_X = 3.46;
const RV_Z = -1.42;

const LCD_X = -2.38;
const LCD_Z = 0.14;
const LP1_X = -3.14;
const LP2_X = -1.56;
const LP_Z = 1.48;
const HC05_X = 0.08;
const HC05_Z = 1.94;
const ARDUINO_D10: [number, number, number] = [U2_X - 0.06, 0.14, U2_Z - 0.43];
const HC05_TXD: [number, number, number] = [HC05_X - 0.4, 0.055, HC05_Z + 0.05];

const K1_X = 1.66;
const K2_X = 2.62;
const K3_X = 3.58;
const K_Z = 0.96;
const K_TERM_Z = K_Z + 0.4; // 1.36 (NO = x-0.14, COM = x, NC = x+0.14)
const K_HDR_Z = K_Z - 0.44; // 0.52 (VCC = x-0.13, IN = x, GND = x+0.13)

function worldToCanvas(x: number, z: number, w = 1408, h = 896): [number, number] {
  return [((x + BOARD_W / 2) / BOARD_W) * w, ((z + BOARD_D / 2) / BOARD_D) * h];
}

function createChassisSilkscreenTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 1408;
  canvas.height = 896;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#e2e0cd';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Subtle 32px CAD grid
  ctx.strokeStyle = 'rgba(100, 116, 139, 0.11)';
  ctx.lineWidth = 1;
  for (let x = 0; x <= canvas.width; x += 32) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, canvas.height);
    ctx.stroke();
  }
  for (let y = 0; y <= canvas.height; y += 32) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(canvas.width, y);
    ctx.stroke();
  }

  ctx.strokeStyle = 'rgba(51, 65, 85, 0.34)';
  ctx.lineWidth = 3;
  ctx.strokeRect(18, 18, canvas.width - 36, canvas.height - 36);

  const label = (text: string, wx: number, wz: number, align: CanvasTextAlign = 'center', size = 18) => {
    const [cx, cy] = worldToCanvas(wx, wz, canvas.width, canvas.height);
    ctx.font = `600 ${size}px "Inter", system-ui, sans-serif`;
    ctx.textAlign = align;
    ctx.fillStyle = '#334155';
    ctx.fillText(text, cx, cy);
  };

  label('BT1 · 11.1 V (3x18650)', BT1_X, BT1_Z + 0.62);
  label('SW1', SW1_X, SW1_Z - 0.28, 'center', 16);
  label('U1 · LM2596 5 V', U1_X, U1_Z + 0.46, 'center', 16);
  label('U2 · ARDUINO UNO R3', U2_X, -2.54, 'center', 17);
  label('BRANCH 1 (A0)', RV1_X, RV_Z - 0.52, 'center', 17);
  label('BRANCH 2 (A1)', RV2_X, RV_Z - 0.52, 'center', 17);
  label('LCD1 · 16x2 I2C (0x27)', LCD_X, LCD_Z - 0.48, 'center', 16);
  label('LP1 (12 V)', LP1_X, LP_Z - 0.42, 'center', 16);
  label('LP2 (12 V)', LP2_X, LP_Z - 0.42, 'center', 16);
  label('HC-05 BLUETOOTH SPP', HC05_X + 0.04, HC05_Z + 0.42, 'center', 16);
  label('K1', K1_X, 2.46, 'center', 15);
  label('K2', K2_X, 2.46, 'center', 15);
  label('K3 (BACKUP TIE)', K3_X, 2.46, 'center', 15);

  // Clean board pin legends below Pots (Relay NO/COM/NC & VCC/IN/GND are now printed directly on the 3D relays!)
  [RV1_X, RV2_X].forEach((rx) => {
    label('+5V', rx - 0.16, RV_Z + 0.45, 'center', 11);
    label('OUT', rx, RV_Z + 0.45, 'center', 11);
    label('GND', rx + 0.16, RV_Z + 0.45, 'center', 11);
  });

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function createRelayTerminalTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 96;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#1e40af';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.strokeStyle = 'rgba(147, 197, 253, 0.35)';
  ctx.lineWidth = 2;
  ctx.strokeRect(2, 2, c.width - 4, c.height - 4);
  // Subtle bay dividers
  ctx.strokeStyle = 'rgba(15, 23, 42, 0.45)';
  ctx.beginPath();
  ctx.moveTo(85, 4);
  ctx.lineTo(85, c.height - 4);
  ctx.moveTo(171, 4);
  ctx.lineTo(171, c.height - 4);
  ctx.stroke();

  ctx.fillStyle = '#f8fafc';
  ctx.font = 'bold 26px "JetBrains Mono", Consolas, monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('NO', 44, 52);
  ctx.fillText('COM', 128, 52);
  ctx.fillText('NC', 212, 52);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function createRelayPcbTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 420;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
  ctx.lineWidth = 3;
  ctx.strokeRect(6, 6, c.width - 12, c.height - 12);

  // Corner mounting holes
  ctx.fillStyle = '#eab308';
  for (const [hx, hy] of [[20, 20], [236, 20], [20, 400], [236, 400]]) {
    ctx.beginPath();
    ctx.arc(hx, hy, 8, 0, Math.PI * 2);
    ctx.fill();
  }

  // Top logic header labels (z=-0.44 -> y near top)
  ctx.fillStyle = '#e2e8f0';
  ctx.font = 'bold 20px "JetBrains Mono", Consolas, monospace';
  ctx.textAlign = 'center';
  ctx.fillText('VCC', 68, 44);
  ctx.fillText('IN', 128, 44);
  ctx.fillText('GND', 188, 44);

  ctx.font = 'bold 14px "Inter", sans-serif';
  ctx.fillStyle = '#86efac';
  ctx.fillText('PWR', 206, 98);
  ctx.fillStyle = '#cbd5e1';
  ctx.fillText('SW', 164, 98);

  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function createRelayCapTexture(tag: string, sub: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 280;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, c.width, c.height);
  ctx.fillStyle = 'rgba(29, 78, 216, 0.22)';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.strokeStyle = 'rgba(191, 219, 254, 0.6)';
  ctx.lineWidth = 3;
  ctx.strokeRect(8, 8, c.width - 16, c.height - 16);

  ctx.fillStyle = '#eff6ff';
  ctx.font = 'bold 30px "Inter", sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('SONGLE', 128, 52);

  ctx.font = 'bold 18px "JetBrains Mono", Consolas, monospace';
  ctx.fillStyle = '#dbeafe';
  ctx.fillText('SRD-05VDC-SL-C', 128, 84);
  ctx.font = '600 15px "JetBrains Mono", Consolas, monospace';
  ctx.fillText('10A 250VAC · 10A 30VDC', 128, 114);

  ctx.fillStyle = 'rgba(15, 23, 42, 0.65)';
  ctx.fillRect(28, 162, 200, 80);
  ctx.strokeStyle = 'rgba(147, 197, 253, 0.65)';
  ctx.strokeRect(28, 162, 200, 80);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 28px "Inter", sans-serif';
  ctx.fillText(tag, 128, 198);
  ctx.font = '600 16px "JetBrains Mono", Consolas, monospace';
  ctx.fillStyle = '#93c5fd';
  ctx.fillText(sub, 128, 226);

  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function createUnoPcbTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 370;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#146c94';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.strokeStyle = 'rgba(248, 250, 252, 0.5)';
  ctx.lineWidth = 3;
  ctx.strokeRect(6, 6, c.width - 12, c.height - 12);

  // Subtle white silkscreen UNO logo box
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(198, 118, 178, 56);
  ctx.fillStyle = '#146c94';
  ctx.fillRect(204, 124, 166, 44);
  ctx.fillStyle = '#f8fafc';
  ctx.font = 'bold 26px "Inter", sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('ARDUINO UNO', 287, 154);

  // Pin Header Labels (Top Digital & Bottom Power/Analog)
  ctx.font = 'bold 13px "JetBrains Mono", Consolas, monospace';
  ctx.fillStyle = '#e0f2fe';
  const topPins = ['13', '12', '11', '10', '9', '8', '7', '6', '5', '4', '3', '2', 'TX', 'RX'];
  topPins.forEach((p, i) => {
    ctx.fillStyle = p === '11' || p === '10' || p === '6' || p === '5' || p === '4' ? '#fef08a' : '#e0f2fe';
    ctx.fillText(p, 162 + i * 24, 48);
  });
  const botPins = ['5V', 'GND', 'VIN', 'A0', 'A1', 'A2', 'A3', 'A4', 'A5'];
  botPins.forEach((p, i) => {
    ctx.fillStyle = p === 'A0' || p === 'A1' || p === 'A4' || p === 'A5' || p === 'VIN' ? '#fef08a' : '#e0f2fe';
    ctx.fillText(p, 200 + i * 31, 330);
  });

  ctx.fillStyle = '#cbd5e1';
  ctx.font = 'bold 11px "Inter", sans-serif';
  ctx.fillText('RST', 84, 72);
  ctx.fillText('ON', 410, 84);
  ctx.fillText('L', 228, 84);
  ctx.fillText('TX', 324, 84);

  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function createBuckPcbTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 144;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#1e3a8a';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.strokeStyle = 'rgba(147, 197, 253, 0.45)';
  ctx.lineWidth = 3;
  ctx.strokeRect(4, 4, c.width - 8, c.height - 8);
  ctx.fillStyle = '#e0f2fe';
  ctx.font = 'bold 15px "JetBrains Mono", Consolas, monospace';
  ctx.fillText('IN+', 12, 34);
  ctx.fillText('IN-', 12, 122);
  ctx.textAlign = 'right';
  ctx.fillText('OUT+', 244, 34);
  ctx.fillText('OUT-', 244, 122);
  ctx.textAlign = 'center';
  ctx.font = 'bold 14px "Inter", sans-serif';
  ctx.fillStyle = '#93c5fd';
  ctx.fillText('LM2596S · 5V', 128, 134);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function createHc05PcbTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 144;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#166534';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.strokeStyle = 'rgba(134, 239, 172, 0.4)';
  ctx.lineWidth = 2;
  ctx.strokeRect(3, 3, c.width - 6, c.height - 6);
  ctx.fillStyle = '#dcfce7';
  ctx.font = 'bold 14px "JetBrains Mono", Consolas, monospace';
  ['VCC', 'GND', 'TXD', 'RXD'].forEach((pin, idx) => {
    ctx.fillText(pin, 10, 32 + idx * 28);
  });
  // Gold meander antenna pattern on right side
  ctx.strokeStyle = '#facc15';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(204, 26);
  ctx.lineTo(240, 26);
  ctx.lineTo(240, 50);
  ctx.lineTo(212, 50);
  ctx.lineTo(212, 74);
  ctx.lineTo(240, 74);
  ctx.lineTo(240, 98);
  ctx.lineTo(212, 98);
  ctx.lineTo(212, 120);
  ctx.lineTo(240, 120);
  ctx.stroke();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function createLcdPcbTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 220;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#15803d';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.strokeStyle = 'rgba(187, 247, 208, 0.45)';
  ctx.lineWidth = 3;
  ctx.strokeRect(5, 5, c.width - 10, c.height - 10);
  // 16 gold top pins (LCD controller)
  ctx.fillStyle = '#eab308';
  for (let i = 0; i < 16; i++) {
    ctx.beginPath();
    ctx.arc(84 + i * 22, 18, 5.5, 0, Math.PI * 2);
    ctx.fill();
  }
  // 4 mounting holes
  ctx.fillStyle = '#facc15';
  for (const [hx, hy] of [[18, 18], [494, 18], [18, 202], [494, 202]]) {
    ctx.beginPath();
    ctx.arc(hx, hy, 7, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = '#f0fdf4';
  ctx.font = 'bold 12px "JetBrains Mono", Consolas, monospace';
  ctx.textAlign = 'right';
  ['GND', 'VCC', 'SDA', 'SCL'].forEach((lbl, idx) => {
    ctx.fillText(lbl, 496, 74 + idx * 24);
  });
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function drawLcdCanvas(
  ctx: CanvasRenderingContext2D,
  line1: string,
  line2: string,
  powered: boolean,
  backup: number | null,
) {
  const w = ctx.canvas.width;
  const h = ctx.canvas.height;

  if (!powered) {
    ctx.fillStyle = '#1e293b';
  } else {
    const grad = ctx.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, backup ? '#075985' : '#10349e');
    grad.addColorStop(1, backup ? '#0e7490' : '#1d4ed8');
    ctx.fillStyle = grad;
  }
  ctx.fillRect(0, 0, w, h);

  const cols = 16;
  const rows = 2;
  const padX = 24;
  const padY = 22;
  const cellW = (w - padX * 2) / cols;
  const cellH = (h - padY * 2) / rows;

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      ctx.fillStyle = powered ? 'rgba(0, 0, 0, 0.14)' : 'rgba(15, 23, 42, 0.35)';
      ctx.fillRect(padX + c * cellW + 2, padY + r * cellH + 3, cellW - 4, cellH - 6);
    }
  }

  ctx.font = 'bold 34px "JetBrains Mono", Consolas, monospace';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = powered ? '#e0f2fe' : '#64748b';
  const r1 = (powered ? line1 : 'LCD UNPOWERED   ').padEnd(16, ' ').slice(0, 16);
  const r2 = (powered ? line2 : 'SWITCH SW1 OFF  ').padEnd(16, ' ').slice(0, 16);
  ctx.fillText(r1, padX + 4, padY + cellH * 0.52, w - padX * 2 - 8);
  ctx.fillText(r2, padX + 4, padY + cellH * 1.52, w - padX * 2 - 8);
}

interface JumperWireProps {
  points: [number, number, number][];
  color: string;
  flow: boolean;
  current: number;
  reverse?: boolean;
  energized?: boolean;
  highlighted?: boolean;
}

function JumperWire3D({
  points,
  color,
  flow,
  current,
  reverse = false,
  energized = false,
  highlighted = false,
}: JumperWireProps) {
  const { curve, geometry } = useMemo(() => {
    const vectors = points.map(([x, y, z]) => new THREE.Vector3(x, y, z));
    const c = new THREE.CatmullRomCurve3(vectors, false, 'catmullrom', 0.12);
    const g = new THREE.TubeGeometry(c, 52, highlighted ? 0.023 : 0.016, 8, false);
    return { curve: c, geometry: g };
  }, [points, highlighted]);

  useEffect(() => () => geometry.dispose(), [geometry]);

  const beadRefs = useRef<(THREE.Mesh | null)[]>([]);
  const speed = 0.25 + Math.min(5, Math.max(0.15, current)) * 0.15;

  useFrame((state) => {
    if (!flow) return;
    const tBase = state.clock.getElapsedTime() * speed;
    beadRefs.current.forEach((mesh, idx) => {
      if (!mesh) return;
      const frac = (tBase + idx / 3) % 1;
      const u = reverse ? 1 - frac : frac;
      mesh.position.copy(curve.getPointAt(u));
    });
  });

  const startPt = points[0];
  const endPt = points[points.length - 1];

  return (
    <group>
      <mesh geometry={geometry} castShadow>
        <meshStandardMaterial
          color={color}
          emissive={flow || highlighted ? color : '#000000'}
          emissiveIntensity={highlighted ? 0.85 : flow ? 0.34 : energized ? 0.08 : 0}
          roughness={0.34}
          metalness={0.12}
        />
      </mesh>
      {/* Crimped Dupont/Ferrule Boot Sleeves at Wire Ends */}
      <mesh position={startPt}>
        <cylinderGeometry args={[0.022, 0.022, 0.045, 10]} />
        <meshStandardMaterial color="#1e293b" roughness={0.45} metalness={0.35} />
      </mesh>
      <mesh position={endPt}>
        <cylinderGeometry args={[0.022, 0.022, 0.045, 10]} />
        <meshStandardMaterial color="#1e293b" roughness={0.45} metalness={0.35} />
      </mesh>
      {flow && [0, 1, 2].map((idx) => (
        <mesh key={idx} ref={(el) => { beadRefs.current[idx] = el; }}>
          <sphereGeometry args={[0.032, 10, 10]} />
          <meshBasicMaterial color="#ffffff" />
        </mesh>
      ))}
    </group>
  );
}

function RelayCube3D({
  position,
  label,
  sublabel,
  closed,
  powered,
  carryingCurrent,
  isTie,
  xray,
  sparkKey,
  highlighted,
  terminalTex,
  pcbTex,
  onHover,
  onUnhover,
  onSelect,
}: {
  position: [number, number, number];
  label: string;
  sublabel: string;
  closed: boolean | undefined;
  powered: boolean;
  carryingCurrent: boolean;
  isTie: boolean;
  xray: boolean;
  sparkKey: number;
  highlighted: boolean;
  terminalTex: THREE.CanvasTexture;
  pcbTex: THREE.CanvasTexture;
  onHover: () => void;
  onUnhover: () => void;
  onSelect: () => void;
}) {
  const armRef = useRef<THREE.Group | null>(null);
  const sparkRef = useRef<THREE.Mesh | null>(null);
  const flowDotRef = useRef<THREE.Mesh | null>(null);
  const sparkLife = useRef(0);

  const capTex = useMemo(() => createRelayCapTexture(label, sublabel), [label, sublabel]);
  useEffect(() => () => capTex.dispose(), [capTex]);

  useEffect(() => {
    if (sparkKey > 0 && closed === false) {
      sparkLife.current = 1;
    }
  }, [sparkKey, closed]);

  useFrame((state, delta) => {
    if (armRef.current) {
      // Closed = flat aligned touching NO copper pad (angle 0). Open = swung right/up away from NO anvil (-0.48 rad)
      const targetAngle = closed ? 0 : -0.48;
      armRef.current.rotation.y = THREE.MathUtils.lerp(armRef.current.rotation.y, targetAngle, Math.min(1, delta * 14));
    }
    if (sparkRef.current) {
      sparkLife.current = Math.max(0, sparkLife.current - delta * 2.2);
      const s = sparkLife.current;
      sparkRef.current.visible = s > 0.02;
      sparkRef.current.scale.setScalar(0.6 + (1 - s) * 1.4);
      const mat = sparkRef.current.material as THREE.MeshBasicMaterial;
      mat.opacity = s;
    }
    if (flowDotRef.current && carryingCurrent) {
      const u = (state.clock.getElapsedTime() * 1.4) % 1;
      // Moves between NO (-0.13) and COM (0) inside the relay switch bridge
      flowDotRef.current.position.set(THREE.MathUtils.lerp(-0.13, 0, u), 0.19, 0.14);
    }
  });

  const activeColor = isTie ? '#22d3ee' : closed ? '#10b981' : closed === false ? '#ef4444' : '#64748b';
  const bridgeColor = closed ? (isTie ? '#22d3ee' : '#f59e0b') : '#94a3b8';

  return (
    <group
      position={position}
      onPointerOver={(e) => { e.stopPropagation(); onHover(); }}
      onPointerOut={(e) => { e.stopPropagation(); onUnhover(); }}
      onClick={(e) => { e.stopPropagation(); onSelect(); }}
    >
      {/* Black HW-307 Relay PCB with Silkscreen Labels */}
      <mesh position={[0, 0.02, 0]} castShadow receiveShadow>
        <boxGeometry args={[0.58, 0.04, 1.06]} />
        <meshStandardMaterial
          map={pcbTex}
          roughness={0.58}
          metalness={0.2}
          emissive={highlighted ? '#0ea5e9' : '#000000'}
          emissiveIntensity={highlighted ? 0.35 : 0}
        />
      </mesh>

      {/* Blue 3-Pin Screw Terminal Block (NO=-0.14, COM=0, NC=+0.14 at z=+0.40) + Engraved NO/COM/NC Labels */}
      <mesh position={[0, 0.13, 0.4]} castShadow>
        <boxGeometry args={[0.46, 0.18, 0.18]} />
        <meshStandardMaterial color="#1d4ed8" roughness={0.4} />
      </mesh>
      {/* Front Face & Top Bevel NO / COM / NC Nameplate Strip */}
      <mesh position={[0, 0.13, 0.492]}>
        <planeGeometry args={[0.44, 0.15]} />
        <meshBasicMaterial map={terminalTex} />
      </mesh>
      <mesh position={[0, 0.222, 0.335]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[0.44, 0.055]} />
        <meshBasicMaterial map={terminalTex} />
      </mesh>
      {/* Screw Wells + Slotted Philips Metallic Screws + Wire Entry Collars */}
      {[-0.14, 0, 0.14].map((sx, idx) => (
        <group key={idx}>
          <mesh position={[sx, 0.222, 0.4]}>
            <cylinderGeometry args={[0.042, 0.042, 0.012, 16]} />
            <meshStandardMaterial color="#0f172a" roughness={0.8} />
          </mesh>
          <mesh position={[sx, 0.228, 0.4]}>
            <cylinderGeometry args={[0.032, 0.032, 0.018, 16]} />
            <meshStandardMaterial color="#e2e8f0" metalness={0.92} roughness={0.2} />
          </mesh>
          {/* Slotted Screw Groove */}
          <mesh position={[sx, 0.238, 0.4]}>
            <boxGeometry args={[0.046, 0.005, 0.01]} />
            <meshStandardMaterial color="#334155" />
          </mesh>
        </group>
      ))}

      {/* Back Logic Header Shroud + Pins (VCC=-0.13, IN=0, GND=+0.13 at z=-0.44) + PC817 Optocoupler */}
      <mesh position={[-0.12, 0.055, -0.34]}>
        <boxGeometry args={[0.14, 0.035, 0.12]} />
        <meshStandardMaterial color="#111827" roughness={0.45} />
      </mesh>
      <mesh position={[0, 0.055, -0.44]}>
        <boxGeometry args={[0.36, 0.04, 0.055]} />
        <meshStandardMaterial color="#18181b" roughness={0.5} />
      </mesh>
      {[-0.13, 0, 0.13].map((px, idx) => (
        <mesh key={idx} position={[px, 0.075, -0.44]}>
          <cylinderGeometry args={[0.015, 0.015, 0.05, 8]} />
          <meshStandardMaterial color="#facc15" metalness={0.92} roughness={0.18} />
        </mesh>
      ))}
      {/* Green PWR LED */}
      <mesh position={[0.16, 0.052, -0.34]}>
        <sphereGeometry args={[0.024, 10, 10]} />
        <meshStandardMaterial color="#22c55e" emissive={powered ? '#22c55e' : '#000000'} emissiveIntensity={powered ? 3.5 : 0} />
      </mesh>
      {/* Active Coil / Trip State LED */}
      <mesh position={[0.08, 0.052, -0.34]}>
        <sphereGeometry args={[0.024, 10, 10]} />
        <meshStandardMaterial color={activeColor} emissive={powered ? activeColor : '#000000'} emissiveIntensity={powered ? 3.5 : 0} />
      </mesh>

      {/* Internal Relay Electromagnet Coil + NO/NC Contacts + Moving COM Armature */}
      <group position={[0, 0.06, -0.02]}>
        {/* Wound Copper Coil */}
        <mesh position={[-0.08, 0.11, -0.1]} rotation={[Math.PI / 2, 0, 0]}>
          <cylinderGeometry args={[0.095, 0.095, 0.22, 18]} />
          <meshStandardMaterial
            color="#d97706"
            metalness={0.78}
            roughness={0.28}
            emissive={closed ? activeColor : '#000000'}
            emissiveIntensity={closed ? 0.35 : 0}
          />
        </mesh>
        {/* Steel Magnetic Core Yoke */}
        <mesh position={[0.04, 0.11, -0.1]}>
          <boxGeometry args={[0.05, 0.16, 0.18]} />
          <meshStandardMaterial color="#94a3b8" metalness={0.85} roughness={0.3} />
        </mesh>

        {/* Internal Copper Busbars connecting Screw Terminals NO(-0.14) & COM(0) to Switch Contacts */}
        <mesh position={[-0.14, 0.11, 0.24]}>
          <boxGeometry args={[0.025, 0.025, 0.2]} />
          <meshStandardMaterial color="#f59e0b" metalness={0.85} roughness={0.2} />
        </mesh>
        <mesh position={[0, 0.11, 0.24]}>
          <boxGeometry args={[0.025, 0.025, 0.2]} />
          <meshStandardMaterial color={bridgeColor} metalness={0.85} roughness={0.2} />
        </mesh>

        {/* Stationary NO Contact Pad (x=-0.14) & Unused NC Pad (x=+0.12) */}
        <mesh position={[-0.135, 0.13, 0.14]}>
          <cylinderGeometry args={[0.026, 0.026, 0.05, 10]} />
          <meshStandardMaterial color="#f59e0b" metalness={0.9} roughness={0.2} emissive={carryingCurrent ? '#f59e0b' : '#000000'} emissiveIntensity={carryingCurrent ? 1.4 : 0} />
        </mesh>
        <mesh position={[0.12, 0.13, 0.14]}>
          <cylinderGeometry args={[0.022, 0.022, 0.04, 10]} />
          <meshStandardMaterial color="#64748b" metalness={0.7} roughness={0.4} />
        </mesh>

        {/* Moving COM Contact Arm pivoted at x=0, z=0.14 — snaps cleanly onto NO anvil (-0.135) when CLOSED */}
        <group position={[0, 0.13, 0.14]} ref={armRef}>
          <mesh position={[-0.068, 0, 0]}>
            <boxGeometry args={[0.145, 0.036, 0.026]} />
            <meshStandardMaterial
              color={bridgeColor}
              metalness={0.9}
              roughness={0.18}
              emissive={closed ? bridgeColor : '#000000'}
              emissiveIntensity={closed ? 1.15 : 0}
            />
          </mesh>
        </group>

        {/* Internal Moving Current Pulse when Bridging Power */}
        {carryingCurrent && (
          <mesh ref={flowDotRef} position={[-0.06, 0.19, 0.14]}>
            <sphereGeometry args={[0.028, 10, 10]} />
            <meshBasicMaterial color="#ffffff" />
          </mesh>
        )}

        {/* Inductive Arc Flash on Trip Open */}
        <mesh ref={sparkRef} position={[-0.12, 0.16, 0.14]} visible={false}>
          <octahedronGeometry args={[0.12, 0]} />
          <meshBasicMaterial color="#fef08a" transparent opacity={0} wireframe />
        </mesh>
      </group>

      {/* Translucent X-Ray / Solid Songle Relay Housing + Top Printed Songle Spec Plate */}
      <mesh position={[0, 0.22, -0.02]} castShadow={!xray}>
        <boxGeometry args={[0.5, 0.36, 0.58]} />
        <meshPhysicalMaterial
          color="#1d63b8"
          transparent={xray}
          opacity={xray ? 0.26 : 1}
          depthWrite={!xray}
          roughness={xray ? 0.15 : 0.36}
          metalness={0.08}
          clearcoat={xray ? 0.75 : 0.22}
        />
      </mesh>
      <mesh position={[0, 0.402, -0.02]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[0.46, 0.52]} />
        <meshBasicMaterial map={capTex} transparent opacity={xray ? 0.82 : 1} depthWrite={false} />
      </mesh>
    </group>
  );
}

function WorkbenchContents({
  telemetry,
  physics,
  activeData,
  sparkKeys,
  xray,
  matchHwPots,
  dragMode,
  spacePan,
  preset,
  hoverComp,
  scheduleLeave,
}: {
  telemetry: GridTelemetry | null;
  physics: SolvedCircuitPhysics;
  activeData: InspectorData | null;
  sparkKeys: [number, number];
  xray: boolean;
  matchHwPots: boolean;
  dragMode: DragMode;
  spacePan: boolean;
  preset: CameraPreset;
  hoverComp: Scene3DProps['hoverComp'];
  scheduleLeave: () => void;
}) {
  const controlsRef = useRef<OrbitControlsImpl | null>(null);
  const focusGoalRef = useRef<{ target: THREE.Vector3; camPos: THREE.Vector3 } | null>(null);
  const keysHeldRef = useRef<Set<string>>(new Set());
  const { camera } = useThree();
  const effectivePan = dragMode === 'pan' || spacePan;

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement) return;
      if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'KeyA', 'KeyD', 'KeyW', 'KeyS'].includes(e.code)) {
        if (e.code.startsWith('Arrow')) e.preventDefault();
        keysHeldRef.current.add(e.code);
      }
    };
    const up = (e: KeyboardEvent) => {
      keysHeldRef.current.delete(e.code);
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
    };
  }, []);

  const focusArea = (point: THREE.Vector3) => {
    const ctrl = controlsRef.current;
    if (!ctrl) return;
    const offset = camera.position.clone().sub(ctrl.target);
    const desiredDist = Math.min(Math.max(offset.length() * 0.55, 1.85), 3.4);
    offset.normalize().multiplyScalar(desiredDist);
    const target = new THREE.Vector3(point.x, Math.max(0.08, point.y), point.z);
    focusGoalRef.current = { target, camPos: target.clone().add(offset) };
  };

  const circuit = telemetry ? describeCircuit(telemetry) : null;
  const backup = circuit?.backup ?? null;
  const k1Closed = circuit?.relays[0];
  const k2Closed = circuit?.relays[1];
  const k3Closed = circuit?.relays[2];
  const lp1Lit = Boolean(circuit?.lamps[0]);
  const lp2Lit = Boolean(circuit?.lamps[1]);
  const b1 = telemetry?.b1 ?? 0;
  const b2 = telemetry?.b2 ?? 0;
  const hasTelemetry = Boolean(telemetry);
  const [lcd1, lcd2] = lcdLines(telemetry);

  useEffect(() => {
    focusGoalRef.current = null;
    const cfg = CAMERA_PRESETS[preset];
    camera.position.set(...cfg.pos);
    if (controlsRef.current) {
      controlsRef.current.target.set(...cfg.target);
      controlsRef.current.update();
    }
  }, [preset, camera]);

  const silkscreenTex = useMemo(() => createChassisSilkscreenTexture(), []);
  useEffect(() => () => silkscreenTex.dispose(), [silkscreenTex]);

  const relayTermTex = useMemo(() => createRelayTerminalTexture(), []);
  const relayPcbTex = useMemo(() => createRelayPcbTexture(), []);
  const unoPcbTex = useMemo(() => createUnoPcbTexture(), []);
  const buckPcbTex = useMemo(() => createBuckPcbTexture(), []);
  const hc05PcbTex = useMemo(() => createHc05PcbTexture(), []);
  const lcdPcbTex = useMemo(() => createLcdPcbTexture(), []);

  useEffect(() => () => {
    relayTermTex.dispose();
    relayPcbTex.dispose();
    unoPcbTex.dispose();
    buckPcbTex.dispose();
    hc05PcbTex.dispose();
    lcdPcbTex.dispose();
  }, [relayTermTex, relayPcbTex, unoPcbTex, buckPcbTex, hc05PcbTex, lcdPcbTex]);

  const { lcdCanvas, lcdTexture } = useMemo(() => {
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 144;
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    return { lcdCanvas: c, lcdTexture: t };
  }, []);
  useEffect(() => () => lcdTexture.dispose(), [lcdTexture]);

  useEffect(() => {
    const ctx = lcdCanvas.getContext('2d');
    if (ctx) {
      drawLcdCanvas(ctx, lcd1, lcd2, hasTelemetry, backup);
      lcdTexture.needsUpdate = true;
    }
  }, [lcdCanvas, lcdTexture, lcd1, lcd2, hasTelemetry, backup]);

  const rockerRef = useRef<THREE.Mesh | null>(null);
  const knob1Ref = useRef<THREE.Group | null>(null);
  const knob2Ref = useRef<THREE.Group | null>(null);
  const unoTxRef = useRef<THREE.MeshStandardMaterial | null>(null);
  const hc05LedRef = useRef<THREE.MeshStandardMaterial | null>(null);

  useFrame((state, delta) => {
    if (rockerRef.current) {
      rockerRef.current.rotation.z = THREE.MathUtils.lerp(
        rockerRef.current.rotation.z,
        hasTelemetry ? -0.22 : 0.34,
        Math.min(1, delta * 12),
      );
    }
    if (focusGoalRef.current && controlsRef.current) {
      const k = Math.min(1, delta * 8);
      controlsRef.current.target.lerp(focusGoalRef.current.target, k);
      camera.position.lerp(focusGoalRef.current.camPos, k);
      controlsRef.current.update();
      if (controlsRef.current.target.distanceTo(focusGoalRef.current.target) < 0.015) {
        focusGoalRef.current = null;
      }
    }
    if (keysHeldRef.current.size > 0 && controlsRef.current) {
      const held = keysHeldRef.current;
      const dx = (held.has('ArrowRight') || held.has('KeyD') ? 1 : 0) - (held.has('ArrowLeft') || held.has('KeyA') ? 1 : 0);
      const dz = (held.has('ArrowDown') || held.has('KeyS') ? 1 : 0) - (held.has('ArrowUp') || held.has('KeyW') ? 1 : 0);
      if (dx !== 0 || dz !== 0) {
        const forward = new THREE.Vector3();
        camera.getWorldDirection(forward);
        forward.y = 0;
        if (forward.lengthSq() > 1e-5) forward.normalize();
        const right = new THREE.Vector3().crossVectors(forward, new THREE.Vector3(0, 1, 0)).normalize();
        const step = Math.min(1, delta) * 3.4;
        const moveVec = right.multiplyScalar(dx * step).add(forward.multiplyScalar(-dz * step));
        controlsRef.current.target.add(moveVec);
        controlsRef.current.target.x = THREE.MathUtils.clamp(controlsRef.current.target.x, -4.5, 4.5);
        controlsRef.current.target.z = THREE.MathUtils.clamp(controlsRef.current.target.z, -2.9, 2.9);
        camera.position.add(moveVec);
        controlsRef.current.update();
      }
    }
    // Three.js +Y rotation is CCW looking from above; negative theta is CW.
    // Standard CW+ maps 0A->7:30 (+2.25 rad) to 5A->4:30 (-2.25 rad).
    // Hardware-matched CCW+ maps 0A->4:30 (-2.25 rad) to 5A->7:30 (+2.25 rad) if +5V/GND are reversed on physical pot.
    const toTargetAngle = (amps: number) => (matchHwPots ? -2.25 + (amps / 5) * 4.5 : 2.25 - (amps / 5) * 4.5);

    if (knob1Ref.current) {
      knob1Ref.current.rotation.y = THREE.MathUtils.lerp(knob1Ref.current.rotation.y, toTargetAngle(b1), Math.min(1, delta * 10));
    }
    if (knob2Ref.current) {
      knob2Ref.current.rotation.y = THREE.MathUtils.lerp(knob2Ref.current.rotation.y, toTargetAngle(b2), Math.min(1, delta * 10));
    }
    const pulse = hasTelemetry && Math.sin(state.clock.getElapsedTime() * 14) > 0.15;
    if (unoTxRef.current) unoTxRef.current.emissiveIntensity = pulse ? 3.2 : hasTelemetry ? 0.5 : 0;
    if (hc05LedRef.current) hc05LedRef.current.emissiveIntensity = hasTelemetry ? (Math.sin(state.clock.getElapsedTime() * 6) > 0 ? 3.5 : 0.8) : 0;
  });

  const makeHandlers = (id: string) => {
    const h = hoverComp(id);
    return {
      onHover: () => h.onPointerEnter({} as ReactPointerEvent),
      onUnhover: scheduleLeave,
      onSelect: () => h.onClick({ stopPropagation: () => {} } as React.MouseEvent),
    };
  };

  const btHandlers = makeHandlers('BT1');
  const swHandlers = makeHandlers('SW1');
  const u1Handlers = makeHandlers('U1');
  const u2Handlers = makeHandlers('U2');
  const rstHandlers = makeHandlers('U2.RST');
  const rv1Handlers = makeHandlers('RV1');
  const rv2Handlers = makeHandlers('RV2');
  const lcdHandlers = makeHandlers('LCD1');
  const lp1Handlers = makeHandlers('LP1');
  const lp2Handlers = makeHandlers('LP2');
  const k1Handlers = makeHandlers('K1');
  const k2Handlers = makeHandlers('K2');
  const k3Handlers = makeHandlers('K3');
  const hcHandlers = makeHandlers('HC-05');

  const branch1Thermal = k1Closed ? thermalWireColor('#f8fafc', physics.branch1Thermal) : '#ef4444';
  const branch2Thermal = k2Closed ? thermalWireColor('#f8fafc', physics.branch2Thermal) : '#ef4444';
  const lp1Color = backup === 1 ? '#22d3ee' : lp1Lit ? '#facc15' : '#eab308';
  const lp2Color = backup === 2 ? '#22d3ee' : lp2Lit ? '#facc15' : '#eab308';

  const anyLampOn = lp1Lit || lp2Lit;
  const totalLampA = physics.lamp1CurrentA + physics.lamp2CurrentA;

  return (
    <>
      <ambientLight intensity={0.66} />
      <directionalLight position={[5.6, 8.8, 5.2]} intensity={1.35} castShadow shadow-mapSize={[1024, 1024]} />
      <directionalLight position={[-5.2, 4.0, -4.0]} intensity={0.48} color="#93c5fd" />

      <OrbitControls
        ref={controlsRef}
        enableDamping
        dampingFactor={0.07}
        zoomToCursor
        enablePan
        panSpeed={1.25}
        screenSpacePanning={false}
        zoomSpeed={1.08}
        minDistance={1.15}
        maxDistance={13}
        maxPolarAngle={Math.PI * 0.47}
        mouseButtons={{
          LEFT: effectivePan ? THREE.MOUSE.PAN : THREE.MOUSE.ROTATE,
          MIDDLE: THREE.MOUSE.PAN,
          RIGHT: effectivePan ? THREE.MOUSE.ROTATE : THREE.MOUSE.PAN,
        }}
        touches={{
          ONE: effectivePan ? THREE.TOUCH.PAN : THREE.TOUCH.ROTATE,
          TWO: THREE.TOUCH.DOLLY_PAN,
        }}
        onChange={() => {
          const ctrl = controlsRef.current;
          if (!ctrl) return;
          ctrl.target.x = THREE.MathUtils.clamp(ctrl.target.x, -4.5, 4.5);
          ctrl.target.z = THREE.MathUtils.clamp(ctrl.target.z, -2.9, 2.9);
          ctrl.target.y = THREE.MathUtils.clamp(ctrl.target.y, 0, 1.4);
        }}
        onStart={() => { focusGoalRef.current = null; }}
      />

      {/* Spacious 8.8 x 5.6 Composite Chassis (Double-click anywhere to focus & zoom there) */}
      <group
        onDoubleClick={(e) => {
          e.stopPropagation();
          focusArea(e.point);
        }}
      >
      <mesh position={[0, -0.07, 0]} receiveShadow>
        <boxGeometry args={[BOARD_W, 0.14, BOARD_D]} />
        <meshStandardMaterial map={silkscreenTex} roughness={0.78} metalness={0.04} />
      </mesh>
      {[
        [-BOARD_W / 2 + 0.22, -BOARD_D / 2 + 0.22],
        [BOARD_W / 2 - 0.22, -BOARD_D / 2 + 0.22],
        [-BOARD_W / 2 + 0.22, BOARD_D / 2 - 0.22],
        [BOARD_W / 2 - 0.22, BOARD_D / 2 - 0.22],
      ].map(([sx, sz], i) => (
        <mesh key={i} position={[sx, 0.01, sz]}>
          <cylinderGeometry args={[0.055, 0.055, 0.02, 12]} />
          <meshStandardMaterial color="#cbd5e1" metalness={0.85} roughness={0.25} />
        </mesh>
      ))}

      {/* ================= 1. BT1 (3x18650 Battery Pack) ================= */}
      <group
        position={[BT1_X, 0, BT1_Z]}
        onPointerOver={(e) => { e.stopPropagation(); btHandlers.onHover(); }}
        onPointerOut={(e) => { e.stopPropagation(); btHandlers.onUnhover(); }}
        onClick={(e) => { e.stopPropagation(); btHandlers.onSelect(); }}
      >
        <mesh position={[0, 0.09, 0]} castShadow receiveShadow>
          <boxGeometry args={[1.24, 0.18, 0.88]} />
          <meshStandardMaterial color="#18181b" roughness={0.6} emissive={activeData?.id === 'BT1' ? '#f59e0b' : '#000000'} emissiveIntensity={activeData?.id === 'BT1' ? 0.35 : 0} />
        </mesh>
        {[-0.24, 0, 0.24].map((cz, i) => (
          <group key={i} position={[0, 0.18, cz]}>
            <mesh rotation={[0, 0, Math.PI / 2]} castShadow>
              <cylinderGeometry args={[0.105, 0.105, 1.08, 22]} />
              <meshStandardMaterial color="#9333ea" roughness={0.26} metalness={0.24} />
            </mesh>
            {/* White insulator ring & + nipple button */}
            <mesh position={[0.535, 0, 0]} rotation={[0, 0, Math.PI / 2]}>
              <cylinderGeometry args={[0.09, 0.09, 0.02, 16]} />
              <meshStandardMaterial color="#f8fafc" roughness={0.4} />
            </mesh>
            <mesh position={[0.56, 0, 0]} rotation={[0, 0, Math.PI / 2]}>
              <cylinderGeometry args={[0.045, 0.045, 0.04, 12]} />
              <meshStandardMaterial color="#e2e8f0" metalness={0.92} roughness={0.18} />
            </mesh>
            {/* Nickel - contact spring plate */}
            <mesh position={[-0.56, 0, 0]} rotation={[0, 0, Math.PI / 2]}>
              <cylinderGeometry args={[0.065, 0.065, 0.03, 12]} />
              <meshStandardMaterial color="#94a3b8" metalness={0.88} roughness={0.25} />
            </mesh>
          </group>
        ))}
        <mesh position={[0, 0.16, 0]}>
          <boxGeometry args={[0.06, 0.24, 0.9]} />
          <meshStandardMaterial color="#e2e8f0" roughness={0.45} />
        </mesh>
      </group>

      {/* ================= 2. SW1 (KCD1 Rocker Switch) ================= */}
      <group
        position={[SW1_X, 0, SW1_Z]}
        onPointerOver={(e) => { e.stopPropagation(); swHandlers.onHover(); }}
        onPointerOut={(e) => { e.stopPropagation(); swHandlers.onUnhover(); }}
        onClick={(e) => { e.stopPropagation(); swHandlers.onSelect(); }}
      >
        <mesh position={[0, 0.08, 0]} castShadow>
          <boxGeometry args={[0.44, 0.16, 0.28]} />
          <meshStandardMaterial color="#18181b" roughness={0.55} />
        </mesh>
        <mesh ref={rockerRef} position={[0, 0.17, 0]} castShadow>
          <boxGeometry args={[0.32, 0.07, 0.2]} />
          <meshStandardMaterial color={hasTelemetry ? '#27272a' : '#52525b'} roughness={0.4} emissive={hasTelemetry ? '#f59e0b' : '#000000'} emissiveIntensity={hasTelemetry ? 0.25 : 0} />
        </mesh>
      </group>

      {/* ================= 3. U1 (LM2596 Buck Converter + 4 Corner Pads) ================= */}
      <group
        position={[U1_X, 0, U1_Z]}
        onPointerOver={(e) => { e.stopPropagation(); u1Handlers.onHover(); }}
        onPointerOut={(e) => { e.stopPropagation(); u1Handlers.onUnhover(); }}
        onClick={(e) => { e.stopPropagation(); u1Handlers.onSelect(); }}
      >
        <mesh position={[0, 0.025, 0]} castShadow receiveShadow>
          <boxGeometry args={[0.96, 0.05, 0.54]} />
          <meshStandardMaterial map={buckPcbTex} roughness={0.48} emissive={activeData?.id === 'U1' ? '#10b981' : '#000000'} emissiveIntensity={activeData?.id === 'U1' ? 0.35 : 0} />
        </mesh>
        {/* Corner Solder Pads: IN+=[-0.42,-0.17], IN-=[-0.42,+0.17], OUT+=[+0.42,-0.17], OUT-=[+0.42,+0.17] */}
        {[[-0.42, -0.17], [-0.42, 0.17], [0.42, -0.17], [0.42, 0.17]].map(([px, pz], i) => (
          <mesh key={i} position={[px, 0.053, pz]}>
            <cylinderGeometry args={[0.04, 0.04, 0.01, 12]} />
            <meshStandardMaterial color="#facc15" metalness={0.92} roughness={0.2} />
          </mesh>
        ))}
        {/* Electrolytic Capacitors with Polarity Stripe */}
        {[-0.28, 0.28].map((cx, i) => (
          <group key={i} position={[cx, 0.13, 0.04]}>
            <mesh castShadow>
              <cylinderGeometry args={[0.085, 0.085, 0.17, 20]} />
              <meshStandardMaterial color="#cbd5e1" metalness={0.88} roughness={0.2} />
            </mesh>
            <mesh position={[-0.042, 0.086, 0]} rotation={[-Math.PI / 2, 0, 0]}>
              <circleGeometry args={[0.036, 12, -Math.PI / 2, Math.PI]} />
              <meshBasicMaterial color="#1e293b" />
            </mesh>
          </group>
        ))}
        {/* Toroid/Shielded 330 Inductor + LM2596 Heatsink + Multi-turn Trimpot Brass Screw */}
        <mesh position={[0.14, 0.105, -0.08]} castShadow>
          <boxGeometry args={[0.2, 0.12, 0.2]} />
          <meshStandardMaterial color="#1e293b" roughness={0.62} />
        </mesh>
        <mesh position={[-0.1, 0.08, -0.05]}>
          <boxGeometry args={[0.18, 0.06, 0.18]} />
          <meshStandardMaterial color="#0f172a" roughness={0.4} />
        </mesh>
        {[-0.14, -0.1, -0.06].map((fx, i) => (
          <mesh key={i} position={[fx, 0.17, -0.06]} castShadow>
            <boxGeometry args={[0.015, 0.14, 0.16]} />
            <meshStandardMaterial color="#e2e8f0" metalness={0.9} roughness={0.2} />
          </mesh>
        ))}
        <mesh position={[0.04, 0.085, 0.14]}>
          <boxGeometry args={[0.16, 0.07, 0.09]} />
          <meshStandardMaterial color="#2563eb" roughness={0.4} />
        </mesh>
        <mesh position={[0.1, 0.124, 0.14]}>
          <cylinderGeometry args={[0.016, 0.016, 0.012, 12]} />
          <meshStandardMaterial color="#eab308" metalness={0.92} roughness={0.2} />
        </mesh>
        <mesh position={[0.35, 0.065, -0.12]}>
          <sphereGeometry args={[0.024, 10, 10]} />
          <meshStandardMaterial color="#ef4444" emissive={hasTelemetry ? '#ef4444' : '#000000'} emissiveIntensity={hasTelemetry ? 3 : 0} />
        </mesh>
      </group>

      {/* ================= 4. U2 (Detailed Arduino Uno R3) ================= */}
      <group
        position={[U2_X, 0, U2_Z]}
        onPointerOver={(e) => { e.stopPropagation(); u2Handlers.onHover(); }}
        onPointerOut={(e) => { e.stopPropagation(); u2Handlers.onUnhover(); }}
        onClick={(e) => { e.stopPropagation(); u2Handlers.onSelect(); }}
      >
        <mesh position={[0, 0.04, 0]} castShadow receiveShadow>
          <boxGeometry args={[1.38, 0.05, 1.0]} />
          <meshStandardMaterial map={unoPcbTex} roughness={0.42} metalness={0.08} emissive={activeData?.id === 'U2' ? '#38bdf8' : '#000000'} emissiveIntensity={activeData?.id === 'U2' ? 0.25 : 0} />
        </mesh>
        {/* USB-B Stainless Housing + Dark Inner Tongue */}
        <mesh position={[-0.56, 0.145, -0.25]} castShadow>
          <boxGeometry args={[0.28, 0.16, 0.24]} />
          <meshStandardMaterial color="#cbd5e1" metalness={0.92} roughness={0.18} />
        </mesh>
        <mesh position={[-0.702, 0.145, -0.25]}>
          <boxGeometry args={[0.01, 0.1, 0.16]} />
          <meshStandardMaterial color="#0f172a" roughness={0.7} />
        </mesh>
        <mesh position={[-0.54, 0.135, 0.28]} castShadow>
          <boxGeometry args={[0.26, 0.14, 0.18]} />
          <meshStandardMaterial color="#0f172a" roughness={0.55} />
        </mesh>
        <mesh position={[-0.28, 0.075, -0.2]}>
          <boxGeometry args={[0.12, 0.025, 0.12]} />
          <meshStandardMaterial color="#111827" roughness={0.45} />
        </mesh>
        <mesh position={[-0.28, 0.08, 0.12]}>
          <boxGeometry args={[0.14, 0.035, 0.1]} />
          <meshStandardMaterial color="#111827" roughness={0.45} />
        </mesh>
        <mesh position={[0.14, 0.11, -0.43]} castShadow>
          <boxGeometry args={[0.94, 0.11, 0.075]} />
          <meshStandardMaterial color="#0f172a" roughness={0.48} />
        </mesh>
        <mesh position={[0.18, 0.11, 0.43]} castShadow>
          <boxGeometry args={[0.88, 0.11, 0.075]} />
          <meshStandardMaterial color="#0f172a" roughness={0.48} />
        </mesh>
        {/* Silver Pin Header Sockets & 28 DIP Pins */}
        <mesh position={[0.58, 0.09, -0.02]}>
          <boxGeometry args={[0.09, 0.06, 0.14]} />
          <meshStandardMaterial color="#1e293b" roughness={0.5} />
        </mesh>
        <mesh position={[0.2, 0.095, 0.14]} castShadow>
          <boxGeometry args={[0.72, 0.075, 0.18]} />
          <meshStandardMaterial color="#111827" roughness={0.52} />
        </mesh>
        {Array.from({ length: 14 }, (_, i) => -0.11 + i * 0.048).map((px, idx) => (
          <group key={idx}>
            <mesh position={[px, 0.085, 0.035]}>
              <boxGeometry args={[0.018, 0.04, 0.03]} />
              <meshStandardMaterial color="#cbd5e1" metalness={0.9} roughness={0.2} />
            </mesh>
            <mesh position={[px, 0.085, 0.245]}>
              <boxGeometry args={[0.018, 0.04, 0.03]} />
              <meshStandardMaterial color="#cbd5e1" metalness={0.9} roughness={0.2} />
            </mesh>
          </group>
        ))}
        <mesh position={[-0.18, 0.09, -0.04]}>
          <boxGeometry args={[0.18, 0.055, 0.08]} />
          <meshStandardMaterial color="#e2e8f0" metalness={0.92} roughness={0.18} />
        </mesh>
        {/* Tactile Reset Switch (U2.RST) */}
        <group
          position={[-0.5, 0.08, -0.4]}
          onPointerOver={(e) => { e.stopPropagation(); rstHandlers.onHover(); }}
          onPointerOut={(e) => { e.stopPropagation(); rstHandlers.onUnhover(); }}
          onClick={(e) => { e.stopPropagation(); rstHandlers.onSelect(); }}
        >
          <mesh>
            <boxGeometry args={[0.12, 0.04, 0.1]} />
            <meshStandardMaterial color="#cbd5e1" metalness={0.72} roughness={0.28} />
          </mesh>
          <mesh position={[0, 0.032, 0]}>
            <cylinderGeometry args={[0.028, 0.028, 0.032, 12]} />
            <meshStandardMaterial color="#dc2626" roughness={0.38} />
          </mesh>
        </group>
        {/* ON, L, TX SMD LEDs */}
        <mesh position={[0.42, 0.072, -0.22]}>
          <sphereGeometry args={[0.022, 10, 10]} />
          <meshStandardMaterial color="#22c55e" emissive={hasTelemetry ? '#22c55e' : '#000000'} emissiveIntensity={hasTelemetry ? 3 : 0} />
        </mesh>
        <mesh position={[-0.08, 0.072, -0.22]}>
          <sphereGeometry args={[0.022, 10, 10]} />
          <meshStandardMaterial color="#f59e0b" emissive={backup ? '#f59e0b' : '#000000'} emissiveIntensity={backup ? 3 : 0} />
        </mesh>
        <mesh position={[0.18, 0.072, -0.22]}>
          <sphereGeometry args={[0.022, 10, 10]} />
          <meshStandardMaterial ref={unoTxRef} color="#38bdf8" emissive="#38bdf8" emissiveIntensity={0} />
        </mesh>
      </group>

      {/* ================= 5. RV1 & RV2 (Spaced Branch Pots + Safe/Trip Scale Arcs) ================= */}
      {[
        { id: 'RV1', x: RV1_X, amps: b1, handlers: rv1Handlers, ref: knob1Ref },
        { id: 'RV2', x: RV2_X, amps: b2, handlers: rv2Handlers, ref: knob2Ref },
      ].map(({ id, x, amps, handlers, ref }) => {
        const over = hasTelemetry && amps > 3;
        return (
          <group
            key={id}
            position={[x, 0, RV_Z]}
            onPointerOver={(e) => { e.stopPropagation(); handlers.onHover(); }}
            onPointerOut={(e) => { e.stopPropagation(); handlers.onUnhover(); }}
            onClick={(e) => { e.stopPropagation(); handlers.onSelect(); }}
          >
            {/* Graduated Arc Bezel on Chassis (Flips cleanly when Match HW CCW+ is active!) */}
            <group scale={[matchHwPots ? -1 : 1, 1, 1]}>
              {/* Overcurrent trip zone arc (3.0 A .. 5.0 A: 4:30 back to ~1 o'clock in CCW ring coords) */}
              <mesh position={[0, 0.009, 0]} rotation={[-Math.PI / 2, 0, Math.PI / 2 - 2.25]}>
                <ringGeometry args={[0.25, 0.295, 16, 1, 0, 1.8]} />
                <meshBasicMaterial color="#ef4444" side={THREE.DoubleSide} />
              </mesh>
              {/* Safe zone arc (0.0 A .. 3.0 A: ~1 o'clock back to 7:30 in CCW ring coords) */}
              <mesh position={[0, 0.008, 0]} rotation={[-Math.PI / 2, 0, Math.PI / 2 - 2.25 + 1.8]}>
                <ringGeometry args={[0.25, 0.295, 24, 1, 0, 2.7]} />
                <meshBasicMaterial color={hasTelemetry ? '#10b981' : '#64748b'} side={THREE.DoubleSide} />
              </mesh>
            </group>

            <mesh position={[0, 0.035, 0]} castShadow>
              <boxGeometry args={[0.46, 0.07, 0.46]} />
              <meshStandardMaterial color="#78350f" roughness={0.65} />
            </mesh>
            {[-0.14, 0, 0.14].map((lx, idx) => (
              <mesh key={idx} position={[lx, 0.04, 0.26]}>
                <boxGeometry args={[0.04, 0.03, 0.11]} />
                <meshStandardMaterial color="#cbd5e1" metalness={0.85} roughness={0.25} />
              </mesh>
            ))}
            <mesh position={[0, 0.085, 0]} castShadow>
              <cylinderGeometry args={[0.2, 0.2, 0.08, 22]} />
              <meshStandardMaterial color="#94a3b8" metalness={0.85} roughness={0.24} />
            </mesh>
            {/* Hexagonal Brass Shaft Locknut */}
            <mesh position={[0, 0.128, 0]}>
              <cylinderGeometry args={[0.135, 0.135, 0.028, 6]} />
              <meshStandardMaterial color="#d97706" metalness={0.88} roughness={0.22} />
            </mesh>
            <group ref={ref} position={[0, 0.185, 0]}>
              <mesh castShadow>
                <cylinderGeometry args={[0.145, 0.165, 0.14, 16]} />
                <meshStandardMaterial
                  color="#18181b"
                  roughness={0.45}
                  emissive={over ? '#ef4444' : activeData?.id === id ? '#3b82f6' : '#000000'}
                  emissiveIntensity={over ? 0.45 : activeData?.id === id ? 0.35 : 0}
                />
              </mesh>
              {/* Knurled Fluted Top Cap Accent */}
              <mesh position={[0, 0.071, 0]}>
                <cylinderGeometry args={[0.115, 0.115, 0.01, 24]} />
                <meshStandardMaterial color="#27272a" roughness={0.55} />
              </mesh>
              {/* Crisp White Knob Pointer Bar pointing toward -Z at rotation.y = 0 */}
              <mesh position={[0, 0.078, -0.072]}>
                <boxGeometry args={[0.026, 0.016, 0.13]} />
                <meshStandardMaterial color={over ? '#fca5a5' : '#f8fafc'} emissive={over ? '#ef4444' : '#ffffff'} emissiveIntensity={0.45} />
              </mesh>
            </group>
          </group>
        );
      })}

      {/* ================= 6. LCD1 (Live CanvasTexture 16x2 Backlit LCD) ================= */}
      <group
        position={[LCD_X, 0, LCD_Z]}
        onPointerOver={(e) => { e.stopPropagation(); lcdHandlers.onHover(); }}
        onPointerOut={(e) => { e.stopPropagation(); lcdHandlers.onUnhover(); }}
        onClick={(e) => { e.stopPropagation(); lcdHandlers.onSelect(); }}
      >
        <mesh position={[0, 0.025, 0]} castShadow receiveShadow>
          <boxGeometry args={[1.64, 0.05, 0.7]} />
          <meshStandardMaterial map={lcdPcbTex} roughness={0.5} />
        </mesh>
        <mesh position={[0, 0.09, 0]} castShadow>
          <boxGeometry args={[1.4, 0.09, 0.5]} />
          <meshStandardMaterial color="#0f172a" roughness={0.38} metalness={0.3} />
        </mesh>
        <mesh position={[0, 0.138, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <planeGeometry args={[1.26, 0.38]} />
          <meshBasicMaterial map={lcdTexture} />
        </mesh>
        {/* Black 4-Pin I2C Header Shroud + Gold Pins on Right Edge (GND, VCC, SDA, SCL) */}
        <mesh position={[0.84, 0.055, 0]}>
          <boxGeometry args={[0.055, 0.04, 0.32]} />
          <meshStandardMaterial color="#18181b" roughness={0.5} />
        </mesh>
        {[-0.12, -0.04, 0.04, 0.12].map((pz, idx) => (
          <mesh key={idx} position={[0.84, 0.075, pz]}>
            <cylinderGeometry args={[0.015, 0.015, 0.045, 8]} />
            <meshStandardMaterial color="#facc15" metalness={0.92} roughness={0.18} />
          </mesh>
        ))}
      </group>

      {/* ================= 7. LP1 & LP2 COB LEDs ================= */}
      {[
        { id: 'LP1', x: LP1_X, lit: lp1Lit, color: lp1Color, handlers: lp1Handlers },
        { id: 'LP2', x: LP2_X, lit: lp2Lit, color: lp2Color, handlers: lp2Handlers },
      ].map(({ id, x, lit, color, handlers }) => (
        <group
          key={id}
          position={[x, 0, LP_Z]}
          onPointerOver={(e) => { e.stopPropagation(); handlers.onHover(); }}
          onPointerOut={(e) => { e.stopPropagation(); handlers.onUnhover(); }}
          onClick={(e) => { e.stopPropagation(); handlers.onSelect(); }}
        >
          <mesh position={[0, 0.025, 0]} castShadow receiveShadow>
            <boxGeometry args={[0.74, 0.045, 0.62]} />
            <meshStandardMaterial color="#f8fafc" roughness={0.35} />
          </mesh>
          <mesh position={[-0.31, 0.052, 0]}>
            <cylinderGeometry args={[0.042, 0.042, 0.014, 12]} />
            <meshStandardMaterial color="#94a3b8" metalness={0.92} roughness={0.2} />
          </mesh>
          <mesh position={[0.31, 0.052, 0]}>
            <cylinderGeometry args={[0.042, 0.042, 0.014, 12]} />
            <meshStandardMaterial color="#facc15" metalness={0.92} roughness={0.2} />
          </mesh>
          {/* Reflector Rim Ring Around COB Phosphor Emitter */}
          <mesh position={[0, 0.051, 0]} rotation={[-Math.PI / 2, 0, 0]}>
            <ringGeometry args={[0.175, 0.215, 28]} />
            <meshStandardMaterial color="#cbd5e1" roughness={0.35} metalness={0.35} />
          </mesh>
          <mesh position={[0, 0.055, 0]} rotation={[-Math.PI / 2, 0, 0]}>
            <circleGeometry args={[0.175, 28]} />
            <meshStandardMaterial color={color} emissive={lit ? color : '#000000'} emissiveIntensity={lit ? 2.6 : 0} />
          </mesh>
          {lit && (
            <>
              <mesh position={[0, 0.1, 0]}>
                <sphereGeometry args={[0.26, 16, 16]} />
                <meshBasicMaterial color={color} transparent opacity={0.22} depthWrite={false} />
              </mesh>
              <pointLight position={[0, 0.42, 0]} color={color} intensity={1.9} distance={2.7} decay={2} />
            </>
          )}
        </group>
      ))}

      {/* ================= 8. HC-05 Bluetooth SPP Module (D11 to RXD, TXD to D10) ================= */}
      <group
        position={[HC05_X, 0, HC05_Z]}
        onPointerOver={(e) => { e.stopPropagation(); hcHandlers.onHover(); }}
        onPointerOut={(e) => { e.stopPropagation(); hcHandlers.onUnhover(); }}
        onClick={(e) => { e.stopPropagation(); hcHandlers.onSelect(); }}
      >
        <mesh position={[0, 0.03, 0]} castShadow receiveShadow>
          <boxGeometry args={[0.76, 0.04, 0.42]} />
          <meshStandardMaterial map={hc05PcbTex} roughness={0.46} />
        </mesh>
        <mesh position={[0.04, 0.06, 0]}>
          <boxGeometry args={[0.58, 0.06, 0.36]} />
          <meshPhysicalMaterial color="#38bdf8" transparent opacity={0.22} roughness={0.18} clearcoat={0.75} depthWrite={false} />
        </mesh>
        {/* 4-Pin Male Header Shroud & Gold Pins */}
        <mesh position={[-0.36, 0.055, 0]}>
          <boxGeometry args={[0.055, 0.04, 0.32]} />
          <meshStandardMaterial color="#18181b" roughness={0.5} />
        </mesh>
        {[-0.11, -0.03, 0.05, 0.13].map((pz, idx) => (
          <mesh key={idx} position={[-0.39, 0.055, pz]} rotation={[0, 0, Math.PI / 2]}>
            <cylinderGeometry args={[0.014, 0.014, 0.05, 8]} />
            <meshStandardMaterial color="#facc15" metalness={0.92} roughness={0.18} />
          </mesh>
        ))}
        <mesh position={[-0.14, 0.065, -0.1]}>
          <sphereGeometry args={[0.024, 10, 10]} />
          <meshStandardMaterial ref={hc05LedRef} color="#22d3ee" emissive="#22d3ee" emissiveIntensity={0} />
        </mesh>
      </group>

      {/* ================= 9. K1 (#1), K2 (#2), K3 (BACK UP) HW-307 RELAYS ================= */}
      <RelayCube3D
        position={[K1_X, 0, K_Z]}
        label="K1"
        sublabel="D4 BREAKER"
        closed={k1Closed}
        powered={hasTelemetry}
        carryingCurrent={Boolean(k1Closed)}
        isTie={false}
        xray={xray}
        sparkKey={sparkKeys[0]}
        highlighted={activeData?.id === 'K1'}
        terminalTex={relayTermTex}
        pcbTex={relayPcbTex}
        {...k1Handlers}
      />
      <RelayCube3D
        position={[K2_X, 0, K_Z]}
        label="K2"
        sublabel="D5 BREAKER"
        closed={k2Closed}
        powered={hasTelemetry}
        carryingCurrent={Boolean(k2Closed)}
        isTie={false}
        xray={xray}
        sparkKey={sparkKeys[1]}
        highlighted={activeData?.id === 'K2'}
        terminalTex={relayTermTex}
        pcbTex={relayPcbTex}
        {...k2Handlers}
      />
      <RelayCube3D
        position={[K3_X, 0, K_Z]}
        label="K3 · TIE"
        sublabel="D6 BACK UP"
        closed={k3Closed}
        powered={hasTelemetry}
        carryingCurrent={Boolean(backup)}
        isTie
        xray={xray}
        sparkKey={0}
        highlighted={activeData?.id === 'K3'}
        terminalTex={relayTermTex}
        pcbTex={relayPcbTex}
        {...k3Handlers}
      />

      {/* ================= 10. SPACED, NON-COLLIDING ORTHOGONAL WIRING ================= */}

      {/* A. BT1 (+ & -) -> SW1 & LM2596 IN- */}
      <JumperWire3D
        points={[[BT1_X + 0.62, 0.16, BT1_Z], [SW1_X - 0.38, 0.16, BT1_Z], [SW1_X - 0.38, 0.1, SW1_Z], [SW1_X - 0.22, 0.1, SW1_Z]]}
        color="#f59e0b"
        flow={hasTelemetry}
        energized
        current={1.4 + totalLampA}
        highlighted={activeData?.net === 'vb'}
      />
      <JumperWire3D
        points={[[BT1_X - 0.62, 0.16, BT1_Z], [BT1_X - 0.62, 0.05, -2.38], [U1_X - 0.42, 0.05, -2.38], [U1_X - 0.42, 0.05, U1_Z + 0.17]]}
        color="#334155"
        flow={anyLampOn}
        reverse
        energized={hasTelemetry}
        current={totalLampA}
        highlighted={activeData?.net === 'gnd'}
      />

      {/* B. SW1.OUT -> LM2596 IN+, Arduino VIN, & +VB Supply Bus to K1.NO <-> K2.NO */}
      <JumperWire3D
        points={[[SW1_X + 0.22, 0.1, SW1_Z], [U1_X - 0.42, 0.1, SW1_Z], [U1_X - 0.42, 0.06, U1_Z - 0.17]]}
        color="#f59e0b"
        flow={hasTelemetry}
        energized={hasTelemetry}
        current={1.2}
        highlighted={activeData?.net === 'vb'}
      />
      {/* SW1.OUT -> Arduino VIN along dedicated outer back corridor z = -2.34 */}
      <JumperWire3D
        points={[[SW1_X + 0.22, 0.1, SW1_Z], [SW1_X + 0.22, 0.06, -2.34], [-0.26, 0.06, -2.34], [-0.26, 0.06, -0.74], [U2_X + 0.08, 0.06, -0.74], [U2_X + 0.08, 0.14, U2_Z + 0.43]]}
        color="#f59e0b"
        flow={hasTelemetry}
        energized={hasTelemetry}
        current={0.9}
        highlighted={activeData?.net === 'vb'}
      />
      {/* SW1 +VB -> K1.NO via clean aisle x = -0.44, z = 0.24 -> x = 1.12 -> z = 1.54 -> K1.NO (Active whenever K1 OR K2 closes!) */}
      <JumperWire3D
        points={[[SW1_X + 0.22, 0.1, SW1_Z], [-0.44, 0.075, -2.14], [-0.44, 0.075, 0.24], [1.12, 0.075, 0.24], [1.12, 0.075, 1.54], [K1_X - 0.14, 0.075, 1.54], [K1_X - 0.14, 0.21, K_TERM_Z]]}
        color={!hasTelemetry ? '#d97706' : anyLampOn ? '#f59e0b' : '#ef4444'}
        flow={anyLampOn}
        energized={hasTelemetry}
        current={anyLampOn ? totalLampA + 0.8 : 0}
        highlighted={activeData?.net === 'vb'}
      />
      {/* Parallel Relay +VB Jumper: K1.NO <-> K2.NO (Carries current whenever K2 is closed, including Backup 1!) */}
      <JumperWire3D
        points={[[K1_X - 0.14, 0.21, K_TERM_Z], [K1_X - 0.14, 0.15, 1.62], [K2_X - 0.14, 0.15, 1.62], [K2_X - 0.14, 0.21, K_TERM_Z]]}
        color={!hasTelemetry ? '#d97706' : k2Closed ? '#f59e0b' : '#ef4444'}
        flow={Boolean(k2Closed)}
        energized={hasTelemetry}
        current={backup === 1 ? b2 + b1 : b2}
        highlighted={activeData?.net === 'vb'}
      />

      {/* C. LP1- & LP2- GND Return Bus -> straight up far-left corridor x=-4.02 directly to LM2596 IN-/GND */}
      <JumperWire3D
        points={[[LP2_X - 0.31, 0.06, LP_Z], [LP2_X - 0.31, 0.045, 1.94], [LP1_X - 0.31, 0.045, 1.94], [LP1_X - 0.31, 0.06, LP_Z]]}
        color="#334155"
        flow={lp2Lit}
        energized={hasTelemetry}
        current={lp2Lit ? 1.2 : 0}
        highlighted={activeData?.net === 'gnd'}
      />
      <JumperWire3D
        points={[[LP1_X - 0.31, 0.06, LP_Z], [-4.02, 0.045, LP_Z], [-4.02, 0.045, -0.78], [U1_X - 0.42, 0.045, -0.78], [U1_X - 0.42, 0.05, U1_Z + 0.17]]}
        color="#334155"
        flow={anyLampOn}
        energized={hasTelemetry}
        current={anyLampOn ? totalLampA + 0.6 : 0}
        highlighted={activeData?.net === 'gnd'}
      />

      {/* D. LM2596 +5V (x=-0.58) & GND (x=-0.68) Spine Lanes (Separated cleanly from +VB x=-0.44!) */}
      {/* 1. Buck +5V / GND -> HC-05 VCC (-0.11) & GND (-0.03) pins */}
      <JumperWire3D
        points={[[U1_X + 0.42, 0.06, U1_Z - 0.17], [-0.58, 0.065, -1.43], [-0.58, 0.065, HC05_Z - 0.11], [HC05_X - 0.4, 0.055, HC05_Z - 0.11]]}
        color="#10b981"
        flow={hasTelemetry}
        energized={hasTelemetry}
        current={0.5}
        highlighted={activeData?.net === '5v'}
      />
      <JumperWire3D
        points={[[U1_X + 0.42, 0.06, U1_Z + 0.17], [-0.68, 0.045, -1.09], [-0.68, 0.045, HC05_Z - 0.03], [HC05_X - 0.4, 0.055, HC05_Z - 0.03]]}
        color="#334155"
        flow={false}
        energized={hasTelemetry}
        current={0.5}
        highlighted={activeData?.net === 'gnd'}
      />
      {/* 2. Buck +5V / GND -> LCD1 right-edge I2C pins (short orthogonal stubs) */}
      <JumperWire3D
        points={[[-0.58, 0.065, 0.1], [LCD_X + 0.84, 0.065, 0.1], [LCD_X + 0.84, 0.06, LCD_Z - 0.04]]}
        color="#10b981"
        flow={hasTelemetry}
        energized={hasTelemetry}
        current={0.4}
        highlighted={activeData?.net === '5v'}
      />
      <JumperWire3D
        points={[[-0.68, 0.045, 0.02], [LCD_X + 0.84, 0.045, 0.02], [LCD_X + 0.84, 0.06, LCD_Z - 0.12]]}
        color="#334155"
        flow={false}
        energized={hasTelemetry}
        current={0.4}
        highlighted={activeData?.net === 'gnd'}
      />
      {/* 3. Buck +5V / GND -> Relays K1 -> K2 -> K3 Parallel Coils */}
      <JumperWire3D
        points={[[-0.58, 0.065, 0.36], [K1_X - 0.13, 0.065, 0.36], [K1_X - 0.13, 0.06, K_HDR_Z]]}
        color="#10b981"
        flow={hasTelemetry}
        energized={hasTelemetry}
        current={0.6}
        highlighted={activeData?.net === '5v'}
      />
      <JumperWire3D
        points={[[K1_X - 0.13, 0.06, K_HDR_Z], [K1_X + 0.25, 0.065, 0.36], [K2_X - 0.13, 0.065, 0.36], [K2_X - 0.13, 0.06, K_HDR_Z]]}
        color="#10b981"
        flow={hasTelemetry}
        energized={hasTelemetry}
        current={0.6}
        highlighted={activeData?.net === '5v'}
      />
      <JumperWire3D
        points={[[K2_X - 0.13, 0.06, K_HDR_Z], [K2_X + 0.25, 0.065, 0.36], [K3_X - 0.13, 0.065, 0.36], [K3_X - 0.13, 0.06, K_HDR_Z]]}
        color="#10b981"
        flow={hasTelemetry}
        energized={hasTelemetry}
        current={0.6}
        highlighted={activeData?.net === '5v'}
      />
      <JumperWire3D
        points={[[-0.68, 0.045, 0.29], [K1_X + 0.13, 0.045, 0.29], [K1_X + 0.13, 0.06, K_HDR_Z]]}
        color="#334155"
        flow={false}
        energized={hasTelemetry}
        current={0.5}
        highlighted={activeData?.net === 'gnd'}
      />
      <JumperWire3D
        points={[[K1_X + 0.13, 0.06, K_HDR_Z], [K1_X + 0.45, 0.045, 0.29], [K2_X + 0.13, 0.045, 0.29], [K2_X + 0.13, 0.06, K_HDR_Z]]}
        color="#334155"
        flow={false}
        energized={hasTelemetry}
        current={0.5}
        highlighted={activeData?.net === 'gnd'}
      />
      <JumperWire3D
        points={[[K2_X + 0.13, 0.06, K_HDR_Z], [K2_X + 0.45, 0.045, 0.29], [K3_X + 0.13, 0.045, 0.29], [K3_X + 0.13, 0.06, K_HDR_Z]]}
        color="#334155"
        flow={false}
        energized={hasTelemetry}
        current={0.5}
        highlighted={activeData?.net === 'gnd'}
      />

      {/* E. RV1 & RV2 Potentiometer 3-Wire Harnesses (Spaced z-lanes: -0.68 5V, -0.80 RV1, -0.90 RV2, -0.56 GND) */}
      <JumperWire3D
        points={[[U2_X - 0.12, 0.14, U2_Z + 0.43], [U2_X - 0.12, 0.065, -0.68], [RV1_X - 0.14, 0.065, -0.68], [RV1_X - 0.14, 0.04, RV_Z + 0.28]]}
        color="#10b981"
        flow={false}
        energized={hasTelemetry}
        current={0.3}
        highlighted={activeData?.net === '5v'}
      />
      <JumperWire3D
        points={[[RV1_X - 0.14, 0.04, RV_Z + 0.28], [RV1_X - 0.14, 0.065, -0.68], [RV2_X - 0.14, 0.065, -0.68], [RV2_X - 0.14, 0.04, RV_Z + 0.28]]}
        color="#10b981"
        flow={false}
        energized={hasTelemetry}
        current={0.3}
        highlighted={activeData?.net === '5v'}
      />
      <JumperWire3D
        points={[[RV1_X, 0.04, RV_Z + 0.28], [RV1_X, 0.09, -0.82], [U2_X + 0.24, 0.09, -0.82], [U2_X + 0.24, 0.14, U2_Z + 0.43]]}
        color="#f8fafc"
        flow={false}
        energized={hasTelemetry}
        current={0.4}
        highlighted={activeData?.net === 'rv1'}
      />
      <JumperWire3D
        points={[[RV2_X, 0.04, RV_Z + 0.28], [RV2_X, 0.09, -0.92], [U2_X + 0.34, 0.09, -0.92], [U2_X + 0.34, 0.14, U2_Z + 0.43]]}
        color="#f8fafc"
        flow={false}
        energized={hasTelemetry}
        current={0.4}
        highlighted={activeData?.net === 'rv2'}
      />
      <JumperWire3D
        points={[[RV2_X + 0.14, 0.04, RV_Z + 0.28], [RV2_X + 0.14, 0.045, -0.56], [RV1_X + 0.14, 0.045, -0.56], [RV1_X + 0.14, 0.04, RV_Z + 0.28]]}
        color="#334155"
        flow={false}
        energized={hasTelemetry}
        current={0.3}
        highlighted={activeData?.net === 'gnd'}
      />
      <JumperWire3D
        points={[[RV1_X + 0.14, 0.04, RV_Z + 0.28], [RV1_X + 0.14, 0.045, -0.56], [U2_X - 0.02, 0.045, -0.56], [U2_X - 0.02, 0.14, U2_Z + 0.43]]}
        color="#334155"
        flow={false}
        energized={hasTelemetry}
        current={0.3}
        highlighted={activeData?.net === 'gnd'}
      />

      {/* F. LCD I2C (A4/A5 -> LCD1 SDA/SCL), Relay Signals (D4/D5/D6), UART (D11 to RXD, TXD to D10) */}
      <JumperWire3D
        points={[[U2_X + 0.52, 0.14, U2_Z + 0.43], [U2_X + 0.52, 0.085, -0.26], [LCD_X + 0.84, 0.085, -0.26], [LCD_X + 0.84, 0.06, LCD_Z + 0.08]]}
        color="#38bdf8"
        flow={false}
        energized={hasTelemetry}
        current={0.4}
        highlighted={activeData?.net === 'i2c'}
      />
      {/* D4 -> K1.IN (Lane z=-1.98 -> x=1.24 -> z=0.14) */}
      <JumperWire3D
        points={[[U2_X + 0.26, 0.14, U2_Z - 0.43], [U2_X + 0.26, 0.09, -1.98], [1.26, 0.09, -1.98], [1.26, 0.09, 0.14], [K1_X, 0.09, 0.14], [K1_X, 0.06, K_HDR_Z]]}
        color={!hasTelemetry ? '#60a5fa' : k1Closed ? '#10b981' : '#ef4444'}
        flow={false}
        energized={hasTelemetry}
        current={0.5}
        highlighted={activeData?.net === 'd4'}
      />
      {/* D5 -> K2.IN (Lane z=-2.10 -> x=1.38 -> z=0.04) */}
      <JumperWire3D
        points={[[U2_X + 0.18, 0.14, U2_Z - 0.43], [U2_X + 0.18, 0.09, -2.1], [1.38, 0.09, -2.1], [1.38, 0.09, 0.04], [K2_X, 0.09, 0.04], [K2_X, 0.06, K_HDR_Z]]}
        color={!hasTelemetry ? '#60a5fa' : k2Closed ? '#10b981' : '#ef4444'}
        flow={false}
        energized={hasTelemetry}
        current={0.5}
        highlighted={activeData?.net === 'd5'}
      />
      {/* D6 -> K3.IN (Lane z=-2.22 -> x=1.50 -> z=-0.06) */}
      <JumperWire3D
        points={[[U2_X + 0.1, 0.14, U2_Z - 0.43], [U2_X + 0.1, 0.09, -2.22], [1.5, 0.09, -2.22], [1.5, 0.09, -0.06], [K3_X, 0.09, -0.06], [K3_X, 0.06, K_HDR_Z]]}
        color={!hasTelemetry ? '#60a5fa' : k3Closed ? '#22d3ee' : '#3b82f6'}
        flow={false}
        energized={hasTelemetry}
        current={0.5}
        highlighted={activeData?.net === 'd6'}
      />
      {/* Arduino D11 TX -> Direct wire along x=-0.32 -> HC-05 RXD (+0.13) pin */}
      <JumperWire3D
        points={[[U2_X - 0.14, 0.14, U2_Z - 0.43], [U2_X - 0.14, 0.1, -1.96], [-0.32, 0.1, -1.96], [-0.32, 0.1, HC05_Z + 0.13], [HC05_X - 0.4, 0.055, HC05_Z + 0.13]]}
        color="#38bdf8"
        flow={hasTelemetry}
        energized={hasTelemetry}
        current={0.8}
        highlighted={activeData?.net === 'uart'}
      />

      {/* HC-05 TXD to Arduino D10 RX */}
      <JumperWire3D
        points={[HC05_TXD, [-0.46, 0.16, HC05_TXD[2]], [-0.46, 0.16, -2.09],
          [ARDUINO_D10[0], 0.16, -2.09], ARDUINO_D10]}
        color="#38bdf8"
        flow={false}
        energized={hasTelemetry}
        current={0}
        highlighted={activeData?.net === 'uart'}
      />
      {([
        ['HC-05.TXD', HC05_TXD],
        ['U2.D10', ARDUINO_D10],
      ] as const).map(([id, position]) => {
        const { onHover, onUnhover, onSelect } = makeHandlers(id);
        return (
          <mesh
            key={id}
            position={position}
            onPointerOver={(e) => { e.stopPropagation(); onHover(); }}
            onPointerOut={(e) => { e.stopPropagation(); onUnhover(); }}
            onClick={(e) => { e.stopPropagation(); onSelect(); }}
          >
            <sphereGeometry args={[0.045, 8, 8]} />
            <meshBasicMaterial visible={false} />
          </mesh>
        );
      })}

      {/* G. LOAD OUTPUTS & SELF-HEALING K3 BACKUP TIE BRIDGES (True Physics Flow Direction!) */}
      {/* 1. K1.COM -> LP1+ (Flows both when K1 closed AND when backup === 1 via K3!) */}
      <JumperWire3D
        points={[[K1_X, 0.21, K_TERM_Z], [K1_X, 0.115, 1.72], [-0.94, 0.115, 1.72], [-0.94, 0.085, 0.74], [LP1_X + 0.31, 0.085, 0.74], [LP1_X + 0.31, 0.06, LP_Z]]}
        color={!hasTelemetry ? '#e2e8f0' : backup === 1 ? '#22d3ee' : k1Closed ? branch1Thermal : '#ef4444'}
        flow={lp1Lit}
        energized={lp1Lit}
        current={backup === 1 ? b2 : b1}
        highlighted={activeData?.net === 'load1' || backup === 1}
      />
      {/* 2. K2.COM -> LP2+ (Flows both when K2 closed AND when backup === 2 via K3!) */}
      <JumperWire3D
        points={[[K2_X, 0.21, K_TERM_Z], [K2_X, 0.115, 1.84], [-1.06, 0.115, 1.84], [-1.06, 0.085, 1.48], [LP2_X + 0.31, 0.06, LP_Z]]}
        color={!hasTelemetry ? '#e2e8f0' : backup === 2 ? '#22d3ee' : k2Closed ? branch2Thermal : '#ef4444'}
        flow={lp2Lit}
        energized={lp2Lit}
        current={backup === 2 ? b1 : b2}
        highlighted={activeData?.net === 'load2' || backup === 2}
      />
      {/* 3. Bridge K1.COM <-> K3.COM (backup === 2: flows K1.COM -> K3.COM; backup === 1: REVERSED K3.COM -> K1.COM!) */}
      <JumperWire3D
        points={[[K1_X, 0.21, K_TERM_Z], [K1_X + 0.16, 0.23, 1.98], [K3_X, 0.23, 1.98], [K3_X, 0.21, K_TERM_Z]]}
        color={backup ? '#22d3ee' : '#e2e8f0'}
        flow={Boolean(backup)}
        reverse={backup === 1}
        energized={Boolean(backup)}
        current={backup === 1 ? b2 : b1}
        highlighted={activeData?.net === 'tie'}
      />
      {/* 4. Outer Curved Bridge K2.COM <-> K3.NO (backup === 1: flows K2.COM -> K3.NO; backup === 2: REVERSED K3.NO -> K2.COM!) */}
      <JumperWire3D
        points={[[K2_X, 0.21, K_TERM_Z], [K2_X + 0.16, 0.17, 2.16], [K3_X + 0.34, 0.17, 2.16], [K3_X + 0.34, 0.17, 1.54], [K3_X - 0.14, 0.21, K_TERM_Z]]}
        color={backup ? '#22d3ee' : '#e2e8f0'}
        flow={Boolean(backup)}
        reverse={backup === 2}
        energized={Boolean(backup)}
        current={backup === 1 ? b2 : b1}
        highlighted={activeData?.net === 'tie'}
      />
      </group>
    </>
  );
}

export default function Scene3DTwin(props: Scene3DProps) {
  const [xray, setXray] = useState(true);
  const [preset, setPreset] = useState<CameraPreset>('iso');
  const [dragMode, setDragMode] = useState<DragMode>('orbit');
  const [spacePan, setSpacePan] = useState(false);
  const [matchHwPots, setMatchHwPots] = useState(() => props.connection.kind === 'connected');

  useEffect(() => {
    if (props.connection.kind === 'connected') {
      setMatchHwPots(true);
    }
  }, [props.connection.kind]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLButtonElement)) {
        e.preventDefault();
        setSpacePan(true);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') setSpacePan(false);
    };
    const onBlur = () => setSpacePan(false);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, []);

  const isPanCursor = dragMode === 'pan' || spacePan;

  return (
    <div
      className="scene3d-shell"
      tabIndex={0}
      style={{ cursor: props.probeMode ? 'crosshair' : isPanCursor ? 'grab' : undefined }}
      onClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div className="scene3d-hud-top">
        <div className="scene3d-btn-group">
          <button
            type="button"
            className={`scene3d-pill${dragMode === 'pan' ? ' is-on' : ''}`}
            aria-pressed={dragMode === 'pan'}
            onClick={() => setDragMode((m) => (m === 'orbit' ? 'pan' : 'orbit'))}
            title="Switch left-click drag between Orbit (360° rotate) and Move Board (slide left/right/up/down)"
          >
            {dragMode === 'pan' ? 'Drag: Move Board' : 'Drag: Orbit'}
          </button>
          <button
            type="button"
            className={`scene3d-pill${xray ? ' is-on' : ''}`}
            aria-pressed={xray}
            onClick={() => setXray((v) => !v)}
            title="Toggle translucent X-Ray relay housings to view internal coils and contact arms"
          >
            {xray ? 'X-Ray Relays: ON' : 'X-Ray Relays: OFF'}
          </button>
          <button
            type="button"
            className={`scene3d-pill${matchHwPots ? ' is-on' : ''}`}
            aria-pressed={matchHwPots}
            onClick={() => setMatchHwPots((v) => !v)}
            title="Flip 3D potentiometer knob spin between Standard CW+ and Reversed/Hardware CCW+"
          >
            {matchHwPots ? 'Pot Spin: CCW+ (Board)' : 'Pot Spin: CW+ (Std)'}
          </button>
          <button type="button" className={`scene3d-pill${preset === 'iso' ? ' is-on' : ''}`} onClick={() => setPreset('iso')}>
            Isometric
          </button>
          <button type="button" className={`scene3d-pill${preset === 'top' ? ' is-on' : ''}`} onClick={() => setPreset('top')}>
            Top View
          </button>
          <button type="button" className={`scene3d-pill${preset === 'relays' ? ' is-on' : ''}`} onClick={() => setPreset('relays')}>
            Relays Close-Up
          </button>
        </div>
        <span className="scene3d-status-tag">
          {props.telemetry ? `${props.physics.busVbV.toFixed(2)} V Bus · ${props.physics.coilCurrentMa.toFixed(0)} mA Coils` : 'Standby (SW1 Open)'}
        </span>
      </div>

      <Canvas
        shadows
        dpr={[1, 2]}
        camera={{ position: CAMERA_PRESETS.iso.pos, fov: 40, near: 0.1, far: 50 }}
        className={props.probeMode ? 'is-probe-cursor' : undefined}
      >
        <WorkbenchContents {...props} xray={xray} matchHwPots={matchHwPots} dragMode={dragMode} spacePan={spacePan} preset={preset} />
      </Canvas>

      <div className="scene3d-hud-hint">
        {isPanCursor
          ? 'Drag to slide left/right · Right-drag to orbit · Scroll on part to zoom · Arrow keys move'
          : 'Drag to orbit · Space+Drag, Right-drag or Drag: Move to slide left/right · Scroll on part to zoom'}
      </div>
    </div>
  );
}
