import { useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { Line, OrbitControls, Stars } from '@react-three/drei';
import * as THREE from 'three';
import {
  CATEGORIES,
  CATEGORY_MAP,
  FORMATS,
  GALAXY_RADIUS,
  localRingRadius,
  type CategoryDef,
} from '../data/formats';
import { getCategoryTexture, getFormatTexture, getGlowTexture } from '../lib/icons';
import { useStore } from '../store';

/** World-space anchors for camera focus and energy beams. */
const anchors = new Map<string, THREE.Object3D>();

const setCursor = (c: string | null) => {
  document.body.style.cursor = c ?? '';
};

// ───────────────────────────── Core shader ─────────────────────────────
const CORE_VERT = /* glsl */ `
  varying vec3 vNormal;
  varying vec3 vView;
  varying vec2 vUv;
  void main() {
    vUv = uv;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vNormal = normalize(normalMatrix * normal);
    vView = normalize(-mv.xyz);
    gl_Position = projectionMatrix * mv;
  }
`;

const CORE_FRAG = /* glsl */ `
  uniform float uTime;
  uniform float uPower;
  uniform vec3 uColorA;
  uniform vec3 uColorB;
  uniform vec3 uColorC;
  varying vec3 vNormal;
  varying vec3 vView;
  varying vec2 vUv;
  void main() {
    float fres = pow(1.0 - clamp(dot(normalize(vNormal), normalize(vView)), 0.0, 1.0), 2.2);
    float bands = sin(vUv.y * 38.0 + uTime * 1.8) * 0.5 + 0.5;
    float swirl = sin((vUv.x * 6.2831 + vUv.y * 9.0) - uTime * 0.9) * 0.5 + 0.5;
    vec3 base = mix(uColorA, uColorC, 0.22 + 0.2 * swirl);
    vec3 col = mix(base, uColorB, fres * (0.55 + 0.35 * uPower));
    col += uColorB * bands * 0.06 * uPower;
    col += uColorB * fres * 0.35 * uPower;
    gl_FragColor = vec4(col, 1.0);
  }
`;

function Core() {
  const sphereRef = useRef<THREE.Mesh>(null);
  const wireRef = useRef<THREE.Mesh>(null);
  const glowRef = useRef<THREE.Sprite>(null);
  const ringARef = useRef<THREE.Mesh>(null);
  const ringBRef = useRef<THREE.Mesh>(null);
  const power = useRef(0.35);
  const glowTex = useMemo(getGlowTexture, []);

  const uniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uPower: { value: 0.35 },
      uColorA: { value: new THREE.Color('#071018') },
      uColorB: { value: new THREE.Color('#a9d6f2') },
      uColorC: { value: new THREE.Color('#3f6d8f') },
    }),
    [],
  );
  const material = useMemo(
    () => new THREE.ShaderMaterial({ uniforms, vertexShader: CORE_VERT, fragmentShader: CORE_FRAG }),
    [uniforms],
  );

  useFrame((state, dt) => {
    const t = state.clock.elapsedTime;
    const d = Math.min(dt, 0.05);
    const { job, uploaded } = useStore.getState();
    let target = 0.35 + Math.sin(t * 1.3) * 0.05;
    if (job && (job.status === 'converting' || job.status === 'queued')) {
      target = 0.72 + Math.sin(t * 4) * 0.1 + (job.progress / 100) * 0.3;
    } else if (job && job.status === 'done') {
      target = 1.25;
    } else if (job && job.status === 'error') {
      target = 0.5;
    } else if (uploaded) {
      target = 0.55 + Math.sin(t * 2.2) * 0.08;
    }
    power.current += (target - power.current) * Math.min(1, d * 3.5);
    uniforms.uTime.value = t;
    uniforms.uPower.value = power.current;

    const boost = Math.max(0, power.current - 0.35);
    if (sphereRef.current) sphereRef.current.scale.setScalar(1 + Math.sin(t * 1.4) * 0.015 + boost * 0.035);
    if (wireRef.current) {
      wireRef.current.rotation.y = t * 0.12;
      wireRef.current.rotation.x = t * 0.05;
      wireRef.current.scale.setScalar(1 + boost * 0.06);
    }
    if (glowRef.current) {
      const m = glowRef.current.material as THREE.SpriteMaterial;
      m.opacity = 0.28 + power.current * 0.26;
      const gs = 6.6 + power.current * 1.6;
      glowRef.current.scale.set(gs, gs, 1);
    }
    if (ringARef.current) ringARef.current.rotation.z = t * 0.16;
    if (ringBRef.current) ringBRef.current.rotation.z = -t * 0.1;
  });

  return (
    <group>
      <sprite ref={glowRef} scale={[7, 7, 1]}>
        <spriteMaterial map={glowTex} color="#6fb0dc" transparent opacity={0.4} depthWrite={false} blending={THREE.AdditiveBlending} />
      </sprite>
      <mesh ref={sphereRef} material={material}>
        <sphereGeometry args={[1.32, 48, 48]} />
      </mesh>
      <mesh ref={wireRef}>
        <icosahedronGeometry args={[1.58, 1]} />
        <meshBasicMaterial color="#9cc9e6" wireframe transparent opacity={0.16} depthWrite={false} />
      </mesh>
      <mesh ref={ringARef} rotation={[1.15, 0.2, 0.25]}>
        <torusGeometry args={[2.05, 0.012, 6, 128]} />
        <meshBasicMaterial color="#a8cfe8" transparent opacity={0.4} blending={THREE.AdditiveBlending} depthWrite={false} />
      </mesh>
      <mesh ref={ringBRef} rotation={[1.45, 0, -0.4]}>
        <torusGeometry args={[2.55, 0.009, 6, 128]} />
        <meshBasicMaterial color="#8fb8d6" transparent opacity={0.22} blending={THREE.AdditiveBlending} depthWrite={false} />
      </mesh>
    </group>
  );
}

