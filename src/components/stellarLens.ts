// oOo galaxy rendering. Static lens geometry, locally animated emissive gas.
  // For each impact parameter, integrate u'' + u = 3/2 u², u=1/r.
  // Rotation symmetry lets all pixels share this table. Rows 0..H-2 hold
  // u(phi), the last row holds the outgoing angle for rays escaping to infinity.
  function paths() {
    const W=2048,H=512,step=3*Math.PI/(H-2)
    const table = new Uint16Array(W*H)
    for (let i=0;i<W;i++){
      const q=i/(W-1)
      let u=0,v=1/Math.max(.04,32*q*q),angle=0
      for(let j=1;j<H-1;j++){
        v+=.5*step*u*(1.5*u-1)
        u+=step*v
        v+=.5*step*u*(1.5*u-1)
        if (u>=1) {
          for (let k=j;k<H-1;k++) table[i+k*W]=65535
          break
        }
        if (u<=0) {angle=(j-u/(step*v))*step;break}
        table[i+j*W]=Math.round(u*65535)
      }
      table[i+(H-1)*W]=Math.round(angle/(Math.PI*3)*65535)
    }
    // Two UNORM channels interpolate on devices without float-linear textures.
    const bytes=new Uint8Array(2*table.length)
    for (let i=0;i<table.length;i++){
      bytes[i*2]=table[i]>>>8
      bytes[i*2+1]=table[i]&255
    }
    return bytes
  }

  const vertex=`#version 300 es
    void main(){
      vec2 p=vec2(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.);
      gl_Position=vec4(p,0.,1.);
    }`
  const fragment=`#version 300 es
    precision highp float;
    uniform sampler2D pathMap, grains, galaxy;
    uniform vec2 resolution, focus;
    uniform float time, tilt, radius;
    out vec4 outColor;
    const float pi=3.14159265359;
    float path(float x, float row){
      return dot(texture(pathMap,vec2(x,(row+.5)/512.)).rg,vec2(256.,1.)/257.);
    }
    float noise(vec2 p){return textureLod(grains,p/512.,0.).r;}
    float fbm(vec2 p){
      float w=.51, v=0.;
      for(int j=0;j<5;j++){
        v+=w*noise(p);p=p*2.071+vec2(14.3,27.8);w*=.52;
      }
      return v;
    }
    // Spiral density bands. Different radial scales have different angular
    // frequencies. Continuous phase coordinates keep the azimuth seam closed.
    float filaments(float r, float a, float t){
      float lr=log(r);
      float phase=a+lr*3.4-t;
      vec2 orbit=vec2(cos(phase),sin(phase));
      float shear=fbm(vec2(lr*6.,0.)+orbit*2.);
      float eddy=fbm(vec2(lr*31.+shear*6.+sin(a-t*1.9),cos(a-.8*t)*18.));
      float thread=fbm(vec2(lr*128.+eddy*7.+sin(a-t)*2.,sin(a-t)*15.+t*.12));
      float hot=pow(max(0.,.27*shear+.38*eddy+.35*thread),4.);
      return .014+hot*9.9;
    }
    vec3 gas(float u, float signSide, vec2 n, float b, float t, float depth){
      if(u<.032 || u>.347) return vec3(0);
      float r=1./u;
      float angle=atan(-n.y,n.x*sin(tilt)) + (signSide<0.?pi:0.);
      float v=inversesqrt(2.*(r-1.));
      float doppler=sqrt(max(0.,1.-v*v))/(1.-v*clamp(n.x*b/r,-1.,1.));
      float heat=smoothstep(2.9,4.3,r)*(1.-smoothstep(8.,21.,r));
      float angular=pow(4.5/r,1.5);
      // Crossfade an advecting pattern before differential rotation winds
      // it into aliasing. There is no time discontinuity at the loop boundary.
      float clock = t/12.;
      float f=filaments(r,angle,fract(clock)*6.4*angular);
      f=mix(f,filaments(r,angle,fract(clock+.5)*6.4*angular),abs(fract(clock)*2.-1.));
      float power=heat*pow(4.6/r,2.5)*pow(doppler,1.9)*(.045+1.46*f);
      vec3 warm=mix(vec3(1.,.43,.20),vec3(1.,.89,.71),smoothstep(.25,1.45,power));
      return power*warm*depth*.85;
    }
    void main(){
      vec2 d=(gl_FragCoord.xy-focus*resolution)*2.598076/radius;
      float spin=.172;
      d=mat2(cos(spin),-sin(spin),sin(spin),cos(spin))*d;
      float b=max(length(d),.0001);
      vec2 n=d/b;
      float x=(min(sqrt(b/32.),1.)*2047.+.5)/2048.;
      float angle=path(x,511.)*3.*pi;
      vec3 color=vec3(.00002,.00004,.0001);
      if (angle>0. && b>2.598){
        float bend=angle-pi;
        // Each ray looks up a separate direction on the background sky.
        vec2 dir=n*sin(bend-.025*b);
        vec2 uv=vec2(.55,.39)+mat2(.67,.36,-.36,.67)*dir;
        uv.x+=.018*sin(time*.043);
        vec3 sky=textureLod(galaxy,uv,0.).rgb;
        float star=pow(noise(dir*480.+7.),22.);
        color+=sky*sky*vec3(.22,.26,.36)+star*vec3(.22,.32,.42);
      }
      if(b>16.){
        outColor=vec4(pow(1.-exp(-color*1.35),vec3(.55)),1.);
        return;
      }
      float phi=atan(sin(tilt),-n.y*cos(tilt));
      // Slowly changing disk thickness and sheared plumes. Keep the
      // geodesic of the lensed background independent from disk turbulence.
      vec2 flow=mix(d*vec2(1.,1.6),vec2(1.9*n.x,b*1.2+.96*n.y),smoothstep(1.3,2.8,abs(d.y)));
      float cloud=fbm(flow*1.6+vec2(.21*time,.035*time));
      float plume=fbm(flow*4.+vec2(cloud*2.7-time*.16,cloud*1.4));
      float disturb=(cloud-.5)*.014+(plume-.5)*.003;
      float sampleX=clamp(x+disturb*smoothstep(2.64,5.,b),.0005,.9995);
      float u0=path(sampleX,510.*phi/(3.*pi));
      float u1=path(sampleX,510.*(phi+pi)/(3.*pi));
      float u2=path(x,510.*(phi+2.*pi)/(3.*pi));
      vec3 disc=gas(u0,1.,n,b,time,1.);
      color+=disc*clamp(.09+plume*1.86,.26,1.75)*(1.-smoothstep(12.,16.,b));
      color+=gas(u1,-1.,n,b,time,.065+.22*smoothstep(-.14,.25,n.y));
      color+=gas(u2,1.,n,b,time,.13);
      float delta=abs(b-2.598076);
      float edge=.41*exp(-delta*112.)+.01*exp(-delta*10.);
      float side=.72+.51*n.x;
      float scatter=smoothstep(2.74,3.5,b)*exp(-abs(b-4.)*1.3);
      float high=smoothstep(-.12,.28,n.y);
      color+=vec3(1.,.57,.29)*scatter*high*(.04+cloud*cloud*.43)*side;
      float core=exp(-abs(d.y+.215+.035*(cloud-.5))*32.);
      color+=vec3(1.,.77,.54)*core*(.22+1.19*plume)*(.44+.56*side)*exp(-abs(d.x)*.15);
      float halo=(.012*exp(-delta*1.9)+.003*exp(-delta*.35))*smoothstep(2.43,2.67,b);
      float haze=.032*exp(-abs(d.y+.21)*4.)*exp(-abs(d.x)*.24);
      if (abs(d.y)<2.) {
        // Diffuse dust above and below the very bright foreground ribbon.
        float y=d.y+.2;
        float mist=fbm(vec2(1.1*d.x-time*.19,9.*y+.8*cloud));
        haze+=pow(mist,4.)*.82*exp(-abs(y)*4.)*smoothstep(1.15,4.,abs(d.x));
      }
      color+=vec3(1.,.62,.31)*(edge*side+halo+haze)*side;
      vec3 film=1.-exp(-color*1.35);
      outColor=vec4(pow(film,vec3(.55)),1.);
    }`

  export function createLens(gl: WebGL2RenderingContext, sky: HTMLImageElement, canvas: HTMLCanvasElement) {
    let pixelBudget=1280000
    function compile(kind: number,source: string){
      const shader=gl.createShader(kind)!
      gl.shaderSource(shader,source)
      gl.compileShader(shader)
      if (!gl.getShaderParameter(shader,gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(shader) || 'shader')
      return shader
    }
    const program=gl.createProgram()!
    gl.attachShader(program,compile(gl.VERTEX_SHADER,vertex))
    gl.attachShader(program,compile(gl.FRAGMENT_SHADER,fragment))
    gl.linkProgram(program)
    if(!gl.getProgramParameter(program,gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program) || 'program')
    gl.useProgram(program)
    const loc=(name: string)=>gl.getUniformLocation(program,name)
    function texture(name: string,unit: number,repeat: boolean){
      gl.activeTexture(gl.TEXTURE0+unit)
      gl.bindTexture(gl.TEXTURE_2D,gl.createTexture())
      gl.uniform1i(loc(name),unit)
      for (const prop of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])
        gl.texParameteri(gl.TEXTURE_2D,prop,repeat?gl.REPEAT:gl.CLAMP_TO_EDGE)
      for(const prop of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER])
        gl.texParameteri(gl.TEXTURE_2D,prop,gl.LINEAR)
    }
    texture('pathMap',0,false)
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RG8,2048,512,0,gl.RG,gl.UNSIGNED_BYTE,paths())
    texture('grains',1,true)
    let seed=317
    const random=Uint8Array.from({length:512*512},()=>((seed=Math.imul(seed,1664525)+1013904223|0)>>>24))
    gl.texImage2D(gl.TEXTURE_2D,0,gl.R8,512,512,0,gl.RED,gl.UNSIGNED_BYTE,random)
    texture('galaxy',2,true)
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGB,gl.RGB,gl.UNSIGNED_BYTE,sky)
    const time=loc('time'), tilt=loc('tilt'), radius=loc('radius'), focus=loc('focus'), resolution=loc('resolution')
    return (seconds: number,view: number)=>{
      const w=canvas.clientWidth,h=canvas.clientHeight
      if(!w || !h)return
      const scale=Math.min(1.65,devicePixelRatio,Math.sqrt(pixelBudget/(w*h)))
      const W=Math.round(w*scale),H=Math.round(h*scale)
      if(canvas.width!==W || canvas.height!==H){
        canvas.width=W;canvas.height=H
        gl.viewport(0,0,W,H)
      }
      const narrow=w<640
      gl.uniform2f(resolution,W,H)
      gl.uniform2f(focus,narrow ? .73 : .708, .536)
      gl.uniform1f(radius,narrow ? Math.min(.13*W,.18*H) : Math.min(.114*W,.209*H))
      gl.uniform1f(time,seconds)
      gl.uniform1f(tilt,.033+.048*view+.005*Math.sin(seconds*.19))
      gl.drawArrays(gl.TRIANGLES,0,3)
    }
  }

