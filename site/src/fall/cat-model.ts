import {
  Bone,
  BufferAttribute,
  BufferGeometry,
  Group,
  Mesh,
  ShaderMaterial,
  Skeleton,
  SkinnedMesh,
  SphereGeometry,
  Vector3,
} from "three";
import { coatMaterial } from "./coat";
import { glslLight, lightUniforms } from "./light";
import { unpack } from "./unpack";

interface Header {
  bones: { name: string; parent: string | null; p: [number, number, number] }[];
  scale: number;
  parts: Record<string, [offset: number, length: number]>;
}

const TYPES = {
  position: [Int16Array, 4, true],
  normal: [Int8Array, 4, true],
  coat: [Uint8Array, 4, true],
  skinIndex: [Uint8Array, 4, false],
  skinWeight: [Uint8Array, 4, true],
  index: [Uint16Array, 1, false],
  trimPosition: [Int16Array, 4, true],
  trimNormal: [Int8Array, 4, true],
  trimIndex: [Uint16Array, 1, false],
} as const;

/** Turns a small part of the cat (an eye, the mouth) the colours of the light it is in. */
const part = (vertex: string, fragment: string, uniforms: Record<string, { value: unknown }>) =>
  new ShaderMaterial({
    vertexShader: `varying vec3 vP,vN,vW; ${vertex}
void main(){ vP=position; vec3 p=shape(position); vN=normalize(mat3(modelMatrix)*normal); vec4 w=modelMatrix*vec4(p,1.); w.xyz+=after(w.xyz); vW=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }`,
    fragmentShader: `varying vec3 vP,vN,vW; ${glslLight} ${fragment}`,
    uniforms: { ...lightUniforms(), ...uniforms },
  });

const STILL = "vec3 shape(vec3 p){return p;} vec3 after(vec3 w){return vec3(0.);}";

export interface CatModel {
  /** The cat, about three units long, nose towards +z. Move and turn this. */
  root: Group;
  bones: Record<string, Bone>;
  rest: Record<string, Vector3>;
  eyes: { gaze: Vector3; lid: { value: number }; low: { value: number }; pupil: { value: number }; slant: { value: number } };
  whiskerWind: { value: Vector3 };
  /** Opens the mouth, and puts the tongue out, each from 0 to 1. */
  gape(open: number, tongue?: number): void;
}

