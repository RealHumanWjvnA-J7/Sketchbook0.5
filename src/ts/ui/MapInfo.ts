/** Player-facing names and one-line notes for maps, shared by the Maps menu and the Sandbox panel. */

const MAP_NAMES: { [id: string]: string } = {
	default: 'Free roam',
	default001: 'Aviation',
};

const MAP_NOTES: { [id: string]: string } = {
	default: 'The main platform, with cars to drive and ramps to try.',
	default001: 'Start next to the airplane and the helicopter.',
	harbor_free: 'Ring road, half-pipe, lighthouse and a pier ramp.',
	port_free: 'Container yard, gantry crane and a gap jump.',
	wild_free: 'Dirt roads, a village, a lake and a summit.',
	stunt_2: 'Get round the loop and up the other side.',
	stunt_1: 'Get down the big ramp in one piece.',
	race_1: 'Lap race on the oval.',
	race_2: 'Race through the tunnels, turning at the monuments.',
	race_3: 'Lap race on the figure-8 track.',
	harbor_race: 'Lap race on the Harbor island ring road.',
	wild_race: 'Dirt rally through the Wildwood village and ridge.',
};

export function mapName(id: string, sceneName?: string): string
{
	const name = MAP_NAMES[id] || sceneName || id || '';
	return name.charAt(0).toUpperCase() + name.slice(1);
}

/** The hand-written note, or the first sentence of the map's own description. */
export function mapNote(id: string, descriptionHTML?: string): string
{
	if (MAP_NOTES[id] !== undefined) return MAP_NOTES[id];
	if (descriptionHTML === undefined || descriptionHTML === null) return '';
	const text = descriptionHTML.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
	const end = text.search(/[.!?](\s|$)/);
	return end === -1 ? text : text.slice(0, end + 1);
}