// ───────────────────────────── Category sector plate ─────────────────────────────
function CategoryArc({ cat, index }: { cat: CategoryDef; index: number }) {
  const total = CATEGORIES.length;
  const center = (index / total) * Math.PI * 2;
  const span = (Math.PI * 2) / total - 0.07;
  const inner = GALAXY_RADIUS - 0.36;
  const outer = GALAXY_RADIUS + 0.36;
  const focused = useStore((s) => s.focus?.key === `cat:${cat.id}`);
  const selected = useStore(
    (s) => !!((s.source && FORMATS[s.source]?.category === cat.id) || (s.dest && FORMATS[s.dest]?.category === cat.id)),
  );
  const [hover, setHover] = useState(false);
  const matRef = useRef<THREE.MeshBasicMaterial>(null);

  useFrame((_, dt) => {
    const m = matRef.current;
    if (!m) return;
    const target = focused ? 0.55 : hover ? 0.4 : selected ? 0.26 : 0.11;
    m.opacity += (target - m.opacity) * Math.min(1, dt * 8);
  });

  return (
    <mesh
      rotation={[-Math.PI / 2, 0, 0]}
      position={[0, -0.03, 0]}
      onClick={(e: ThreeEvent<MouseEvent>) => {
        if (e.delta > 6) return;
        e.stopPropagation();
        useStore.getState().focusCategory(cat.id);
      }}
      onPointerOver={(e) => {
        e.stopPropagation();
        setHover(true);
        setCursor('pointer');
      }}
      onPointerOut={() => {
        setHover(false);
        setCursor(null);
      }}
    >
      <ringGeometry args={[inner, outer, 28, 1, -center - span / 2, span]} />
      <meshBasicMaterial ref={matRef} color={cat.accent} transparent opacity={0.11} side={THREE.DoubleSide} depthWrite={false} />
    </mesh>
  );
}

