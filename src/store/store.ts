import { configureStore } from '@reduxjs/toolkit';
import rootReducer from './rootReducer';
import mobilePairingService from '@/services/mobilePairingService';
import { track } from '@/utils/telemetry';

// Every step change and step error, so the path a candidate took to a failure can be replayed.
const workflowTelemetry = () => (next: (action: unknown) => unknown) => (action: any) => {
  if (typeof action?.type === 'string' && action.type.startsWith('workflow/')) track(action.type, action.payload);
  return next(action);
};

export const store = configureStore({
  reducer: rootReducer,
  middleware: (getDefaultMiddleware) => getDefaultMiddleware({
    serializableCheck: false,
  }).concat(
    mobilePairingService.middleware,
    workflowTelemetry,
  ),
  devTools: process.env.NODE_ENV !== 'production',
});

export type RootState = ReturnType<typeof store.getState>;
export type AppDispatch = typeof store.dispatch;

export default store;
