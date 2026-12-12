import * as THREE from 'three';

export const MAP_CONTENT_ADDITIONS = 3;

const CONTENT_BASE_Y = 14.8;
const CONTENT_CLEARANCE = 0.02;

function makeMaterial(color: number): THREE.MeshPhongMaterial
{
	const material = new THREE.MeshPhongMaterial({ color: color });
	material.name = 'expanded-content';
	material.shininess = 0;
	return material;
}

function addBox(
	root: THREE.Object3D,
	name: string,
	x: number,
	y: number,
	z: number,
	halfX: number,
	halfY: number,
	halfZ: number,
	physics: boolean = true,
	color: number = 0x999999
): void
{
	const rendered = new THREE.Mesh(new THREE.BoxGeometry(halfX * 2, halfY * 2, halfZ * 2), makeMaterial(color));
	rendered.name = name;
	rendered.position.set(x, y, z);
	rendered.castShadow = true;
	rendered.receiveShadow = true;
	rendered.userData.expandedContent = true;
	root.add(rendered);

	if (physics)
	{
		const collision = new THREE.Object3D();
		collision.name = name + '_physics';
		collision.position.set(x, y, z);
		collision.scale.set(halfX, halfY, halfZ);
		collision.userData = { data: 'physics', type: 'box', expandedContent: true };
		root.add(collision);
	}
}

function addScenario(root: THREE.Object3D, id: string, name: string, x: number, z: number, description: string): THREE.Object3D
{
	const scenario = new THREE.Object3D();
	scenario.name = id;
	scenario.position.set(x, CONTENT_BASE_Y, z);
	scenario.userData = {
		data: 'scenario',
		name: name,
		desc_title: name,
		desc_content: description,
		camera_angle: 0,
		expandedContent: true,
	};
	root.add(scenario);
	return scenario;
}

function addSpawn(root: THREE.Object3D, name: string, type: string, x: number, y: number, z: number, extra: { [key: string]: string } = {}): void
{
	const spawn = new THREE.Object3D();
	spawn.name = name;
	spawn.position.set(x, y, z);
	spawn.userData = Object.assign({ data: 'spawn', type: type }, extra);
	root.add(spawn);
}

function addFloor(root: THREE.Object3D, id: string, x: number, z: number, halfX: number, halfZ: number): void
{
	addBox(root, id + '_floor', x, CONTENT_BASE_Y - .5, z, halfX, .5, halfZ, true, 0x777777);
}

function addExpandedPlayground(root: THREE.Object3D): void
{
	const id = 'expanded_playground';
	const x = 550;
	const z = 0;
	const halfX = 70;
	const halfZ = 55;
	addFloor(root, id, x, z, halfX, halfZ);
	const scenario = addScenario(root, id, 'Expanded Playground', x, z, 'A separate obstacle playground; original map content remains original size.');

	// Slalom, platforms, blocks, tunnels made from independent collision boxes.
	for (let i = -3; i <= 3; i++)
	{
		const side = i % 2 === 0 ? -1 : 1;
		addBox(root, id + '_slalom_' + String(i + 3), x + i * 12, CONTENT_BASE_Y + 1.2, z + side * 8, 1.5, 1.2, 9, true, 0x666666);
	}
	addBox(root, id + '_platform_low', x - 42, CONTENT_BASE_Y + .5, z - 32, 12, .5, 10, true, 0x888888);
	addBox(root, id + '_platform_high', x - 20, CONTENT_BASE_Y + 1.5, z - 32, 10, 1.5, 8, true, 0x888888);
	addBox(root, id + '_blocks_1', x + 35, CONTENT_BASE_Y + 3, z + 28, 5, 3, 5, true, 0x555555);
	addBox(root, id + '_blocks_2', x + 22, CONTENT_BASE_Y + 2, z + 31, 3, 2, 3, true, 0x555555);
	addBox(root, id + '_blocks_3', x + 35, CONTENT_BASE_Y + 1, z + 42, 4, 1, 4, true, 0x555555);
	addBox(root, id + '_wall_left', x + 48, CONTENT_BASE_Y + 2, z - 42, 1, 2, 12, true, 0x444444);
	addBox(root, id + '_wall_right', x + 48, CONTENT_BASE_Y + 2, z + 42, 1, 2, 12, true, 0x444444);
	addBox(root, id + '_arch_left', x + 55, CONTENT_BASE_Y + 4, z + 12, 1, 4, 3, true, 0x444444);
	addBox(root, id + '_arch_right', x + 55, CONTENT_BASE_Y + 4, z + 20, 1, 4, 3, true, 0x444444);
	addBox(root, id + '_arch_top', x + 55, CONTENT_BASE_Y + 8, z + 16, 1, .5, 4.5, true, 0x444444);
	// Connect from existing eastern content to the new playground.
	addBox(root, id + '_bridge', x - halfX - 15, CONTENT_BASE_Y - .1, z, 15, .4, 4, true, 0x777777);

	addSpawn(scenario, id + '_player', 'player', 0, CONTENT_CLEARANCE, 45);
	addSpawn(scenario, id + '_car', 'car', 0, 0, 30);
	addSpawn(scenario, id + '_car2', 'car', -8, 0, 32);
}