// ───────────────────────────── Category label ─────────────────────────────
function CategoryLabel({ cat, position }: { cat: CategoryDef; position: [number, number, number] }) {
  const texture = useMemo(() => getCategoryTexture(cat), [cat]);
  const ref = useRef<THREE.Sprite>(null);
  const [hover, setHover] = useState(false);
  const focused = useStore((s) => s.focus?.key === `cat:${cat.id}`);

  useFrame((_, dt) => {
    const s = ref.current;
    if (!s) return;
    const k = Math.min(1, dt * 8);
    const target = (hover || focused ? 1.0 : 0.9) * 1.9;
    s.scale.x += (target - s.scale.x) * k;
    s.scale.y = s.scale.x * (144 / 640);
    const m = s.material as THREE.SpriteMaterial;
    m.opacity += ((hover || focused ? 1 : 0.86) - m.opacity) * k;
  });

  useEffect(() => {
    const s = ref.current;
    if (s) anchors.set(`cat:${cat.id}`, s);
    return () => {
      anchors.delete(`cat:${cat.id}`);
    };
  }, [cat.id]);

  return (
    <sprite
      ref={ref}
      position={position}
      scale={[1.9, 0.4275, 1]}
      onClick={(e: ThreeEvent<MouseEvent>) => {
        if (e.delta > 6) return;
        e.stopPropagation();
        useStore.getState().focusCategory(cat.id);
      }}
      onPointerOver={(e) => {
        e.stopPropagation();
        setHover(true);
        setCursor('pointer');
      }}
      onPointerOut={() => {
        setHover(false);
        setCursor(null);
      }}
    >
      <spriteMaterial map={texture} transparent depthWrite={false} />
    </sprite>
  );
}

// ───────────────────────────── Format sprite ─────────────────────────────
function FormatNode({ id, angle, radius, phase }: { id: string; angle: number; radius: number; phase: number }) {
  const fmt = FORMATS[id];
  const cat = CATEGORY_MAP[fmt.category];
  const texture = useMemo(() => getFormatTexture(id), [id]);
  const glowTex = useMemo(getGlowTexture, []);
  const groupRef = useRef<THREE.Group>(null);
  const badgeRef = useRef<THREE.Sprite>(null);
  const haloRef = useRef<THREE.Sprite>(null);
  const [hover, setHover] = useState(false);

  const isSource = useStore((s) => s.source === id);
  const isDest = useStore((s) => s.dest === id);
  const dim = useStore((s) => {
    const q = s.search.trim().toLowerCase();
    if (q && !`${fmt.label} ${fmt.name} ${fmt.category}`.toLowerCase().includes(q)) return true;
    if (s.uploaded && s.uploaded.formatId !== id) return !s.caps[s.uploaded.formatId]?.[id];
    return false;
  });

  const basePos = useMemo<[number, number, number]>(
    () => [Math.cos(angle) * radius, 0.34 + Math.sin(phase) * 0.2, Math.sin(angle) * radius],
    [angle, radius, phase],
  );
  const baseY = basePos[1];

  useFrame((state, dt) => {
    const g = groupRef.current;
    const badge = badgeRef.current;
    if (!g || !badge) return;
    const t = state.clock.elapsedTime;
    const d = Math.min(dt, 0.05);
    g.position.y = baseY + Math.sin(t * 0.9 + phase) * 0.085;
    const active = isSource || isDest;
    const target = (active ? 0.78 : hover ? 0.68 : 0.6) * (dim ? 0.9 : 1);
    const ns = badge.scale.x + (target - badge.scale.x) * Math.min(1, d * 9);
    badge.scale.set(ns, ns, 1);
    const mat = badge.material as THREE.SpriteMaterial;
    mat.opacity += ((dim ? 0.26 : 1) - mat.opacity) * Math.min(1, d * 6);
    if (haloRef.current) {
      const hm = haloRef.current.material as THREE.SpriteMaterial;
      const targetO = active ? 0.6 + Math.sin(t * 3.4) * 0.16 : hover ? 0.32 : dim ? 0 : 0.09;
      hm.opacity += (targetO - hm.opacity) * Math.min(1, d * 7);
      const hs = ns * 2.1;
      haloRef.current.scale.set(hs, hs, 1);
    }
  });

  useEffect(() => {
    const g = groupRef.current;
    if (g) anchors.set(`fmt:${id}`, g);
    return () => {
      anchors.delete(`fmt:${id}`);
    };
  }, [id]);

  return (
    <group ref={groupRef} position={basePos}>
      <sprite ref={haloRef} scale={[1.2, 1.2, 1]} raycast={() => {}}>
        <spriteMaterial map={glowTex} color={cat.accent} transparent opacity={0} depthWrite={false} blending={THREE.AdditiveBlending} />
      </sprite>
      <sprite
        ref={badgeRef}
        scale={[0.6, 0.6, 1]}
        onClick={(e: ThreeEvent<MouseEvent>) => {
          if (e.delta > 6) return;
          e.stopPropagation();
          useStore.getState().selectFormat(id);
        }}
        onPointerOver={(e) => {
          e.stopPropagation();
          setHover(true);
          setCursor('pointer');
        }}
        onPointerOut={() => {
          setHover(false);
          setCursor(null);
        }}
      >
        <spriteMaterial map={texture} transparent depthWrite={false} />
      </sprite>
    </group>
  );
}

