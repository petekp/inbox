import { unlitSurfaceManifest, createDynamicManifestDriver } from '@petepetrash/munari/gpu'

const wgsl = `
struct Frame { mvp: mat4x4f }
struct Controls {
  camera: vec4f,
  view: vec4f,
  modes: vec4f,
  cut: vec4f,
  tint: vec4f,
}
@group(0) @binding(0) var<uniform> frame:Frame;
@group(1) @binding(0) var<uniform> u:Controls;
@group(1) @binding(1) var smp:sampler;
@group(1) @binding(2) var sharedTex:texture_2d<f32>;
@group(1) @binding(3) var clientTex:texture_2d<f32>;
@group(1) @binding(4) var originalTex:texture_2d<f32>;
@group(1) @binding(5) var sharedGaps:texture_2d<f32>;
@group(1) @binding(6) var clientGaps:texture_2d<f32>;
@group(1) @binding(7) var sharedWeight:texture_2d<f32>;
@group(1) @binding(8) var clientWeight:texture_2d<f32>;
struct Point {
  @builtin(position) pos:vec4f,
  @location(0) uv:vec2f,
}
@vertex fn vsMain(@location(0) pos:vec3f,@location(1) uv:vec2f)->Point{
 var p:Point;
 let clip=frame.mvp*vec4f(pos,1.);
 p.pos=vec4f(clip.xy*u.camera.x+u.camera.yz*clip.w,clip.zw);
 p.uv=vec2f(uv.x,1.-uv.y);
 return p;
}
fn positionAt(uv:vec2f, offsets:texture_2d<f32>)->vec2f{
 let size=textureDimensions(offsets,0);
 if(size.x==1u){return uv;}
 let row=clamp(i32(uv.y*f32(size.y)),0,i32(size.y)-1);
 let low=textureLoad(offsets,vec2i(0,row),0).r;
 let high=textureLoad(offsets,vec2i(1,row),0).r;
 let offset=(round(low*255.)+round(high*255.)*256.-32768.)/16.;
 return vec2f(uv.x,clamp(uv.y-offset/u.view.w,0.,1.));
}
@fragment fn fsMain(@location(0) uv:vec2f)->@location(0) vec4f{
 let size=u.view.xy;
 let xy=uv*size;
 let p=xy+vec2f(0.,u.view.z);
 let coords=p/vec2f(size.x,u.view.w);
 var refCoords=coords;
 var clientCoords=coords;
 if(u.tint.w==2.){
   refCoords=positionAt(coords,sharedWeight);
   clientCoords=positionAt(coords,clientWeight);
 }
 var a=textureSampleLevel(sharedTex,smp,refCoords,0.).rgb;
 var b=textureSampleLevel(clientTex,smp,clientCoords,0.).rgb;
 if(u.tint.w==1.){
   a=clamp(a+u.tint.xyz*textureSampleLevel(sharedWeight,smp,coords,0.).r,vec3f(0.),vec3f(1.));
   b=clamp(b+u.tint.xyz*textureSampleLevel(clientWeight,smp,coords,0.).r,vec3f(0.),vec3f(1.));
 }
 let amount=u.modes.x;
 let k=u.modes.y;
 let wipe=1.-smoothstep(amount*1.28-.275,amount*1.28,.72*uv.x+.28*uv.y);
 let isRaw=k==2.||k==4.;
 var outColor=mix(a,b,wipe);
 if(k>.5){
 let base=textureSampleLevel(originalTex,smp,coords,0.).rgb;
 let referenceColor=select(a,base,u.modes.y>2.5);
 let raw=abs(referenceColor-b);
 let intensity=max(max(raw.r,raw.g),raw.b);
 let ink=dot(b-referenceColor,vec3f(.2126,.7152,.0722));
 let cyan=vec3f(.24,.82,1.);
 let amber=vec3f(1.,.55,.29);
 let color=select(amber,cyan,ink>=0.);
 let heat=mix(b*.17,color,smoothstep(u.cut.x,u.cut.x+.45,intensity*u.cut.y));
 outColor=select(mix(a,heat,amount),raw,isRaw);
 }
 let border=min(min(xy.x,xy.y),min(size.x-xy.x,size.y-xy.y));
 if(!isRaw){outColor=mix(outColor,vec3f(.53,.69,.88),u.modes.w*(1.-smoothstep(.0,1.6,border)));}
 if(u.cut.z>0. && u.tint.w==0.){
   let sharedMask=textureSampleLevel(sharedGaps,smp,coords,0.);
   let clientMask=textureSampleLevel(clientGaps,smp,coords,0.);
   let mixAmount=select(select(wipe,amount,k>.5),1.,isRaw);
   let mark=mix(sharedMask,clientMask,mixAmount);
   outColor=mix(outColor,mark.rgb,mark.a);
 }
 return vec4f(outColor*u.modes.z,u.modes.z);
}
`
const manifest = {
  ...unlitSurfaceManifest,
  name: 'inbox-projection',
  wgsl,
  readsCameraPosition: false,
  readsKeyLightPosition: false,
  readsKeyLight: false,
  customUniforms: {
    byteSize: 80,
    initial: {
      camera: [1, 0, 0, 0],
      view: [400, 520, 0, 1200],
      modes: [1, 0, 1, 0],
      cut: [0.025, 1, 0, 0],
      tint: [0, 0, 0, 0],
    },
    pack(values, view, offset) {
      for (const name of ['camera', 'view', 'modes', 'cut', 'tint']) {
        for (const v of values[name]) {
          view.setFloat32(offset, v, true)
          offset += 4
        }
      }
    },
  },
}
export function projectionDriver(shared, client, original, sharedGaps, clientGaps, sharedWeight, clientWeight) {
  return createDynamicManifestDriver(manifest, [
    { textureBinding: 2, samplerBinding: 1, getView: renderer => shared.getView(renderer) },
    { textureBinding: 3, getView: renderer => client.getView(renderer) },
    { textureBinding: 4, getView: renderer => original.getView(renderer) },
    { textureBinding: 5, getView: renderer => sharedGaps.getView(renderer) },
    { textureBinding: 6, getView: renderer => clientGaps.getView(renderer) },
    { textureBinding: 7, getView: renderer => sharedWeight.getView(renderer) },
    { textureBinding: 8, getView: renderer => clientWeight.getView(renderer) },
  ])
}