function addExpandedHills(root: THREE.Object3D): void
{
	const id = 'expanded_hills';
	const x = -350;
	const z = 250;
	const halfX = 70;
	const halfZ = 55;
	addFloor(root, id, x, z, halfX, halfZ);
	const scenario = addScenario(root, id, 'Expanded Hills', x, z, 'Separate stepped hills, raised terraces, and obstacle routes.');

	addBox(root, id + '_hill_west_low', x - 38, CONTENT_BASE_Y + 1, z - 24, 18, 1, 16, true, 0x777777);
	addBox(root, id + '_hill_west_high', x - 38, CONTENT_BASE_Y + 3, z - 24, 12, 3, 10, true, 0x777777);
	addBox(root, id + '_hill_east_low', x + 32, CONTENT_BASE_Y + 1.5, z + 20, 22, 1.5, 18, true, 0x777777);
	addBox(root, id + '_hill_east_high', x + 32, CONTENT_BASE_Y + 4, z + 20, 14, 4, 12, true, 0x777777);
	addBox(root, id + '_terrace_1', x - 8, CONTENT_BASE_Y + .75, z + 34, 14, .75, 5, true, 0x888888);
	addBox(root, id + '_terrace_2', x + 8, CONTENT_BASE_Y + 1.5, z + 26, 12, 1.5, 5, true, 0x888888);
	addBox(root, id + '_terrace_3', x + 20, CONTENT_BASE_Y + 2.25, z + 12, 10, 2.25, 5, true, 0x888888);
	addBox(root, id + '_obstacle_1', x + 2, CONTENT_BASE_Y + 1, z - 32, 4, 1, 4, true, 0x555555);
	addBox(root, id + '_obstacle_2', x - 18, CONTENT_BASE_Y + 1.5, z + 5, 3, 1.5, 3, true, 0x555555);
	addBox(root, id + '_obstacle_3', x + 18, CONTENT_BASE_Y + 1, z - 8, 4, 1, 4, true, 0x555555);
	addBox(root, id + '_wall', x - 55, CONTENT_BASE_Y + 3, z + 42, 1, 3, 12, true, 0x444444);
	// Connect the new terrain back toward original western map content.
	addBox(root, id + '_bridge', x + halfX + 34, CONTENT_BASE_Y - .1, z, 34, .4, 4, true, 0x777777);

	addSpawn(scenario, id + '_player', 'player', 0, CONTENT_CLEARANCE, 45);
	addSpawn(scenario, id + '_car', 'car', 0, 0, 32);
}

function addExpandedRace(root: THREE.Object3D): void
{
	const id = 'expanded_race';
	const x = 0;
	const z = -300;
	const halfX = 50;
	const halfZ = 38;
	addFloor(root, id, x, z, halfX, halfZ);
	const scenario = addScenario(root, id, 'Expanded Race', x, z, 'A separate checkpoint circuit with an AI-ready path and race spawns.');

	const checkpointCount = 32;
	const checkpointRadiusX = 40;
	const checkpointRadiusZ = 29;
	const pathRoot = new THREE.Object3D();
	pathRoot.name = id + '_path';
	pathRoot.userData = { data: 'path', expandedContent: true };
	scenario.add(pathRoot);

	for (let i = 0; i < checkpointCount; i++)
	{
		const angle = i * Math.PI * 2 / checkpointCount;
		const nodeName = id + '_node' + String(i);
		const node = new THREE.Object3D();
		node.name = nodeName;
		node.position.set(Math.cos(angle) * checkpointRadiusX, .5, Math.sin(angle) * checkpointRadiusZ);
		node.userData = {
			data: 'pathNode',
			nextNode: id + '_node' + String((i + 1) % checkpointCount),
			previousNode: id + '_node' + String((i + checkpointCount - 1) % checkpointCount),
		};
		pathRoot.add(node);
	}

	// Low curbs inside + outside the checkpoint loop, plus a central obstacle.
	addBox(root, id + '_inner_curb_1', -14, CONTENT_BASE_Y + .4, -300, 8, .4, 1, true, 0x555555);
	addBox(root, id + '_inner_curb_2', 14, CONTENT_BASE_Y + .4, -300, 8, .4, 1, true, 0x555555);
	addBox(root, id + '_central_obstacle', 0, CONTENT_BASE_Y + 1, -300, 3, 1, 3, true, 0x444444);
	addSpawn(scenario, id + '_player', 'player', 45, CONTENT_CLEARANCE, 5);
	addSpawn(scenario, id + '_car', 'car', 45, 0, 0, { driver: 'ai', first_node: id + '_node0' });

	// Connect back toward the original map without changing original content.
	addBox(root, id + '_bridge', x, CONTENT_BASE_Y - .1, -215.6, 4, .4, 46.5, true, 0x777777);
}

/**
 * Adds independent content in empty space. Never scales or rewrites original
 * scene transforms. Three disjoint areas keep all pre-existing map geometry
 * and scenarios byte-for-byte / transform-for-transform unchanged.
 */
export function addExpandedContent(root: THREE.Object3D): void
{
	addExpandedPlayground(root);
	addExpandedHills(root);
	addExpandedRace(root);
	root.userData.expandedContentAreas = MAP_CONTENT_ADDITIONS;
	root.updateMatrixWorld(true);
}
