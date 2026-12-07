// Stub: replaced by the sim worker.
import type { SimModule } from '../contracts/modules';
import { MockSim, StubController } from '../contracts/mocks';

export const createSim: SimModule['createSim'] = () => new MockSim();
export const createGameController: SimModule['createGameController'] = (s, b) => new StubController(s, b);