// ───────────────────────────── Category cluster ─────────────────────────────
function CategoryCluster({ cat, index }: { cat: CategoryDef; index: number }) {
  const total = CATEGORIES.length;
  const anchorAngle = (index / total) * Math.PI * 2;
  const ax = Math.cos(anchorAngle) * GALAXY_RADIUS;
  const az = Math.sin(anchorAngle) * GALAXY_RADIUS;
  const n = cat.formats.length;
  const r = localRingRadius(n);
  const orbitRef = useRef<THREE.Group>(null);

  useFrame((_, dt) => {
    if (orbitRef.current) orbitRef.current.rotation.y += Math.min(dt, 0.05) * (index % 2 === 0 ? 0.075 : -0.075);
  });

  return (
    <group position={[ax, 0, az]}>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.02, 0]}>
        <ringGeometry args={[r - 0.02, r + 0.02, 72]} />
        <meshBasicMaterial color={cat.accent} transparent opacity={0.22} side={THREE.DoubleSide} depthWrite={false} />
      </mesh>
      <CategoryLabel cat={cat} position={[0, 0.2, 0]} />
      <group ref={orbitRef}>
        {cat.formats.map((fid, j) => (
          <FormatNode key={fid} id={fid} angle={(j / n) * Math.PI * 2} radius={r} phase={index * 1.7 + j * 0.85} />
        ))}
      </group>
    </group>
  );
}

// ───────────────────────────── Decorative rings ─────────────────────────────
function DecorativeRings() {
  const ticks = useMemo(() => {
    const arr: [number, number, number][] = [];
    for (let i = 0; i < 72; i++) {
      const a = (i / 72) * Math.PI * 2;
      const long = i % 3 === 0;
      arr.push([Math.cos(a) * (long ? 10.05 : 10.2), 0, Math.sin(a) * (long ? 10.05 : 10.2)]);
      arr.push([Math.cos(a) * 10.32, 0, Math.sin(a) * 10.32]);
    }
    return arr;
  }, []);
  const tickRef = useRef<THREE.LineSegments>(null);

  useFrame((_, dt) => {
    if (tickRef.current) tickRef.current.rotation.y += Math.min(dt, 0.05) * 0.02;
  });

  return (
    <group position={[0, -0.06, 0]}>
      <mesh rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[10.0, 10.015, 180]} />
        <meshBasicMaterial color="#93a9bf" transparent opacity={0.25} side={THREE.DoubleSide} depthWrite={false} />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[11.3, 11.31, 180]} />
        <meshBasicMaterial color="#7f95ad" transparent opacity={0.14} side={THREE.DoubleSide} depthWrite={false} />
      </mesh>
      <lineSegments ref={tickRef}>
        <bufferGeometry>
          <bufferAttribute attach="attributes-position" args={[new Float32Array(ticks.flat()), 3]} />
        </bufferGeometry>
        <lineBasicMaterial color="#9ab2c9" transparent opacity={0.3} depthWrite={false} />
      </lineSegments>
    </group>
  );
}

