(() => {
    const canvas = document.getElementById('solarCanvas');
    if (!canvas) return;

    const container = canvas.parentElement;
    const prefersReduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const options = { antialias: true, alpha: true, failIfMajorPerformanceCaveat: true };
    const context = canvas.getContext('webgl2', options) || canvas.getContext('webgl', options);
    const renderer = context ? new THREE.WebGLRenderer({ canvas, context, ...options }) : null;
    const ctx = renderer ? null : canvas.getContext('2d');
    if (renderer) {
        renderer.setClearColor(0x000000, 0);
        renderer.outputColorSpace = THREE.SRGBColorSpace;
        renderer.toneMapping = THREE.ACESFilmicToneMapping;
        renderer.toneMappingExposure = 1.1;
    }

    const desktop = matchMedia('(min-width: 1025px) and (hover: hover) and (pointer: fine)');
    const isCompact = !desktop.matches;
    const particleCount = prefersReduced ? 200 : (isCompact ? 350 : 650);
    const shardCount = prefersReduced ? 40 : (isCompact ? 70 : 120);
    const starCount = prefersReduced ? 200 : (isCompact ? 400 : 900);

    const scene = new THREE.Scene();

    const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 2000);
    camera.position.set(0, 0, 4.6);

    const ambient = new THREE.AmbientLight(0xffc89a, 0.35);
    const keyLight = new THREE.PointLight(0xffb464, 1.4, 20);
    keyLight.position.set(2.5, 2.5, 4);
    const rimLight = new THREE.PointLight(0xff6b6b, 1.1, 15);
    rimLight.position.set(-3, -2, -3);
    scene.add(ambient, keyLight, rimLight);

    const solarGroup = new THREE.Group();
    scene.add(solarGroup);

    const coreMaterial = new THREE.MeshStandardMaterial({
        color: 0xffc26b,
        emissive: 0xff7a3d,
        emissiveIntensity: 1.2,
        roughness: 0.35,
        metalness: 0.1
    });

    const core = new THREE.Mesh(new THREE.SphereGeometry(0.9, 64, 64), coreMaterial);
    solarGroup.add(core);

    const bloomMaterial = new THREE.MeshStandardMaterial({
        color: 0xffe3b1,
        emissive: 0xffc27a,
        emissiveIntensity: 0.7,
        transparent: true,
        opacity: 0.45,
        blending: THREE.AdditiveBlending,
        depthWrite: false
    });

    const bloom = new THREE.Mesh(new THREE.SphereGeometry(1.02, 32, 32), bloomMaterial);
    solarGroup.add(bloom);

    const coronaTexture = createGlowTexture(512, [
        'rgba(255, 186, 120, 0.95)',
        'rgba(255, 130, 90, 0.4)',
        'rgba(255, 130, 90, 0)'
    ]);

    const corona = new THREE.Sprite(new THREE.SpriteMaterial({
        map: coronaTexture,
        color: 0xffb061,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: false
    }));
    corona.scale.set(4.5, 4.5, 1);
    solarGroup.add(corona);

    const ribbonGroup = new THREE.Group();
    const ribbonMaterial = new THREE.MeshStandardMaterial({
        color: 0xffa35f,
        emissive: 0xff6b3b,
        emissiveIntensity: 0.8,
        transparent: true,
        opacity: 0.35,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: false
    });

    for (let i = 0; i < 3; i += 1) {
        const ribbon = new THREE.Mesh(
            new THREE.TorusKnotGeometry(1.8 + i * 0.25, 0.055 + i * 0.01, 200, 10, 2 + i, 3),
            ribbonMaterial.clone()
        );
        ribbon.rotation.set(Math.random() * Math.PI * 0.3, Math.random() * Math.PI, Math.random() * Math.PI * 0.3);
        ribbon.userData.spin = (Math.random() * 0.35 + 0.15) * (Math.random() > 0.5 ? 1 : -1);
        ribbonGroup.add(ribbon);
    }

    solarGroup.add(ribbonGroup);

    const ringGroup = new THREE.Group();
    const ringMaterial = new THREE.MeshStandardMaterial({
        color: 0xffb870,
        emissive: 0xff7a45,
        emissiveIntensity: 0.7,
        transparent: true,
        opacity: 0.45,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: false
    });

    const ringTilts = [
        { x: Math.PI * 0.15, y: 0, z: 0 },
        { x: Math.PI * 0.2, y: Math.PI * 0.3, z: Math.PI * 0.1 },
        { x: Math.PI * 0.1, y: Math.PI * 0.5, z: Math.PI * 0.15 }
    ];

    for (let i = 0; i < 3; i += 1) {
        const ring = new THREE.Mesh(
            new THREE.TorusGeometry(1.9 + i * 0.25, 0.02 + i * 0.01, 10, 160),
            ringMaterial.clone()
        );
        const tilt = ringTilts[i];
        ring.rotation.set(tilt.x, tilt.y, tilt.z);
        ringGroup.add(ring);
    }

    solarGroup.add(ringGroup);

    const dotTexture = createDotTexture(64);
    const belt = createParticleBelt(dotTexture, particleCount);
    solarGroup.add(belt);

    const shardField = createShardField(shardCount);
    solarGroup.add(shardField.mesh);

    const stars = createStarField(starCount);
    scene.add(stars);

    // The canvas stays mounted at its final resolution. Resize only on layout
    // changes, never on entry or exit. On touch layouts it stays stage-sized.
    const hero = container.closest('.hero');
    const visual = container.parentElement;
    const label = container.querySelector('.solar-hud');
    let width, height, x, y, size, growth;
    let target = 0, hover = 0, velocity = 0, tilt = 0;
    let frame, previous, elapsed = 0;
    let visible = true;

    // Feather the moving reveal in the material itself so a hard clip never
    // slices through a ribbon, even during a reversal.
    const reveal = { value: new THREE.Vector4() };
    if (renderer) {
        solarGroup.traverse(object => {
            const material = object.material;
            if (!material || !material.transparent) return;
            material.onBeforeCompile = shader => {
                shader.uniforms.uReveal = reveal;
                shader.fragmentShader = 'uniform vec4 uReveal;\n' + shader.fragmentShader.replace(
                    '#include <opaque_fragment>',
                    `float d = distance(gl_FragCoord.xy, uReveal.xy);
                     diffuseColor.a *= 1.0 - smoothstep(uReveal.z, uReveal.w, d);
                     #include <opaque_fragment>`
                );
            };
        });
    }

    function resize() {
        const wide = desktop.matches;
        container.classList.toggle('can-expand', wide);
        if (!wide) target = hover = velocity = tilt = 0;
        size = container.clientWidth;
        if (!size) return;
        width = wide ? Math.min(document.documentElement.clientWidth, 2048) : size;
        height = wide ? hero.clientHeight : size;
        const left = wide ? Math.round((hero.clientWidth - width) / 2) - visual.offsetLeft : 0;
        const top = wide ? -visual.offsetTop : 0;
        x = size / 2 - left;
        y = size / 2 - top;
        growth = Math.min(1.47, Math.max(1.12, height * .81 / size));
        Object.assign(canvas.style, {
            width: width + 'px', height: height + 'px', left: left + 'px', top: top + 'px'
        });
        // Limit the pixel cost of a full Retina viewport. A small, noninteractive
        // mobile canvas can use more pixels per CSS pixel at lower overall cost.
        const ratio = Math.min(devicePixelRatio, wide ? (renderer ? 1.5 : 1) : 2,
            Math.sqrt(1900000 / (width * height)));
        if (renderer) {
            if (canvas.width !== Math.floor(width * ratio) || canvas.height !== Math.floor(height * ratio)) {
                renderer.setDrawingBufferSize(width, height, ratio);
            }
        } else if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
            canvas.width = Math.round(width * ratio);
            canvas.height = Math.round(height * ratio);
            ctx.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0);
        }
        camera.setViewOffset(width, height, width / 2 - x, height / 2 - y, width, height);
        schedule();
    }

    function close() {
        target = tilt = 0;
        schedule();
    }

    container.addEventListener('pointerenter', event => {
        if (!desktop.matches || event.pointerType !== 'mouse') return;
        target = 1;
        schedule();
    });
    container.addEventListener('pointermove', event => {
        if (!target || event.pointerType !== 'mouse') return;
        tilt = 1 - 2 * event.offsetY / size;
    });
    container.addEventListener('pointerleave', event => {
        if (event.pointerType === 'mouse') close();
    });
    document.addEventListener('keydown', event => {
        if (event.key === 'Escape') close();
    });
    window.addEventListener('blur', close);
    window.addEventListener('scroll', () => { if (target) close(); }, { passive: true });
    desktop.addEventListener('change', resize);
    const observer = new ResizeObserver(resize);
    observer.observe(container);
    observer.observe(hero);
    window.addEventListener('resize', resize);

    function schedule() {
        if (!frame && visible && !document.hidden) frame = requestAnimationFrame(animate);
    }

    new IntersectionObserver(([entry]) => {
        visible = entry.isIntersecting;
        previous = undefined;
        if (!visible) target = hover = velocity = tilt = 0;
        else schedule();
    }).observe(container);

    function animate(now) {
        frame = null;
        if (!visible || document.hidden || !size) return;
        const delta = previous === undefined ? 0 : Math.min(.05, (now - previous) / 1000);
        previous = now;
        elapsed += delta;

        // Exact critically damped step. Preserve velocity on early exits and
        // re-entry instead of restarting the easing curve or snapping to zero.
        const rate = target ? 7.5 : 9;
        const error = hover - target;
        const slope = velocity + rate * error;
        const decay = Math.exp(-rate * delta);
        hover = target + (error + slope * delta) * decay;
        velocity = (velocity - rate * slope * delta) * decay;
        if (prefersReduced || (Math.abs(hover - target) < .0005 && Math.abs(velocity) < .005)) {
            hover = target;
            velocity = 0;
        }
        const span = size * (1 + (growth - 1) * hover);
        camera.zoom = span / height;
        camera.updateProjectionMatrix();
        // Let the core start growing before the long trails sweep out.
        const spread = hover * (.45 + .55 * hover);
        const inner = size * (.37 + .87 * spread);
        const outer = size * (.5 + 1.64 * spread);
        const pixelRatio = canvas.height / height;
        reveal.value.set(x * pixelRatio, (height - y) * pixelRatio, inner * pixelRatio, outer * pixelRatio);
        const opacity = String(1 - THREE.MathUtils.smoothstep(hover, .015, .32));
        if (label.style.opacity !== opacity) label.style.opacity = opacity;

        solarGroup.rotation.y += delta * (.25 + hover * .3);
        solarGroup.rotation.x += (tilt * .4 - solarGroup.rotation.x) * (1 - Math.exp(-4 * delta));
        solarGroup.rotation.z += delta * 0.05;

        coreMaterial.emissiveIntensity = 1.15 + hover * 0.45 + Math.sin(elapsed * 2) * 0.08;
        bloomMaterial.opacity = 0.4 + hover * 0.15 + Math.sin(elapsed * 1.6) * 0.05;
        corona.material.opacity = 0.55 + hover * 0.3 + Math.sin(elapsed * 1.8) * 0.08;

        ribbonGroup.children.forEach((ribbon) => {
            ribbon.rotation.y += ribbon.userData.spin * delta;
            ribbon.rotation.x += ribbon.userData.spin * 0.5 * delta;
        });

        ringGroup.scale.setScalar(1 + hover * .38);
        belt.material.size = (.045 - hover * .03) * size / height;
        belt.scale.setScalar(1 + hover * 0.2);
        core.scale.setScalar(1 + hover * 0.03);
        ribbonGroup.scale.setScalar(1 + hover * 0.08);

        ringGroup.rotation.y += delta * (0.2 + hover * 0.15);
        ringGroup.rotation.z += delta * 0.08;

        if (renderer) updateShardField(shardField, elapsed, delta);
        stars.rotation.y += delta * 0.02;

        if (renderer) renderer.render(scene, camera);
        else drawSoftware(x, y, span, inner, outer);
        if (!prefersReduced && !document.hidden) schedule();
    }

    document.addEventListener('visibilitychange', () => { previous = undefined; schedule(); });
    resize();

    // Canvas 2D uses the same animated meshes and camera as WebGL. Project the
    // tube centerlines rather than rasterizing thousands of triangles on the CPU.
    const tubes = [...ribbonGroup.children, ...ringGroup.children].map(mesh => {
        const { radialSegments, tubularSegments, tube } = mesh.geometry.parameters;
        const knot = mesh.parent === ribbonGroup;
        const positions = mesh.geometry.attributes.position;
        const path = [];
        for (let i = 0; i <= tubularSegments; i++) {
            const a = knot ? i * (radialSegments + 1) : i;
            const b = a + radialSegments / 2 * (knot ? 1 : tubularSegments + 1);
            const point = new THREE.Vector3().fromBufferAttribute(positions, a);
            path.push(point.lerp(new THREE.Vector3().fromBufferAttribute(positions, b), .5));
        }
        const outline = new Float32Array(tubularSegments * 4);
        return { mesh, path, tube, knot, outline };
    });
    const point = new THREE.Vector3();
    function drawSoftware(x, y, span, inner, outer) {
        solarGroup.updateMatrixWorld();
        ctx.clearRect(0, 0, width, height);
        ctx.save();
        // Limit software blending to the portion the reveal can expose.
        ctx.beginPath();
        ctx.rect(x - outer, y - outer, outer * 2, outer * 2);
        ctx.clip();
        ctx.translate(x, y);
        const focal = span / (2 * Math.tan(camera.fov * Math.PI / 360));
        const radius = focal * .9 * core.scale.x / Math.sqrt(camera.position.z ** 2 - .9 ** 2);
        const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, radius * 2.5);
        glow.addColorStop(0, '#fff9c2');
        glow.addColorStop(.399, '#fff2af');
        glow.addColorStop(.4, '#ffd184');
        glow.addColorStop(.45, '#ffab58');
        glow.addColorStop(.46, '#ff802b88');
        glow.addColorStop(1, '#ff772000');
        ctx.fillStyle = glow;
        ctx.fillRect(-radius * 2.5, -radius * 2.5, radius * 5, radius * 5);
        ctx.globalCompositeOperation = 'lighter';
        const particles = belt.geometry.attributes.position;
        ctx.fillStyle = 'rgba(255,178,83,.55)';
        for (let i = 0; i < particles.count; i++) {
            point.fromBufferAttribute(particles, i).applyMatrix4(belt.matrixWorld);
            const scale = focal / (camera.position.z - point.z);
            ctx.fillRect(point.x * scale, -point.y * scale, 1.4, 1.4);
        }
        for (const { mesh, path, tube, knot, outline } of tubes) {
            // Draw each tube in one fill. Overlapping stroke caps otherwise
            // produce bright dots wherever the apparent thickness changes.
            const count = path.length - 1;
            for (let i = 0; i < count; i++) {
                point.copy(path[i]).applyMatrix4(mesh.matrixWorld);
                const scale = focal / (camera.position.z - point.z);
                outline[4*i] = point.x * scale;
                outline[4*i+1] = -point.y * scale;
                outline[4*i+2] = tube * scale * mesh.parent.scale.x;
            }
            ctx.beginPath();
            for (const sign of [1, -1]) {
                for (let j = 0; j <= count; j++) {
                    const i = (sign === 1 ? j : count - j) % count;
                    const before = 4 * ((i + count - 1) % count);
                    const after = 4 * ((i + 1) % count);
                    const dx = outline[after] - outline[before];
                    const dy = outline[after+1] - outline[before+1];
                    const k = sign * outline[4*i+2] / (Math.hypot(dx, dy) || 1);
                    ctx.lineTo(outline[4*i] - dy * k, outline[4*i+1] + dx * k);
                }
            }
            ctx.fillStyle = knot ? 'rgba(255,126,55,.34)' : 'rgba(255,157,72,.49)';
            ctx.fill();
        }
        const mask = ctx.createRadialGradient(0, 0, inner, 0, 0, outer);
        mask.addColorStop(0, '#fff');
        mask.addColorStop(.25, 'rgba(255,255,255,.85)');
        mask.addColorStop(.75, 'rgba(255,255,255,.15)');
        mask.addColorStop(1, 'transparent');
        ctx.globalCompositeOperation = 'destination-in';
        ctx.fillStyle = mask;
        ctx.fillRect(-x, -y, width, height);
        ctx.restore();
    }

    function createGlowTexture(size, colors) {
        const glowCanvas = document.createElement('canvas');
        glowCanvas.width = size;
        glowCanvas.height = size;
        const context = glowCanvas.getContext('2d');
        const gradient = context.createRadialGradient(
            size / 2,
            size / 2,
            0,
            size / 2,
            size / 2,
            size / 2
        );
        gradient.addColorStop(0, colors[0]);
        gradient.addColorStop(0.5, colors[1]);
        gradient.addColorStop(1, colors[2]);
        context.fillStyle = gradient;
        context.fillRect(0, 0, size, size);
        const texture = new THREE.CanvasTexture(glowCanvas);
        texture.colorSpace = THREE.SRGBColorSpace;
        return texture;
    }

    function createDotTexture(size) {
        const dotCanvas = document.createElement('canvas');
        dotCanvas.width = size;
        dotCanvas.height = size;
        const context = dotCanvas.getContext('2d');
        const gradient = context.createRadialGradient(
            size / 2,
            size / 2,
            0,
            size / 2,
            size / 2,
            size / 2
        );
        gradient.addColorStop(0, 'rgba(255, 255, 255, 0.9)');
        gradient.addColorStop(0.4, 'rgba(255, 255, 255, 0.4)');
        gradient.addColorStop(1, 'rgba(255, 255, 255, 0)');
        context.fillStyle = gradient;
        context.fillRect(0, 0, size, size);
        const texture = new THREE.CanvasTexture(dotCanvas);
        texture.colorSpace = THREE.SRGBColorSpace;
        return texture;
    }

    function createParticleBelt(texture, count) {
        const geometry = new THREE.BufferGeometry();
        const positions = new Float32Array(count * 3);
        const colors = new Float32Array(count * 3);

        for (let i = 0; i < count; i += 1) {
            const major = 1.6 + Math.random() * 0.6;
            const minor = 0.05 + Math.random() * 0.18;
            const theta = Math.random() * Math.PI * 2;
            const phi = Math.random() * Math.PI * 2;

            const x = (major + minor * Math.cos(phi)) * Math.cos(theta);
            const y = minor * Math.sin(phi) * 0.8;
            const z = (major + minor * Math.cos(phi)) * Math.sin(theta);

            positions[i * 3] = x;
            positions[i * 3 + 1] = y;
            positions[i * 3 + 2] = z;

            const color = new THREE.Color();
            color.setHSL(0.08 + Math.random() * 0.05, 0.85, 0.6 + Math.random() * 0.2);
            colors[i * 3] = color.r;
            colors[i * 3 + 1] = color.g;
            colors[i * 3 + 2] = color.b;
        }

        geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
        geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));

        const material = new THREE.PointsMaterial({
            size: 0.045,
            map: texture,
            transparent: true,
            opacity: 0.85,
            depthWrite: false,
            blending: THREE.AdditiveBlending,
            vertexColors: true
        });

        return new THREE.Points(geometry, material);
    }

    function createShardField(count) {
        const geometry = new THREE.IcosahedronGeometry(0.05, 0);
        const material = new THREE.MeshStandardMaterial({
            color: 0xffd1a1,
            emissive: 0xff8452,
            emissiveIntensity: 0.6,
            metalness: 0.8,
            roughness: 0.2,
            transparent: true,
            opacity: 0.9
        });

        const mesh = new THREE.InstancedMesh(geometry, material, count);
        const dummy = new THREE.Object3D();
        const items = [];

        for (let i = 0; i < count; i += 1) {
            const radius = 1.7 + Math.random() * 0.9;
            const theta = Math.random() * Math.PI * 2;
            const phi = Math.acos(2 * Math.random() - 1);
            const size = 0.04 + Math.random() * 0.06;
            const speed = 0.15 + Math.random() * 0.35;
            const wobble = Math.random() * Math.PI * 2;

            items.push({ radius, theta, phi, size, speed, wobble });
        }

        items.forEach((item, index) => {
            const position = toCartesian(item.radius, item.theta, item.phi);
            dummy.position.set(position.x, position.y, position.z);
            dummy.scale.setScalar(item.size);
            dummy.rotation.set(Math.random() * Math.PI, Math.random() * Math.PI, Math.random() * Math.PI);
            dummy.updateMatrix();
            mesh.setMatrixAt(index, dummy.matrix);
        });

        mesh.instanceMatrix.needsUpdate = true;
        return { mesh, items, dummy };
    }

    function updateShardField(field, elapsed, delta) {
        field.items.forEach((item, index) => {
            const drift = Math.sin(elapsed * 1.5 + item.wobble) * 0.08;
            item.theta += item.speed * .6 * delta;
            item.phi += item.speed * .24 * delta;

            const radius = item.radius + drift;
            const position = toCartesian(radius, item.theta, item.phi);
            field.dummy.position.set(position.x, position.y, position.z);
            field.dummy.rotation.set(
                elapsed * 0.3 + item.wobble,
                elapsed * 0.2 + item.wobble,
                elapsed * 0.15 + item.wobble
            );
            field.dummy.scale.setScalar(item.size);
            field.dummy.updateMatrix();
            field.mesh.setMatrixAt(index, field.dummy.matrix);
        });

        field.mesh.instanceMatrix.needsUpdate = true;
    }

    function createStarField(count) {
        const geometry = new THREE.BufferGeometry();
        const positions = new Float32Array(count * 3);

        for (let i = 0; i < count; i += 1) {
            const distance = 2000 + Math.random() * 2000;
            const theta = Math.random() * Math.PI * 2;
            const phi = Math.acos(2 * Math.random() - 1);
            const position = toCartesian(distance, theta, phi);

            positions[i * 3] = position.x;
            positions[i * 3 + 1] = position.y;
            positions[i * 3 + 2] = position.z;
        }

        geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));

        const material = new THREE.PointsMaterial({
            size: 0.03,
            color: 0xffffff,
            transparent: true,
            opacity: 0.45,
            depthWrite: false
        });

        return new THREE.Points(geometry, material);
    }

    function toCartesian(radius, theta, phi) {
        return {
            x: radius * Math.sin(phi) * Math.cos(theta),
            y: radius * Math.cos(phi),
            z: radius * Math.sin(phi) * Math.sin(theta)
        };
    }
})();
