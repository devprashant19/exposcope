/**
 * @module console/story/gl/StageGL
 * What: The one WebGL stage behind the whole story. It renders:
 *       - particles (14k desktop / 7k mobile) that morph sphere -> Exposcope lens -> a slowly turning spiral galaxy
 *         (world space, behind the page content) -> finale vortex;
 *       - the Exposcope lens: a metallic amber ring (dissolves in from noise with a glowing ember edge) around a glass
 *         disc with a fresnel rim;
 *       - two beams through the lens: a wide amber "counted" beam in, a narrow green "seen" beam out;
 *       - embers peeling off the ring, a corridor of light bars (tunnel), dust, a rising horizon arc, warp streaks;
 *       - unreal bloom.
 *       Every animated quantity comes from the shared `GLState` (tweened by the scroll timeline) plus real time for
 *       idle loops, so the 3D is frame-locked to scroll.
 * Why: One object (the lens splitting "counted" from "seen") carries the product's idea visually; one context keeps it fast.
 * Data source: GLState (props).
 */
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { MeshSurfaceSampler } from 'three/examples/jsm/math/MeshSurfaceSampler.js';
import type { GLState } from '../engine/types';

const AMBER = new THREE.Color('#ffb020');
const EMBER = new THREE.Color('#ff6a1a');
const SEEN = new THREE.Color('#3be38f');

const NOISE = /* glsl */ `
vec3 mod289(vec3 x){return x-floor(x*(1.0/289.0))*289.0;}
vec4 mod289(vec4 x){return x-floor(x*(1.0/289.0))*289.0;}
vec4 permute(vec4 x){return mod289(((x*34.0)+1.0)*x);}
vec4 taylorInvSqrt(vec4 r){return 1.79284291400159-0.85373472095314*r;}
float snoise(vec3 v){
  const vec2 C=vec2(1.0/6.0,1.0/3.0); const vec4 D=vec4(0.0,0.5,1.0,2.0);
  vec3 i=floor(v+dot(v,C.yyy)); vec3 x0=v-i+dot(i,C.xxx);
  vec3 g=step(x0.yzx,x0.xyz); vec3 l=1.0-g; vec3 i1=min(g.xyz,l.zxy); vec3 i2=max(g.xyz,l.zxy);
  vec3 x1=x0-i1+C.xxx; vec3 x2=x0-i2+C.yyy; vec3 x3=x0-D.yyy;
  i=mod289(i);
  vec4 p=permute(permute(permute(i.z+vec4(0.0,i1.z,i2.z,1.0))+i.y+vec4(0.0,i1.y,i2.y,1.0))+i.x+vec4(0.0,i1.x,i2.x,1.0));
  float n_=0.142857142857; vec3 ns=n_*D.wyz-D.xzx;
  vec4 j=p-49.0*floor(p*ns.z*ns.z); vec4 x_=floor(j*ns.z); vec4 y_=floor(j-7.0*x_);
  vec4 x=x_*ns.x+ns.yyyy; vec4 y=y_*ns.x+ns.yyyy; vec4 h=1.0-abs(x)-abs(y);
  vec4 b0=vec4(x.xy,y.xy); vec4 b1=vec4(x.zw,y.zw);
  vec4 s0=floor(b0)*2.0+1.0; vec4 s1=floor(b1)*2.0+1.0; vec4 sh=-step(h,vec4(0.0));
  vec4 a0=b0.xzyw+s0.xzyw*sh.xxyy; vec4 a1=b1.xzyw+s1.xzyw*sh.zzww;
  vec3 p0=vec3(a0.xy,h.x); vec3 p1=vec3(a0.zw,h.y); vec3 p2=vec3(a1.xy,h.z); vec3 p3=vec3(a1.zw,h.w);
  vec4 norm=taylorInvSqrt(vec4(dot(p0,p0),dot(p1,p1),dot(p2,p2),dot(p3,p3)));
  p0*=norm.x; p1*=norm.y; p2*=norm.z; p3*=norm.w;
  vec4 m=max(0.6-vec4(dot(x0,x0),dot(x1,x1),dot(x2,x2),dot(x3,x3)),0.0); m=m*m;
  return 42.0*dot(m*m,vec4(dot(p0,x0),dot(p1,x1),dot(p2,x2),dot(p3,x3)));
}`;