function GalaxyGroup() {
  const groupRef = useRef<THREE.Group>(null);
  const focused = useStore((s) => s.focus !== null);

  useFrame((_, dt) => {
    if (!groupRef.current) return;
    const speed = focused ? 0.012 : 0.045;
    groupRef.current.rotation.y += Math.min(dt, 0.05) * speed;
  });

  return (
    <group ref={groupRef}>
      <Core />
      {CATEGORIES.map((cat, i) => (
        <CategoryArc key={`arc-${cat.id}`} cat={cat} index={i} />
      ))}
      {CATEGORIES.map((cat, i) => (
        <CategoryCluster key={cat.id} cat={cat} index={i} />
      ))}
      <DecorativeRings />
    </group>
  );
}

// ───────────────────────────── Energy beam ─────────────────────────────
const BEAM_SEGMENTS = 30;
const BEAM_INIT: [number, number, number][] = Array.from({ length: BEAM_SEGMENTS }, (_, i) => [i * 0.01, 0, 0]);

function SelectionBeam() {
  const source = useStore((s) => s.source);
  const dest = useStore((s) => s.dest);
  const active = !!(source && dest && source !== dest);
  const lineRef = useRef<any>(null);
  const glowRef = useRef<any>(null);
  const sparkRef = useRef<THREE.Sprite>(null);
  const glowTex = useMemo(getGlowTexture, []);
  const pts = useMemo(() => Array.from({ length: BEAM_SEGMENTS }, () => new THREE.Vector3()), []);
  const va = useMemo(() => new THREE.Vector3(), []);
  const vb = useMemo(() => new THREE.Vector3(), []);
  const vc = useMemo(() => new THREE.Vector3(), []);
  const flat = useMemo(() => new Array<number>(BEAM_SEGMENTS * 3).fill(0), []);
  const baseOpacity = useRef(1);

  useFrame((state, dt) => {
    if (!lineRef.current || !glowRef.current) return;
    const line = lineRef.current;
    const glow = glowRef.current;
    const d = Math.min(dt, 0.05);
    baseOpacity.current += ((active ? 1 : 0) - baseOpacity.current) * Math.min(1, d * 8);
    const vis = baseOpacity.current;
    (line.material as any).opacity = vis;
    (glow.material as any).opacity = vis * 0.24;
    if (sparkRef.current) (sparkRef.current.material as THREE.SpriteMaterial).opacity = vis;
    if (!source || !dest || source === dest) return;
    const a = anchors.get(`fmt:${source}`);
    const b = anchors.get(`fmt:${dest}`);
    if (!a || !b) return;
    a.getWorldPosition(va);
    b.getWorldPosition(vb);
    const dist = va.distanceTo(vb);
    vc.copy(va).add(vb).multiplyScalar(0.5);
    vc.y += 0.9 + dist * 0.22;
    for (let i = 0; i < BEAM_SEGMENTS; i++) {
      const t = i / (BEAM_SEGMENTS - 1);
      const it = 1 - t;
      const x = it * it * va.x + 2 * it * t * vc.x + t * t * vb.x;
      const y = it * it * va.y + 2 * it * t * vc.y + t * t * vb.y;
      const z = it * it * va.z + 2 * it * t * vc.z + t * t * vb.z;
      pts[i].set(x, y, z);
      flat[i * 3] = x;
      flat[i * 3 + 1] = y;
      flat[i * 3 + 2] = z;
    }
    line.geometry.setPositions(flat);
    line.computeLineDistances();
    glow.geometry.setPositions(flat);
    glow.computeLineDistances();
    const t = state.clock.elapsedTime;
    (line.material as any).dashOffset = -(t * 0.55);
    if (sparkRef.current) {
      const k = (t * 0.45) % 1;
      sparkRef.current.position.copy(pts[Math.floor(k * (BEAM_SEGMENTS - 1))]);
      sparkRef.current.scale.setScalar(0.6 + Math.sin(t * 8) * 0.07);
    }
  });

  return (
    <group>
      <Line
        ref={glowRef}
        points={BEAM_INIT}
        color="#9ad4ff"
        lineWidth={14}
        transparent
        opacity={0}
        depthWrite={false}
        blending={THREE.AdditiveBlending}
      />
      <Line
        ref={lineRef}
        points={BEAM_INIT}
        color="#e8f6ff"
        lineWidth={3}
        dashed
        dashSize={0.32}
        gapSize={0.2}
        transparent
        opacity={0}
        depthWrite={false}
      />
      <sprite ref={sparkRef} scale={[0.6, 0.6, 1]} visible={active}>
        <spriteMaterial map={glowTex} color="#eaf6ff" transparent opacity={0} depthWrite={false} blending={THREE.AdditiveBlending} />
      </sprite>
    </group>
  );
}

