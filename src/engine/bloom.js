import * as THREE from 'three'
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js'
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js'
import { CopyShader } from 'three/addons/shaders/CopyShader.js'
import { positiveDimension } from './camera.js'

export const BLOOM_STRENGTH_DEFAULT = 0.4
export const BLOOM_THRESHOLD = 0.15
export const BLOOM_RADIUS = 0.4
export const BLOOM_SCALE = 0.5

function pixelSpan(size, scale) {
  const pixels = size * scale
  return positiveDimension(size) && positiveDimension(pixels) ? Math.max(1, Math.round(pixels)) : 1
}

export function bloomPixels(width, height, pixelRatio) {
  const scale = (positiveDimension(pixelRatio) ? pixelRatio : 1) * BLOOM_SCALE
  return {
    width: pixelSpan(width, scale),
    height: pixelSpan(height, scale),
  }
}

function copyMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.clone(CopyShader.uniforms),
    vertexShader: CopyShader.vertexShader,
    fragmentShader: [
      'uniform sampler2D tDiffuse;',
      'varying vec2 vUv;',
      '',
      'void main() {',
      '  gl_FragColor = texture2D( tDiffuse, vUv );',
      '  #include <colorspace_fragment>',
      '}',
    ].join('\n'),
    premultipliedAlpha: true,
    transparent: true,
    depthTest: false,
    depthWrite: false,
  })
}

export function createBloomLayer({
  container,
  scene,
  camera,
  width = 1,
  height = 1,
  pixelRatio = 1,
  strength = BLOOM_STRENGTH_DEFAULT,
  createRenderer = null,
}) {
  let disposed = false
  const registrations = new Map()
  const events = THREE.EventDispatcher.prototype
  let renderer
  let target
  let pass
  let material
  let quad

  function forget(event) {
    registrations.delete(event.target)
    event.target.removeEventListener('dispose', forget)
  }

  function render() {
    if (disposed) return
    const add = events.addEventListener
    /*
     * Three.js keeps renderer callbacks on shared resources after renderer.dispose().
     * Capture only registrations made during this synchronous Bloom draw.
     */
    events.addEventListener = function (type, listener) {
      if (type === 'dispose' && !this.hasEventListener(type, listener)) {
        let listeners = registrations.get(this)
        if (!listeners) {
          listeners = new Set()
          registrations.set(this, listeners)
          add.call(this, type, forget)
        }
        listeners.add(listener)
      }
      add.call(this, type, listener)
    }
    try {
      renderer.setRenderTarget(target)
      renderer.clear()
      renderer.render(scene, camera)
      pass.render(renderer, null, target, 0, false)
      material.uniforms.tDiffuse.value = pass.renderTargetsHorizontal[0].texture
      renderer.setRenderTarget(null)
      renderer.clear()
      quad.render(renderer)
    } finally {
      events.addEventListener = add
    }
  }

  function resize(nextWidth, nextHeight) {
    if (disposed || !positiveDimension(nextWidth) || !positiveDimension(nextHeight)) return
    const next = bloomPixels(pixelSpan(nextWidth, 1), pixelSpan(nextHeight, 1), pixelRatio)
    renderer.setSize(next.width, next.height, false)
    target.setSize(next.width, next.height)
    pass.setSize(next.width, next.height)
  }

  function setStrength(next) {
    const value = Number(next)
    pass.strength = Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : BLOOM_STRENGTH_DEFAULT
  }

  function dispose() {
    if (disposed) return
    disposed = true
    pass?.dispose()
    target?.dispose()
    material?.dispose()
    quad?.dispose()
    for (const [resource, listeners] of registrations) {
      for (const listener of listeners) resource.removeEventListener('dispose', listener)
      resource.removeEventListener('dispose', forget)
    }
    registrations.clear()
    if (!renderer) return
    renderer.dispose()
    renderer.forceContextLoss?.()
    if (renderer.domElement.parentNode === container) container.removeChild(renderer.domElement)
  }

  try {
    const pixels = bloomPixels(pixelSpan(width, 1), pixelSpan(height, 1), pixelRatio)
    renderer = createRenderer
      ? createRenderer({ alpha: true, antialias: false })
      : new THREE.WebGLRenderer({ alpha: true, antialias: false, powerPreference: 'high-performance' })
    renderer.setClearColor(0x000000, 0)
    renderer.setPixelRatio(1)
    renderer.setSize(pixels.width, pixels.height, false)
    target = new THREE.WebGLRenderTarget(pixels.width, pixels.height, {
      type: THREE.HalfFloatType,
      depthBuffer: true,
      stencilBuffer: false,
    })
    pass = new UnrealBloomPass(
      new THREE.Vector2(pixels.width, pixels.height),
      strength,
      BLOOM_RADIUS,
      BLOOM_THRESHOLD
    )
    material = copyMaterial()
    quad = new FullScreenQuad(material)
    renderer.domElement.className = 'screen-bloom'
    container.appendChild(renderer.domElement)
  } catch {
    dispose()
    return null
  }

  return {
    render,
    resize,
    setStrength,
    dispose,
    screen: renderer.domElement,
    strength: () => pass.strength,
  }
}
