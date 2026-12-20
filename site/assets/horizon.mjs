const vertexSource = `
attribute vec2 position;
void main() {
  gl_Position = vec4(position, 0.0, 1.0);
}
`

const fragmentSource = `
precision highp float;
uniform vec2 resolution;
uniform vec2 gaze;
uniform float time;

const float horizon = 0.78;
const float diskInner = 2.10;
const float diskOuter = 7.75;

float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float noise(vec2 p) {
  vec2 cell = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(cell), hash(cell + vec2(1, 0)), f.x),
             mix(hash(cell + vec2(0, 1)), hash(cell + 1.0), f.x), f.y);
}

float starLayer(vec2 p, float scale, float threshold) {
  vec2 grid = p * scale;
  vec2 id = floor(grid);
  float seed = hash(id);
  vec2 center = 0.18 + 0.64 * vec2(hash(id + 13.0), hash(id + 91.0));
  float d = length(fract(grid) - center);
  return exp(-d * d * 190.0) * smoothstep(threshold, 1.0, seed);
}

vec3 sky(vec3 dir) {
  vec2 uv = dir.xy + vec2(0.34, 0.19);
  float dust = noise(uv * 7.0) * noise(uv * 23.0);
  float stars = 0.37 * starLayer(uv, 176.0, 0.89) + 0.48 * starLayer(uv, 73.0, 0.97);
  return vec3(0.012, 0.009, 0.013) + dust * vec3(0.038, 0.016, 0.023)
       + stars * vec3(0.84, 0.78, 0.92);
}

vec4 disk(vec3 hit, vec3 ray) {
  float r = length(hit.xz);
  float edge = smoothstep(diskInner, diskInner + 0.40, r)
             * (1.0 - smoothstep(diskOuter - 2.5, diskOuter, r));
  float theta = atan(hit.z, hit.x);
  // The filaments shear at different speeds as the disk orbits.
  float drift = time * 0.68 / pow(r / diskInner, 1.5);
  float phi = theta + drift + 0.68 * r;
  vec2 orbit = vec2(cos(phi), sin(phi));
  float billows = noise(orbit * 7.0 + vec2(r * 2.8, -r * 2.3));
  float filament = noise(orbit * 9.0 + vec2(r * 30.0, r * 13.0));
  float flecks = noise(orbit * 19.0 - vec2(r * 72.0, r * 32.0));
  float rings = 0.5 + 0.5 * sin(r * 47.0 + 6.0 * billows + 2.0 * filament);
  float turbulence = 0.26 + 0.66 * billows + 0.30 * filament + 0.26 * rings + 0.13 * flecks;
  vec3 tangent = vec3(-hit.z, 0.0, hit.x) / r;
  float facing = dot(tangent, -ray);
  float beaming = pow(1.0 + 0.40 * facing, 2.4);
  float heat = exp(-0.59 * (r - diskInner));
  vec3 amber = mix(vec3(0.56, 0.069, 0.031), vec3(1.0, 0.45, 0.16), heat);
  vec3 whiteHot = vec3(1.0, 0.87, 0.67);
  vec3 color = mix(amber, whiteHot, smoothstep(0.28, 1.12, heat * turbulence));
  float arc = pow(0.5 + 0.5 * cos(theta + drift + 0.28 * r), 3.0);
  float energy = edge * heat * beaming * turbulence * (0.85 + 0.55 * arc);
  return vec4(color * energy * 2.65, min(0.88, edge * (0.37 + heat * 0.54)));
}

void main() {
  vec2 screen = (gl_FragCoord.xy * 2.0 - resolution) / resolution.y;
  float roll = 0.30;
  vec2 p = mat2(cos(roll), -sin(roll), sin(roll), cos(roll)) * screen * 5.05;
  vec3 camera = vec3(gaze.x * 0.55 + 0.85 * sin(time * 0.32),
                     2.30 + gaze.y * 0.6 + 0.30 * sin(time * 0.52), 12.2);
  vec3 forward = normalize(-camera);
  vec3 right = normalize(cross(forward, vec3(0, 1, 0)));
  vec3 up = cross(right, forward);
  vec3 offset = right * p.x + up * p.y;
  vec3 pos = camera + offset * 0.58;
  vec3 ray = normalize(forward + offset * 0.035);
  vec3 momentum = cross(pos, ray);
  float curve = 1.5 * horizon * dot(momentum, momentum);
  vec3 radiance = vec3(0.0);
  float transmittance = 1.0;
  bool captured = false;

  for (int i = 0; i < 114; i++) {
    float radius = length(pos);
    if (radius < horizon) {
      captured = true;
      break;
    }
    if (radius > 15.0 && dot(pos, ray) > 0.0) break;
    float stepSize = clamp(0.09 * radius, 0.085, 0.63);
    float invR = 1.0 / radius;
    ray -= curve * pos * invR * invR * invR * invR * invR * stepSize;
    vec3 next = pos + ray * stepSize;

    if (pos.y * next.y < 0.0) {
      vec3 hit = mix(pos, next, pos.y / (pos.y - next.y));
      float r = length(hit.xz);
      if (r > diskInner && r < diskOuter) {
        vec4 sampleColor = disk(hit, normalize(ray));
        radiance += transmittance * sampleColor.rgb;
        transmittance *= 1.0 - sampleColor.a;
      }
    }

    // A thin, optically sparse atmosphere surrounds the bright plane.
    if (radius > 1.45 && radius < diskOuter) {
      float density = exp(-abs(pos.y) * 6.0)
                    * exp(-0.68 * abs(radius - 2.85))
                    * stepSize * 0.21;
      radiance += transmittance * density * vec3(0.91, 0.15, 0.062);
    }
    pos = next;
  }

  if (!captured) radiance += transmittance * sky(normalize(ray));
  float impact = sqrt(dot(momentum, momentum));
  float rim = exp(-abs(impact - 2.025) * 45.0) * (0.33 + 0.67 * smoothstep(-2.6, 0.7, p.y));
  radiance += vec3(1.0, 0.25, 0.095) * rim * 0.38;

  // Tonemap the hot core before adding a very fine sensor grain.
  vec3 color = pow(1.0 - exp(-radiance), vec3(0.79));
  float falloff = 1.0 - smoothstep(0.35, 1.44, length(screen * vec2(0.69, 0.84)));
  color = vec3(0.035, 0.031, 0.035) + color * falloff
        + (hash(gl_FragCoord.xy) - 0.5) * 0.012 * falloff;
  gl_FragColor = vec4(color, 1.0);
}
`

