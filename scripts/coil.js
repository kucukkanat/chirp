import * as THREE from 'three'
const canvas = document.querySelector('#coil')
const motion = matchMedia('(prefers-reduced-motion: reduce)')
const scene = new THREE.Scene()
const camera = new THREE.PerspectiveCamera(36, 1, 0.1, 80)
camera.position.z = 12
const renderer = new THREE.WebGLRenderer({
  canvas,
  alpha: true,
  antialias: true,
  preserveDrawingBuffer: true,
})
const group = new THREE.Group()
scene.add(group)
class Spring extends THREE.Curve {
  getPoint(t, v = new THREE.Vector3()) {
    const phase = t * Math.PI * 7.9 - 1.42
    const amp = 1.48 * Math.sin(Math.PI * t) ** 0.52
    return v.set(
      8.35 * (t - 0.5),
      amp * Math.cos(phase) + 0.38 * Math.sin(t * 5),
      amp * Math.sin(phase),
    )
  }
}
// A studio light strip, cool rim and warm underside on a lacquer finish.
function lacquer(pink) {
  return new THREE.ShaderMaterial({
    uniforms: { pink: { value: pink } },
    vertexShader: `
 varying vec3 N; varying vec3 V;
 void main(){ vec4 p=modelViewMatrix*vec4(position,1.); N=normalMatrix*normal; V=-p.xyz; gl_Position=projectionMatrix*p;}
 `,
    fragmentShader: `
 varying vec3 N; varying vec3 V; uniform bool pink;
 float strip(vec3 r,vec3 p,float w,float h){
 vec3 d=normalize(p);vec3 x=normalize(cross(d,vec3(0.,1.,0.)));vec3 y=cross(x,d);
 return (1.-smoothstep(.75,.96,max(abs(dot(r,x))/w,abs(dot(r,y))/h)))*smoothstep(.2,.6,dot(r,d));}
 void main(){
 vec3 n=normalize(N),v=normalize(V),r=reflect(-v,n);
 float edge=pow(1.-clamp(dot(n,v),0.,1.),2.4);
 float light=clamp(dot(n,normalize(vec3(-.25,.84,.64)))*.57+.45,0.,1.);
 vec3 shadow=pink?vec3(.55,.02,.57):vec3(.59,.045,.025);
 vec3 mid=pink?vec3(1.,.28,.78):vec3(1.,.29,.006);
 vec3 top=pink?vec3(1.,.64,.94):vec3(1.,.58,.08);
 vec3 c=mix(mix(shadow,mid,smoothstep(.0,.56,light)),top,smoothstep(.52,1.,light));
 c+=vec3(.28,.11,.34)*edge+vec3(.13,.01,.15)*pow(max(0.,-r.y),4.);
 c+=vec3(.46,.19,.16)*pow(max(0.,dot(r,normalize(vec3(-.65,.45,.6)))),10.);
 c+=vec3(.6,.64,.76)*(strip(r,vec3(-.6,.8,.42),.52,.083)*.83+strip(r,vec3(.68,.32,.5),.084,.52)*.46+strip(r,vec3(.1,-.8,-.4),.6,.06)*.3);
 c+=vec3(.2,.23,.42)*pow(max(0.,dot(r,normalize(vec3(.4,.6,-.65)))),7.);
 gl_FragColor=vec4(c,1.);
 }`,
  })
}
const curve = new Spring()
const orange = lacquer(false),
  pink = lacquer(true)
const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 256, 0.385, 32, false), orange)
group.add(tube)
for (const t of [0, 1]) {
  const ball = new THREE.Mesh(new THREE.SphereGeometry(0.65, 48, 32), pink)
  ball.position.copy(curve.getPoint(t))
  group.add(ball)
}
let target = 0,
  turn = 0,
  drag = null,
  spin = 0,
  visible = true,
  active = true
function render(t) {
  let scroll = active ? Math.min(1, window.scrollY / innerHeight) : 0
  turn += (target - turn) * 0.13
  group.rotation.set(
    turn + scroll * 2.7 + (active ? 0.19 * Math.sin(t / 1600) : 0),
    -0.27 + spin,
    0.32 + scroll * 0.45,
    'ZXY',
  )
  group.scale.x = 1 - 0.18 * scroll
  group.position.y = 0.12 + (active ? 0.095 * Math.sin(t / 720) : 0)
  renderer.render(scene, camera)
}
function resize() {
  let w = canvas.clientWidth,
    h = canvas.clientHeight
  renderer.setPixelRatio(Math.min(2, devicePixelRatio))
  renderer.setSize(w, h, false)
  camera.aspect = w / h
  camera.position.z = Math.max(10, 17.6 / camera.aspect)
  camera.updateProjectionMatrix()
  render(0)
}
new ResizeObserver(resize).observe(canvas)
canvas.addEventListener('pointerdown', (e) => {
  drag = [e.clientX, e.clientY, target, spin]
  canvas.setPointerCapture(e.pointerId)
})
canvas.addEventListener('pointermove', (e) => {
  if (drag) {
    target = drag[2] + (e.clientX - drag[0]) * 0.025
    spin = Math.max(-0.62, Math.min(0.62, drag[3] - (e.clientY - drag[1]) * 0.004))
  }
})
canvas.onlostpointercapture = () => (drag = null)
canvas.onkeydown = (e) => {
  if (['ArrowRight', 'ArrowLeft'].includes(e.key)) {
    e.preventDefault()
    target += e.key === 'ArrowRight' ? 0.6 : -0.6
  }
}
const pause = document.querySelector('#pause')
active = !motion.matches
function label() {
  pause.textContent = active ? 'Ⅱ Pause' : '▷ Play'
}
pause.onclick = () => {
  active = !active
  label()
}
label()
resize()
new IntersectionObserver((es) => (visible = es[0].isIntersecting)).observe(canvas)
let prev = 0
function loop(t) {
  if (visible && t - prev > 25 && (active || drag || Math.abs(turn - target) > 0.01)) {
    render(t)
    prev = t
  }
  requestAnimationFrame(loop)
}
canvas.classList.add('loaded')
requestAnimationFrame(loop)
