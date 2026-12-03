// Updates found while the app runs (roadmap 0.3 milestone 5): the offer shown as a button.
import { create } from 'zustand';
import type { UpdateManifest, UpdatePlan } from '../updater.ts';

export interface UpdateOffer { to: string; blockedByWindows: boolean; manifest: UpdateManifest; plan: UpdatePlan }

export const useUpdate = create<{ offer: UpdateOffer | null; busy: boolean }>(() => ({ offer: null, busy: false }));