function fibonacciSphere(n: number, r: number, out: Float32Array, offset = 0) {
  const g = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < n; i++) {
    const y = 1 - (i / (n - 1)) * 2;
    const rad = Math.sqrt(1 - y * y);
    const th = g * i;
    out[(offset + i) * 3] = Math.cos(th) * rad * r;
    out[(offset + i) * 3 + 1] = y * r;
    out[(offset + i) * 3 + 2] = Math.sin(th) * rad * r;
  }
}

export class StageGL {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private composer: EffectComposer;
  private bloom: UnrealBloomPass;
  private lens = new THREE.Group();
  private ringMat!: THREE.MeshPhysicalMaterial;
  private ringUniforms = { uReveal: { value: 0 }, uTime: { value: 0 } };
  private discMat!: THREE.ShaderMaterial;
  private particleMat!: THREE.ShaderMaterial;
  private beamIn!: THREE.Mesh<THREE.CylinderGeometry, THREE.ShaderMaterial>;
  private beamOut!: THREE.Mesh<THREE.CylinderGeometry, THREE.ShaderMaterial>;
  private embers!: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private tunnel = new THREE.Group();
  private tunnelMat!: THREE.MeshBasicMaterial;
  private dust!: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private horizon!: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>;
  private warp!: THREE.LineSegments<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private raf = 0;
  private clock = new THREE.Clock();
  private disposed = false;
  private ro: ResizeObserver;
  /** pointer parallax: target and eased value in -1..1 */
  private ptr = { tx: 0, ty: 0, x: 0, y: 0 };
  private onPointer = (e: PointerEvent) => {
    this.ptr.tx = (e.clientX / window.innerWidth) * 2 - 1;
    this.ptr.ty = (e.clientY / window.innerHeight) * 2 - 1;
  };