// ───────────────────────────── Camera rig ─────────────────────────────
const OVERVIEW_POS = new THREE.Vector3(0, 12.0, 17.8);
const OVERVIEW_TARGET = new THREE.Vector3(0, 0, 0);

function CameraRig({
  controlsRef,
  flyingRef,
}: {
  controlsRef: React.RefObject<any>;
  flyingRef: React.MutableRefObject<boolean>;
}) {
  const { camera } = useThree();
  const focus = useStore((s) => s.focus);
  const lastNonce = useRef<number | null>(null);
  const desiredPos = useMemo(() => new THREE.Vector3(), []);
  const desiredTarget = useMemo(() => new THREE.Vector3(), []);
  const dir = useMemo(() => new THREE.Vector3(), []);

  useEffect(() => {
    const nonce = focus?.nonce ?? null;
    if (nonce !== lastNonce.current) {
      lastNonce.current = nonce;
      flyingRef.current = true;
    }
  }, [focus, flyingRef]);

  useFrame((_, dt) => {
    const ctrl = controlsRef.current;
    if (!ctrl) return;
    if (flyingRef.current) {
      const d = Math.min(dt, 0.05);
      const k = 1 - Math.pow(0.004, d);
      if (focus) {
        const obj = anchors.get(focus.key);
        if (obj) {
          obj.getWorldPosition(desiredTarget);
          dir.copy(camera.position).sub(ctrl.target);
          if (dir.lengthSq() < 1e-6) dir.set(0, 0.6, 1);
          dir.normalize();
          dir.y = Math.max(dir.y, 0.42);
          dir.normalize();
          desiredPos.copy(desiredTarget).addScaledVector(dir, focus.distance);
          camera.position.lerp(desiredPos, k);
          ctrl.target.lerp(desiredTarget, k);
        }
      } else {
        camera.position.lerp(OVERVIEW_POS, k * 0.85);
        ctrl.target.lerp(OVERVIEW_TARGET, k * 0.85);
        if (camera.position.distanceToSquared(OVERVIEW_POS) < 0.01 && ctrl.target.distanceToSquared(OVERVIEW_TARGET) < 0.005) {
          flyingRef.current = false;
        }
      }
    }
    ctrl.update();
  });

  return null;
}

// ───────────────────────────── Entry ─────────────────────────────
export default function Galaxy() {
  const controlsRef = useRef<any>(null);
  const flyingRef = useRef(false);

  return (
    <div className="scene">
      <Canvas
        dpr={[1, 1.75]}
        gl={{ antialias: true, powerPreference: 'high-performance', alpha: false }}
        camera={{ position: [0, 12.0, 17.8], fov: 42, near: 0.1, far: 220 }}
        onPointerMissed={() => useStore.getState().clearFocus()}
      >
        <color attach="background" args={['#06080c']} />
        <fog attach="fog" args={['#06080c', 30, 70]} />
        <Stars radius={55} depth={28} count={750} factor={2} saturation={0} fade speed={0.3} />
        <CameraRig controlsRef={controlsRef} flyingRef={flyingRef} />
        <OrbitControls
          ref={controlsRef}
          makeDefault
          enablePan={false}
          enableDamping
          dampingFactor={0.08}
          rotateSpeed={0.6}
          zoomSpeed={0.8}
          minDistance={3.0}
          maxDistance={27}
          minPolarAngle={0.22}
          maxPolarAngle={Math.PI * 0.47}
          onStart={() => {
            flyingRef.current = false;
          }}
        />
        <GalaxyGroup />
        <SelectionBeam />
      </Canvas>
    </div>
  );
}
