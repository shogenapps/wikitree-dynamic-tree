/*
 * 3D Family Network: the 3D drawing of one or more connected groups. Time runs down the vertical axis, marked by rings like
 * those of a tree; the two other axes are only used to spread people out so that linked people are near each other.
 */

import { displayName } from "./family_network_3d_data.js";

// three.js is only downloaded when a graph is first drawn, so it costs the other Tree Apps nothing.
// The controls import this same build of three.js, so there is only one copy of it.
const THREE_URL = "https://cdn.jsdelivr.net/npm/three@0.170.0/+esm";
const LINES_URL = "https://cdn.jsdelivr.net/npm/three@0.170.0/examples/jsm/lines";
const CONTROLS_URL = "https://cdn.jsdelivr.net/npm/three@0.170.0/examples/jsm/controls/OrbitControls.js/+esm";

// Chosen to stay distinct on the dark background for colour-blind people too.
export const LINK_COLOURS = { parent: "#d9b45b", spouse: "#b18cff", bio: "#2f9f86" };
const UNITS_PER_YEAR = 4;
const BACKGROUND = "#12251e"; // about the middle of the gradient in the style sheet: what is far away fades into it
const RING_COLOUR = "#3d6353";
const DIMMED = 0.13; // how much of their colour people and links keep while others are picked out
const LINK_WIDTH = { parent: 1.5, spouse: 1.5, bio: 1 };
const PICK_REACH = 12; // a click or the pointer picks the nearest person within this many pixels
const LABEL_HEIGHT = 14; // in pixels, as are the next two: the rough size of the labels, to stop them overlapping
const LABEL_LETTER = 6.2;
const LABEL_CELL = 10;
const ZOOM_REACH = 60; // zooming goes to the person nearest the pointer, if there is one this near
const DRAG_PIXELS = 5; // a press that moves further than this is a drag, not a click

export async function loadThree() {
    const names = ["LineSegments2", "LineSegmentsGeometry", "LineMaterial"];
    const [THREE, controls, ...lines] = await Promise.all([
        import(THREE_URL),
        import(CONTROLS_URL),
        ...names.map((name) => import(`${LINES_URL}/${name}.js/+esm`)),
    ]);
    return Object.assign({ THREE, OrbitControls: controls.OrbitControls }, ...lines);
}

function genderColour(gender) {
    if (/^female/i.test(gender || "")) return "#ff9ec0";
    if (/^male/i.test(gender || "")) return "#8fb8ff";
    return "#cfd9c8";
}

/** Pulls couples to a fixed distance from each other. */
function spouseForce(links, distance) {
    return () => {
        for (const { source, target } of links) {
            let dx = target.x - source.x;
            let dy = target.y - source.y;
            let current = Math.hypot(dx, dy);
            if (current < 1e-6) {
                dx = current = 1;
                dy = 0;
            }
            const move = (current - distance) / 2 / current;
            source.x += dx * move;
            source.y += dy * move;
            target.x -= dx * move;
            target.y -= dy * move;
        }
    };
}

export class NetworkScene {
    /**
     * @param {object} lib from loadThree
     * @param {HTMLElement} root the element to draw in
     * @param {{groupCount: number, nodes: object[], links: object[]}} graph from NetworkData.graphOf
     * @param {?(profile: object) => string} colourOf gives the colour of a person's dot; without it, men and women differ
     * @param {(profile: object|null, family: object) => void} onSelect called when a person is chosen, with the people of
     *   the graph who are their parents, spouses and children, or when nobody is any more (null)
     */
    constructor(lib, root, graph, colourOf, onSelect) {
        this.lib = lib;
        this.THREE = lib.THREE;
        this.root = root;
        this.nodes = graph.nodes;
        this.links = graph.links;
        this.groupCount = graph.groupCount;
        this.colourOf = colourOf || ((profile) => genderColour(profile.Gender));
        this.onSelect = onSelect;
        this.needsDrawing = true;
        this.shownLabels = new Set();
        this.selected = -1; // the index of the person chosen, if any
        this.hovered = -1;
        this.found = new Set(); // the indexes of the people found by name

        this.canvas = document.createElement("canvas");
        this.labelsRoot = document.createElement("div");
        this.labelsRoot.className = "fn3d-labels";
        root.replaceChildren(this.canvas, this.labelsRoot);

        this.layOut();
        this.setUpScene(lib.OrbitControls);
        this.addPeople();
        this.addLinks();
        this.addTimeRings();
        this.addEvents();

        this.resizeObserver = new ResizeObserver(() => this.resize());
        this.resizeObserver.observe(root);
        this.resize();
        this.resetView(true);
        this.animate = this.animate.bind(this);
        this.animate();
    }