function compile(gl, type, source) {
  const shader = gl.createShader(type)
  gl.shaderSource(shader, source)
  gl.compileShader(shader)
  if (gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return shader
  const message = gl.getShaderInfoLog(shader)
  gl.deleteShader(shader)
  throw new Error(message)
}

function createRenderer(canvas) {
  const gl = canvas.getContext('webgl', {
    alpha: false,
    antialias: false,
    depth: false,
    stencil: false,
    powerPreference: 'low-power',
    failIfMajorPerformanceCaveat: true,
  })
  if (!gl) return null

  const vertex = compile(gl, gl.VERTEX_SHADER, vertexSource)
  const fragment = compile(gl, gl.FRAGMENT_SHADER, fragmentSource)
  const program = gl.createProgram()
  gl.attachShader(program, vertex)
  gl.attachShader(program, fragment)
  gl.linkProgram(program)
  gl.deleteShader(vertex)
  gl.deleteShader(fragment)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program))

  const position = gl.getAttribLocation(program, 'position')
  const resolution = gl.getUniformLocation(program, 'resolution')
  const gaze = gl.getUniformLocation(program, 'gaze')
  const time = gl.getUniformLocation(program, 'time')
  gl.useProgram(program)
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
  gl.enableVertexAttribArray(position)
  gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0)

  return (seconds, x, y) => {
    const { width, height } = canvas
    gl.viewport(0, 0, width, height)
    gl.uniform2f(resolution, width, height)
    gl.uniform2f(gaze, x, y)
    gl.uniform1f(time, seconds)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }
}

export function mountHorizon(scene, signal) {
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)')
  const finePointer = matchMedia('(pointer: fine)')
  const canvas = scene.querySelector('canvas')
  const poster = scene.querySelector('.scene-poster')
  const still = poster.src
  const loop = new URL('./horizon-loop.webp', import.meta.url).href
  const hero = scene.closest('.hero')
  let draw
  let visible = false
  let frame = 0
  let last = 0
  let elapsed = 0
  let pointerX = 0
  let pointerY = 0
  let x = 0
  let y = 0

  function resize() {
    const { clientWidth: width, clientHeight: height } = canvas
    const scale = Math.min(devicePixelRatio, 1.25, 1080 / width, 800 / height)
    canvas.width = Math.max(1, Math.round(width * scale))
    canvas.height = Math.max(1, Math.round(height * scale))
    if (!draw || reducedMotion.matches) return
    draw(elapsed, x, y)
    scene.setAttribute('data-rendered', '')
  }

  function animate(now) {
    frame = 0
    if (last && now - last < 31) {
      frame = requestAnimationFrame(animate)
      return
    }
    if (last) elapsed += (now - last) / 1000
    last = now
    x += (pointerX - x) * 0.075
    y += (pointerY - y) * 0.075
    draw(elapsed, x, y)
    frame = requestAnimationFrame(animate)
  }

  function start() {
    if (frame || !draw || reducedMotion.matches || !visible || document.hidden) return
    last = 0
    frame = requestAnimationFrame(animate)
  }

  function sync() {
    if (frame) cancelAnimationFrame(frame)
    frame = 0
    const source = !draw && !reducedMotion.matches && visible && !document.hidden ? loop : still
    if (poster.src !== source) poster.src = source
    if (!draw || reducedMotion.matches) {
      scene.removeAttribute('data-rendered')
      return
    }
    if (!scene.hasAttribute('data-rendered')) resize()
    start()
  }

  function init() {
    if (reducedMotion.matches) return
    try {
      draw = createRenderer(canvas)
    } catch (error) {
      console.warn('RWF horizon shader:', error)
      draw = null
    }
  }

  canvas.addEventListener('webglcontextlost', event => {
    event.preventDefault()
    draw = null
    sync()
  })
  canvas.addEventListener('webglcontextrestored', () => {
    init()
    sync()
  })
  hero.addEventListener('pointermove', event => {
    if (!finePointer.matches) return
    const bounds = hero.getBoundingClientRect()
    pointerX = (event.clientX - bounds.left) / bounds.width * 2 - 1
    pointerY = 1 - (event.clientY - bounds.top) / bounds.height * 2
    start()
  }, { passive: true })
  hero.addEventListener('pointerleave', () => {
    pointerX = 0
    pointerY = 0
    start()
  })
  reducedMotion.addEventListener('change', () => {
    if (!draw) init()
    sync()
  }, {signal})
  document.addEventListener('visibilitychange', sync, {signal})
  window.addEventListener('pageshow', sync, {signal})
  const size = new ResizeObserver(resize)
  size.observe(scene)
  const visibility = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting
    sync()
  })
  visibility.observe(hero)
  signal.addEventListener('abort', () => {
    visibility.disconnect()
    size.disconnect()
    cancelAnimationFrame(frame)
  }, {once: true})
  init()
  sync()
}