export async function loadCat(url: string): Promise<CatModel> {
  const { head, attribute: read } = await unpack<Header>(url);
  const attribute = (name: keyof typeof TYPES) => {
    const [Type, size, normalized] = TYPES[name];
    return read(name, Type, size, normalized);
  };

  const bones: Record<string, Bone> = {};
  const rest: Record<string, Vector3> = {};
  const list = head.bones.map(({ name, parent, p }) => {
    const bone = new Bone();
    bone.name = name;
    rest[name] = new Vector3(...p);
    bone.position.copy(rest[name]);
    if (parent) {
      bone.position.sub(rest[parent]);
      bones[parent].add(bone);
    }
    bones[name] = bone;
    return bone;
  });

  // Positions are stored as fractions of `scale`, so the mesh is that much bigger than its numbers.
  const base = new BufferGeometry();
  const position = attribute("position");
  const points = new Float32Array(position.count * 3);
  for (let i = 0; i < position.count; i++) {
    points[i * 3] = position.getX(i) * head.scale;
    points[i * 3 + 1] = position.getY(i) * head.scale;
    points[i * 3 + 2] = position.getZ(i) * head.scale;
  }
  base.setAttribute("position", new BufferAttribute(points, 3));
  for (const name of ["normal", "coat", "skinIndex", "skinWeight"] as const) base.setAttribute(name, attribute(name));
  base.setIndex(attribute("index"));

  const root = new Group();
  root.add(list[0]);
  root.updateMatrixWorld(true);
  const skeleton = new Skeleton(list);
  const open = { value: 0 }, tongue = { value: 0 };
  const body = new SkinnedMesh(base, coatMaterial(open, tongue));
  body.frustumCulled = false;
  body.receiveShadow = body.castShadow = true;
  body.bind(skeleton);
  root.add(body);

  // The model has four teeth of its own. Two of them are fangs.
  const teethShape = new BufferGeometry();
  const tp = attribute("trimPosition");
  const local = new Float32Array(tp.count * 3);
  for (let i = 0; i < tp.count; i++) {
    const x = tp.getX(i) * head.scale, y = tp.getY(i) * head.scale, fang = Math.abs(x) > 0.0569;
    local[i * 3] = x * (fang ? 0.94 : 0.9);
    // The two in front are only there to be seen between those.
    local[i * 3 + 1] = fang ? (y - 0.357) * 1.05 : (y - 0.361) * 0.45;
    local[i * 3 + 2] = tp.getZ(i) * head.scale - 0.018;
    local[i * 3] -= rest.head.x;
    local[i * 3 + 2] -= rest.head.z;
  }
  teethShape.setAttribute("position", new BufferAttribute(local, 3));
  teethShape.setAttribute("normal", attribute("trimNormal"));
  teethShape.setIndex(attribute("trimIndex"));
  const teeth = new Mesh(
    teethShape, part(STILL, "void main(){ vec3 N=normalize(vN); gl_FragColor=vec4(vec3(.93,.88,.76)*(ambient(N)*.8+uFill*.8+uSun*clamp(dot(N,uSunDir),0.,1.)*.5),1.); }", {}),
  );
  teeth.position.y = 0.36 - rest.head.y;
  bones.head.add(teeth);

  const noseShape = new SphereGeometry(1, 24, 16);
  const np = noseShape.getAttribute("position");
  for (let i = 0; i < np.count; i++) {
    const y = np.getY(i);
    np.setX(i, np.getX(i) * (0.72 + 0.38 * y - 0.1 * y * y));
  }
  noseShape.computeVertexNormals();
  const nose = new Mesh(
    noseShape,
    part(
      STILL,
      /* glsl */ `void main(){
  vec3 N=normalize(vN),V=normalize(cameraPosition-vW);
  float hole=smoothstep(.20,.10,length((vP.xy-vec2(sign(vP.x)*.42,-.38))*vec2(1.,1.5)))*step(0.,vP.z);
  vec3 c=vec3(.366,.209,.202)*1.25*(ambient(N)+uFill+uSun*clamp(dot(N,uSunDir)*.7+.3,0.,1.)*.8)*(1.-hole*.75);
  c+=pow(max(0.,dot(N,normalize(uFillDir+V+vec3(0.,.5,0.)))),50.)*.38;
  gl_FragColor=vec4(c,1.); }`,
      {},
    ),
  );
  nose.position.set(0, 0.438, 1.226).sub(rest.head);
  nose.scale.set(0.056, 0.036, 0.03);
  nose.rotation.x = -0.35;
  bones.head.add(nose);

  // Eyes. The lids are drawn on the ball, which is cheaper than having any.
  const gaze = new Vector3(0, 0, 1);
  const lid = { value: 0.3 }, low = { value: 0.06 }, pupil = { value: 0.55 }, slant = { value: 0.05 };
  const eyeUniforms = { uGaze: { value: gaze }, uTurn: { value: 0 }, uLid: lid, uLow: low, uPupil: pupil, uSlant: slant };
  const ball = new SphereGeometry(1, 40, 28);
  for (const side of [1, -1]) {
    const eye = new Mesh(
      ball,
      part(
        STILL,
        /* glsl */ `
uniform vec3 uGaze; uniform float uTurn; uniform float uLid,uLow,uPupil,uSide,uSlant;
void main(){
  vec3 p=normalize(vP), N=normalize(vN), V=normalize(cameraPosition-vW);
  // The balls are set at an angle, and look the same way in spite of it.
  float ca=cos(uTurn),sa=sin(uTurn); vec3 g=normalize(vec3(ca*uGaze.x-sa*uGaze.z,uGaze.y+.10,sa*uGaze.x+ca*uGaze.z)); vec3 r=normalize(cross(vec3(0.,1.,0.),g)); vec3 u=cross(g,r);
  vec2 q=vec2(dot(p,r),dot(p,u)); float front=dot(p,g);
  float d=length(q)/.80;
  float ang=atan(q.y,q.x);
  // Amber, with threads running out from the middle.
  float thread=.5+.5*sin(ang*46.+sin(ang*17.)*2.); thread=mix(.7,1.12,thread*smoothstep(.25,.8,d));
  vec3 iris=mix(vec3(1.,.658,.130),vec3(.617,.701,.159),smoothstep(.62,.28,d))*thread;
  iris=mix(iris,vec3(.30,.13,.03),smoothstep(.72,1.,d));
  float w=mix(.13,.92,uPupil); float pd=length(vec2(q.x/w,q.y/mix(.80,.92,uPupil)))/.70;
  float pup=smoothstep(1.03,.95,pd);
  vec3 col=mix(vec3(.05,.025,.02),iris,smoothstep(1.03,.97,d)*step(0.,front));
  col=mix(col,vec3(.012,.010,.014),pup*step(0.,front));
  float diff=clamp(dot(N,uSunDir)*.6+.4,0.,1.);
  col*=ambient(N)*.9+uFill*.9+uSun*diff*.55;
  // The lids shade what is under them.
  // Positive slant pulls the inner corners down, which is a cat with an opinion.
  float outer=p.x*uSide;
  float lidY=mix(1.05,-.95,uLid)+outer*uSlant-.26*p.x*p.x*(1.-uLid);
  float lowY=mix(-1.05,.6,uLow)+.30*p.x*p.x;
  col*=1.-.55*smoothstep(.34,.0,lidY-p.y);
  // A window of sky in each one.
  vec3 R=reflect(-V,N); float fres=.04+.5*pow(1.-max(0.,dot(N,V)),4.);
  vec3 env=mix(uGround,uSky*1.3,smoothstep(-.1,.5,R.y))+uSun*2.2*pow(max(0.,dot(R,uSunDir)),40.);
  col+=env*fres;
  vec3 H1=normalize(uFillDir+V+vec3(-.10,.34,0.)); col+=vec3(1.,.98,.95)*smoothstep(.978,.990,dot(N,H1))*1.15;
  vec3 H2=normalize(uFillDir+V+vec3(.42,-.42,0.)); col+=vec3(.9,.95,1.)*pow(smoothstep(.93,1.,dot(N,H2)),2.)*.09;
  float line=.055;
  float up=smoothstep(-.012,.012,p.y-lidY), dn=smoothstep(-.012,.012,lowY-p.y);
  vec3 skin=vec3(.150,.159,.156); vec3 lit=skin*(ambient(N)+uFill*.9+uSun*diff*.8)*mix(.80,1.,smoothstep(lidY,1.,p.y));
  vec3 rim=vec3(.10,.045,.035);
  col=mix(col,mix(rim,lit,smoothstep(line*.5,line*1.5,p.y-lidY)),up);
  vec3 lit2=vec3(.95,.86,.78)*(ambient(N)+uFill*.8)*.8;
  // Shut, all that shows of the lower lid is the edge of it. That is the line you know a cat is asleep by.
  float shut=smoothstep(-.12,.02,lowY-lidY); lit2=mix(lit2,lit,shut*smoothstep(.10,.24,lowY-p.y));
  col=mix(col,mix(rim,lit2,smoothstep(line*.4,line*1.2,lowY-p.y)),dn);
  gl_FragColor=vec4(col,1.);
}`,
        { ...eyeUniforms, uTurn: { value: side * 0.21 }, uSide: { value: side } },
      ),
    );
    eye.position.set(side * 0.172, 0.522, 0.948).sub(rest.head);
    eye.scale.set(0.132, 0.136, 0.122);
    eye.rotation.set(-0.12, side * 0.3, 0);
    bones.head.add(eye);
  }

  // Whiskers, four a side, bending with the wind.
  const whiskerWind = { value: new Vector3() };
  const hair: number[] = [], along: number[] = [], faces: number[] = [];
  for (const side of [1, -1])
    for (let k = 0; k < 4; k++) {
      const from = new Vector3(side * (0.13 + 0.012 * k), 0.345 - k * 0.028, 1.135 - 0.012 * k).sub(rest.head);
      const to = from.clone().add(new Vector3(side * (0.62 - 0.05 * k), 0.10 - k * 0.09, -0.02 - 0.05 * k));
      const n = 9;
      for (let i = 0; i <= n; i++) {
        const t = i / n, p = from.clone().lerp(to, t);
        p.y += Math.sin(t * Math.PI) * 0.05;
        const w = 0.0055 * (1 - t * 0.8);
        const start = hair.length / 3;
        for (const [a, b] of [[0, 1], [0.87, -0.5], [-0.87, -0.5]]) {
          hair.push(p.x, p.y + a * w, p.z + b * w);
          along.push(0, t, 0);
        }
        if (i < n) for (let j = 0; j < 3; j++) faces.push(start + j, start + 3 + j, start + ((j + 1) % 3), start + ((j + 1) % 3), start + 3 + j, start + 3 + ((j + 1) % 3));
      }
    }
  const whiskers = new BufferGeometry();
  whiskers.setAttribute("position", new BufferAttribute(new Float32Array(hair), 3));
  whiskers.setAttribute("normal", new BufferAttribute(new Float32Array(along), 3));
  whiskers.setIndex(faces);
  const w = new Mesh(
    whiskers,
    part(
      "uniform vec3 uBend; vec3 shape(vec3 p){return p;} vec3 after(vec3 w){return uBend*normal.y*normal.y;}",
      "void main(){ gl_FragColor=vec4(vec3(.98,.95,.9)*(uSky*.8+uFill+uSun*.7),1.); }",
      { uBend: whiskerWind },
    ),
  );
  w.material.side = 2;
  w.frustumCulled = false;
  bones.head.add(w);

  return {
    root,
    bones,
    rest,
    eyes: { gaze, lid, low, pupil, slant },
    whiskerWind,
    gape(wide, out = 0) {
      open.value = wide;
      tongue.value = out;
      bones.mouth.rotation.x = -0.05 + wide * 0.8;
      // There is no room for them behind a lip.
      teeth.visible = wide > 0.02;
      teeth.scale.y = Math.min(1, wide * 5);
    },
  };
}