    /** Spreads people out with a flat force simulation; their height is their year. */
    layOut() {
        const { THREE } = this;
        const all = this.links.map((l) => ({ ...l, source: this.nodes[l.source], target: this.nodes[l.target] }));
        const spouses = all.filter((l) => l.type === "spouse");
        const others = all.filter((l) => l.type !== "spouse");
        const simulation = d3.forceSimulation(this.nodes);
        // Nothing links separate groups, so without this they would drift far apart.
        if (this.groupCount > 1)
            simulation.force("x", d3.forceX().strength(0.05)).force("y", d3.forceY().strength(0.05));
        simulation
            .force(
                "link",
                d3
                    .forceLink(others)
                    .distance((l) => (l.type === "bio" ? 200 : 60))
                    .strength((l) => (l.type === "bio" ? 0.1 : 0.5))
            )
            .force("charge", d3.forceManyBody().strength(-30))
            .force("collide", d3.forceCollide(15))
            .force("spouses", spouseForce(spouses, 35))
            .stop()
            .tick(this.nodes.length > 1500 ? 120 : 300);
        this.positions = this.nodes.map((n) => new THREE.Vector3(n.x, n.y, -n.year * UNITS_PER_YEAR));
    }

    setUpScene(OrbitControls) {
        const { THREE } = this;
        this.bounds = new THREE.Box3().setFromPoints(this.positions);
        this.centre = this.bounds.getCenter(new THREE.Vector3());
        const size = this.bounds.getSize(new THREE.Vector3());
        this.radius = Math.max(size.x, size.y, size.z, 100) / 2;

        this.scene = new THREE.Scene();
        this.scene.fog = new THREE.Fog(BACKGROUND, 1, 2); // the distances are set in animate
        // Transparent: the background is the gradient in the style sheet.
        this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, alpha: true });
        this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));

        this.camera = new THREE.PerspectiveCamera(45, 1, this.radius / 1000, this.radius * 40);
        this.camera.up.set(0, 0, 1);
        // The light comes from over the viewer's shoulder, wherever they are.
        const sky = new THREE.HemisphereLight("#ffffff", "#a9c4b8", 2.6);
        sky.position.set(0, 0, 1);
        this.scene.add(sky, this.camera);
        const light = new THREE.DirectionalLight("#fff4dc", 1.8);
        light.position.set(-1, 1.5, 1);
        this.camera.add(light);
        this.controls = new OrbitControls(this.camera, this.canvas);
        this.controls.enableDamping = true;
        // The wheel is handled in addEvents.
        this.controls.enableZoom = false;
        this.controls.zoomToCursor = true; // for pinching
        this.controls.minDistance = this.radius / 50;
        this.controls.maxDistance = this.radius * 15;
    }

    /** Back to seeing everything. At the start (`opening`), the view swings in from further away. */
    resetView(opening = false) {
        const direction = new this.THREE.Vector3(0, -1, 0.22).normalize();
        const { centre, distance } = this.viewOfAll(direction);
        const position = direction.multiplyScalar(distance).add(centre);
        if (opening) {
            this.controls.target.copy(centre);
            this.camera.position.set(centre.x - distance, centre.y - distance * 1.1, centre.z + distance);
        }
        this.glideTo(position, centre, opening ? 1800 : 700);
    }

    /** The point to look at from this direction, and how far from it to be, for everyone and all the rings to fit. */
    viewOfAll(direction) {
        const { Vector3 } = this.THREE;
        const right = new Vector3().crossVectors(this.camera.up, direction).normalize();
        const up = new Vector3().crossVectors(direction, right);
        const tall = Math.tan((this.camera.fov * Math.PI) / 360);
        const wide = tall * this.camera.aspect;
        const corners = [...this.positions, ...this.ringPoints].map((p) => p.clone().sub(this.centre));
        // The near side of the rings looks lower than the far side looks high, so the middle of the picture isn't the
        // middle of the graph: the two edges are fitted separately, and the camera is moved up or down to suit both.
        let sides = 0;
        let above = -Infinity;
        let below = -Infinity;
        for (const corner of corners) {
            const near = corner.dot(direction);
            const height = corner.dot(up) / tall;
            sides = Math.max(sides, Math.abs(corner.dot(right)) / wide + near);
            above = Math.max(above, height + near);
            below = Math.max(below, near - height);
        }
        const distance = Math.max(sides, (above + below) / 2, this.controls.minDistance) * 1.06;
        const centre = up.multiplyScalar(((above - below) / 2) * tall).add(this.centre);
        return { centre, distance: Math.min(distance, this.controls.maxDistance) };
    }

    /** Moves the camera smoothly, or at once for people who have asked their computer for less movement. */
    glideTo(position, target, duration) {
        const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
        this.glide = {
            from: { position: this.camera.position.clone(), target: this.controls.target.clone() },
            to: { position: position.clone(), target: target.clone() },
            start: performance.now(),
            duration: still ? 0 : duration,
        };
        this.needsDrawing = true;
    }

    moveAlongGlide() {
        const { from, to, start, duration } = this.glide;
        const done = duration ? Math.min((performance.now() - start) / duration, 1) : 1;
        const eased = 1 - (1 - done) ** 3;
        this.camera.position.lerpVectors(from.position, to.position, eased);
        this.controls.target.lerpVectors(from.target, to.target, eased);
        if (done === 1) this.glide = null;
        this.needsDrawing = true;
    }

    /** Brings a person to the middle of the view, coming nearer if they are far away. */
    glideToPerson(index) {
        const target = this.positions[index];
        const offset = this.camera.position.clone().sub(this.controls.target);
        offset.setLength(Math.min(offset.length(), Math.max(this.radius * 0.9, 250)));
        this.glideTo(target.clone().add(offset), target, 900);
    }

    /** Where the mouse is on the canvas, in the units of three.js: -1 to 1, with the middle at 0. */
    pointerAt(event) {
        const rect = this.canvas.getBoundingClientRect();
        return new this.THREE.Vector2(
            ((event.clientX - rect.left) / rect.width) * 2 - 1,
            1 - ((event.clientY - rect.top) / rect.height) * 2
        );
    }

    /** The index of the person drawn nearest to the pointer, or -1 if nobody is within `reach` pixels of it. */
    personNear(pointer, reach) {
        const point = new this.THREE.Vector3();
        let nearest = -1;
        let best = reach;
        for (let i = 0; i < this.positions.length; i++) {
            point.copy(this.positions[i]).project(this.camera);
            if (Math.abs(point.z) > 1) continue;
            const distance = Math.hypot(
                ((point.x - pointer.x) * this.width) / 2,
                ((point.y - pointer.y) * this.height) / 2
            );
            if (distance < best) {
                best = distance;
                nearest = i;
            }
        }
        return nearest;
    }

    /** The index of the person under the pointer, or nearly, or -1. */
    personAt(event) {
        const pointer = this.pointerAt(event);
        this.raycaster ||= new this.THREE.Raycaster();
        this.raycaster.setFromCamera(pointer, this.camera);
        const hit = this.raycaster.intersectObject(this.spheres)[0];
        return hit ? hit.instanceId : this.personNear(pointer, PICK_REACH);
    }

    /**
     * Moves the camera nearer (factor below 1) or further away (above 1). What is under the pointer stays there, so any
     * part of the graph can be zoomed into; without a pointer, that is the middle of the view.
     */
    zoom(factor, pointer = null) {
        const { camera } = this;
        this.glide = null;
        const { target, minDistance, maxDistance } = this.controls;
        const { clamp } = this.THREE.MathUtils;
        const forward = camera.getWorldDirection(new this.THREE.Vector3());
        const person = pointer && this.positions[this.personNear(pointer, ZOOM_REACH)];
        // The view turns around the target, so it's first brought level with the person: that alone changes nothing on
        // the screen.
        const depth = person ? person.clone().sub(camera.position).dot(forward) : camera.position.distanceTo(target);
        const from = clamp(depth, minDistance, maxDistance);
        target.copy(camera.position).addScaledVector(forward, from);

        let fixed = person || target.clone();
        if (pointer && !person) {
            const ray = new this.THREE.Vector3(pointer.x, pointer.y, 0.5)
                .unproject(camera)
                .sub(camera.position)
                .normalize();
            fixed = camera.position.clone().addScaledVector(ray, from / ray.dot(forward));
        }
        const scale = clamp(from * factor, minDistance, maxDistance) / from;
        for (const point of [camera.position, target]) point.sub(fixed).multiplyScalar(scale).add(fixed);
        this.needsDrawing = true;
    }

    addPeople() {
        const { THREE } = this;
        const size = Math.min(Math.max(this.radius * 0.011, 3.5), 9);
        const geometry = new THREE.SphereGeometry(1, 20, 14);
        this.spheres = new THREE.InstancedMesh(geometry, new THREE.MeshLambertMaterial(), this.nodes.length);
        const linked = new Array(this.nodes.length).fill(0);
        for (const { source, target } of this.links) {
            linked[source]++;
            linked[target]++;
        }
        const matrix = new THREE.Matrix4();
        this.colours = this.nodes.map(({ profile }) => new THREE.Color(this.colourOf(profile)));
        this.labels = this.nodes.map(({ profile }, i) => {
            // People with many links are a little bigger.
            const scale = size * (0.85 + Math.min(linked[i], 12) * 0.05);
            this.spheres.setMatrixAt(i, matrix.makeScale(scale, scale, scale).setPosition(this.positions[i]));
            this.spheres.setColorAt(i, this.colours[i]);

            const label = document.createElement("button");
            label.type = "button";
            label.className = "fn3d-label";
            label.textContent = [profile.FirstName || profile.RealName, profile.LastNameAtBirth]
                .filter(Boolean)
                .join(" ");
            label.title = `${displayName(profile)} (${profile.Name})`;
            label.addEventListener("click", () => this.select(i));
            label.style.display = "none";
            this.labelsRoot.appendChild(label);
            return { element: label, position: this.positions[i], priority: 0, size: scale };
        });
        this.scene.add(this.spheres);
        this.addGlow(size);
    }

    /** A soft glow around everyone. */
    addGlow(size) {
        const { THREE } = this;
        const picture = document.createElement("canvas");
        picture.width = picture.height = 64;
        const context = picture.getContext("2d");
        const gradient = context.createRadialGradient(32, 32, 0, 32, 32, 32);
        gradient.addColorStop(0, "rgba(255, 255, 255, 0.55)");
        gradient.addColorStop(0.35, "rgba(255, 255, 255, 0.2)");
        gradient.addColorStop(1, "rgba(255, 255, 255, 0)");
        context.fillStyle = gradient;
        context.fillRect(0, 0, 64, 64);
        this.glowPicture = new THREE.CanvasTexture(picture);

        const geometry = new THREE.BufferGeometry().setFromPoints(this.positions);
        geometry.setAttribute(
            "color",
            new THREE.Float32BufferAttribute(
                this.colours.flatMap((c) => c.toArray()),
                3
            )
        );
        const material = new THREE.PointsMaterial({
            size: size * 9,
            map: this.glowPicture,
            vertexColors: true,
            blending: THREE.AdditiveBlending,
            transparent: true,
            // Where thousands of people are close together, their glows would add up to white.
            opacity: this.nodes.length > 1000 ? 0.25 : 0.6,
            depthWrite: false,
            fog: false,
        });
        this.glows = new THREE.Points(geometry, material);
        this.scene.add(this.glows);
    }

    /**
     * Links to children flow down like roots; the others are straight. `this.lines` remembers which part of the drawing
     * belongs to which link, so that links can be dimmed.
     */
    addLinks() {
        const { THREE } = this;
        const pieces = this.links.length > 3000 ? 6 : 14;
        this.lines = [];
        for (const [type, colour] of Object.entries(LINK_COLOURS)) {
            const links = this.links.filter((l) => l.type === type);
            if (!links.length) continue;
            const count = type === "parent" ? pieces : 1;
            const points = [];
            for (const link of links) {
                const from = this.positions[link.source];
                const to = this.positions[link.target];
                const middle = (from.z + to.z) / 2;
                const curve = new THREE.CubicBezierCurve3(
                    from,
                    new THREE.Vector3(from.x, from.y, middle),
                    new THREE.Vector3(to.x, to.y, middle),
                    to
                );
                const path = count > 1 ? curve.getPoints(count) : [from, to];
                for (let i = 0; i < count; i++) points.push(...path[i].toArray(), ...path[i + 1].toArray());
            }
            const lines = this.addLines(points, colour, LINK_WIDTH[type]);
            this.lines.push({ lines, links, count, colour: new THREE.Color(colour) });
        }
        this.colourLinks(() => true);
    }

    /** @param {number[]} points x, y and z of both ends of each piece */
    addLines(points, colour, width) {
        const { LineSegments2, LineSegmentsGeometry, LineMaterial } = this.lib;
        const geometry = new LineSegmentsGeometry().setPositions(points);
        const material = new LineMaterial({ color: colour, linewidth: width, fog: true });
        const lines = new LineSegments2(geometry, material);
        this.scene.add(lines);
        return lines;
    }

    /** Dims the links for which `isLit(link)` is false. */
    colourLinks(isLit) {
        const background = new this.THREE.Color(BACKGROUND);
        for (const { lines, links, count, colour } of this.lines) {
            const lit = colour.toArray();
            const dimmed = background.clone().lerp(colour, DIMMED).toArray();
            const colours = links.flatMap((link) => new Array(count * 2).fill(isLit(link) ? lit : dimmed).flat());
            if (!lines.material.vertexColors) {
                lines.geometry.setColors(colours);
                lines.material.color.set("#ffffff");
                lines.material.vertexColors = true;
                lines.material.needsUpdate = true;
            } else {
                const { data } = lines.geometry.attributes.instanceColorStart;
                data.array.set(colours);
                data.needsUpdate = true;
            }
        }
    }

    /**
     * Picks out the person chosen with their close family, or else the people found by name. Everyone else is dimmed.
     */
    emphasise() {
        const { selected, found } = this;
        const lit = new Set(selected < 0 ? found : [selected]);
        if (selected >= 0) {
            for (const { source, target } of this.links) {
                if (source === selected) lit.add(target);
                if (target === selected) lit.add(source);
            }
        }
        const all = !lit.size;
        const background = new this.THREE.Color(BACKGROUND);
        const colour = new this.THREE.Color();
        const glow = this.glows.geometry.attributes.color;
        this.nodes.forEach((_, i) => {
            const on = all || lit.has(i);
            this.spheres.setColorAt(i, on ? this.colours[i] : colour.copy(background).lerp(this.colours[i], DIMMED));
            const { r, g, b } = this.colours[i];
            const strength = on ? 1 : 0;
            glow.setXYZ(i, r * strength, g * strength, b * strength);
            const { element } = this.labels[i];
            element.classList.toggle("fn3d-dimmed", !on);
            element.classList.toggle("fn3d-selected", i === selected);
            this.labels[i].priority = i === selected ? 3 : !all && on ? 2 : 0;
        });
        this.spheres.instanceColor.needsUpdate = true;
        glow.needsUpdate = true;
        this.colourLinks(
            all
                ? () => true
                : selected >= 0
                ? (link) => link.source === selected || link.target === selected
                : (link) => lit.has(link.source) && lit.has(link.target)
        );
        this.needsDrawing = true;
    }

    /** Chooses a person by their index, or nobody (-1). */
    select(index, glide = false) {
        const changed = index !== this.selected;
        this.selected = index;
        if (changed) this.emphasise();
        if (index < 0) {
            this.onSelect(null, {});
            return;
        }
        const family = { parents: [], spouses: [], children: [] };
        for (const { source, target, type } of this.links) {
            if (type === "bio" || (source !== index && target !== index)) continue;
            const other = source === index ? target : source;
            const list = type === "spouse" ? "spouses" : source === index ? "children" : "parents";
            family[list].push({ index: other, profile: this.nodes[other].profile, year: this.nodes[other].year });
        }
        family.children.sort((a, b) => a.year - b.year);
        if (glide) this.glideToPerson(index);
        this.onSelect(this.nodes[index].profile, family);
    }

    /** Level rings around everyone, like those of a tree, with their years beside them. */
    addTimeRings() {
        const { THREE } = this;
        const years = this.nodes.map((n) => n.year);
        const span = d3.max(years) - d3.min(years);
        const step = span > 700 ? 100 : span > 250 ? 50 : 25;
        const from = Math.floor(d3.min(years) / step) * step;
        const to = Math.max(Math.ceil(d3.max(years) / step) * step, from + step);
        const { x, y } = this.centre;
        this.ringRadius = Math.max(...this.positions.map((p) => Math.hypot(p.x - x, p.y - y)), 40) * 1.08;
        this.rings = [];
        const points = [];
        const sides = 128;
        for (let year = from; year <= to; year += step) {
            const z = -year * UNITS_PER_YEAR;
            for (let i = 0; i < sides; i++) {
                for (const side of [i, i + 1]) {
                    const angle = (side / sides) * Math.PI * 2;
                    points.push(x + Math.cos(angle) * this.ringRadius, y + Math.sin(angle) * this.ringRadius, z);
                }
            }
            const label = document.createElement("div");
            label.className = "fn3d-year";
            label.textContent = year;
            label.style.display = "none";
            this.labelsRoot.appendChild(label);
            const ring = { element: label, position: new THREE.Vector3(x, y, z), priority: 4, isYear: true };
            this.rings.push(ring);
            this.labels.push(ring);
        }
        this.addLines(points, RING_COLOUR, 1);
        this.ringPoints = [];
        for (let i = 0; i < points.length; i += 24) this.ringPoints.push(new THREE.Vector3().fromArray(points, i));
    }

    /** Keeps the years at the left-hand edge of their rings, from wherever they are seen. */
    placeYears() {
        const right = new this.THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 0).setZ(0).normalize();
        for (const { position } of this.rings) {
            position.x = this.centre.x - right.x * this.ringRadius;
            position.y = this.centre.y - right.y * this.ringRadius;
        }
    }

    addEvents() {
        const { THREE, canvas, controls } = this;
        // On the labels as well as the canvas, so that zooming doesn't stop when the pointer is over a name.
        this.onWheel = (event) => {
            event.preventDefault();
            // Some mice report lines instead of pixels.
            const pixels = event.deltaY * (event.deltaMode === 1 ? 33 : 1);
            this.zoom(Math.exp(THREE.MathUtils.clamp(pixels, -50, 50) * 0.005), this.pointerAt(event));
        };
        this.root.addEventListener("wheel", this.onWheel, { passive: false });

        // On a touch screen, two fingers zoom.
        canvas.addEventListener("pointerdown", (e) => (this.controls.enableZoom = e.pointerType === "touch"));
        for (const end of ["pointerup", "pointercancel"]) {
            canvas.addEventListener(end, (e) => e.isPrimary && (this.controls.enableZoom = false));
        }

        controls.addEventListener("start", () => (this.glide = null));

        let pressed = null;
        canvas.addEventListener("pointerdown", (e) => (pressed = { x: e.clientX, y: e.clientY }));
        canvas.addEventListener("click", (event) => {
            if (pressed && Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y) > DRAG_PIXELS) return;
            this.select(this.personAt(event));
        });
        canvas.addEventListener("dblclick", (event) => {
            const person = this.personAt(event);
            if (person < 0) this.resetView();
            else this.select(person, true);
        });
        // The name of the person under the pointer is always shown. Looked up at most once a frame, in animate.
        canvas.addEventListener("pointermove", (event) => {
            if (event.pointerType === "mouse") this.pointerMoved = event.buttons ? null : event;
        });
        canvas.addEventListener("pointerleave", () => {
            this.pointerMoved = null;
            this.hover(-1);
        });
    }

    hover(index) {
        if (index === this.hovered) return;
        this.labels[this.hovered]?.element.classList.remove("fn3d-hovered");
        this.labels[index]?.element.classList.add("fn3d-hovered");
        this.hovered = index;
        this.canvas.style.cursor = index < 0 ? "" : "pointer";
        this.needsDrawing = true;
    }

    /**
     * Picks out the people for whom `classFor(profile)` gives a class name, which their labels get. If there is only one,
     * the view goes to them.
     */
    highlight(classFor) {
        this.found = new Set();
        this.nodes.forEach(({ profile }, i) => {
            const extra = classFor(profile);
            this.labels[i].element.className = `fn3d-label ${extra}`;
            if (extra) this.found.add(i);
        });
        this.selected = -1;
        this.onSelect(null, {});
        this.emphasise();
        if (this.found.size === 1) this.glideToPerson([...this.found][0]);
        return this.found.size;
    }

    resize() {
        const { clientWidth: width, clientHeight: height } = this.root;
        if (!width || !height) return;
        this.width = width;
        this.height = height;
        this.renderer.setSize(width, height, false);
        this.camera.aspect = width / height;
        this.camera.updateProjectionMatrix();
        this.needsDrawing = true;
    }

    animate() {
        this.frame = requestAnimationFrame(this.animate);
        if (this.glide) this.moveAlongGlide();
        if (this.pointerMoved) {
            this.hover(this.personAt(this.pointerMoved));
            this.pointerMoved = null;
        }
        // update() is true while the view is still moving; otherwise there's nothing to redraw.
        if (!this.controls.update() && !this.needsDrawing) return;
        this.needsDrawing = false;
        // What is beyond the point the view turns around fades away, at any zoom.
        const distance = this.camera.position.distanceTo(this.controls.target);
        this.scene.fog.near = distance;
        this.scene.fog.far = distance + this.radius * 3;
        this.renderer.render(this.scene, this.camera);
        this.placeYears();
        this.placeLabels();
    }

    /**
     * Moves the labels to their people. Where labels would overlap, only the most important is shown: the years,
     * then highlighted names, then the people nearest the viewer. (Moving thousands of labels at once is also very slow.)
     */
    placeLabels() {
        const point = new this.THREE.Vector3();
        const candidates = [];
        const hovered = this.labels[this.hovered];
        const { near, far, fov } = this.camera;
        const pixels = this.height / 2 / Math.tan((fov * Math.PI) / 360); // how big something 1 unit away looks
        for (const label of this.labels) {
            point.copy(label.position).project(this.camera);
            if (Math.abs(point.x) > 1 || Math.abs(point.y) > 1 || Math.abs(point.z) > 1) continue;
            const depth = (2 * near * far) / (far + near - point.z * (far - near));
            // Beside the person, or to the left of the ring.
            const across = (point.x * 0.5 + 0.5) * this.width;
            const x = label.isYear ? Math.max(across - 38, 0) : across + 4 + (label.size * pixels) / depth;
            const y = (0.5 - point.y * 0.5) * this.height - 8;
            candidates.push({ label, x, y, order: point.z - (label === hovered ? 5 : label.priority) });
        }
        candidates.sort((a, b) => a.order - b.order);

        const taken = new Set();
        const shown = new Set();
        for (const { label, x, y } of candidates) {
            const row = Math.floor(y / LABEL_HEIGHT);
            const from = Math.floor(x / LABEL_CELL);
            const to = Math.floor((x + label.element.textContent.length * LABEL_LETTER) / LABEL_CELL);
            const cells = [];
            for (let column = from; column <= to; column++) {
                cells.push(`${row},${column}`, `${row + 1},${column}`);
            }
            if (cells.some((cell) => taken.has(cell))) continue;
            for (const cell of cells) taken.add(cell);
            shown.add(label);
            label.element.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
            if (!this.shownLabels.has(label)) label.element.style.display = "";
        }
        for (const label of this.shownLabels) if (!shown.has(label)) label.element.style.display = "none";
        this.shownLabels = shown;
    }

    destroy() {
        cancelAnimationFrame(this.frame);
        this.resizeObserver.disconnect();
        this.root.removeEventListener("wheel", this.onWheel);
        this.controls.dispose();
        this.scene.traverse((object) => {
            object.geometry?.dispose();
            object.material?.dispose();
        });
        this.glowPicture.dispose();
        this.renderer.dispose();
        this.renderer.forceContextLoss();
        this.root.replaceChildren();
    }
}
