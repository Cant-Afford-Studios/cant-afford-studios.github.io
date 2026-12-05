(() => {
  'use strict';

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const smallScreen = window.matchMedia('(max-width: 680px)');
  const logoObject = document.querySelector('.logo-object');
  const logoCanvas = document.querySelector('#logo-canvas');
  const header = document.querySelector('header');
  const menu = document.querySelector('.menu');
  const listeners = new AbortController();
  const signal = listeners.signal;
  const pointer = { x: innerWidth / 2, y: innerHeight / 2, speed: 0, hasMoved: false };
  let lastPointerTime = 0;
  let disposed = false;
  let disposeLogo = () => {};
  let disposeCrt = () => {};

  document.body.classList.add('js-ready');

  if (header && menu) {
    const closeMenu = () => {
      header.classList.remove('open');
      menu.setAttribute('aria-expanded', 'false');
      menu.setAttribute('aria-label', 'Open menu');
      menu.textContent = 'MENU +';
    };

    menu.addEventListener('click', () => {
      const open = header.classList.toggle('open');
      menu.setAttribute('aria-expanded', String(open));
      menu.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
      menu.textContent = open ? 'CLOSE ×' : 'MENU +';
    }, { signal });

    header.querySelectorAll('nav a').forEach(link => {
      link.addEventListener('click', closeMenu, { signal });
    });

    window.addEventListener('keydown', event => {
      if (event.key === 'Escape') closeMenu();
    }, { signal });

    const updateHeader = () => header.classList.toggle('scrolled', window.scrollY > 24);
    window.addEventListener('scroll', updateHeader, { passive: true, signal });
    updateHeader();
  }

  const revealItems = document.querySelectorAll('.reveal');
  if ('IntersectionObserver' in window) {
    const observer = new IntersectionObserver(items => {
      items.forEach(item => {
        if (!item.isIntersecting) return;
        item.target.classList.add('visible');
        observer.unobserve(item.target);
      });
    }, { threshold: .12 });
    revealItems.forEach(item => observer.observe(item));
  } else {
    revealItems.forEach(item => item.classList.add('visible'));
  }

  function showStaticLogo(error) {
    if (logoObject) {
      logoObject.classList.remove('logo-3d-ready');
      logoObject.classList.add('logo-static');
    }
    if (error) console.error('3D studio logo unavailable; showing the supplied logo image.', error);
  }

  function loadThree() {
    const threeModule = window.THREE ? Promise.resolve(window.THREE) : import('three');
    return Promise.all([
      threeModule,
      import('three/addons/loaders/GLTFLoader.js')
    ]).then(([THREE, { GLTFLoader }]) => ({ THREE, GLTFLoader }));
  }

  function initLogo(THREE, GLTFLoader) {
    if (!logoObject || !logoCanvas) return () => {};

    const scene = new THREE.Scene();
    const camera = new THREE.OrthographicCamera(-3, 3, 3, -3, .1, 100);
    camera.position.set(0, 0, 10);
    const renderer = new THREE.WebGLRenderer({
      canvas: logoCanvas,
      alpha: true,
      antialias: !smallScreen.matches,
      powerPreference: 'low-power'
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, smallScreen.matches ? 1 : 1.5));
    renderer.setClearColor(0x000000, 0);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;
    if (THREE.SRGBColorSpace) renderer.outputColorSpace = THREE.SRGBColorSpace;

    const ambient = new THREE.HemisphereLight(0xffefd8, 0x73553a, 2.3);
    const keyLight = new THREE.DirectionalLight(0xffe0b0, 1.55);
    const frontFill = new THREE.DirectionalLight(0xfff2dc, .75);
    const sideFill = new THREE.DirectionalLight(0xffd9aa, .5);
    const rimLight = new THREE.DirectionalLight(0xc58a4d, .2);
    keyLight.position.set(-3.5, 4.5, 7);
    frontFill.position.set(4, 2, 6);
    sideFill.position.set(-5, -1, 3);
    rimLight.position.set(4, 1, -3);
    scene.add(ambient, keyLight, frontFill, sideFill, rimLight);

    const logo = new THREE.Group();
    scene.add(logo);

    let projectedWidth = 0;
    let projectedHeight = 0;
    const crtConfig = Object.assign({
      intensity: .42,
      radius: .28,
      rgbSeparation: .82,
      scanline: .16,
      animationSpeed: .85,
      fadeSeconds: .5
    }, window.CAS_LOGO_CRT_CONFIG || {});
    window.CAS_LOGO_CRT_CONFIG = crtConfig;
    const crtMaterialStates = [];
    const installedCrtMaterials = new WeakSet();
    const crtState = { activity: 0, signal: 0 };
    let nextSignalAt = performance.now() + 2200 + Math.random() * 1800;
    let signalStartAt = 0;
    let signalDuration = 0;
    let signalStrength = 0;
    window.CAS_LOGO_CRT = {
      config: crtConfig,
      getState: () => ({
        activity: crtState.activity,
        signal: crtState.signal,
        materials: crtMaterialStates.length,
        renderer: modelReady ? 'three' : 'loading'
      })
    };

    function disposeResources(root) {
      const geometries = new Set();
      const materials = new Set();
      const textures = new Set();
      root.traverse(object => {
        if (object.geometry) geometries.add(object.geometry);
        const objectMaterials = Array.isArray(object.material)
          ? object.material
          : object.material ? [object.material] : [];
        objectMaterials.forEach(material => {
          materials.add(material);
          Object.values(material).forEach(value => {
            if (value?.isTexture) textures.add(value);
          });
        });
      });
      geometries.forEach(geometry => geometry.dispose());
      textures.forEach(texture => texture.dispose());
      materials.forEach(material => material.dispose());
    }

    async function loadMaterialMaps(THREE, anisotropy) {
      const textureLoader = new THREE.TextureLoader();
      const mapTypes = ['BaseColor', 'Displacement', 'Emission', 'Metallic', 'Normal', 'Roughness'];
      const materials = {};

      await Promise.all(['box', 'coin'].map(async materialName => {
        const maps = {};
        await Promise.all(mapTypes.map(async mapType => {
          const texture = await textureLoader.loadAsync(
            `images/materials/${materialName}_${mapType}.png`
          );
          texture.flipY = false;
          texture.needsUpdate = true;
          texture.anisotropy = anisotropy;
          if (mapType === 'BaseColor' || mapType === 'Emission') {
            texture.colorSpace = THREE.SRGBColorSpace;
          }
          maps[mapType] = texture;
        }));
        materials[materialName] = maps;
      }));

      return materials;
    }

    function disposeMaterialMaps(materialMaps) {
      Object.values(materialMaps).forEach(maps => {
        Object.values(maps).forEach(texture => texture.dispose());
      });
    }

    function addPaintedEdges(THREE, mesh, isGold) {
      mesh.geometry.computeBoundingBox();
      const bounds = mesh.geometry.boundingBox;
      const height = Math.max(bounds.max.y - bounds.min.y, .001);
      const edges = new THREE.EdgesGeometry(mesh.geometry, 32);
      const positions = edges.getAttribute('position');
      const colors = new Float32Array(positions.count * 3);
      const shadow = new THREE.Color(isGold ? 0x775728 : 0x5d4634);
      const highlight = new THREE.Color(isGold ? 0xe2c17c : 0xc59a72);

      for (let index = 0; index < positions.count; index += 1) {
        const heightRatio = (positions.getY(index) - bounds.min.y) / height;
        const amount = isGold
          ? .18 + heightRatio * .72
          : .12 + heightRatio * .78;
        shadow.clone().lerp(highlight, amount).toArray(colors, index * 3);
      }

      edges.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      const edgeLines = new THREE.LineSegments(
        edges,
        new THREE.LineBasicMaterial({
          color: 0xffffff,
          vertexColors: true,
          transparent: true,
          opacity: isGold ? .42 : .3,
          depthTest: true,
          depthWrite: false,
          toneMapped: false
        })
      );
      edgeLines.name = `${mesh.name} painted edge accents`;
      edgeLines.renderOrder = 1;
      mesh.add(edgeLines);
    }

    function addCrtShader(material) {
      if ((!material.isMeshStandardMaterial && !material.isMeshPhysicalMaterial) ||
        installedCrtMaterials.has(material)) return;

      installedCrtMaterials.add(material);
      const uniforms = {
        casCrtTime: { value: 0 },
        casCrtResolution: { value: new THREE.Vector2(1, 1) },
        casCrtPointer: { value: new THREE.Vector2(.5, .5) },
        casCrtActivity: { value: 0 },
        casCrtSignal: { value: 0 },
        casCrtIntensity: { value: crtConfig.intensity },
        casCrtRadius: { value: crtConfig.radius },
        casCrtRgbSeparation: { value: crtConfig.rgbSeparation },
        casCrtScanline: { value: crtConfig.scanline },
        casCrtAnimationSpeed: { value: crtConfig.animationSpeed }
      };
      const previousCompile = material.onBeforeCompile.bind(material);
      const previousProgramKey = material.customProgramCacheKey.bind(material);

      material.onBeforeCompile = function (shader, webglRenderer) {
        previousCompile.call(this, shader, webglRenderer);
        Object.assign(shader.uniforms, uniforms);
        shader.vertexShader = shader.vertexShader.replace(
          '#include <common>',
          `#include <common>
            uniform float casCrtTime;
            uniform vec2 casCrtResolution;
            uniform vec2 casCrtPointer;
            uniform float casCrtActivity;
            uniform float casCrtSignal;
            uniform float casCrtRadius;
            uniform float casCrtAnimationSpeed;`
        );
        shader.vertexShader = shader.vertexShader.replace(
          '#include <project_vertex>',
          `#include <project_vertex>
            vec2 casCrtUv = gl_Position.xy / max(gl_Position.w, 0.0001) * 0.5 + 0.5;
            vec2 casCrtDelta = (casCrtUv - casCrtPointer) *
              vec2(casCrtResolution.x / max(casCrtResolution.y, 1.0), 1.0);
            float casCrtField = (1.0 - smoothstep(
              casCrtRadius * 0.12,
              casCrtRadius,
              length(casCrtDelta)
            )) * casCrtActivity;
            float casCrtWave = sin(
              casCrtUv.y * 170.0 + casCrtTime * casCrtAnimationSpeed * 2.8 + position.x * 0.17
            ) * casCrtField * 0.0018;
            float casCrtTear = sin(
              casCrtUv.y * 230.0 + casCrtTime * casCrtAnimationSpeed * 8.0
            ) * casCrtSignal * 0.0012;
            gl_Position.x += (casCrtWave + casCrtTear) * gl_Position.w;`
        );

        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <common>',
          `#include <common>
            uniform float casCrtTime;
            uniform vec2 casCrtResolution;
            uniform vec2 casCrtPointer;
            uniform float casCrtActivity;
            uniform float casCrtSignal;
            uniform float casCrtIntensity;
            uniform float casCrtRadius;
            uniform float casCrtRgbSeparation;
            uniform float casCrtScanline;
            uniform float casCrtAnimationSpeed;
            float casCrtHash(vec2 point) {
              return fract(sin(dot(point, vec2(127.1, 311.7))) * 43758.5453);
            }`
        );
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <opaque_fragment>',
          `vec2 casCrtUv = gl_FragCoord.xy / max(casCrtResolution, vec2(1.0));
            float casCrtAspect = casCrtResolution.x / max(casCrtResolution.y, 1.0);
            vec2 casCrtDelta = (casCrtUv - casCrtPointer) * vec2(casCrtAspect, 1.0);
            float casCrtCursor = (1.0 - smoothstep(
              casCrtRadius * 0.12,
              casCrtRadius,
              length(casCrtDelta)
            )) * casCrtActivity;
            float casCrtFacing = abs(dot(normalize(normal), normalize(vViewPosition)));
            float casCrtEdge = pow(1.0 - clamp(casCrtFacing, 0.0, 1.0), 2.6);
            float casCrtRedEdge = smoothstep(0.26, 0.9, casCrtEdge);
            float casCrtBlueEdge = smoothstep(0.5, 0.98, casCrtEdge);
            float casCrtSide = normalize(normal).x;
            float casCrtSideWeight = smoothstep(0.04, 0.2, abs(casCrtSide));
            float casCrtWarmEdge = casCrtRedEdge * casCrtSideWeight *
              (1.0 - smoothstep(-0.1, 0.1, casCrtSide));
            float casCrtCoolEdge = casCrtBlueEdge * casCrtSideWeight *
              smoothstep(-0.1, 0.1, casCrtSide);
            float casCrtScan = max(0.0, sin(
              gl_FragCoord.y * 3.14159265 + casCrtTime * casCrtAnimationSpeed * 0.18
            ));
            float casCrtTearLine = step(0.985, casCrtHash(vec2(
              floor(gl_FragCoord.y / 2.0),
              floor(casCrtTime * 5.0)
            ))) * casCrtSignal;
            vec2 casCrtCell = floor(
              gl_FragCoord.xy / vec2(4.0, 2.0) + vec2(0.0, casCrtTime * 3.0)
            );
            float casCrtBreakup = step(0.986, casCrtHash(casCrtCell)) *
              max(casCrtCursor, casCrtSignal) * max(casCrtEdge, 0.2);
            float casCrtFringe = casCrtIntensity * (
              casCrtEdge * 0.55 + casCrtCursor * 0.34 + casCrtTearLine * 0.72
            );
            float casCrtEdgeEnergy = casCrtIntensity * casCrtRgbSeparation * 0.42;
            outgoingLight += vec3(1.0, 0.34, 0.08) * casCrtWarmEdge * casCrtEdgeEnergy;
            outgoingLight += vec3(0.12, 0.42, 0.48) * casCrtCoolEdge * casCrtEdgeEnergy;
            outgoingLight += vec3(1.0, 0.43, 0.16) *
              casCrtFringe * casCrtRgbSeparation * 0.14;
            outgoingLight += vec3(0.12, 0.42, 0.48) *
              casCrtCursor * casCrtIntensity * casCrtRgbSeparation * 0.08;
            outgoingLight *= 1.0 - casCrtScan * casCrtScanline * 0.18;
            outgoingLight += vec3(1.0, 0.48, 0.18) *
              casCrtBreakup * casCrtIntensity * 0.12;
            #include <opaque_fragment>`
        );
      };
      material.customProgramCacheKey = () => `${previousProgramKey()}|cas-logo-crt-v1`;
      material.userData.casCrtUniforms = uniforms;
      crtMaterialStates.push(uniforms);
      material.needsUpdate = true;
    }

    let modelReady = false;
    let animationFrame = 0;
    let lastFrame = 0;
    let coinObject = null;
    let coinState = 'floating';
    let coinProgress = 0;
    let coinFloatHeight = 0;
    let coinRestPosition = null;
    let coinFloatPosition = null;
    let coinInsertPosition = null;
    let coinMotionStart = null;
    let coinRestRotation = null;
    let coinRestScale = null;
    let boxConfettiOrigin = null;
    const confettiParticles = [];
    let coinHoverTarget = 0;
    const coinRestCenter = new THREE.Vector3();
    let coinScreenX = 0;
    let coinScreenY = 0;
    const modelLoader = new GLTFLoader();
    modelLoader.load('images/cas-logo.glb', async gltf => {
      const model = gltf.scene;
      if (disposed) {
        disposeResources(model);
        return;
      }

      const bounds = new THREE.Box3().setFromObject(model);
      const size = bounds.getSize(new THREE.Vector3());
      const largestDimension = Math.max(size.x, size.y, size.z);
      if (!Number.isFinite(largestDimension) || largestDimension <= 0) {
        disposeResources(model);
        showStaticLogo(new Error('The studio logo model contains no visible geometry.'));
        return;
      }

      model.scale.setScalar(4.4 / largestDimension);
      model.rotation.y = Math.PI / 4;
      model.updateMatrixWorld(true);
      coinObject = model.getObjectByName('coin');
      if (coinObject) {
        coinRestPosition = coinObject.position.clone();
        coinFloatPosition = coinRestPosition.clone();
        coinFloatHeight = .8 / model.scale.y;
        coinFloatPosition.y += coinFloatHeight;
        coinInsertPosition = coinRestPosition.clone();
        coinMotionStart = coinFloatPosition.clone();
        coinRestRotation = coinObject.rotation.clone();
        coinRestScale = coinObject.scale.clone();
        const coinBounds = new THREE.Box3().setFromObject(coinObject);
        coinRestCenter.copy(coinBounds.getCenter(new THREE.Vector3()));
        coinObject.parent.worldToLocal(coinRestCenter);

        const boxObject = model.getObjectByName('box');
        if (boxObject) {
          const boxBounds = new THREE.Box3().setFromObject(boxObject);
          const boxCenter = boxBounds.getCenter(new THREE.Vector3());
          coinObject.parent.worldToLocal(boxCenter);
          coinInsertPosition.copy(boxCenter);
          boxConfettiOrigin = logo.worldToLocal(new THREE.Vector3(
            (boxBounds.min.x + boxBounds.max.x) / 2,
            boxBounds.max.y + .08,
            (boxBounds.min.z + boxBounds.max.z) / 2
          ));
        }
        coinObject.position.copy(coinFloatPosition);
      }
      const framedBounds = new THREE.Box3().setFromObject(model);
      const framedCenter = framedBounds.getCenter(new THREE.Vector3());
      camera.position.set(framedCenter.x, framedCenter.y + 5, framedCenter.z + 10);
      camera.lookAt(framedCenter);
      camera.updateMatrixWorld(true);
      const cameraBounds = new THREE.Box3();
      for (const x of [framedBounds.min.x, framedBounds.max.x]) {
        for (const y of [framedBounds.min.y, framedBounds.max.y]) {
          for (const z of [framedBounds.min.z, framedBounds.max.z]) {
            cameraBounds.expandByPoint(
              new THREE.Vector3(x, y, z).applyMatrix4(camera.matrixWorldInverse)
            );
          }
        }
      }
      projectedWidth = cameraBounds.max.x - cameraBounds.min.x;
      projectedHeight = cameraBounds.max.y - cameraBounds.min.y;
      let materialMaps;
      try {
        materialMaps = await loadMaterialMaps(
          THREE,
          renderer.capabilities.getMaxAnisotropy()
        );
        if (disposed) {
          disposeMaterialMaps(materialMaps);
          disposeResources(model);
          return;
        }

        model.traverse(object => {
          if (!object.isMesh) return;
          const originalMaterials = Array.isArray(object.material)
            ? object.material
            : object.material ? [object.material] : [];
          const materials = originalMaterials.map(material => {
            if (/gold|coin/i.test(material.name) ||
              !material.isMeshStandardMaterial || material.isMeshPhysicalMaterial) return material;

            const physicalDefaults = new THREE.MeshPhysicalMaterial();
            Object.keys(physicalDefaults).forEach(property => {
              if (!(property in material)) material[property] = physicalDefaults[property];
            });
            physicalDefaults.dispose();
            const physicalMaterial = new THREE.MeshPhysicalMaterial().copy(material);
            physicalMaterial.name = material.name;
            physicalMaterial.specularIntensity = .15;
            physicalMaterial.specularColor.set('#c9a982');
            material.dispose();
            return physicalMaterial;
          });
          object.material = Array.isArray(object.material) ? materials : materials[0];
          let isGoldMesh = false;
          materials.forEach(material => {
            if (!material.color) return;
            const isGold = /gold|coin/i.test(material.name);
            isGoldMesh = isGoldMesh || isGold;
            const maps = materialMaps[isGold ? 'coin' : 'box'];
            material.color.set('#fff');
            material.map = maps.BaseColor;
            material.displacementMap = maps.Displacement;
            material.displacementScale = isGold ? .015 : .025;
            material.displacementBias = isGold ? -.0075 : -.0125;
            material.emissiveMap = maps.Emission;
            material.emissive.set('#fff');
            material.metalnessMap = maps.Metallic;
            material.normalMap = maps.Normal;
            material.roughnessMap = maps.Roughness;
            if ('metalness' in material) material.metalness = isGold ? .22 : .03;
            if ('roughness' in material) material.roughness = isGold ? .78 : 1;
            material.needsUpdate = true;
            addCrtShader(material);
          });
          addPaintedEdges(THREE, object, isGoldMesh);
        });
        materialMaps = null;
        logo.add(model);
        resize();
        logoObject.classList.remove('logo-static');
        logoObject.classList.add('logo-3d-ready');
        modelReady = true;
        if (reducedMotion) renderer.render(scene, camera);
        else if (!document.hidden) animationFrame = requestAnimationFrame(render);
      } catch (error) {
        if (materialMaps) disposeMaterialMaps(materialMaps);
        disposeResources(model);
        showStaticLogo(error);
      }
    }, undefined, showStaticLogo);

    const resizeObserver = new ResizeObserver(resize);

    function resize() {
      const bounds = logoCanvas.getBoundingClientRect();
      if (!bounds.width || !bounds.height) return;
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, smallScreen.matches ? 1 : 1.5));
      renderer.setSize(bounds.width, bounds.height, false);
      crtMaterialStates.forEach(uniforms => {
        uniforms.casCrtResolution.value.set(logoCanvas.width, logoCanvas.height);
      });
      const aspect = bounds.width / bounds.height;
      const viewHeight = Math.max(
        5.35,
        5 / Math.max(.5, aspect),
        projectedHeight * 1.14,
        projectedWidth / Math.max(.5, aspect) * 1.14
      );
      camera.left = -viewHeight * aspect / 2;
      camera.right = viewHeight * aspect / 2;
      camera.top = viewHeight / 2;
      camera.bottom = -viewHeight / 2;
      camera.updateProjectionMatrix();
      if (reducedMotion) renderer.render(scene, camera);
    }

    function burstConfetti() {
      if (!boxConfettiOrigin) return;
      const colors = [0xffc857, 0xf45b35, 0x43b9a3, 0xfff0c2, 0x7653a6];
      for (let index = 0; index < 32; index++) {
        const material = new THREE.MeshBasicMaterial({
          color: colors[Math.floor(Math.random() * colors.length)],
          side: THREE.DoubleSide,
          transparent: true,
          depthWrite: false
        });
        const mesh = new THREE.Mesh(
          new THREE.BoxGeometry(.045, .075, .018),
          material
        );
        mesh.position.copy(boxConfettiOrigin);
        mesh.position.x += (Math.random() - .5) * .2;
        mesh.position.z += (Math.random() - .5) * .2;
        logo.add(mesh);
        const angle = Math.random() * Math.PI * 2;
        const speed = .65 + Math.random() * 1.15;
        confettiParticles.push({
          mesh,
          velocity: new THREE.Vector3(
            Math.cos(angle) * speed,
            1.2 + Math.random() * 1.4,
            Math.sin(angle) * speed * .65
          ),
          spin: new THREE.Vector3(
            (Math.random() - .5) * 12,
            (Math.random() - .5) * 12,
            (Math.random() - .5) * 12
          ),
          age: 0,
          duration: 1.25 + Math.random() * .45
        });
      }
    }

    function updateConfetti(delta) {
      for (let index = confettiParticles.length - 1; index >= 0; index--) {
        const particle = confettiParticles[index];
        particle.age += delta;
        if (particle.age >= particle.duration) {
          logo.remove(particle.mesh);
          particle.mesh.geometry.dispose();
          particle.mesh.material.dispose();
          confettiParticles.splice(index, 1);
          continue;
        }

        particle.velocity.y -= 2.8 * delta;
        particle.mesh.position.addScaledVector(particle.velocity, delta);
        particle.mesh.rotation.x += particle.spin.x * delta;
        particle.mesh.rotation.y += particle.spin.y * delta;
        particle.mesh.rotation.z += particle.spin.z * delta;
        particle.mesh.material.opacity = Math.min(1, (particle.duration - particle.age) * 2);
      }
    }

    function render(now) {
      animationFrame = 0;
      const frameInterval = smallScreen.matches ? 1000 / 30 : 1000 / 45;
      if (lastFrame && now - lastFrame < frameInterval) {
        animationFrame = requestAnimationFrame(render);
        return;
      }
      const delta = Math.min(.05, lastFrame ? (now - lastFrame) / 1000 : .016);
      lastFrame = now;

      const bounds = logoObject.getBoundingClientRect();
      const relativeX = (pointer.x - (bounds.left + bounds.width / 2)) / Math.max(bounds.width * .7, 1);
      const relativeY = (pointer.y - (bounds.top + bounds.height / 2)) / Math.max(bounds.height * .8, 1);
      const distance = Math.hypot(
        pointer.x - (bounds.left + bounds.width / 2),
        pointer.y - (bounds.top + bounds.height / 2)
      );
      const proximity = Math.max(0, 1 - distance / Math.max(bounds.width * .72, bounds.height * .72));
      const time = now / 1000;

      if (!reducedMotion) {
        const velocityResponse = Math.min(1, pointer.speed / 1200);
        const pointerImpulse = proximity * velocityResponse * (smallScreen.matches ? .7 : 1);
        crtState.activity = Math.max(
          crtState.activity * Math.exp(-delta / Math.max(.12, crtConfig.fadeSeconds)),
          pointerImpulse
        );
        if (now >= nextSignalAt) {
          signalStartAt = now;
          signalDuration = 90 + Math.random() * 110;
          signalStrength = .35 + Math.random() * .45;
          nextSignalAt = now + signalDuration + 3400 + Math.random() * 5200;
        }
        crtState.signal = now < signalStartAt + signalDuration
          ? signalStrength * (1 - (now - signalStartAt) / signalDuration)
          : 0;
        const canvasBounds = logoCanvas.getBoundingClientRect();
        const pointerX = (pointer.x - canvasBounds.left) / Math.max(canvasBounds.width, 1);
        const pointerY = 1 - (pointer.y - canvasBounds.top) / Math.max(canvasBounds.height, 1);
        crtMaterialStates.forEach(uniforms => {
          uniforms.casCrtTime.value = time;
          uniforms.casCrtPointer.value.set(pointerX, pointerY);
          uniforms.casCrtActivity.value = crtState.activity;
          uniforms.casCrtSignal.value = crtState.signal;
        });
        const movement = velocityResponse * proximity;
        const noiseStrength = proximity * (.18 + velocityResponse * .82);
        if (coinObject && coinObject.parent) {
          const coinAnchor = coinRestCenter.clone();
          const floatPosition = coinFloatPosition.clone();
          floatPosition.y += Math.sin(time * 2.4) * .06;
          coinAnchor.add(floatPosition).sub(coinRestPosition);
          coinObject.parent.localToWorld(coinAnchor);
          coinAnchor.project(camera);
          coinScreenX = bounds.left + (coinAnchor.x * .5 + .5) * bounds.width;
          coinScreenY = bounds.top + (.5 - coinAnchor.y * .5) * bounds.height;
          const hoverRange = Math.max(bounds.width, bounds.height) * .22;
          const hoverDistance = Math.hypot(pointer.x - coinScreenX, pointer.y - coinScreenY);
          coinHoverTarget = pointer.hasMoved
            ? Math.max(0, 1 - hoverDistance / hoverRange)
            : 0;
          if (coinState === 'floating') {
            coinObject.position.copy(floatPosition);
            coinObject.rotation.copy(coinRestRotation);
            if (coinHoverTarget > .55) {
              coinState = 'inserting';
              coinProgress = 0;
              coinMotionStart.copy(floatPosition);
            }
          } else if (coinState === 'inserting') {
            coinProgress = Math.min(1, coinProgress + delta / .72);
            const easedProgress = coinProgress * coinProgress * (3 - 2 * coinProgress);
            coinObject.position.lerpVectors(coinMotionStart, coinInsertPosition, easedProgress);
            coinObject.position.y += Math.sin(coinProgress * Math.PI) * .32;
            coinObject.rotation.copy(coinRestRotation);
            coinObject.rotation.z += easedProgress * Math.PI / 2;
            coinObject.scale.copy(coinRestScale).multiplyScalar(1 - easedProgress * .35);
            if (coinProgress === 1) {
              coinObject.visible = false;
              coinState = 'inserted';
              coinProgress = 0;
              burstConfetti();
            }
          } else if (coinState === 'inserted') {
            if (!pointer.hasMoved || hoverDistance > hoverRange * 1.6) {
              coinObject.position.copy(coinInsertPosition);
              coinObject.visible = true;
              coinState = 'resetting';
              coinProgress = 0;
            }
          } else if (coinState === 'resetting') {
            coinProgress = Math.min(1, coinProgress + delta / .5);
            const easedProgress = coinProgress * coinProgress * (3 - 2 * coinProgress);
            coinObject.position.lerpVectors(coinInsertPosition, floatPosition, easedProgress);
            coinObject.rotation.copy(coinRestRotation);
            coinObject.rotation.z += (1 - easedProgress) * Math.PI / 2;
            coinObject.scale.copy(coinRestScale).multiplyScalar(.65 + easedProgress * .35);
            if (coinProgress === 1) {
              coinState = 'floating';
              coinProgress = 0;
              coinObject.position.copy(floatPosition);
              coinObject.rotation.copy(coinRestRotation);
              coinObject.scale.copy(coinRestScale);
            }
          }
        }
        updateConfetti(delta);
        const targetX = -.08 - relativeY * proximity * .52 + movement * .16 + Math.sin(time * .65) * .018;
        const targetY = .14 + relativeX * proximity * .68 + movement * Math.sign(relativeX) * .1 + Math.sin(time * .42) * .03;
        logoObject.style.setProperty('--logo-noise-opacity', String(noiseStrength * .48));
        logoObject.classList.toggle('noise-active', noiseStrength > .06);
        logo.rotation.x += (targetX - logo.rotation.x) * Math.min(1, delta * 5);
        logo.rotation.y += (targetY - logo.rotation.y) * Math.min(1, delta * 5);
        logo.rotation.z += (relativeX * proximity * -.12 + movement * Math.sign(relativeX) * .06 - logo.rotation.z) * Math.min(1, delta * 4);
        logo.position.y = Math.sin(time * 1.05) * .06 + proximity * .085 + movement * .04;
        keyLight.position.x += ((-3.5 + relativeX * 3 * proximity + movement * 1.3) - keyLight.position.x) * .06;
        keyLight.position.y += ((4.5 - relativeY * 2 * proximity) - keyLight.position.y) * .06;
        pointer.speed *= Math.exp(-delta * 4.5);
      } else {
        crtState.activity = 0;
        crtState.signal = 0;
      }

      renderer.render(scene, camera);
      if (!document.hidden) animationFrame = requestAnimationFrame(render);
    }

    function visibilityHandler() {
      if (document.hidden && animationFrame) {
        cancelAnimationFrame(animationFrame);
        animationFrame = 0;
      } else if (!document.hidden && modelReady && !reducedMotion && !animationFrame) {
        lastFrame = 0;
        animationFrame = requestAnimationFrame(render);
      }
    }

    resizeObserver.observe(logoCanvas);
    resize();
    logoCanvas.addEventListener('webglcontextlost', event => {
      event.preventDefault();
      cancelAnimationFrame(animationFrame);
      animationFrame = 0;
      showStaticLogo(new Error('The logo graphics context was lost.'));
    }, { signal });
    document.addEventListener('visibilitychange', visibilityHandler, { signal });

    return () => {
      cancelAnimationFrame(animationFrame);
      resizeObserver.disconnect();
      disposeResources(scene);
      renderer.dispose();
      renderer.forceContextLoss();
    };
  }

  if (logoCanvas) {
    loadThree()
      .then(({ THREE, GLTFLoader }) => {
        if (disposed) return;
        try {
          disposeLogo = initLogo(THREE, GLTFLoader);
        } catch (error) {
          showStaticLogo(error);
        }
      })
      .catch(showStaticLogo);
  }

  function initCrtShader() {
    const canvas = document.createElement('canvas');
    canvas.className = 'crt-distortion';
    canvas.setAttribute('aria-hidden', 'true');
    document.body.append(canvas);

    const config = Object.assign({
      radius: 300,
      intensity: 1.1,
      fadeSeconds: 1.05,
      maxVelocity: 1800
    }, window.CAS_CRT_CONFIG || {});
    window.CAS_CRT_CONFIG = config;

    const state = {
      currentX: innerWidth / 2,
      currentY: innerHeight / 2,
      targetX: innerWidth / 2,
      targetY: innerHeight / 2,
      velocityX: 0,
      velocityY: 0,
      intensity: 0,
      frame: 0,
      lastFrame: 0,
      pixelRatio: 1
    };
    window.CAS_CRT = {
      config,
      getState: () => ({
        intensity: state.intensity,
        velocity: Math.hypot(state.velocityX, state.velocityY),
        rendering: Boolean(state.frame),
        renderer: gl ? 'webgl' : context2d ? 'canvas2d' : 'css-only'
      })
    };
    let gl = null;
    let context2d = null;
    let program = null;
    let buffer = null;
    let phosphorTexture = null;
    let uniforms = null;

    function effectRadius() {
      return config.radius * (smallScreen.matches ? .7 : 1);
    }

    const vertexSource = `
      attribute vec2 position;
      void main() {
        gl_Position = vec4(position, 0.0, 1.0);
      }
    `;
    const fragmentSource = `
      precision mediump float;
      uniform vec2 mouse;
      uniform vec2 velocity;
      uniform float time;
      uniform float intensity;
      uniform float radius;
      uniform float pixelRatio;
      uniform sampler2D phosphorTexture;

      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
      }

      void main() {
        vec2 p = gl_FragCoord.xy;
        vec2 delta = p - mouse;
        float distanceFromCursor = length(delta);
        float speed = clamp(length(velocity), 0.0, 1.0);
        float reach = radius * (0.78 + speed * 0.38);
        float field = 1.0 - smoothstep(reach * 0.14, reach, distanceFromCursor);
        vec2 screen = p / max(pixelRatio, 0.01);
        vec2 phosphorUv = screen / vec2(192.0, 128.0);
        float rowNoise = hash(vec2(floor(screen.y / 3.0), floor(time * 3.0))) - 0.5;
        float displacement = rowNoise * speed * 0.55 / 192.0;
        float channelOffset = (0.42 + speed * 1.05) / 192.0;
        vec2 sampleUv = phosphorUv + vec2(displacement, 0.0);
        float red = texture2D(phosphorTexture, sampleUv - vec2(channelOffset, 0.0)).r;
        float green = texture2D(phosphorTexture, sampleUv).g;
        float blue = texture2D(phosphorTexture, sampleUv + vec2(channelOffset, 0.0)).b;
        vec3 phosphor = vec3(red, green, blue);
        float scanline = 0.5 + 0.5 * sin(screen.y * 2.0943951);
        float grain = hash(floor(screen * vec2(.37, .53) + time * 1.7)) - 0.5;
        float brightness = 0.88 + scanline * 0.26 + grain * 0.06;
        vec3 phosphorTint = mix(vec3(.72, .48, .57), phosphor, .56);
        vec3 color = clamp(phosphorTint * brightness, 0.0, 1.0);
        float textureLevel = dot(phosphor, vec3(.3, .52, .18));
        float alpha = clamp(intensity * field * (
          .64 + textureLevel * .16 + speed * .05
        ), 0.0, .78);
        gl_FragColor = vec4(color, alpha);
      }
    `;

    function compile(type, source) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        const message = gl.getShaderInfoLog(shader) || 'Unknown shader compilation error.';
        gl.deleteShader(shader);
        throw new Error(message);
      }
      return shader;
    }

    function createPhosphorTexture() {
      const size = 64;
      const pixels = new Uint8Array(size * size * 4);
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          const index = (y * size + x) * 4;
          const triad = x % 3;
          const grain = .94 + ((x * 17 + y * 31 + x * y * 7) % 19) / 316;
          const scanline = y % 2 === 0 ? .78 : 1;
          const phosphor = triad === 0
            ? [.95, .76, .79]
            : triad === 1
              ? [.76, 1, .78]
              : [.88, .75, 1];
          pixels[index] = Math.round(255 * phosphor[0] * grain * scanline);
          pixels[index + 1] = Math.round(255 * phosphor[1] * grain * scanline);
          pixels[index + 2] = Math.round(255 * phosphor[2] * grain * scanline);
          pixels[index + 3] = 255;
        }
      }

      const texture = gl.createTexture();
      if (!texture) throw new Error('Unable to allocate the CRT phosphor texture.');
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, size, size, 0, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      return texture;
    }

    function resize() {
      const maxPixels = 3_000_000;
      const mobileRatio = smallScreen.matches ? .75 : 1;
      state.pixelRatio = Math.min(mobileRatio, Math.sqrt(maxPixels / Math.max(1, innerWidth * innerHeight)));
      canvas.width = Math.max(1, Math.floor(innerWidth * state.pixelRatio));
      canvas.height = Math.max(1, Math.floor(innerHeight * state.pixelRatio));
      if (gl) gl.viewport(0, 0, canvas.width, canvas.height);
    }

    function drawFallback(now, strength) {
      if (!context2d) return;
      const x = state.currentX * state.pixelRatio;
      const y = (innerHeight - state.currentY) * state.pixelRatio;
      const radius = effectRadius() * state.pixelRatio;
      context2d.clearRect(0, 0, canvas.width, canvas.height);
      context2d.globalCompositeOperation = 'screen';
      const glow = context2d.createRadialGradient(x, y, radius * .12, x, y, radius);
      glow.addColorStop(0, `rgba(220,175,190,${strength * .2})`);
      glow.addColorStop(.68, `rgba(160,145,185,${strength * .1})`);
      glow.addColorStop(1, 'rgba(160,145,185,0)');
      context2d.fillStyle = glow;
      context2d.fillRect(x - radius, y - radius, radius * 2, radius * 2);

      const lineStep = Math.max(2, 3 * state.pixelRatio);
      for (let lineY = y - radius; lineY < y + radius; lineY += lineStep) {
        const vertical = (lineY - y) / radius;
        const halfWidth = radius * Math.sqrt(Math.max(0, 1 - vertical * vertical));
        const alpha = strength * .045 * Math.max(0, 1 - Math.abs(vertical));
        context2d.fillStyle = `rgba(245,190,205,${alpha})`;
        context2d.fillRect(x - halfWidth, lineY, halfWidth * 2, Math.max(1, state.pixelRatio));
      }
      context2d.globalCompositeOperation = 'source-over';
    }

    function render(now) {
      state.frame = 0;
      const delta = Math.min(.05, state.lastFrame ? (now - state.lastFrame) / 1000 : .016);
      state.lastFrame = now;
      state.currentX += (state.targetX - state.currentX) * Math.min(1, delta * 14);
      state.currentY += (state.targetY - state.currentY) * Math.min(1, delta * 14);
      state.intensity *= Math.exp(-delta / Math.max(.12, config.fadeSeconds));

      if (state.intensity < .003) {
        state.intensity = 0;
        if (gl) gl.clear(gl.COLOR_BUFFER_BIT);
        if (context2d) context2d.clearRect(0, 0, canvas.width, canvas.height);
        return;
      }

      if (gl) {
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.useProgram(program);
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        gl.enableVertexAttribArray(uniforms.position);
        gl.vertexAttribPointer(uniforms.position, 2, gl.FLOAT, false, 0, 0);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, phosphorTexture);
        gl.uniform1i(uniforms.phosphorTexture, 0);
        gl.uniform2f(uniforms.mouse, state.currentX * state.pixelRatio, (innerHeight - state.currentY) * state.pixelRatio);
        gl.uniform2f(uniforms.velocity, state.velocityX / config.maxVelocity, -state.velocityY / config.maxVelocity);
        gl.uniform1f(uniforms.time, now / 1000);
        gl.uniform1f(uniforms.intensity, state.intensity);
        gl.uniform1f(uniforms.radius, effectRadius() * state.pixelRatio);
        gl.uniform1f(uniforms.pixelRatio, state.pixelRatio);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      } else {
        drawFallback(now, state.intensity);
      }

      state.velocityX *= Math.exp(-delta * 5);
      state.velocityY *= Math.exp(-delta * 5);
      state.frame = requestAnimationFrame(render);
    }

    function schedule() {
      if (!reducedMotion && !state.frame && !document.hidden) state.frame = requestAnimationFrame(render);
    }

    function trackPointer(event) {
      const now = performance.now();
      const elapsed = lastPointerTime ? Math.max(1, now - lastPointerTime) : 16;
      const dx = event.clientX - pointer.x;
      const dy = event.clientY - pointer.y;
      const speed = Math.hypot(dx, dy) * 1000 / elapsed;
      pointer.x = event.clientX;
      pointer.y = event.clientY;
      pointer.speed = speed;
      pointer.hasMoved = true;
      lastPointerTime = now;
      state.targetX = event.clientX;
      state.targetY = event.clientY;
      const contribution = .32 + Math.min(1, speed / config.maxVelocity) * .68;
      state.intensity = Math.min(config.intensity, state.intensity + contribution);
      state.velocityX = Math.max(-config.maxVelocity, Math.min(config.maxVelocity, dx * 1000 / elapsed));
      state.velocityY = Math.max(-config.maxVelocity, Math.min(config.maxVelocity, dy * 1000 / elapsed));
      schedule();
    }

    try {
      gl = canvas.getContext('webgl', {
        alpha: true,
        antialias: false,
        premultipliedAlpha: false,
        powerPreference: 'low-power'
      });
      if (!gl) {
        context2d = canvas.getContext('2d');
        if (!context2d) throw new Error('Neither WebGL nor Canvas 2D is available for the CRT effect.');
      } else {
        const vertex = compile(gl.VERTEX_SHADER, vertexSource);
        const fragment = compile(gl.FRAGMENT_SHADER, fragmentSource);
        program = gl.createProgram();
        gl.attachShader(program, vertex);
        gl.attachShader(program, fragment);
        gl.linkProgram(program);
        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
          throw new Error(gl.getProgramInfoLog(program) || 'Unable to link the CRT shader.');
        }
        gl.deleteShader(vertex);
        gl.deleteShader(fragment);
        buffer = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
        phosphorTexture = createPhosphorTexture();
        uniforms = {
          position: gl.getAttribLocation(program, 'position'),
          mouse: gl.getUniformLocation(program, 'mouse'),
          velocity: gl.getUniformLocation(program, 'velocity'),
          time: gl.getUniformLocation(program, 'time'),
          intensity: gl.getUniformLocation(program, 'intensity'),
          radius: gl.getUniformLocation(program, 'radius'),
          pixelRatio: gl.getUniformLocation(program, 'pixelRatio'),
          phosphorTexture: gl.getUniformLocation(program, 'phosphorTexture')
        };
        gl.useProgram(program);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, phosphorTexture);
        gl.uniform1i(uniforms.phosphorTexture, 0);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        gl.clearColor(0, 0, 0, 0);
      }
    } catch (error) {
      console.error('CRT shader initialization failed; using the lightweight fallback effect.', error);
      if (gl) {
        if (program) gl.deleteProgram(program);
        if (buffer) gl.deleteBuffer(buffer);
        if (phosphorTexture) gl.deleteTexture(phosphorTexture);
        gl.getExtension('WEBGL_lose_context')?.loseContext();
        gl = null;
        program = null;
        buffer = null;
        phosphorTexture = null;
        uniforms = null;
      } else {
        context2d = canvas.getContext('2d');
      }
    }

    resize();
    window.addEventListener('resize', resize, { passive: true, signal });
    window.addEventListener('pointermove', trackPointer, { passive: true, signal });
    window.addEventListener('pointerleave', () => {
      pointer.hasMoved = false;
      pointer.speed = 0;
    }, { passive: true, signal });
    window.addEventListener('pointerdown', event => {
      trackPointer(event);
      state.intensity = Math.min(config.intensity, state.intensity + .25);
      schedule();
    }, { passive: true, signal });

    document.addEventListener('visibilitychange', () => {
      if (document.hidden && state.frame) {
        cancelAnimationFrame(state.frame);
        state.frame = 0;
      } else if (!document.hidden && state.intensity > .003) {
        schedule();
      }
    }, { signal });

    return () => {
      cancelAnimationFrame(state.frame);
      if (gl && program) gl.deleteProgram(program);
      if (gl && buffer) gl.deleteBuffer(buffer);
      if (gl && phosphorTexture) gl.deleteTexture(phosphorTexture);
      gl?.getExtension('WEBGL_lose_context')?.loseContext();
      canvas.remove();
    };
  }

  disposeCrt = initCrtShader();

  function cleanup() {
    disposed = true;
    listeners.abort();
    disposeCrt();
    disposeLogo();
  }

  window.addEventListener('pagehide', cleanup, { once: true });
})();
