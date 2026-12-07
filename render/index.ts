// Stub: replaced by the canvas worker.
import type { RenderModule } from '../contracts/modules';
import { createStubRenderer } from '../contracts/mocks';

export const createWorldRenderer: RenderModule['createWorldRenderer'] = (canvas) => createStubRenderer(canvas);