  constructor(
    private canvas: HTMLCanvasElement,
    private state: GLState,
  ) {
    const small = window.innerWidth < 768;
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: !small,
      alpha: false,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, small ? 1.25 : 1.5));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.92;
    this.renderer.setClearColor('#0c0403', 1);
    this.scene.fog = new THREE.FogExp2('#1a0604', 0.05);
    this.camera = new THREE.PerspectiveCamera(38, 1, 0.1, 200);
    this.camera.position.set(0, 0, state.camZ);

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.55;
    pmrem.dispose();

    this.buildLens();
    this.buildParticles(small ? 7000 : 14000);
    this.buildBeams();
    this.buildEmbers();
    this.buildTunnel();
    this.buildDust();
    this.buildHorizon();
    this.buildWarp();

    const key = new THREE.DirectionalLight('#ffd9a8', 1.6);
    key.position.set(-3, 4, 5);
    const rim = new THREE.DirectionalLight('#ff6a1a', 3);
    rim.position.set(4, -2, -3);
    this.scene.add(key, rim, new THREE.AmbientLight('#2a1408', 0.6));

    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), state.bloom, 0.5, 0.42);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(canvas);
    if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches)
      window.addEventListener('pointermove', this.onPointer, { passive: true });
    this.resize();
    this.loop();
  }

  private buildLens() {
    const ringGeo = new THREE.TorusGeometry(1.25, 0.3, 64, 200);
    this.ringMat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color('#c86a12'),
      metalness: 1,
      roughness: 0.3,
      clearcoat: 1,
      clearcoatRoughness: 0.15,
      emissive: new THREE.Color('#000000'),
    });
    const u = this.ringUniforms;
    this.ringMat.onBeforeCompile = (shader) => {
      shader.uniforms.uReveal = u.uReveal;
      shader.uniforms.uTime = u.uTime;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vObj;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvObj = position;');
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>\nvarying vec3 vObj;\nuniform float uReveal;\nuniform float uTime;\n${NOISE}`,
        )
        .replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>
           float nz = snoise(vObj * 1.6 + vec3(0.0, 0.0, uTime * 0.05)) * 0.5 + 0.5;
           float sweep = (vObj.x + 1.6) / 3.2;
           float field = mix(nz, sweep, 0.55);
           if (field > uReveal * 1.08) discard;
           float edge = 1.0 - smoothstep(0.0, 0.08, uReveal * 1.08 - field);
           totalEmissiveRadiance += vec3(1.0, 0.42, 0.1) * edge * 4.0;`,
        );
    };
    const ring = new THREE.Mesh(ringGeo, this.ringMat);
    this.discMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { uAlpha: { value: 0 }, uTime: { value: 0 } },
      vertexShader: `varying vec2 vUv; varying vec3 vN; varying vec3 vV;
        void main(){ vUv=uv; vec4 mv=modelViewMatrix*vec4(position,1.0); vN=normalize(normalMatrix*normal); vV=normalize(-mv.xyz); gl_Position=projectionMatrix*mv; }`,
      fragmentShader: `varying vec2 vUv; varying vec3 vN; varying vec3 vV; uniform float uAlpha; uniform float uTime;
        void main(){ vec2 c=vUv-0.5; float r=length(c)*2.0;
          float fres=pow(1.0-abs(dot(vN,vV)),2.0);
          float glint=smoothstep(0.02,0.0,abs(c.x+c.y*0.6-0.18+sin(uTime*0.4)*0.05))*0.35;
          vec3 col=mix(vec3(0.12,0.06,0.03),vec3(1.0,0.75,0.4),pow(r,3.0));
          float a=(0.18+0.5*pow(r,4.0)+fres*0.3+glint)*uAlpha;
          gl_FragColor=vec4(col+glint,a); }`,
    });
    const disc = new THREE.Mesh(new THREE.CircleGeometry(1.0, 96), this.discMat);
    this.lens.add(ring, disc);
    this.lens.rotation.set(0.32, -0.55, 0.12);
    this.scene.add(this.lens);
  }

  private buildParticles(n: number) {
    const sphere = new Float32Array(n * 3);
    fibonacciSphere(n, 1.55, sphere);
    const lensPts = new Float32Array(n * 3);
    const sampleMesh = new THREE.Mesh(new THREE.TorusGeometry(1.25, 0.3, 32, 120));
    const sampler = new MeshSurfaceSampler(sampleMesh).build();
    const v = new THREE.Vector3();
    const ringN = Math.floor(n * 0.8);
    for (let i = 0; i < ringN; i++) {
      sampler.sample(v);
      lensPts.set([v.x, v.y, v.z], i * 3);
    }
    for (let i = ringN; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = Math.sqrt(Math.random()) * 0.98;
      lensPts.set([Math.cos(a) * r, Math.sin(a) * r, (Math.random() - 0.5) * 0.02], i * 3);
    }
    const scatter = new Float32Array(n * 3);
    const vortex = new Float32Array(n * 3);
    const seed = new Float32Array(n);
    // galaxy: (radius, base angle, height) in a tilted disc; the shader turns it with differential rotation
    const ARMS = 3;
    for (let i = 0; i < n; i++) {
      const core = Math.random() < 0.16;
      const r = core
        ? Math.pow(Math.random(), 1.6) * 1.6
        : 1.2 + Math.pow(Math.random(), 0.85) * 8.8;
      const arm = (i % ARMS) * ((Math.PI * 2) / ARMS);
      const spread = core
        ? Math.random() * Math.PI * 2
        : (Math.random() - 0.5) * (0.35 + r * 0.025);
      const ang = arm + Math.log(r + 1) * 2.4 + spread;
      const h = (Math.random() - 0.5) * (core ? 0.5 : 0.18) * (1 + r * 0.04);
      scatter.set([r, ang, h], i * 3);
      const t = Math.random();
      const va = t * Math.PI * 10 + Math.random() * 0.4;
      const rad = 0.4 + t * 5.5;
      vortex.set([Math.cos(va) * rad, Math.sin(va) * rad, -t * 30 + 2], i * 3);
      seed[i] = Math.random();
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(sphere, 3));
    geo.setAttribute('aLens', new THREE.BufferAttribute(lensPts, 3));
    geo.setAttribute('aScatter', new THREE.BufferAttribute(scatter, 3));
    geo.setAttribute('aVortex', new THREE.BufferAttribute(vortex, 3));
    geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
    this.particleMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uA: { value: 0 },
        uB: { value: 0 },
        uC: { value: 0 },
        uAlpha: { value: 1 },
        uTime: { value: 0 },
        uSize: { value: 26 * this.renderer.getPixelRatio() },
        uSpin: { value: 0 },
        uGalaxy: { value: new THREE.Matrix4() },
      },
      vertexShader: `${NOISE}
        attribute vec3 aLens; attribute vec3 aScatter; attribute vec3 aVortex; attribute float aSeed;
        uniform float uA; uniform float uB; uniform float uC; uniform float uTime; uniform float uSize; uniform float uSpin;
        uniform mat4 uGalaxy;
        varying float vHeat; varying float vA; varying float vStar;
        float stagger(float p){ return clamp((p*1.35 - aSeed*0.35), 0.0, 1.0); }
        void main(){
          float a = smoothstep(0.0,1.0,stagger(uA));
          float b = smoothstep(0.0,1.0,stagger(uB));
          float c = smoothstep(0.0,1.0,stagger(uC));
          vec3 sph = position;
          float s = sin(uTime*0.18); float co = cos(uTime*0.18);
          sph.xz = mat2(co,-s,s,co)*sph.xz;
          vec3 p = mix(sph, aLens, a);
          p += 0.035*vec3(snoise(p*0.8+uTime*0.15), snoise(p*0.8+7.0+uTime*0.15), snoise(p*0.8+13.0+uTime*0.15));
          vec3 world = (modelMatrix*vec4(p,1.0)).xyz;
          // spiral galaxy in world space: inner stars orbit faster than outer ones
          float gr = aScatter.x;
          float ga = aScatter.y + uTime*0.05*(2.2/(0.8+gr*0.35));
          vec3 gal = (uGalaxy*vec4(cos(ga)*gr, aScatter.z, sin(ga)*gr, 1.0)).xyz;
          world = mix(world, gal, b);
          vec3 vx = aVortex; float ang = uTime*0.35*(1.0+aSeed); float cs=cos(ang), sn=sin(ang);
          vx.xy = mat2(cs,-sn,sn,cs)*vx.xy;
          world = mix(world, (modelMatrix*vec4(vx,1.0)).xyz, c);
          vec4 mv = viewMatrix*vec4(world,1.0);
          gl_Position = projectionMatrix*mv;
          float travel = abs(a-0.5)<0.5 ? (1.0-abs(a*2.0-1.0)) : 0.0;
          float core = 1.0 - smoothstep(0.0, 3.5, gr);
          vHeat = clamp(mix(travel + aSeed*0.25, core*0.9 + aSeed*0.2, b), 0.0, 1.0);
          // a few bright stars, most small and faint, so the field reads as structure, not dust
          vStar = step(0.93, aSeed);
          vA = mix(0.55 + 0.45*aSeed, 0.28 + 0.5*aSeed + vStar*0.6, b);
          float sz = mix(0.35 + aSeed*0.65, 0.22 + aSeed*0.3 + vStar*0.55, b);
          gl_PointSize = uSize * sz / -mv.z * mix(1.0, 3.2, b);
        }`,
      fragmentShader: `uniform float uAlpha; varying float vHeat; varying float vA; varying float vStar;
        void main(){ vec2 c=gl_PointCoord-0.5; float d=length(c); if(d>0.5) discard;
          // crisp core + small halo: reads as a star, not a blurred speck
          float f=smoothstep(0.5,0.0,d); f = f*f*0.55 + smoothstep(0.16,0.0,d)*0.7;
          vec3 col=mix(vec3(1.0,0.42,0.08), vec3(1.0,0.86,0.55), vHeat);
          gl_FragColor=vec4(col*f, f*uAlpha*vA); }`,
    });
    const g = new THREE.Object3D();
    g.position.set(1.2, -0.6, -5.5);
    g.rotation.set(-1.08, 0.18, 0.32);
    g.updateMatrix();
    (this.particleMat.uniforms.uGalaxy!.value as THREE.Matrix4).copy(g.matrix);
    const pts = new THREE.Points(geo, this.particleMat);
    pts.frustumCulled = false;
    this.lens.add(pts);
  }

  private beamMaterial(color: THREE.Color, width: number) {
    return new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: {
        uColor: { value: color },
        uAlpha: { value: 1 },
        uTime: { value: 0 },
        uWidth: { value: width },
      },
      vertexShader: `varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
      fragmentShader: `${NOISE} varying vec2 vUv; uniform vec3 uColor; uniform float uAlpha; uniform float uTime; uniform float uWidth;
        void main(){ float edge = sin(vUv.x*3.14159); edge = pow(edge, 2.0);
          float along = smoothstep(0.0,0.25,vUv.y)*smoothstep(1.0,0.6,vUv.y);
          float n = snoise(vec3(vUv.x*4.0, vUv.y*3.0 - uTime*0.8, uTime*0.2))*0.5+0.5;
          float a = edge*along*(0.35+0.65*n)*uAlpha*uWidth;
          gl_FragColor = vec4(uColor*0.9, a*0.75); }`,
    });
  }

  private buildBeams() {
    // counted beam: wide amber, enters the lens from the upper left; seen beam: narrow green, leaves to the right
    const inGeo = new THREE.CylinderGeometry(0.95, 0.08, 9, 48, 1, true);
    inGeo.translate(0, -4.5, 0);
    this.beamIn = new THREE.Mesh(inGeo, this.beamMaterial(AMBER, 0.32));
    this.beamIn.rotation.z = -Math.PI / 2 + 0.38;
    const outGeo = new THREE.CylinderGeometry(0.06, 0.34, 9, 48, 1, true);
    outGeo.translate(0, 4.5, 0);
    this.beamOut = new THREE.Mesh(outGeo, this.beamMaterial(SEEN, 0.42));
    this.beamOut.rotation.z = -Math.PI / 2 + 0.12;
    this.scene.add(this.beamIn, this.beamOut);
  }

  private buildEmbers() {
    const n = 420;
    const geo = new THREE.BufferGeometry();
    const ang = new Float32Array(n);
    const life = new Float32Array(n);
    const pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      ang[i] = Math.random() * Math.PI * 2;
      life[i] = Math.random();
    }
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aAng', new THREE.BufferAttribute(ang, 1));
    geo.setAttribute('aLife', new THREE.BufferAttribute(life, 1));
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uAlpha: { value: 1 },
        uSize: { value: 40 * this.renderer.getPixelRatio() },
      },
      vertexShader: `attribute float aAng; attribute float aLife; uniform float uTime; uniform float uSize; varying float vL;
        void main(){ float l = fract(aLife + uTime*0.22); vL = l;
          float burst = step(0.6, fract(aAng*3.1 + floor((aLife+uTime*0.22))*0.37));
          float a = aAng + l*0.9;
          float r = 1.25 + 0.3 + l*1.1*burst;
          vec3 p = vec3(cos(a)*r, sin(a)*r, (aLife-0.5)*0.5 + l*0.6);
          vec4 mv = modelViewMatrix*vec4(p,1.0); gl_Position = projectionMatrix*mv;
          gl_PointSize = uSize*(1.0-l)*burst/ -mv.z; }`,
      fragmentShader: `uniform float uAlpha; varying float vL; void main(){ float d=length(gl_PointCoord-0.5); if(d>0.5) discard;
          float f=smoothstep(0.5,0.0,d)*(1.0-vL); gl_FragColor=vec4(vec3(1.0,0.55,0.15)*f*1.6, f*uAlpha); }`,
    });
    this.embers = new THREE.Points(geo, mat);
    this.embers.frustumCulled = false;
    this.lens.add(this.embers);
  }

  private buildTunnel() {
    const count = 340;
    const geo = new THREE.BoxGeometry(0.05, 1, 0.05);
    this.tunnelMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color('#ff7a1a'),
      transparent: true,
      opacity: 1,
      fog: true,
    });
    const mesh = new THREE.InstancedMesh(geo, this.tunnelMat, count);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const colors = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const x = side * (3.2 + Math.random() * 5);
      const h = 0.6 + Math.pow(Math.random(), 2) * 7;
      const z = -Math.random() * 70;
      const y = -2.6 + h / 2;
      m.compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(1, h, 1));
      mesh.setMatrixAt(i, m);
      const c = new THREE.Color()
        .lerpColors(EMBER, AMBER, Math.random())
        .multiplyScalar(0.18 + Math.pow(Math.random(), 2) * 0.75);
      colors.set([c.r, c.g, c.b], i * 3);
    }
    mesh.instanceColor = new THREE.InstancedBufferAttribute(colors, 3);
    this.tunnel.add(mesh);
    // floor glow lines
    const lineMat = new THREE.LineBasicMaterial({
      color: '#ff5a10',
      transparent: true,
      opacity: 0.35,
    });
    for (let k = -3; k <= 3; k++) {
      const g = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(k * 1.4, -2.6, 2),
        new THREE.Vector3(k * 0.2, -2.6, -70),
      ]);
      this.tunnel.add(new THREE.Line(g, lineMat));
    }
    this.scene.add(this.tunnel);
  }

  private buildDust() {
    const n = 700;
    const pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++)
      pos.set(
        [(Math.random() - 0.5) * 24, (Math.random() - 0.5) * 14, -Math.random() * 30 + 4],
        i * 3,
      );
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uAlpha: { value: 0 },
        uSize: { value: 9 * this.renderer.getPixelRatio() },
      },
      vertexShader: `uniform float uTime; uniform float uSize; varying float vF;
        void main(){ vec3 p=position; p.y += sin(uTime*0.2 + p.x)*0.3; p.x += cos(uTime*0.15+p.z)*0.3;
          vec4 mv=modelViewMatrix*vec4(p,1.0); gl_Position=projectionMatrix*mv; vF = clamp(1.0 + mv.z/30.0, 0.0, 1.0);
          gl_PointSize=uSize/ -mv.z; }`,
      fragmentShader: `uniform float uAlpha; varying float vF; void main(){ float d=length(gl_PointCoord-0.5); if(d>0.5) discard;
          float f=smoothstep(0.5,0.0,d); gl_FragColor=vec4(vec3(1.0,0.6,0.3)*f, f*uAlpha*vF*0.5); }`,
    });
    this.dust = new THREE.Points(geo, mat);
    this.dust.frustumCulled = false;
    this.scene.add(this.dust);
  }

  private buildHorizon() {
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { uAlpha: { value: 0 } },
      vertexShader: `varying vec3 vN; varying vec3 vV; void main(){ vec4 mv=modelViewMatrix*vec4(position,1.0); vN=normalize(normalMatrix*normal); vV=normalize(-mv.xyz); gl_Position=projectionMatrix*mv; }`,
      fragmentShader: `varying vec3 vN; varying vec3 vV; uniform float uAlpha;
        void main(){ float f = pow(1.0-abs(dot(vN,vV)), 5.0); vec3 col = mix(vec3(1.0,0.35,0.05), vec3(1.0,0.8,0.45), f);
          gl_FragColor = vec4(col*f*2.2, f*uAlpha); }`,
    });
    this.horizon = new THREE.Mesh(new THREE.SphereGeometry(30, 96, 64), mat);
    this.horizon.position.set(0, -42, -18);
    this.scene.add(this.horizon);
  }

  private buildWarp() {
    const n = 1400;
    const pos = new Float32Array(n * 2 * 3);
    const dir = new Float32Array(n * 2 * 3);
    const off = new Float32Array(n * 2);
    const end = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const d = [Math.cos(a), Math.sin(a), 0];
      const o = Math.random();
      for (let k = 0; k < 2; k++) {
        dir.set(d, (i * 2 + k) * 3);
        off[i * 2 + k] = o;
        end[i * 2 + k] = k;
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aDir', new THREE.BufferAttribute(dir, 3));
    geo.setAttribute('aOff', new THREE.BufferAttribute(off, 1));
    geo.setAttribute('aEnd', new THREE.BufferAttribute(end, 1));
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { uTime: { value: 0 }, uWarp: { value: 0 } },
      vertexShader: `attribute vec3 aDir; attribute float aOff; attribute float aEnd; uniform float uTime; uniform float uWarp; varying float vA;
        void main(){ float t = fract(aOff + uTime*(0.12 + uWarp*0.9)); float r = 0.3 + t*t*14.0;
          float len = (0.05 + uWarp*2.4) * t;
          float rr = r + aEnd*len;
          vec3 p = vec3(aDir.xy*rr, -6.0 + t*4.0);
          vA = t*uWarp; gl_Position = projectionMatrix*modelViewMatrix*vec4(p,1.0); }`,
      fragmentShader: `varying float vA; void main(){ gl_FragColor = vec4(vec3(1.0,0.45,0.12)*1.4, vA); }`,
    });
    this.warp = new THREE.LineSegments(geo, mat);
    this.warp.frustumCulled = false;
    this.scene.add(this.warp);
  }

  private resize() {
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.composer.setSize(w, h);
    this.bloom.setSize(Math.round(w / 2), Math.round(h / 2));
    this.camera.aspect = w / h;
    // keep the lens a similar size on tall/narrow screens
    this.camera.fov = w / h < 1 ? 56 : 38;
    this.camera.updateProjectionMatrix();
  }

  private loop = () => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.loop);
    if (document.hidden) return;
    const t = this.clock.getElapsedTime();
    const s = this.state;
    const solid = s.solidify * s.solidScroll * (1 - s.burst);

    this.ringUniforms.uReveal.value = solid;
    this.ringUniforms.uTime.value = t;
    this.discMat.uniforms.uAlpha!.value = solid;
    this.discMat.uniforms.uTime!.value = t;
    const pu = this.particleMat.uniforms;
    pu.uA!.value = s.assemble;
    pu.uB!.value = s.burst;
    pu.uC!.value = s.vortex;
    pu.uTime!.value = t;
    // particles fade as the solid takes over, and come back when it bursts
    pu.uAlpha!.value = s.particles * (1 - solid * 0.92);
    this.embers.material.uniforms.uTime!.value = t;
    this.embers.material.uniforms.uAlpha!.value = solid;

    // ease the pointer (lens tilts toward the cursor; camera drifts slightly the other way)
    this.ptr.x += (this.ptr.tx - this.ptr.x) * 0.045;
    this.ptr.y += (this.ptr.ty - this.ptr.y) * 0.045;
    const idleYaw = t * 0.1;
    this.lens.position.set(s.lensX, s.lensY + Math.sin(t * 1.5) * 0.04, 0);
    this.lens.scale.setScalar(s.lensScale);
    this.lens.rotation.set(
      0.32 + Math.sin(t * 0.4) * 0.05 + this.ptr.y * 0.18,
      -0.55 + idleYaw + this.ptr.x * 0.3,
      0.12,
    );

    const beamA = s.beam * solid;
    this.beamIn.material.uniforms.uAlpha!.value = beamA;
    this.beamOut.material.uniforms.uAlpha!.value = beamA;
    this.beamIn.material.uniforms.uTime!.value = t;
    this.beamOut.material.uniforms.uTime!.value = t;
    this.beamIn.position.set(s.lensX, s.lensY, 0);
    this.beamOut.position.set(s.lensX, s.lensY, 0);
    this.beamIn.visible = this.beamOut.visible = beamA > 0.001;

    this.tunnelMat.opacity = s.tunnel;
    this.tunnel.visible = s.tunnel > 0.001;
    this.tunnel.position.z = (t * 0.6) % 6;
    this.dust.material.uniforms.uTime!.value = t;
    this.dust.material.uniforms.uAlpha!.value = s.dust;
    this.dust.visible = s.dust > 0.001;
    this.horizon.material.uniforms.uAlpha!.value = s.horizon;
    this.horizon.position.y = -42 + s.horizon * 9;
    this.horizon.visible = s.horizon > 0.001;
    this.warp.material.uniforms.uTime!.value = t;
    this.warp.material.uniforms.uWarp!.value = s.warp;
    this.warp.visible = s.warp > 0.001;

    this.camera.position.set(-this.ptr.x * 0.35, this.ptr.y * 0.2, s.camZ);
    this.camera.lookAt(-this.ptr.x * 0.35, this.ptr.y * 0.2, 0);
    this.bloom.strength = s.bloom;
    this.composer.render();
  };

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    window.removeEventListener('pointermove', this.onPointer);
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose?.();
      const mat = m.material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
      else mat?.dispose?.();
    });
    this.composer.dispose();
    this.renderer.dispose();
  }
}
