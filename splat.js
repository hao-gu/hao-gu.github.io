// Orthographic Gaussian renderer. Store center, RGB, opacity and the six
// distinct entries of the symmetric 3D covariance for each ellipsoid.
const stride = 13
const clamp = (x,lo,hi) => Math.min(hi,Math.max(lo,x))
function plyLayout(buffer) {
  const text = new TextDecoder('latin1').decode(new Uint8Array(buffer,0,Math.min(buffer.byteLength,65536)))
  const end = text.match(/end_header\r?\n/)
  const invalid = () => { throw Error('Use a binary little-endian 3DGS PLY with position, scale, rotation, opacity and DC color fields.') }
  if (!end || !text.startsWith('ply') || !text.includes('format binary_little_endian')) invalid()
  const offset = end.index+end[0].length
  let size = 0, count = 0
  const fields = Object.create(null)
  const sizes = {float:4,float32:4,uchar:1,uint8:1,int:4,double:8,uint:4,short:2,ushort:2}
  for (const line of text.slice(0,end.index).split('\n')) {
    const [type,format,name] = line.trim().split(/\s+/)
    if (type === 'element') {
      if (count) break
      if (format !== 'vertex') invalid()
      count = Number(name)
    }
    if (type === 'property' && count) {
      if (!sizes[format]) invalid()
      if (format === 'float' || format === 'float32') fields[name] = size
      size += sizes[format]
    }
  }
  const names = 'x y z scale_0 scale_1 scale_2 rot_0 rot_1 rot_2 rot_3 f_dc_0 f_dc_1 f_dc_2 opacity'.split(' ')
  if (!Number.isSafeInteger(count) || count<1 || offset+count*size>buffer.byteLength || names.some(n => !(n in fields))) invalid()
  return {count,offset,size,fields}
}
export function decode(buffer,ext) {
  const ply = ext==='ply' ? plyLayout(buffer) : null
  const total = ply ? ply.count : buffer.byteLength/32
  if (!Number.isInteger(total) || !total) throw Error('This is not a valid 32-byte-per-splat file.')
  const count = Math.min(450000,total)
  const data = new Float32Array(count*stride)
  const input = new DataView(buffer)
  const bounds = [[],[],[]]
  let offset
  const read = name => input.getFloat32(offset+ply.fields[name],true)
  for (let i=0;i<count;i++) {
    const j=i*stride
    const idx=Math.floor(i*total/count)
    let sx,sy,sz,w,x,y,z
    if (ply) {
      offset=ply.offset+idx*ply.size
      data[j]=read('x'); data[j+1]=read('y'); data[j+2]=read('z')
      sx=Math.exp(read('scale_0'));sy=Math.exp(read('scale_1'));sz=Math.exp(read('scale_2'))
      w=read('rot_0');x=read('rot_1');y=read('rot_2');z=read('rot_3')
      for (let c=0;c<3;c++) data[j+3+c]=clamp(127.5+71.934*read('f_dc_'+c),0,255)
      data[j+6]=1/(1+Math.exp(-read('opacity')))
    } else {
      offset=idx*32
      for (let c=0;c<3;c++) {
        data[j+c]=input.getFloat32(offset+c*4,true)
        data[j+3+c]=input.getUint8(offset+24+c)
      }
      data[j+6]=input.getUint8(offset+27)/255
      sx=input.getFloat32(offset+12,true);sy=input.getFloat32(offset+16,true);sz=input.getFloat32(offset+20,true)
      w=input.getUint8(offset+28)-128;x=input.getUint8(offset+29)-128;y=input.getUint8(offset+30)-128;z=input.getUint8(offset+31)-128
    }
    if (i%Math.ceil(count/8192)===0) for (let c=0;c<3;c++) bounds[c].push(data[j+c])
    const k=2/(w*w+x*x+y*y+z*z||1)
    const a=sx*(1-k*(y*y+z*z)), b=sy*k*(x*y-w*z), c=sz*k*(x*z+w*y)
    const d=sx*k*(x*y+w*z), e=sy*(1-k*(x*x+z*z)), f=sz*k*(y*z-w*x)
    const g=sx*k*(x*z-w*y), h=sy*k*(y*z+w*x), l=sz*(1-k*(x*x+y*y))
    data[j+7]=a*a+b*b+c*c; data[j+8]=d*d+e*e+f*f; data[j+9]=g*g+h*h+l*l
    data[j+10]=a*d+b*e+c*f; data[j+11]=a*g+b*h+c*l; data[j+12]=d*g+e*h+f*l
    if(!Number.isFinite(data[j]+data[j+1]+data[j+2]+data[j+7]+data[j+8]+data[j+9])) throw Error('Invalid Gaussian data.')
  }
  let range=0
  for (let c=0;c<3;c++) {
    const axis=bounds[c].sort((a,b)=>a-b)
    const lo=axis[Math.floor(axis.length*.005)],hi=axis[Math.floor(axis.length*.995)]
    range=Math.max(range,hi-lo)
    for(let i=c;i<data.length;i+=stride) data[i]-=(lo+hi)/2
  }
  return {data,count,range:range||1,total}
}
const kernel = Float32Array.from({length:1025},(_,i)=>Math.exp(-i/256))
export function draw(ctx,model,yaw,pitch,zoom,fast) {
  const {data:p,range,count} = model
  const {width:W,height:H}=ctx.canvas
  const image=ctx.createImageData(W,H)
  const pixels=image.data
  new Uint32Array(pixels.buffer).fill(0xff080605)
  const scale=.8*Math.min(W,H)*zoom/range, S=scale*scale
  const a=Math.cos(yaw), b=Math.sin(yaw), c=Math.cos(pitch), d=Math.sin(pitch)
  const u=b*d,v=-a*d
  const buckets=new Int32Array(4096), next=new Int32Array(count)
  buckets.fill(-1)
  const step=fast?Math.ceil(count/65000):1
  for(let i=0;i<count;i+=step) {
    const j=i*stride
    const depth=c*(b*p[j]-a*p[j+1])+d*p[j+2]
    const bin=clamp(2048+depth*1900/range,0,4095)|0
    next[i]=buckets[bin];buckets[bin]=i
  }
  // Project each covariance onto the camera plane, then alpha blend in depth order.
  const spread=Math.min(5,Math.sqrt(step*model.total/count))
  for (let bin=0;bin<4096;bin++) for(let i=buckets[bin];i>=0;i=next[i]) {
    const j=i*stride
    const x=W/2+scale*(a*p[j]+b*p[j+1]), y=H/2+scale*(u*p[j]+v*p[j+1]-c*p[j+2])
    const xx=p[j+7],yy=p[j+8],zz=p[j+9],xy=p[j+10],xz=p[j+11],yz=p[j+12]
    const A=.21+S*spread*(a*a*xx+b*b*yy+2*a*b*xy)
    const C=.21+S*spread*(u*u*xx+v*v*yy+c*c*zz+2*(u*v*xy-u*c*xz-v*c*yz))
    const B=S*spread*(a*u*xx+b*v*yy+(a*v+b*u)*xy-c*(a*xz+b*yz))
    const det=A*C-B*B
    if (det<=0 || p[j+6]<.009) continue
    const rx=Math.min(fast?16:54,Math.sqrt(8*A)), ry=Math.min(fast?16:54,Math.sqrt(8*C))
    const L=Math.max(0,Math.ceil(x-rx)),R=Math.min(W-1,Math.floor(x+rx))
    if (L>R) continue
    const top=Math.max(0,Math.ceil(y-ry)),bottom=Math.min(H-1,Math.floor(y+ry))
    const ka=128*C/det,kb=-256*B/det,kc=128*A/det
    const red=p[j+3],green=p[j+4],blue=p[j+5],opacity=p[j+6]
    for (let row=top;row<=bottom;row++) {
      const dy=row-y, base=kc*dy*dy, cross=kb*dy
      let index=(row*W+L)*4
      for(let col=L;col<=R;col++,index+=4) {
        const dx=col-x
        const q=base+dx*(cross+ka*dx)
        if(q>1024) continue
        const alpha=opacity*kernel[q|0]
        pixels[index]+=(red-pixels[index])*alpha
        pixels[index+1]+=(green-pixels[index+1])*alpha
        pixels[index+2]+=(blue-pixels[index+2])*alpha
      }
    }
  }
  ctx.putImageData(image,0,0)
}
export function mount(stage,options,buffer,ext) {
  const model=decode(buffer,ext)
  const canvas=document.createElement('canvas')
  const ctx=canvas.getContext('2d',{alpha:false})
  canvas.tabIndex=0
  canvas.setAttribute('aria-label','3D Gaussian splat. Rotate with arrow keys, zoom with plus or minus. Press Home to reset.')
  stage.replaceChildren(canvas)
  const reset=document.createElement('button')
  reset.textContent='Reset view'
  const help=document.createElement('span')
  help.textContent='Drag to rotate · Scroll or pinch to zoom'
  if(model.total>model.count) help.textContent+=' · Sampled preview'
  options.append(help,reset)
  let yaw=0,pitch=1.06,zoom=1,frame,timer
  function render(fast=false) {
    cancelAnimationFrame(frame)
    clearTimeout(timer)
    frame=requestAnimationFrame(()=>{
      const w=canvas.clientWidth,h=canvas.clientHeight
      const ratio=Math.min(devicePixelRatio,(fast?395:1024)/Math.max(w,h))
      canvas.width=Math.max(1,Math.round(w*ratio))
      canvas.height=Math.max(1,Math.round(h*ratio))
      draw(ctx,model,yaw,pitch,zoom,fast)
      if(fast) timer=setTimeout(()=>render(),140)
    })
  }
  reset.onclick=()=>{yaw=0;pitch=1.06;zoom=1;render()}
  const points=new Map()
  function gap() {
    const [a,b]=points.values()
    return Math.max(1,Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY))
  }
  canvas.onpointerdown=e=>{canvas.setPointerCapture(e.pointerId);points.set(e.pointerId,e)}
  canvas.onpointermove=e=>{
    const prev=points.get(e.pointerId)
    if(!prev) return
    const distance=points.size===2?gap():0
    points.set(e.pointerId,e)
    if(distance) zoom=clamp(zoom*gap()/distance,.16,10)
    else {
      yaw+=(e.clientX-prev.clientX)*.009
      pitch-=(e.clientY-prev.clientY)*.009
    }
    render(true)
  }
  canvas.onlostpointercapture=e=>{points.delete(e.pointerId);render()}
  canvas.onwheel=e=>{e.preventDefault();zoom=clamp(zoom*Math.exp(-e.deltaY*.0017),.16,10);render(true)}
  canvas.onkeydown=e=>{
    switch(e.key) {
      case 'ArrowLeft': yaw-=.15;break
      case 'ArrowRight': yaw+=.15;break
      case 'ArrowUp': pitch+=.15;break
      case 'ArrowDown': pitch-=.15;break
      case '+': case '=': zoom=Math.min(10,zoom*1.2);break
      case '-': zoom=Math.max(.16,zoom/1.2);break
      case 'Home': reset.click();break
      default: return
    }
    e.preventDefault()
    render(true)
  }
  const observer=new ResizeObserver(()=>render())
  observer.observe(canvas)
  return ()=>{observer.disconnect();cancelAnimationFrame(frame);clearTimeout(timer)}
}
