import type { SimModule } from '../contracts/modules';
import { RealSim } from './sim';
import { SimController } from './controller';

export const createSim: SimModule['createSim'] = () => new RealSim();
export const createGameController: SimModule['createGameController'] = (s, b) => new SimController(s, b);
