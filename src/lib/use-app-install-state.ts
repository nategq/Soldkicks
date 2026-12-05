'use client';

import {useSyncExternalStore} from 'react';
import {getAppInstallState,subscribeToAppInstallState} from './app-install';

const serverSnapshot=()=> 'guide' as const;

export function useAppInstallState(){
  return useSyncExternalStore(subscribeToAppInstallState,getAppInstallState,serverSnapshot);
}
