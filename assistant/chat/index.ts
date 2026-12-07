import type { ChatModule } from '../../contracts/modules';
import { debrief } from './api';
export { default as AssistantDock } from './AssistantDock.vue';

export const fetchDebrief: ChatModule['fetchDebrief'] = (facts) => debrief(facts);
