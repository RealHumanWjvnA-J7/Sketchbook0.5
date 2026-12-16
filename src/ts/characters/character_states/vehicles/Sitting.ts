import
{
	CharacterStateBase,
} from '../_stateLibrary';
import { Character } from '../../Character';
import { VehicleSeat } from 'src/ts/vehicles/VehicleSeat';
import { CloseVehicleDoorInside } from './CloseVehicleDoorInside';
import { SeatType } from '../../../enums/SeatType';
import { SwitchingSeats } from './SwitchingSeats';

export class Sitting extends CharacterStateBase
{
	private seat: VehicleSeat;

	constructor(character: Character, seat: VehicleSeat)
	{
		super(character);

		this.seat = seat;
		this.canFindVehiclesToEnter = false;

		this.character.world.updateControls([
			{
				keys: ['X'],
				desc: 'Switch seats',
			},
			{
				keys: ['F'],
				desc: 'Leave seat',
			}
		]);
		
		this.playAnimation('sitting', 0.1);
	}

	public update(timeStep: number): void
	{
		super.update(timeStep);

		if (!this.seat.door?.achievingTargetRotation && this.seat.door?.rotation > 0 && this.noDirection())
		{
			this.character.setState(new CloseVehicleDoorInside(this.character, this.seat));
		}
		else if (this.character.vehicleEntryInstance !== null)
		{
			if (this.character.vehicleEntryInstance.wantsToDrive)
			{
				// Slide over only into a free driver's seat (someone may have got in meanwhile).
				const driverSeat = this.seat.connectedSeats.find((seat) => seat.type === SeatType.Driver && (seat.occupiedBy === null || seat.occupiedBy === undefined));
				if (driverSeat !== undefined)
				{
					if (this.seat.door?.rotation > 0) this.seat.door.physicsEnabled = true;
					this.character.setState(new SwitchingSeats(this.character, this.seat, driverSeat));
				}
				else this.character.vehicleEntryInstance = null;
			}
			else
			{
				this.character.vehicleEntryInstance = null;
			}
		}
	}

	public onInputChange(): void
	{
		if (this.character.actions.seat_switch.justPressed && this.seat.connectedSeats.length > 0)
		{
			const currentSeat = this.seat;
			const availableSeats = currentSeat.connectedSeats.filter((seat) => seat.occupiedBy === null || seat.occupiedBy === undefined);
			// `SwitchingSeats` first releases currentSeat; accept it in the list
			// only when checking targets, and never overwrite another occupant.
			if (availableSeats.length > 0) this.character.setState(new SwitchingSeats(this.character, currentSeat, availableSeats[0]));
		}

		if (this.character.actions.enter.justPressed)
		{
			this.character.exitVehicle();
			this.character.displayControls();
		}
	}
}